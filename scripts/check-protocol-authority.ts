import { filterAuthorizedCare } from '../lib/protocols/authority'
import { inspectionInclude, inspectionCadence } from '../lib/inspections'
import { applyCareQueueMutation } from '../lib/care-queue-mutations'
import { getCareQueue } from '../lib/care-queue'
import { clockBoundaries } from './check-protocol-clocks'
import { referenceOptions,referencePage } from '../lib/protocols/reference-options'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { editProtocol,transaction } from '../lib/protocols/store'
import { previewEnrollment,activate } from '../lib/protocols/enrollment'
import { holdRevokedEnrollments } from '../lib/protocols/worker'
import { queueBatches,queueCareSettings } from '../lib/protocols/queue'
import { decide, resumePreview } from '../lib/protocols/engine'
import { workflowInsights } from '../lib/protocols/insights'
import { reconcileProtocolEvent,resolveEvidence } from '../lib/protocols/events'
import { openMatches,evidenceAttention,evidencePageSize } from '../lib/protocols/evidence-review'
import { authorityHold } from '../lib/protocols/authority'
import { reviewMigration } from '../lib/protocols/migrate'

const url=new URL(process.env.DATABASE_URL!)
assert(url.hostname==='127.0.0.1'&&url.pathname==='/protocol_authority'&&url.username==='axil_app')
const db=new PrismaClient()
url.username='axil_worker'
const worker=new PrismaClient({datasourceUrl:url.href})

async function check(){
  const now=new Date()
  const {id:collectionId}=await db.collection.create({data:{slug:'authority-fixture',name:'Authority'}})
  async function manager(name:string){
    const {id:userId}=await db.user.create({data:{email:name+'@example.invalid',passwordHash:'disabled'}})
    await db.userTwoFactor.create({data:{userId,enabledAt:now,secretCiphertext:'fixture'}})
    await db.collectionMembership.create({data:{collectionId,userId,status:'ACTIVE',role:'MANAGER'}})
    return {collectionId,userId}
  }
  const original=await manager('original'),other=await manager('other')
  const {id:plantDefinitionId}=await db.plantDefinition.create({data:{collectionId,genus:'Fixture'}})
  const ids=Array.from({length:28},(_,i)=>'idle-'+i)
  await db.plantInstance.createMany({data:ids.map(id=>({id,plantId:id,collectionId,plantDefinitionId,instanceType:'ACQUIRED'}))})
  const draft=await transaction(db,tx=>editProtocol(tx,original,'idle-draft',{operation:'CREATE',
    name:'Await ventilation',kind:'BOTANICAL',draft:{category:'Test',description:'Idle stage',outcome:'Review',
      stages:[{key:'open',title:'Ventilate',actions:[{key:'vent',kind:'VENT',title:'Ventilate'}],
        care:[{dimension:'WATERING',days:3}],next:'complete'}]}}))
  await transaction(db,tx=>editProtocol(tx,original,'idle-publish',{operation:'PUBLISH',...draft}))
  const {id:revisionId}=await db.protocolRevision.findFirstOrThrow({where:{collectionId,protocolId:draft.id}})
  async function enroll(actor:typeof original,selected:string[],campaignId?:string){
    await transaction(db,tx=>previewEnrollment(tx,actor,'idle-preview',{revisionId,campaignId,title:'Air',
      targets:{by:'ACCESSION',ids:selected},values:{}},now))
    return transaction(db,tx=>activate(tx,actor,'idle-start','idle-preview',now))
  }
  const {campaignId}=await enroll(original,ids.slice(0,27))
  await enroll(other,ids.slice(27),campaignId)
  const read=()=>db.protocolEnrollment.findFirstOrThrow({where:{collectionId,plantInstanceId:ids[0]}})
  const count=async()=>{
    const queue=await queueCareSettings(worker,collectionId,now)
    const plants=await db.plantInstance.findMany({where:{collectionId},include:inspectionInclude})
    await filterAuthorizedCare(db,collectionId,plants)
    for(const plant of plants) assert.equal(inspectionCadence('WATERING',plant,now).source==='Workflow',queue.has(plant.id))
    return queue.size
  }
  assert.equal(await db.protocolEnrollment.count({where:{campaignId,nextWakeAt:null}}),28)
  assert.equal(await count(),28)
  await db.userTwoFactor.update({where:{userId:original.userId},data:{enabledAt:null}})
  assert.equal(await count(),1)
  await db.userTwoFactor.update({where:{userId:original.userId},data:{enabledAt:now}})
  await db.user.update({where:{id:original.userId},data:{disabledAt:now}})
  assert.equal(await count(),1)
  await db.user.update({where:{id:original.userId},data:{disabledAt:null}})
  await db.collectionMembership.updateMany({where:original,data:{role:'LOGGER'}})
  assert.equal(await count(),1)
  for await(const batch of queueBatches(worker,collectionId,ids)){
    assert.equal(batch.filter(row=>row.e.attention===authorityHold).length,27)
    assert.equal(batch.find(row=>row.e.plantInstanceId===ids[27])?.e.attention,null)
  }
  const before=await read()
  const task=await db.protocolObligation.findFirstOrThrow({where:{visit:{enrollmentId:before.id}}})
  await assert.rejects(transaction(db,tx=>decide(tx,other,'idle-report',{command:'REPORT',enrollmentId:before.id,
    version:before.version,taskId:task.id,performedAt:now.toISOString(),physicallyCompleted:true},now)),/authority/)
  await assert.rejects(transaction(db,tx=>reviewMigration(tx,other,{version:before.version,enrollmentId:before.id,revisionId})),/authority/)
  assert.equal(await db.protocolEvidence.count({where:{collectionId}}),0)
  assert.deepEqual(await holdRevokedEnrollments(worker,now),{blocked:25,failed:0})
  const rest=await Promise.all([holdRevokedEnrollments(worker,now),holdRevokedEnrollments(worker,now)])
  assert.equal(rest[0].blocked+rest[1].blocked,2)
  assert.equal(rest[0].failed+rest[1].failed,0)
  assert.equal(await db.protocolHistory.count({where:{collectionId,kind:'BLOCKED',actorId:'system:protocol-clock'}}),27)
  assert.equal(await db.protocolContribution.count({where:{collectionId,endsAt:null}}),1)
  assert.equal(await db.protocolEnrollment.count({where:{campaignId,status:'BLOCKED',attention:authorityHold}}),27)
  const held=await read()
  const retry=()=>transaction(db,tx=>decide(tx,other,'idle-retry',{command:'RETRY',enrollmentId:held.id,
    version:held.version,reason:'Access restored'},now))
  await assert.rejects(retry(),/authority/)
  await db.collectionMembership.updateMany({where:original,data:{role:'GARDENER'}})
  assert.equal(await count(),1)
  await retry()
  assert.equal(await count(),2)
  assert.deepEqual(await holdRevokedEnrollments(worker,now),{blocked:0,failed:0})
  assert.equal(await db.protocolEvidence.count({where:{collectionId}}),0)
  console.log('Idle authority checked MFA, role, account, independent additions, concurrent holds and reviewed retry')

  const {id:plantInstanceId}=await db.plantInstance.create({data:{plantId:'review',collectionId,plantDefinitionId,instanceType:'ACQUIRED'}})
  async function overlapping(name:string){
    const setup=await transaction(db,tx=>editProtocol(tx,other,'review-create-'+name,{operation:'CREATE',
      name,kind:'BOTANICAL',draft:{category:'Test',description:'Match records',outcome:'Review',
        stages:[{key:'water',title:'Water',actions:[{key:'first',kind:'WATER',title:'First'},
          {key:'second',kind:'WATER',title:'Second'}],next:'complete'}]}}))
    await transaction(db,tx=>editProtocol(tx,other,'review-publish-'+name,{operation:'PUBLISH',...setup}))
    const rev=await db.protocolRevision.findFirstOrThrow({where:{collectionId,protocolId:setup.id}})
    await transaction(db,tx=>previewEnrollment(tx,other,'review-preview-'+name,{revisionId:rev.id,title:name,
      targets:{by:'ACCESSION',ids:[plantInstanceId]},values:{}},now))
    const result=await transaction(db,tx=>activate(tx,other,'review-start-'+name,'review-preview-'+name,now))
    return result.enrollments[0].id
  }
  const first=await overlapping('First'),second=await overlapping('Second')
  const events:string[]=[]
  async function water(){
    const fact=await db.plantCareEvent.create({data:{collectionId,userId:other.userId,plantInstanceId,eventType:'WATERED',performedAt:now}})
    const event=await db.domainEvent.create({data:{collectionId,eventType:'care.watered',aggregateType:'PlantCareEvent',
      aggregateId:fact.id,actorUserId:other.userId,occurredAt:now,visibility:'COLLECTION_MEMBER',payloadJson:{},
      idempotencyKey:'overlap-'+fact.id}})
    events.push(event.id)
    await reconcileProtocolEvent(worker,event,now)
  }
  for(let index=0;index<14;index++) await water()
  const candidates=await openMatches(worker,collectionId,first)
  const restPage=await openMatches(worker,collectionId,first,1)
  assert.equal(candidates.length,evidencePageSize+1)
  assert.equal(restPage.length,3)
  assert.deepEqual(candidates[evidencePageSize],restPage[0])
  assert.equal(await openMatches(db,'foreign',first).then(rows=>rows.length),0)
  const current=(id:string)=>db.protocolEnrollment.findUniqueOrThrow({where:{id}})
  async function link(enrollmentId:string,eventId:string){
    const {version}=await current(enrollmentId)
    const task=await db.protocolObligation.findFirstOrThrow({where:{visit:{enrollmentId},status:'PENDING'}})
    await transaction(db,tx=>resolveEvidence(tx,other,'link-'+eventId,{enrollmentId,version,taskId:task.id,eventId},now))
  }
  await link(first,events[0])
  for(const id of [first,second]){
    const e=await current(id)
    assert.equal(e.status,'ACTIVE')
    assert.equal(e.attention,evidenceAttention)
    assert(!(await openMatches(db,collectionId,id)).some(row=>row.eventId===events[0]))
  }
  assert.equal((await openMatches(db,collectionId,first)).length,13)
  await link(first,events[1])
  assert.equal((await current(first)).status,'COMPLETED')
  assert.equal((await current(first)).attention,null)
  assert.equal((await current(second)).attention,evidenceAttention)
  assert.equal((await openMatches(db,collectionId,second)).length,24)
  await link(second,events[2])
  await link(second,events[3])
  assert.equal((await current(second)).attention,null)
  assert.equal(await db.protocolEvidence.count({where:{collectionId}}),4)
  const left=await overlapping('Single-left'),right=await overlapping('Single-right')
  await water()
  for(const id of [left,right]) assert.equal((await current(id)).attention,evidenceAttention)
  await link(left,events.at(-1)!)
  for(const id of [left,right]){
    const e=await current(id)
    assert.equal(e.status,'ACTIVE')
    assert.equal(e.attention,null)
    assert.equal(await db.protocolObligation.count({where:{visit:{enrollmentId:id},status:'PENDING'}}),id===left?1:2)
  }
  assert.equal(await db.protocolEvidence.count({where:{collectionId}}),5)
  console.log('Independent review alerts survived partial resolution and bounded pages excluded claimed evidence')
  const {id:locationTypeId}=await db.locationType.create({data:{collectionId,name:'Room',abbreviation:'RM'}})
  async function target(kind:string,code:string){
    if(kind==='MOVE') return (await db.location.create({data:{collectionId,locationTypeId,code,name:code}})).id
    const recipe=await db.substrateRecipe.create({data:{collectionId,name:code,slug:code.toLowerCase()}})
    const version=await db.substrateRecipeVersion.create({data:{collectionId,substrateRecipeId:recipe.id,versionNumber:1,status:'ACTIVE'}})
    await db.substrateRecipe.update({where:{id:recipe.id},data:{activeVersionId:version.id}})
    return version.id
  }
  for(const kind of ['MOVE','REPOT']){
    const leftTarget=await target(kind,'AA'),rightTarget=await target(kind,'BB')
    async function enroll(suffix:string,destination:string){
      const name=kind+'-'+suffix
      const draft=await transaction(db,tx=>editProtocol(tx,other,'create-'+name,{operation:'CREATE',name,kind:'BOTANICAL',
        draft:{category:'Test',description:'Exclusive actions',outcome:'Reviewed',
          parameters:[{key:'target',label:'Target',type:kind==='MOVE'?'LOCATION':'SUBSTRATE'}],
          stages:[{key:'change',title:'Change',actions:[{key:'do',kind,title:'Change',reference:'target'}],
            care:[{dimension:'WATERING',days:4}],next:'complete'}]}}))
      await transaction(db,tx=>editProtocol(tx,other,'publish-'+name,{operation:'PUBLISH',...draft}))
      const revision=await db.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
      await transaction(db,tx=>previewEnrollment(tx,other,'preview-'+name,{title:name,revisionId:revision.id,
        targets:{by:'ACCESSION',ids:[plantInstanceId]},values:{target:destination}},now))
      return (await transaction(db,tx=>activate(tx,other,'activate-'+name,'preview-'+name,now))).enrollments[0].id
    }
    const active=await enroll('original',leftTarget),same=await enroll('same',leftTarget)
    assert.equal((await current(same)).status,'ACTIVE')
    const substrateCount=(await workflowInsights(db,collectionId,now)).substrate
    const conflict=await enroll('conflict',rightTarget)
    assert.equal((await workflowInsights(db,collectionId,now)).substrate,substrateCount+(kind==='REPOT'?1:0))
    const held=await current(conflict)
    assert.equal(held.status,'BLOCKED')
    assert.match(held.attention!,/Conflicting workflow destinations/)
    assert.equal(await db.protocolContribution.count({where:{visit:{enrollmentId:conflict},endsAt:null}}),0)
    for(const id of [active,same]){
      const {version}=await current(id)
      await transaction(db,tx=>decide(tx,other,'cancel-'+id,{enrollmentId:id,version,command:'CANCEL',reason:'Resolve conflict'},now))
    }
    await transaction(db,tx=>decide(tx,other,'retry-'+kind,{enrollmentId:conflict,version:held.version,command:'RETRY',reason:'Reviewed targets'},now))
    assert.equal((await current(conflict)).status,'ACTIVE')
    assert.equal(await db.protocolContribution.count({where:{visit:{enrollmentId:conflict},endsAt:null}}),1)
  }
  const optional=await transaction(db,tx=>editProtocol(tx,other,'optional-repot-create',{operation:'CREATE',
    name:'Optional repot',kind:'BOTANICAL',draft:{category:'Test',description:'No recommendation',outcome:'No work',
      stages:[{key:'optional',title:'Optional',next:'complete',actions:[
        {key:'repot',title:'Repot',kind:'REPOT',recommendedSubstrate:true,required:false}]}]}}))
  await transaction(db,tx=>editProtocol(tx,other,'optional-publish',{operation:'PUBLISH',...optional}))
  const optionalRev=await db.protocolRevision.findFirstOrThrow({where:{protocolId:optional.id}})
  await transaction(db,tx=>previewEnrollment(tx,other,'optional-preview',{title:'Optional',revisionId:optionalRev.id,
    targets:{by:'ACCESSION',ids:[plantInstanceId]},values:{}},now))
  const optionalId=(await transaction(db,tx=>activate(tx,other,'optional-start','optional-preview',now))).enrollments[0].id
  assert.equal((await current(optionalId)).status,'COMPLETED')
  assert.equal(await db.protocolObligation.count({where:{visit:{enrollmentId:optionalId},status:'SUPERSEDED'}}),1)
  const optionalPlant=await db.plantInstance.create({data:{collectionId,plantDefinitionId,plantId:'OPTIONAL',instanceType:'ACQUIRED'}})
  const substrate=await db.substrateRecipeVersion.findFirstOrThrow({where:{collectionId,recipe:{name:'AA'}}})
  const recommendation=await db.plantDefinitionSubstrateRecommendation.create({data:{
    collectionId,plantDefinitionId,substrateRecipeVersionId:substrate.id}})
  const plan=await transaction(db,tx=>editProtocol(tx,other,'pause-optional-create',{operation:'CREATE',
    name:'Optional during pause',kind:'BOTANICAL',draft:{category:'Test',description:'Optional review',outcome:'Review',
      stages:[{key:'inspect',title:'Inspect',manual:true,next:'complete',actions:[
        {key:'repot',title:'Repot',kind:'REPOT',recommendedSubstrate:true,required:false}]}]}}))
  await transaction(db,tx=>editProtocol(tx,other,'pause-optional-publish',{operation:'PUBLISH',...plan}))
  const optionalRevision=await db.protocolRevision.findFirstOrThrow({where:{protocolId:plan.id}})
  await transaction(db,tx=>previewEnrollment(tx,other,'pause-optional-preview',{title:'Paused optional',revisionId:optionalRevision.id,
    targets:{by:'ACCESSION',ids:[optionalPlant.id]},values:{}},now))
  const enrollment=(await transaction(db,tx=>activate(tx,other,'pause-optional-start','pause-optional-preview',now))).enrollments[0]
  const optionalState=await current(enrollment.id)
  const pausedPlan=await transaction(db,tx=>decide(tx,other,'optional-pause',{command:'PAUSE',enrollmentId:enrollment.id,
    version:optionalState.version,reason:'Review optional work'},now))
  await db.plantDefinitionSubstrateRecommendation.delete({where:{id:recommendation.id}})
  const resume=await transaction(db,tx=>resumePreview(tx,collectionId,enrollment.id,now))
  assert.equal(resume.hold,null)
  assert.equal(resume.omitted.length,1)
  await transaction(db,tx=>decide(tx,other,'optional-resume',{command:'RESUME',enrollmentId:enrollment.id,
    version:pausedPlan.version,preview:resume.digest},now))
  assert.equal((await current(enrollment.id)).status,'ACTIVE')
  assert.equal((await db.protocolObligation.findUniqueOrThrow({where:{id:resume.omitted[0]}})).status,'SUPERSEDED')
  assert.equal(await db.protocolEvidence.count({where:{obligationId:resume.omitted[0]}}),0)
  console.log('Optional substrate removal during pause skipped only the reviewed repotting task')
  assert.equal(await db.plantLocationMove.count({where:{collectionId}}),0)
  assert.equal(await db.plantCareEvent.count({where:{collectionId,eventType:'REPOTTED'}}),0)
  const codes=Array.from({length:111},(_,i)=>'filter-'+(1000+i))
  await db.location.createMany({data:codes.map(code=>({collectionId,locationTypeId,id:code,code,name:'ZZZ Shelf'}))})
  const bench=codes.at(-1)!
  const defaults=await referenceOptions(db,{id:collectionId,slug:'authority-fixture'},[
    {type:'LOCATION',key:'bench',label:'Bench',required:true,default:bench}])
  assert(defaults.lists.LOCATION!.more)
  assert.equal(defaults.lists.LOCATION!.items.filter(r=>r.id===bench).length,1)
  const page=await referencePage(db,collectionId,'LOCATION')
  const after=await referencePage(db,collectionId,'LOCATION','',1)
  assert.equal(new Set([...page.items,...after.items].map(row=>row.id)).size,113)
  assert.deepEqual((await referencePage(db,collectionId,'LOCATION',bench)).items.map(r=>r.id),[bench])
  assert.deepEqual((await referencePage(db,'foreign','LOCATION','',0,[bench])).items,[])
  await db.inspectionProfile.create({data:{collectionId,name:'Hidden',archived:true,health:7,pest:7}})
  assert.deepEqual((await referencePage(db,collectionId,'PROFILE','Hidden')).items,[])
  assert.equal((await referencePage(db,collectionId,'SUBSTRATE')).items.length,2)
  const hidden=await db.treatmentDefinition.create({data:{collectionId,name:'Hidden',slug:'hidden',category:'OTHER',active:false}})
  assert.deepEqual((await referencePage(db,collectionId,'TREATMENT','',0,[hidden.id])).items,[])
  console.log('Scoped references retained a distant default and excluded inactive, archived and foreign choices')
  console.log('Conflicting movement and substrate destinations held until explicit retry without recording work')
  await clockBoundaries(db,worker,other,plantDefinitionId)
  const feed=await db.plantDefinition.create({data:{collectionId,genus:'Nutrition'}})
  const sample=await db.plantInstance.create({data:{collectionId,plantId:'FEED',plantDefinitionId:feed.id,instanceType:'ACQUIRED'}})
  const instructions='Keep lightly moist. Check the medium before watering.'
  const feeding=await transaction(db,tx=>editProtocol(tx,other,'feed-create',{operation:'CREATE',name:'Temporary care',
    kind:'BOTANICAL',draft:{category:'Review',description:'Nutrition',outcome:'Checked',stages:[
      {key:'review',title:'Check',manual:true,next:'complete',care:[
        {dimension:'FERTILIZING',days:5},{dimension:'WATERING',days:3},{dimension:'GUIDANCE',text:instructions}]}]}}))
  await transaction(db,tx=>editProtocol(tx,other,'feed-publish',{operation:'PUBLISH',...feeding}))
  const feedRevision=await db.protocolRevision.findFirstOrThrow({where:{protocolId:feeding.id}})
  await transaction(db,tx=>previewEnrollment(tx,other,'feed-review',{title:'Feed',revisionId:feedRevision.id,
    targets:{by:'ACCESSION',ids:[sample.id]},values:{}},now))
  const result=await transaction(db,tx=>activate(tx,other,'feed-enroll','feed-review',now))
  const plantWork=async(internalWorkflows=true,verified=true,digestOnly=false)=>
    (await getCareQueue(db,{collectionId,userId:other.userId,collectionSlug:'authority-fixture',internalWorkflows,
      workflowSessionVerified:verified,digestOnly,now,timezone:'America/New_York',persistQuietPlan:false}))
      .filter(i=>i.plantInstanceId===sample.id)
  const missing=await plantWork()
  const reviewKey='PROTOCOL:FERTILIZING:'+sample.id
  assert.equal(missing.filter(i=>i.key===reviewKey&&i.workflowTiming?.type==='Review').length,1)
  assert(!missing.some(i=>i.taskType==='FERTILIZE'))
  assert.equal(missing.filter(i=>i.taskType==='WATER'&&i.reason.includes(instructions)).length,1)
  for(const rows of [await plantWork(false),await plantWork(true,false),await plantWork(true,true,true)])
    assert(!JSON.stringify(rows).includes(instructions))
  const fertilizer=await db.fertilizerRecipe.create({data:{collectionId,name:'Fixture feed'}})
  const guide=await db.plantHusbandryGuide.create({data:{collectionId,plantDefinitionId:feed.id,fertilizerRecipeId:fertilizer.id}})
  const active=await plantWork()
  assert(!active.some(i=>i.key===reviewKey))
  assert.equal(active.filter(i=>i.taskType==='FERTILIZE'&&i.fertilizerRecipeId===fertilizer.id&&i.cadenceDays===5).length,1)
  await db.plantHusbandryGuide.update({where:{id:guide.id},data:{fertilizationPaused:true}})
  const paused=await plantWork()
  assert(!paused.some(i=>i.taskType==='FERTILIZE'))
  assert(paused.some(i=>i.key===reviewKey&&i.reason.includes('paused')))
  const enrollmentId=result.enrollments[0].id
  const {version}=await db.protocolEnrollment.findUniqueOrThrow({where:{id:enrollmentId}})
  await transaction(db,tx=>decide(tx,other,'feed-end',{command:'CANCEL',reason:'Stop',enrollmentId,version},now))
  assert(!(await plantWork()).some(i=>i.key===reviewKey||i.reason.includes(instructions)))
  assert((await db.plantHusbandryGuide.findUniqueOrThrow({where:{id:guide.id}})).fertilizationPaused)
  assert.equal(await db.plantCareEvent.count({where:{plantInstanceId:sample.id}}),0)
  console.log('Temporary feeding respected paused and missing recipes. Watering instructions remained internal and expired on cancellation.')
  // A cadence or guide alone is never a record of fertilizer use.
  await db.plantHusbandryGuide.update({where:{id:guide.id},data:{fertilizationPaused:false}})
  const milestone=await transaction(db,tx=>editProtocol(tx,other,'nutrition-create',{operation:'CREATE',
    name:'Nutrition',kind:'BOTANICAL',draft:{category:'Fixture',description:'Fixture',outcome:'Application recorded',
      stages:[{key:'feed',title:'Feed',actions:[{key:'feed',title:'Record fertilizer',kind:'FERTILIZE'}],next:'complete'}]}}))
  await transaction(db,tx=>editProtocol(tx,other,'nutrition-publish',{operation:'PUBLISH',...milestone}))
  const nutrition=await db.protocolRevision.findFirstOrThrow({where:{protocolId:milestone.id}})
  await transaction(db,tx=>previewEnrollment(tx,other,'nutrition-review',{revisionId:nutrition.id,title:'Nutrition',
    targets:{by:'ACCESSION',ids:[sample.id]},values:{}},now))
  const enrolled=await transaction(db,tx=>activate(tx,other,'nutrition-enroll','nutrition-review',now))
  const nutritionEnrollmentId=enrolled.enrollments[0].id
  const pending=await db.protocolObligation.findFirstOrThrow({where:{collectionId,visit:{enrollmentId:nutritionEnrollmentId},kind:'FERTILIZE',status:'PENDING'}})
  const context={
    user:await db.user.findUniqueOrThrow({where:{id:other.userId}}),
    membership:await db.collectionMembership.findFirstOrThrow({where:other}),
    collection:await db.collection.findUniqueOrThrow({where:{id:collectionId}}),role:'MANAGER' as const,
  }
  const form=new FormData()
  for(const [key,value] of Object.entries({plantInstanceId:sample.id,taskType:'FERTILIZE',quickCare:'on',fertilizerRecipeId:fertilizer.id})) form.set(key,value)
  const record=()=>transaction(db,tx=>applyCareQueueMutation(tx,context,'complete',form))
  await record()
  assert.equal((await record()).skipped,1)
  const facts=await db.plantCareEvent.findMany({where:{collectionId,plantInstanceId:sample.id,eventType:'FERTILIZED'}})
  assert.equal(facts.length,1)
  assert.equal(facts[0].fertilizerRecipeId,fertilizer.id)
  const applied=await db.domainEvent.findFirstOrThrow({where:{collectionId,aggregateId:facts[0].id,eventType:'care.fertilized'}})
  await reconcileProtocolEvent(worker,applied)
  await reconcileProtocolEvent(worker,applied)
  assert.equal(await db.protocolEvidence.count({where:{obligationId:pending.id,sourceId:facts[0].id,sourceType:'PlantCareEvent'}}),1)
  assert.equal((await db.protocolEnrollment.findUniqueOrThrow({where:{id:nutritionEnrollmentId}})).status,'COMPLETED')
  console.log('Quick Care fertilizer retained one recipe and one workflow association after duplicate submission and event replay')

  const crowded=await db.plantInstance.create({data:{collectionId,plantId:'MANY',plantDefinitionId,instanceType:'ACQUIRED'}})
  for(let index=0;index<6;index++){
    const name='Crowded '+index
    const draft=await transaction(db,tx=>editProtocol(tx,other,'crowd-create-'+index,{operation:'CREATE',name,kind:'BOTANICAL',
      draft:{category:'Fixture',description:'Bounded candidate set',outcome:'Review',stages:[{key:'check',title:'Check',
        actions:Array.from({length:17},(_,n)=>({key:'water'+n,title:'Water '+n,kind:'WATER'})),next:'complete'}]}}))
    await transaction(db,tx=>editProtocol(tx,other,'crowd-publish-'+index,{operation:'PUBLISH',...draft}))
    const revision=await db.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
    await transaction(db,tx=>previewEnrollment(tx,other,'crowd-review-'+index,{revisionId:revision.id,title:name,
      targets:{by:'ACCESSION',ids:[crowded.id]},values:{}},now))
    await transaction(db,tx=>activate(tx,other,'crowd-start-'+index,'crowd-review-'+index,now))
  }
  const watering=await db.plantCareEvent.create({data:{collectionId,plantInstanceId:crowded.id,userId:other.userId,
    eventType:'WATERED',performedAt:now}})
  const delivery=await db.domainEvent.create({data:{collectionId,eventType:'care.watered',aggregateType:'PlantCareEvent',
    aggregateId:watering.id,actorUserId:other.userId,occurredAt:now,visibility:'COLLECTION_MEMBER',payloadJson:{},idempotencyKey:'crowd-record'}})
  await reconcileProtocolEvent(worker,delivery)
  await reconcileProtocolEvent(worker,delivery)
  assert.equal(await db.protocolHistory.count({where:{collectionId,kind:'AMBIGUOUS',details:{path:['eventId'],equals:delivery.id}}}),102)
  assert.equal(await db.protocolEvidence.count({where:{collectionId,sourceId:watering.id}}),0)
  console.log('102 competing obligations retained for review once across two deliveries')
}
check().finally(async()=>{await worker.$disconnect();await db.$disconnect()})
