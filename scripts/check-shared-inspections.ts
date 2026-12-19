import { sendCareQueueDigestAlerts } from '../lib/email-alerts'
import { forecast } from '../lib/protocols/forecast'
import { collectPlantTimelineEvents } from '../lib/timeline/plantTimeline'
import { workflowTimeline } from '../lib/protocols/timeline'
import { decide } from '../lib/protocols/engine'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { applyCareQueueMutation, type MutationContext } from '../lib/care-queue-mutations'
import { executeCareOperation } from '../lib/care-queue-operations'
import { getCareQueue } from '../lib/care-queue'
import { inspectionCadence, inspectionInclude } from '../lib/inspections'
import { activate, previewEnrollment } from '../lib/protocols/enrollment'
import { editProtocol, transaction, type Actor } from '../lib/protocols/store'
import { reconcileProtocolEvent } from '../lib/protocols/events'

export async function sharedInspectionFixture(db:PrismaClient,worker:PrismaClient,actor:Actor,plantInstanceId:string) {
  const {collectionId,userId}=actor
  const now=new Date()
  const collection=await db.collection.findUniqueOrThrow({where:{id:collectionId}})
  const user=await db.user.findUniqueOrThrow({where:{id:userId}})
  const membership=await db.collectionMembership.findFirstOrThrow({where:actor})
  const context:MutationContext={user,collection,membership,role:'MANAGER'}
  const profile=await db.inspectionProfile.create({data:{collectionId,name:'Existing profile',health:9,pest:13}})
  await db.plantInstance.update({where:{id:plantInstanceId},data:{inspectionProfileId:profile.id,inspectionAssignedAt:now,
    careCadenceOverrides:{create:{activity:'WATERING',mode:'OVERRIDE',interval:8,unit:'DAY'}}}})
  for(const taskType of ['HEALTH_CHECK','PEST_CHECK']){
    await db.plantCareAdjustment.create({data:{plantInstanceId,collectionId,taskType,nextDueAt:now}})
  }
  const ids:string[]=[]
  for(const label of ['Alpha','Beta','Conflict']){
    const draft=await transaction(db,tx=>editProtocol(tx,actor,'draft-'+label,{operation:'CREATE',name:label,kind:'BOTANICAL',
      draft:{category:'Inspection',description:'Fixture',outcome:'Inspect',stages:[{key:'inspect',title:'Inspect',
        care:[{dimension:'GENERAL_INSPECTION',days:2},{dimension:'WATERING',days:label==='Conflict'?5:3}],
        actions:[{key:'health',kind:'HEALTH_CHECK',title:label==='Conflict'?'Inspect damaged leaves':'Check health'},{key:'pest',kind:'PEST_CHECK',title:'Check pests'}],
        next:'complete'}]}}))
    await transaction(db,tx=>editProtocol(tx,actor,'publish-'+label,{operation:'PUBLISH',...draft}))
    const revision=await db.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
    if(label==='Conflict'){
      const accession=(await db.plantInstance.findUniqueOrThrow({where:{id:plantInstanceId}})).plantId
      const check=(plant:string)=>db.$transaction(async tx=>{
        await tx.$executeRaw`SET TRANSACTION READ ONLY`
        return forecast(tx,actor,draft.id,plant,revision.definition,{},now)
      })
      assert.deepEqual((await check(accession)).warnings,['Inspect · conflicting watering'])
      assert.deepEqual((await check('')).warnings,[])
      await assert.rejects(check('unknown-accession'))
      console.log('Read-only forecast detected conflicting watering and accepted identical inspections')
    }
    await transaction(db,tx=>previewEnrollment(tx,actor,'preview-'+label,{revisionId:revision.id,title:label,
      ...(label==='Alpha'?{assigneeId:userId}:{}),
      targets:{by:'ACCESSION',ids:[plantInstanceId]},values:{}},now))
    const result=await transaction(db,tx=>activate(tx,actor,'activate-'+label,'preview-'+label,now))
    const id=result.enrollments[0].id
    if(label==='Alpha'){
      const enrollment=await db.protocolEnrollment.findUniqueOrThrow({where:{id}})
      const task=await db.protocolObligation.findFirstOrThrow({where:{collectionId,visit:{enrollmentId:id},
        kind:'HEALTH_CHECK',status:'PENDING'}})
      const request={taskId:task.id,enrollmentId:id,version:enrollment.version}
      await assert.rejects(transaction(db,tx=>decide(tx,actor,'generic-advance',
        {...request,command:'ADVANCE'},now)),/factual record or evaluation/)
      await assert.rejects(transaction(db,tx=>decide(tx,actor,'generic-report',
        {...request,command:'REPORT',physicallyCompleted:true,performedAt:now.toISOString()},now)),/corresponding domain record/)
      assert.deepEqual(await db.protocolObligation.findUniqueOrThrow({where:{id:task.id}}),task)
      assert.deepEqual(await db.protocolEnrollment.findUniqueOrThrow({where:{id}}),enrollment)
    }
    if(label==='Conflict'){
      const blocked=await db.protocolEnrollment.findUniqueOrThrow({where:{id}})
      assert.equal(blocked.status,'BLOCKED')
      assert.match(blocked.attention??'',/WATERING/)
      const heldItems=(await getCareQueue(db,{...actor,collectionSlug:collection.slug,internalWorkflows:true,
        workflowSessionVerified:true,persistQuietPlan:false})).filter(i=>i.plantInstanceId===plantInstanceId)
      assert.equal(heldItems.find(i=>i.taskType==='HEALTH_CHECK')?.workflows?.length,2)
      assert.deepEqual(heldItems.filter(i=>i.source==='protocol').map(i=>i.title),[blocked.attention])
      await transaction(db,tx=>decide(tx,actor,'cancel-conflict',{command:'CANCEL',enrollmentId:id,
        version:blocked.version,reason:'Retain the compatible protocols'},new Date()))
      assert.equal((await db.protocolEnrollment.findUniqueOrThrow({where:{id}})).attention,null)
    } else ids.push(id)
  }
  const read=async(activity:string)=>inspectionCadence(activity,await db.plantInstance.findUniqueOrThrow({
    where:{id:plantInstanceId},include:inspectionInclude}),new Date()).cadence?.interval
  assert.equal(await read('WATERING'),3)
  await db.inspectionProfile.update({where:{id:profile.id},data:{health:12,version:{increment:1}}})
  assert.equal(await read('GENERAL_INSPECTION'),2)
  const queue=async()=> (await getCareQueue(db,{...actor,collectionSlug:collection.slug,internalWorkflows:true,workflowSessionVerified:true,
    persistQuietPlan:false})).filter(i=>i.plantInstanceId===plantInstanceId)
  const items=await queue()
  const digest=(await getCareQueue(worker,{...actor,collectionSlug:collection.slug,internalWorkflows:true,
    digestOnly:true,persistQuietPlan:false})).filter(i=>i.plantInstanceId===plantInstanceId)
  assert.equal(digest.filter(i=>i.source==='protocol').length,0)
  assert.equal(items.filter(i=>i.source==='protocol').length,0)
  for(const kind of ['HEALTH_CHECK','PEST_CHECK']){
    const matches=items.filter(i=>i.taskType===kind)
    assert.equal(matches.length,1)
    assert.equal(matches[0].workflows?.length,2)
    const notifications=digest.filter(i=>i.taskType===kind)
    assert.equal(notifications.length,1)
    assert.equal(notifications[0].key,matches[0].key)
    assert.deepEqual(notifications[0].workflows,matches[0].workflows)
  }
  console.log('Restricted digest merged assigned and unassigned inspections with routine care once per dimension')
  // Model a morning digest with afternoon milestones. The interactive
  // queue must still respect the precise release time for physical work.
  const timezone=now.getUTCHours()>=20?'Pacific/Honolulu':'UTC'
  const afternoon=new Date(+now+3600000)
  const milestones={collectionId,visit:{enrollmentId:{in:ids}},status:'PENDING'}
  const moved=await db.protocolObligation.updateMany({where:milestones,data:{dueAt:afternoon,eligibleAt:afternoon}})
  assert.equal(moved.count,4)
  const morning=(await getCareQueue(worker,{...actor,timezone,now,
    collectionSlug:collection.slug,internalWorkflows:true,digestOnly:true,persistQuietPlan:false}))
    .filter(i=>i.plantInstanceId===plantInstanceId)
  for(const kind of ['HEALTH_CHECK','PEST_CHECK']){
    assert.equal(morning.filter(i=>i.taskType===kind).length,1)
    assert.equal(morning.find(i=>i.taskType===kind)?.workflows?.length,2)
  }
  assert.equal(morning.filter(i=>i.source==='protocol').length,0)
  assert.equal((await queue()).filter(i=>i.source==='protocol').length,4)
  await db.protocolObligation.updateMany({where:milestones,data:{dueAt:now,eligibleAt:now}})
  console.log('Morning digest combined compatible afternoon checks without granting early execution')
  // Coordination never transfers the previous assignee’s notification consent
  // or resets another member’s daily reservation. All delivery is in memory.
  const recipient=await db.user.create({data:{email:'digest-member@example.invalid',emailVerifiedAt:now,passwordHash:'disabled'}})
  const recipientId=recipient.id
  const member=await db.collectionMembership.create({data:{collectionId,userId:recipientId,role:'GARDENER',status:'ACTIVE'}})
  const preference=await db.emailPreference.create({data:{userId:recipientId,timezone:'UTC',careQueueDigestSendTime:'00:00',
    careQueueDigestEmailEnabled:false,careQueueDigestPushEnabled:false}})
  const originalPreference=await db.emailPreference.findUniqueOrThrow({where:{userId}})
  const recipients:string[]=[]
  const send=(when:Date)=>sendCareQueueDigestAlerts(worker,when,{
    email:async (to,body)=>{
      recipients.push(to.id)
      assert.deepEqual(body.collections.map(c=>c.id),[collectionId])
      assert(!JSON.stringify(body).includes('@example.invalid'))
      return {mode:'log',messageId:'fixture'}
    },
    push:async ()=>{throw Error('Unexpected push')},
  })
  const assign=async(assigneeId:string,key:string)=>{
    const current=await db.protocolEnrollment.findUniqueOrThrow({where:{id:ids[0]}})
    const request={command:'ASSIGN',enrollmentId:current.id,version:current.version,assigneeId}
    for(let i=0;i<2;i++) await transaction(db,tx=>decide(tx,actor,key,request,now))
  }
  await assign(recipientId,'assign-new-gardener')
  assert.deepEqual(await db.emailPreference.findUniqueOrThrow({where:{userId:recipientId}}),preference)
  assert.equal((await send(now)).failed,0)
  assert.deepEqual(recipients,[])
  await db.emailPreference.update({where:{userId:recipientId},data:{careQueueDigestEmailEnabled:true}})
  assert.equal((await send(now)).failed,0)
  assert.deepEqual(recipients,[recipientId])
  await assign(userId,'assign-back-to-manager')
  assert.equal((await send(now)).failed,0)
  assert.deepEqual(recipients,[recipientId])
  assert.deepEqual(await db.emailPreference.findUniqueOrThrow({where:{userId}}),originalPreference)
  assert.equal(await db.protocolHistory.count({where:{enrollmentId:ids[0],kind:'ASSIGN'}}),2)
  assert.equal((await db.collectionMembership.findUniqueOrThrow({where:{id:member.id}})).role,'GARDENER')
  const tomorrow=new Date(+now+86400000)
  assert.equal((await send(tomorrow)).failed,0)
  assert.deepEqual(recipients,[recipientId,recipientId])
  await db.collectionMembership.update({where:{id:member.id},data:{status:'PENDING'}})
  assert.equal((await send(new Date(+tomorrow+86400000))).failed,0)
  assert.deepEqual(recipients,[recipientId,recipientId])
  console.log('Reassignment preserved consent, daily claims and individual roles. Loss of active membership stopped delivery.')
  const defer=new FormData()
  defer.set('plantInstanceId',plantInstanceId)
  defer.set('taskType','HEALTH_CHECK')
  defer.set('days','2')
  await executeCareOperation(db,{...actor,action:'snooze',fd:defer},tx=>applyCareQueueMutation(tx,context,'snooze',defer))
  const deferred=await queue()
  assert(deferred.some(i=>i.taskType==='HEALTH_CHECK'&&i.dueAt>now))
  const due=deferred.filter(i=>i.source==='protocol')
  assert.equal(due.length,1)
  assert.equal(due[0].workflows?.length,1)
  assert.equal(await db.protocolEvidence.count({where:{obligation:{visit:{enrollmentId:{in:ids}}}}}),0)
  const fd=new FormData()
  fd.set('plantInstanceId',plantInstanceId)
  fd.set('collectionSlug',collection.slug)
  fd.set('taskType','INSPECTION')
  fd.set('quickCare','on')
  const run=(operationId=randomUUID())=>executeCareOperation(db,{...actor,action:'complete',fd,
    identity:{operationId,issuedAt:Date.now()}},tx=>applyCareQueueMutation(tx,context,'complete',fd))
  await assert.rejects(run(),/Select the checks/)
  fd.append('completedCheck','HEALTH_CHECK')
  fd.append('completedCheck','PEST_CHECK')
  const request=randomUUID()
  const pair=await Promise.all([run(request),run(request)])
  assert.deepEqual(pair,[{events:2,skipped:0},{events:2,skipped:0}])
  assert.deepEqual(await run(),{events:0,skipped:2})
  const facts=await db.plantCareEvent.findMany({where:{collectionId,plantInstanceId},orderBy:{eventType:'asc'}})
  assert.deepEqual(facts.map(f=>f.eventType),['HEALTH_CHECK','PEST_CHECK'])
  assert.equal(+facts[0].performedAt,+facts[1].performedAt)
  for(const fact of facts){
    const event=await db.domainEvent.findFirstOrThrow({where:{collectionId,aggregateId:fact.id}})
    await Promise.all([reconcileProtocolEvent(worker,event),reconcileProtocolEvent(worker,event)])
    assert.equal(await db.protocolEvidence.count({where:{sourceType:'PlantCareEvent',sourceId:fact.id}}),2)
  }
  assert.equal(await db.protocolEnrollment.count({where:{id:{in:ids},status:'COMPLETED'}}),2)
  const originals=await collectPlantTimelineEvents(db,{collectionId,collectionSlug:collection.slug,plantInstanceId})
  const linked=await workflowTimeline(db,collectionId,plantInstanceId,'/workflows',originals)
  assert.equal(linked.filter(e=>e.sourceModel==='PlantCareEvent').length,2)
  assert(linked.filter(e=>e.sourceModel==='PlantCareEvent').every(e=>e.workflowLinks?.length===2))
  assert.equal(linked.filter(e=>e.title==='Workflow completed').length,2)
  assert(linked.some(e=>e.title==='Workflow stage entered'&&e.summary.includes('revision 1')))
  assert.deepEqual(await workflowTimeline(db,'outside',plantInstanceId,'/workflows',[]),[])
  assert(!(await workflowTimeline(db,collectionId,plantInstanceId,'/workflows',[])).some(e=>e.workflowLinks))
  console.log('Two visible care facts linked to four workflow outcomes without duplicate timeline records')
  assert.equal(await read('GENERAL_INSPECTION'),12)
  assert.equal(await read('WATERING'),8)
  const deferredPlant=await db.plantInstance.create({data:{collectionId,plantId:'DEFER',instanceType:'PLANT',
    plantDefinitionId:(await db.plantInstance.findUniqueOrThrow({where:{id:plantInstanceId}})).plantDefinitionId,
    inspectionProfileId:profile.id,inspectionAssignedAt:now}})
  const alpha=await db.protocolEnrollment.findUniqueOrThrow({where:{id:ids[0]}})
  await transaction(db,tx=>previewEnrollment(tx,actor,'defer-preview',{revisionId:alpha.revisionId,title:'Manual deferral',
    targets:{by:'ACCESSION',ids:[deferredPlant.id]},values:{}},now))
  await transaction(db,tx=>activate(tx,actor,'defer-enroll','defer-preview',now))
  await db.plantCareAdjustment.create({data:{collectionId,plantInstanceId:deferredPlant.id,taskType:'HEALTH_CHECK',nextDueAt:now}})
  console.log('Quick Care recorded one health and one pest event, satisfied four obligations and restored current defaults')
}
