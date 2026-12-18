import { PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { applyCareQueueMutation } from '../lib/care-queue-mutations'
import { addCalendarDays, dateInputValue } from '../lib/time'
import { transaction, type Actor } from '../lib/protocols/store'
import { activate, previewEnrollment } from '../lib/protocols/enrollment'
import { decide } from '../lib/protocols/engine'
import { reconcileProtocolEvent } from '../lib/protocols/events'
import { tickProtocols } from '../lib/protocols/worker'

export async function lifecycle(db:PrismaClient,worker:PrismaClient,actor:Actor,revisionId:string){
  const {collectionId,userId}=actor
  const collection=await db.collection.findUniqueOrThrow({where:{id:collectionId}})
  const user=await db.user.findUniqueOrThrow({where:{id:userId}})
  const membership=await db.collectionMembership.findFirstOrThrow({where:actor})
  const {id:plantDefinitionId}=await db.plantDefinition.create({data:{collectionId,genus:'Fixture'}})
  const {id:plantInstanceId}=await db.plantInstance.create({data:{collectionId,plantDefinitionId,plantId:'CULTURE',instanceType:'ACQUIRED'}})
  const day=(n:number)=>addCalendarDays(new Date('2025-02-01T15:00:00Z'),n,'America/New_York')
  const selection={title:'Culture test',revisionId,targets:{by:'ACCESSION',ids:[plantInstanceId]},values:{}}
  await transaction(db,tx=>previewEnrollment(tx,actor,'culture-preview',selection,day(0)))
  const {enrollments:[{id}]}=await transaction(db,tx=>activate(tx,actor,'culture-activate','culture-preview',day(0)))
  const read=()=>db.protocolEnrollment.findUniqueOrThrow({where:{id},include:{visits:{where:{exitedAt:null},include:{
    contributions:{where:{endsAt:null}},obligations:{where:{status:'PENDING'}}}}}})
  async function record(kind:string,n:number,answer?:string){
    const {visits:[v],version}=await read()
    const taskId=v.obligations.find(t=>t.kind===kind)!.id
    const when=day(n)
    await transaction(db,tx=>decide(tx,actor,randomUUID(),{enrollmentId:id,taskId,version,...(answer?
      {command:'EVALUATE',answer,observedAt:when.toISOString()}:
      {command:'REPORT',performedAt:when.toISOString(),physicallyCompleted:true})},when))
  }
  async function care(taskType:string,n:number,substrateRecipeVersionId?:string){
    const fd=new FormData()
    fd.set('plantInstanceId',plantInstanceId)
    fd.set('taskType',taskType)
    fd.set('performedAt',dateInputValue(day(n),'America/New_York'))
    fd.set('queueCompletion','on')
    if(substrateRecipeVersionId){
      fd.set('substrateMode','RECIPE')
      fd.set('substrateRecipeVersionId',substrateRecipeVersionId)
    }
    await transaction(db,tx=>applyCareQueueMutation(tx,{user,collection,membership,role:'MANAGER'},'complete',fd))
    const event=await db.domainEvent.findFirstOrThrow({where:{collectionId,eventType:taskType==='REPOT'?'care.repotting_completed':'care.health_checked',
      payloadJson:{path:['plantInstanceId'],equals:plantInstanceId}}})
    await reconcileProtocolEvent(worker,event,day(n))
  }
  await record('DEFLASK',0)
  await record('RINSE',0)
  await care('HEALTH_CHECK',1)
  assert.equal((await read()).visits[0].contributions.length,0)
  await record('PLANT',1)
  assert.equal((await read()).visits[0].contributions.length,3)
  const tick=async(n:number,key:string)=>{
    await tickProtocols(worker,day(n))
    assert.equal((await read()).visits[0].stageKey,key)
  }
  await tick(28,'initial')
  await tick(29,'roots')
  await tick(57,'partial')
  await record('VENT',61)
  await tick(88,'partial')
  await tick(89,'full')
  await record('UNCOVER',89)
  await tick(117,'ready')
  await record('EVALUATE',117,'No')
  await tick(123,'recheck')
  await tick(124,'ready')
  await record('EVALUATE',124,'Uncertain')
  await tick(131,'ready')
  await record('EVALUATE',131,'Yes')
  const blocked=await read()
  assert.equal(blocked.status,'BLOCKED')
  assert.equal(await db.plantCareEvent.count({where:{plantInstanceId}}),1)
  const recipe=await db.substrateRecipe.create({data:{collectionId,name:'Fixture',slug:'fixture'}})
  const version=await db.substrateRecipeVersion.create({data:{collectionId,substrateRecipeId:recipe.id,versionNumber:1,status:'ACTIVE'}})
  await db.substrateRecipe.update({where:{id:recipe.id},data:{activeVersionId:version.id}})
  await db.plantDefinitionSubstrateRecommendation.create({data:{collectionId,plantDefinitionId,substrateRecipeVersionId:version.id}})
  await transaction(db,tx=>decide(tx,actor,randomUUID(),{enrollmentId:id,version:blocked.version,
    command:'RETRY',reason:'Recommendation configured'},day(132)))
  await care('REPOT',133,version.id)
  assert.equal((await read()).status,'COMPLETED')
  assert.equal(await db.protocolContribution.count({where:{visit:{enrollmentId:id},endsAt:null}}),0)
  assert.equal(await db.plantCareEvent.count({where:{plantInstanceId}}),2)
  console.log('Tissue culture through day 133, late ventilation, negative and uncertain reviews, blocked and resolved repotting passed')
}
