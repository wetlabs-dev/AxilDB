import { inspectionCadence, inspectionInclude } from '../lib/inspections'
import { reconcileProtocolEvent } from '../lib/protocols/events'
import { tickProtocols } from '../lib/protocols/worker'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { editProtocol, transaction } from '../lib/protocols/store'
import { activate, previewEnrollment } from '../lib/protocols/enrollment'
import { decide } from '../lib/protocols/engine'

const url=new URL(process.env.DATABASE_URL!)
if(url.hostname!=='127.0.0.1'||url.pathname!=='/axildb_integrations'||url.username!=='axil_app') throw Error('Local restricted fixture only')
const client=new PrismaClient()
async function main(){
  const now=new Date()
  const {id:collectionId}=await client.collection.create({data:{slug:'protocol-fixture',name:'Protocol test'}})
  const {id:userId}=await client.user.create({data:{email:'protocol@example.invalid',passwordHash:'disabled'}})
  await client.userTwoFactor.create({data:{userId,enabledAt:now,secretCiphertext:'fixture'}})
  await client.collectionMembership.create({data:{collectionId,userId,status:'ACTIVE',role:'MANAGER'}})
  const actor={collectionId,userId}
  const {id:plantDefinitionId}=await client.plantDefinition.create({data:{collectionId,genus:'Fixture'}})
  const {id:locationTypeId}=await client.locationType.create({data:{collectionId,name:'Room',abbreviation:'RM'}})
  const {id:currentLocationId}=await client.location.create({data:{collectionId,locationTypeId,name:'Room',code:'RM'}})
  const plant=(plantId:string)=>client.plantInstance.create({data:{collectionId,plantDefinitionId,plantId,currentLocationId,instanceType:'PLANT'}})
  await plant('A')
  const draft=await transaction(client,db=>editProtocol(db,actor,'fixture-create',{operation:'STARTER',index:0}))
  await transaction(client,db=>editProtocol(db,actor,'fixture-publish',{operation:'PUBLISH',...draft}))
  const revision=await client.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
  await assert.rejects(client.protocolRevision.update({where:{id:revision.id},data:{digest:'changed'}}),/immutable/)
  const input={title:'Test',revisionId:revision.id,targets:{by:'LOCATION',id:currentLocationId,descendants:true},values:{}}
  const preview=(k:string)=>transaction(client,db=>previewEnrollment(db,actor,k,input,now))
  assert.equal((await preview('preview-1')).count,1)
  await plant('B')
  await assert.rejects(transaction(client,db=>activate(db,actor,'activate-1','preview-1',now)),/changed/)
  assert.equal((await preview('preview-2')).count,2)
  const enroll=()=>transaction(client,db=>activate(db,actor,'activate-2','preview-2',now))
  const enrolled=await enroll()
  assert.deepEqual(await enroll(),enrolled)
  const [one,two]=enrolled.enrollments
  const task=await client.protocolObligation.findFirstOrThrow({where:{visit:{enrollmentId:one.id},kind:'DEFLASK'}})
  const report={command:'REPORT',performedAt:now.toISOString(),physicallyCompleted:true,taskId:task.id,enrollmentId:one.id,version:2}
  const record=()=>transaction(client,db=>decide(db,actor,'report-test',report,now))
  const results=await Promise.all([record(),record()])
  assert.deepEqual(results[0],results[1])
  assert.equal(await client.protocolEvidence.count(),1)
  assert.equal(await client.protocolObligation.count({where:{visit:{enrollmentId:two.id},status:'PENDING'}}),4)
  await assert.rejects(transaction(client,db=>decide(db,actor,'stale-test',report,now)),/updated/)
  await transaction(client,db=>decide(db,actor,'cancel-test',{command:'CANCEL',reason:'Test',enrollmentId:one.id,version:3},now))
  assert.equal((await client.protocolEnrollment.findUniqueOrThrow({where:{id:two.id}})).status,'ACTIVE')
  const timed=await transaction(client,db=>editProtocol(db,actor,'fixture-clock',{operation:'CREATE',name:'Timed',kind:'BOTANICAL',
    draft:{category:'Test',description:'Test',outcome:'Review',stages:[{key:'wait',title:'Wait',wait:{amount:1,unit:'DAY'},
      care:[{dimension:'WATERING',days:2}],next:'review'},{key:'review',title:'Review',manual:true,next:'complete'}]}}))
  await transaction(client,db=>editProtocol(db,actor,'fixture-publish-clock',{operation:'PUBLISH',...timed}))
  const clockRevision=await client.protocolRevision.findFirstOrThrow({where:{protocolId:timed.id}})
  await transaction(client,db=>previewEnrollment(db,actor,'preview-clock',{...input,revisionId:clockRevision.id},now))
  await transaction(client,db=>activate(db,actor,'activate-clock','preview-clock',now))
  assert.equal(await client.protocolContribution.count({where:{endsAt:null}}),2)
  const workerUrl=new URL(url)
  workerUrl.username='axil_worker'
  const worker=new PrismaClient({datasourceUrl:workerUrl.href})
  try {
    const {plantInstanceId}=await client.protocolEnrollment.findUniqueOrThrow({where:{id:two.id}})
    const readCare=async(at:Date)=>inspectionCadence('WATERING',await client.plantInstance.findUniqueOrThrow({
      where:{id:plantInstanceId},include:inspectionInclude}),at)
    assert.equal((await readCare(now)).cadence?.interval,2)
    await client.plantDefinitionCareCadence.create({data:{plantDefinitionId,activity:'WATERING',interval:11,unit:'DAY'}})
    assert.equal((await readCare(now)).source,'Workflow')
    const occurredAt=new Date(+now+1000)
    const fact=await client.plantCareEvent.create({data:{collectionId,plantInstanceId,userId,eventType:'HEALTH_CHECK',performedAt:occurredAt}})
    const event=await client.domainEvent.create({data:{collectionId,eventType:'care.health_checked',aggregateType:'PlantCareEvent',
      aggregateId:fact.id,actorUserId:userId,occurredAt,visibility:'COLLECTION_MEMBER',payloadJson:{},idempotencyKey:'health-fixture'}})
    await reconcileProtocolEvent(worker,event,occurredAt)
    await reconcileProtocolEvent(worker,event,occurredAt)
    assert.equal(await client.protocolEvidence.count({where:{sourceId:fact.id}}),1)
    const next=new Date(+now+36*3600000)
    assert.equal((await tickProtocols(worker,now)).advanced,0)
    const clocks=await Promise.all([tickProtocols(worker,next),tickProtocols(worker,next)])
    assert.equal(clocks.reduce((n,c)=>n+c.failed,0),0)
    assert.equal(clocks.reduce((n,c)=>n+c.advanced,0),2)
    assert.equal(await client.protocolContribution.count({where:{endsAt:null}}),0)
    assert.equal(await client.protocolObligation.count({where:{kind:'ADVANCE',status:'PENDING'}}),2)
    assert.equal((await readCare(next)).cadence?.interval,11)
    await assert.rejects(worker.userTwoFactor.findFirst({select:{secretCiphertext:true}}))
  } finally { await worker.$disconnect() }
  await client.collectionMembership.updateMany({where:actor,data:{role:'VIEWER'}})
  await assert.rejects(record(),/membership/)
  console.log('Restricted publication, snapshot drift, independent progression, concurrent replay, cancellation and revocation passed')
}
main().finally(()=>client.$disconnect())
