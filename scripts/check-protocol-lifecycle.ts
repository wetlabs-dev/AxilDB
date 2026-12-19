import { reviewMigration, migrate } from '../lib/protocols/migrate'
import { inspectProtocol } from '../lib/integrations/protocols'
import { dashboard } from '../lib/protocols/dashboard'
import { workflowInsights, changedSubstrateHold } from '../lib/protocols/insights'
import { getCareQueue } from '../lib/care-queue'
import { recordInspection } from '../lib/protocols/inspection-record'
import { workflowTimeline } from '../lib/protocols/timeline'
import { forecast } from '../lib/protocols/forecast'
import { inspectionCadence, inspectionInclude } from '../lib/inspections'
import { reviewCorrection, resolveCorrection } from '../lib/protocols/corrections'
import { PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { applyCareQueueMutation } from '../lib/care-queue-mutations'
import { addCalendarDays, dateInputValue } from '../lib/time'
import { transaction, editProtocol, type Actor } from '../lib/protocols/store'
import { activate, previewEnrollment } from '../lib/protocols/enrollment'
import { decide,resumePreview } from '../lib/protocols/engine'
import { reconcileProtocolEvent,resolveEvidence } from '../lib/protocols/events'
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
  const profile=await db.inspectionProfile.create({data:{collectionId,name:'Culture review',health:6,pest:8}})
  await db.plantDefinition.update({where:{id:plantDefinitionId},data:{inspectionProfileId:profile.id}})
  const reviewed=await transaction(db,tx=>previewEnrollment(tx,actor,'profile-before',selection,day(0)))
  assert.equal(reviewed.members[0].routine.definitionProfile?.version,profile.version)
  await db.inspectionProfile.update({where:{id:profile.id},data:{version:{increment:1}}})
  await assert.rejects(transaction(db,tx=>activate(tx,actor,'stale-profile','profile-before',day(0))),/changed/)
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
  async function verifyCare(n:number,watering:number,inspection:number,temporary=true){
    const plant=await db.plantInstance.findUniqueOrThrow({where:{id:plantInstanceId},include:inspectionInclude})
    for(const [activity,interval] of [['WATERING',watering],['GENERAL_INSPECTION',inspection]] as const){
      const result=inspectionCadence(activity,plant,day(n))
      assert.equal(result.source==='Workflow',temporary,activity+' source at day '+n)
      assert.equal(result.cadence?.interval,interval,activity+' interval at day '+n)
      assert.equal(result.cadence?.unit,'DAY')
    }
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
  await verifyCare(1,2,7)
  // Exercise both preview directions without changing the longitudinal fixture.
  await assert.rejects(transaction(db,async tx=>{
    const draft=await editProtocol(tx,actor,'profile-create',{operation:'CREATE',kind:'BOTANICAL',name:'Inspection profile test',
      draft:{category:'Inspection',description:'Check competing profile',outcome:'Review',
        parameters:[{key:'monitoring',label:'Inspection profile',type:'PROFILE'}],
        stages:[{key:'monitor',title:'Monitor',manual:true,next:'complete',care:[{dimension:'PROFILE',reference:'monitoring'}]}]}})
    await editProtocol(tx,actor,'profile-publish',{operation:'PUBLISH',...draft})
    const revision=await tx.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
    const plan={...selection,revisionId:revision.id,values:{monitoring:profile.id}}
    const review=await previewEnrollment(tx,actor,'profile-review',plan,day(1))
    assert.deepEqual(review.members[0].overlaps.map(c=>c.dimension),['GENERAL_INSPECTION'])
    const blocked=await activate(tx,actor,'profile-start','profile-review',day(1))
    assert.equal(blocked.enrollments[0].status,'BLOCKED')
    const active=await tx.protocolEnrollment.findUniqueOrThrow({where:{id}})
    await decide(tx,actor,'culture-end',{command:'CANCEL',enrollmentId:id,version:active.version,reason:'Resolve conflict'},day(1))
    const other=await tx.protocolEnrollment.findUniqueOrThrow({where:{id:blocked.enrollments[0].id}})
    await decide(tx,actor,'profile-retry',{command:'RETRY',enrollmentId:other.id,version:other.version,reason:'Reviewed'},day(1))
    const reverse=await previewEnrollment(tx,actor,'profile-reverse',selection,day(1))
    assert.deepEqual(reverse.members[0].overlaps.map(c=>c.dimension),['PROFILE'])
    throw Error('Both inspection overlaps verified')
  }),/Both inspection overlaps verified/)
  console.log('Inspection interval and profile previews agreed with blocking and explicit resolution')
  await db.plantDefinitionCareCadence.create({data:{plantDefinitionId,activity:'WATERING',interval:10,unit:'DAY'}})
  await db.inspectionProfile.update({where:{id:profile.id},data:{health:9,version:{increment:1}}})
  await tick(28,'initial')
  await verifyCare(28,2,7)
  await tick(29,'roots')
  await verifyCare(29,4,14)
  await tick(57,'partial')
  await verifyCare(57,4,14)
  await record('VENT',61)
  await tick(88,'partial')
  await verifyCare(88,4,14)
  await tick(89,'full')
  await verifyCare(89,4,14)
  await record('UNCOVER',89)
  await tick(117,'ready')
  await verifyCare(117,4,14)
  const original=(await read()).visits[0].obligations.find(t=>t.kind==='EVALUATE')!
  await record('EVALUATE',117,'No')
  await tick(123,'recheck')
  await verifyCare(123,4,14)
  await tick(124,'ready')
  const repeated=await read()
  const current=repeated.visits[0].obligations.find(t=>t.kind==='EVALUATE')!
  const attempt=(taskId:string,n:number)=>transaction(db,tx=>decide(tx,actor,randomUUID(),{
    enrollmentId:id,version:repeated.version,command:'EVALUATE',answer:'Yes',taskId,observedAt:day(n).toISOString()
  },day(124)))
  await assert.rejects(attempt(original.id,124),{code:'P2025'})
  await assert.rejects(attempt(current.id,123))
  await assert.rejects(attempt(current.id,125))
  assert.equal((await read()).version,repeated.version)
  assert.equal(await db.protocolEvidence.count({where:{obligationId:current.id}}),0)
  await record('EVALUATE',124,'Uncertain')
  await tick(131,'ready')
  await verifyCare(131,4,14)
  await record('EVALUATE',131,'Yes')
  const reviews=await db.protocolEvidence.findMany({where:{collectionId,sourceType:'EVALUATE',obligation:{visit:{enrollmentId:id}}},
    orderBy:{occurredAt:'asc'},include:{obligation:{select:{visitId:true}}}})
  assert.deepEqual(reviews.map(r=>(r.snapshot as {answer:string}).answer),['No','Uncertain','Yes'])
  assert.equal(new Set(reviews.map(r=>r.obligation.visitId)).size,3)
  console.log('Reused, backdated and future evaluations rejected. Three separate visits retained all answers.')
  const blocked=await read()
  assert.equal(blocked.status,'BLOCKED')
  assert.equal(await db.plantCareEvent.count({where:{plantInstanceId}}),1)
  const culture=await db.protocolRevision.findUniqueOrThrow({where:{id:revisionId}})
  const predict=(accession:string)=>db.$transaction(async tx=>{
    await tx.$executeRaw`SET TRANSACTION READ ONLY`
    return forecast(tx,actor,culture.protocolId,accession,culture.definition,{},day(132))
  })
  assert((await predict('')).warnings.some(w=>w.includes('Select an accession')))
  const missing=await predict('CULTURE')
  assert(missing.warnings.some(w=>w.includes('primary substrate')))
  assert(missing.warnings.some(w=>w.includes('already enrolled')))
  const recipe=await db.substrateRecipe.create({data:{collectionId,name:'Fixture',slug:'fixture'}})
  const version=await db.substrateRecipeVersion.create({data:{collectionId,substrateRecipeId:recipe.id,versionNumber:1,status:'ACTIVE'}})
  await db.substrateRecipe.update({where:{id:recipe.id},data:{activeVersionId:version.id}})
  await db.plantDefinitionSubstrateRecommendation.create({data:{collectionId,plantDefinitionId,substrateRecipeVersionId:version.id}})
  const other=await db.substrateRecipe.create({data:{collectionId,name:'Alternate',slug:'culture-alternate'}})
  const alternate=await db.substrateRecipeVersion.create({data:{collectionId,substrateRecipeId:other.id,versionNumber:1,status:'ACTIVE'}})
  await db.substrateRecipe.update({where:{id:other.id},data:{activeVersionId:alternate.id}})
  const second=await db.plantInstance.create({data:{collectionId,plantDefinitionId,plantId:'CULTURE-DRIFT',instanceType:'ACQUIRED'}})
  const additional={...selection,targets:{by:'ACCESSION',ids:[second.id]}}
  const first=await transaction(db,tx=>previewEnrollment(tx,actor,'before-tie',additional,day(132)))
  assert.equal(first.members[0].routine.recommended?.id,version.id)
  assert((await predict(second.plantId)).resolved.includes('Recommended substrate · Fixture v1'))
  const tie=await db.plantDefinitionSubstrateRecommendation.create({data:{collectionId,plantDefinitionId,substrateRecipeVersionId:alternate.id}})
  await assert.rejects(transaction(db,tx=>activate(tx,actor,'after-tie','before-tie',day(132))),/changed/)
  const uncertain=await predict(second.plantId)
  assert(uncertain.warnings.some(w=>w.includes('primary substrate')))
  assert(!uncertain.resolved.some(r=>r.startsWith('Recommended substrate')))
  console.log('Read-only simulation distinguished absent, selected and tied substrate versions')
  const tied=await transaction(db,tx=>previewEnrollment(tx,actor,'while-tied',additional,day(132)))
  assert.equal(tied.members[0].routine.recommended,null)
  assert.equal(tied.members[0].routine.recommendationAmbiguous,true)
  await transaction(db,tx=>decide(tx,actor,randomUUID(),{enrollmentId:id,version:blocked.version,
    command:'RETRY',reason:'Verify equal ranks'},day(132)))
  const ambiguous=await read()
  assert.equal(ambiguous.status,'BLOCKED')
  assert.equal((ambiguous.visits[0].context as {substrate?:string}).substrate,undefined)
  await db.plantDefinitionSubstrateRecommendation.update({where:{id:tie.id},data:{rank:2}})
  await transaction(db,tx=>decide(tx,actor,randomUUID(),{enrollmentId:id,version:ambiguous.version,
    command:'RETRY',reason:'Recommendation configured'},day(132)))
  assert.equal(((await read()).visits[0].context as {substrate:string}).substrate,version.id)
  await verifyCare(132,4,14)
  const pauseForReview=await transaction(db,tx=>decide(tx,actor,'repot-pause',{command:'PAUSE',enrollmentId:id,
    version:ambiguous.version+1,reason:'Check recommendation'},day(132)))
  const reviewRepot=()=>transaction(db,tx=>resumePreview(tx,collectionId,id,day(132)))
  const resumeRepot=(preview:string)=>transaction(db,tx=>decide(tx,actor,'repot-resume',{command:'RESUME',
    enrollmentId:id,version:pauseForReview.version,preview},day(132)))
  const clear=await reviewRepot()
  assert.equal(clear.hold,null)
  const currentRank=(rank:number)=>db.plantDefinitionSubstrateRecommendation.update({where:{id:tie.id},data:{rank}})
  await currentRank(0)
  const changed=await reviewRepot()
  assert.equal(changed.hold,changedSubstrateHold)
  assert.equal(changed.repot?.substrate,alternate.id)
  await assert.rejects(resumeRepot(clear.digest),/Review the resume preview/)
  assert.equal((await read()).status,'PAUSED')
  const control=(command:'RESUME'|'RETRY',version:number)=>transaction(db,tx=>inspectProtocol(tx,actor,{
    collectionId,idempotencyKey:randomUUID(),protocolControl:command==='RESUME'?{command,enrollmentId:id,version}:
      {command,enrollmentId:id,version,reason:'Review the new recommendation'}}))
  assert((await control('RESUME',pauseForReview.version)).summary.some(s=>s.includes(changedSubstrateHold)))
  const baseline=(await workflowInsights(db,collectionId,day(132))).substrate
  await resumeRepot(changed.digest)
  const repotHold=await read()
  assert.equal(repotHold.status,'BLOCKED')
  assert.equal(repotHold.attention,changedSubstrateHold)
  assert.equal(repotHold.visits[0].contributions.length,0)
  assert.equal((repotHold.visits[0].context as {substrate:string}).substrate,version.id)
  assert.equal((await workflowInsights(db,collectionId,day(132))).substrate,baseline+1)
  assert((await dashboard(db,collectionId,userId,{attention:'substrate'},'UTC',day(132))).rows.some(r=>r.id===id))
  const stale=await control('RETRY',repotHold.version)
  await currentRank(2)
  const refreshed=await control('RETRY',repotHold.version)
  assert.notDeepEqual(stale.state,refreshed.state)
  assert(refreshed.summary.some(s=>s.includes(version.id)))
  await transaction(db,tx=>decide(tx,actor,'repot-retry',{command:'RETRY',enrollmentId:id,
    version:repotHold.version,reason:'Restored the approved version'},day(132)))
  assert.equal((await workflowInsights(db,collectionId,day(132))).substrate,baseline)
  assert.equal(await db.plantCareEvent.count({where:{plantInstanceId,eventType:'REPOTTED'}}),0)
  await verifyCare(132,4,14)
  console.log('Changed recommendation invalidated resume and retry review, preserved the pinned version and surfaced a substrate hold')
  await care('REPOT',133,version.id)
  await verifyCare(133,10,9,false)
  const repotted=await db.plantCareEvent.findFirstOrThrow({where:{plantInstanceId,eventType:'REPOTTED'}})
  assert.equal(repotted.substrateRecipeVersionId,version.id)
  console.log('Profile revision drift rejected, tied recommendations blocked and actual substrate version preserved')
  assert.equal((await read()).status,'COMPLETED')
  assert.equal(await db.protocolContribution.count({where:{visit:{enrollmentId:id},endsAt:null}}),0)
  assert.equal(await db.plantCareEvent.count({where:{plantInstanceId}}),2)
  console.log('Tissue culture through day 133, late ventilation, negative and uncertain reviews, blocked and resolved repotting passed')

  for(const anchor of ['COMPLETION','SCHEDULE']){
    const key='repeat-'+anchor
    const draft=await transaction(db,tx=>editProtocol(tx,actor,key+'-create',{operation:'CREATE',kind:'BOTANICAL',name:'ZZ '+key,
      draft:{description:'Timing test',category:'Review',outcome:'Two observations',stages:[{key:'observe',title:'Observe',next:'complete',
        care:[{dimension:'GUIDANCE',text:'Check humidity'},{dimension:'WATERING',days:3,start:'AFTER_ACTIONS'}],
        actions:[{kind:'OBSERVE',title:'Observe',key:'inspect',initial:{unit:'DAY',amount:1},
          repeat:{interval:{unit:'DAY',amount:2},count:2,anchor,missed:anchor==='COMPLETION'?'REVIEW':'OUTSTANDING'}}]}]}}))
    await transaction(db,tx=>editProtocol(tx,actor,key+'-publish',{operation:'PUBLISH',...draft}))
    const revision=await db.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
    await transaction(db,tx=>previewEnrollment(tx,actor,key+'-preview',{...selection,revisionId:revision.id},day(140)))
    const result=await transaction(db,tx=>activate(tx,actor,key+'-activate',key+'-preview',day(140)))
    const enrollmentId=result.enrollments[0].id
    const load=()=>db.protocolEnrollment.findUniqueOrThrow({where:{id:enrollmentId}})
    const pending=()=>db.protocolObligation.findFirstOrThrow({where:{visit:{enrollmentId},status:'PENDING'}})
    assert.equal(+(await pending()).dueAt,+day(141))
    if(anchor==='COMPLETION'){
      const current=await load()
      const paused=await transaction(db,tx=>decide(tx,actor,key+'-pause',{command:'PAUSE',enrollmentId,
        version:current.version,reason:'Review timing'},day(140)))
      const settings=()=>db.protocolContribution.count({where:{visit:{enrollmentId},endsAt:null}})
      assert.equal(await settings(),0)
      const preview=(n:number)=>transaction(db,tx=>resumePreview(tx,collectionId,enrollmentId,day(n)))
      const prior=await preview(142)
      assert(prior.pending[0].overdue&&!prior.hold)
      assert.deepEqual(prior.care.map(c=>[c.description,c.deferred]),[['Check humidity',false],['3 days',true]])
      const resume=(digest:string)=>transaction(db,tx=>decide(tx,actor,key+'-resume',{
        command:'RESUME',enrollmentId,version:paused.version,preview:digest},day(143)))
      await tickProtocols(worker,day(143))
      await assert.rejects(resume(prior.digest),/Review the resume preview/)
      assert.equal((await load()).status,'PAUSED')
      assert.equal(await db.protocolHistory.count({where:{enrollmentId,kind:'RESUME'}}),0)
      const fresh=await preview(143)
      assert(fresh.pending[0].review&&fresh.hold)
      assert.deepEqual(await resume(fresh.digest),await resume(fresh.digest))
      assert.equal(await settings(),0)
      assert.equal(+(await pending()).dueAt,+day(141))
      assert.equal(await db.protocolHistory.count({where:{enrollmentId,kind:'RESUME'}}),1)
    }
    await tickProtocols(worker,day(143))
    await tickProtocols(worker,day(143))
    assert.equal(await db.protocolHistory.count({where:{enrollmentId,kind:'MISSED_WINDOW'}}),1)
    assert.equal(await db.protocolEvidence.count({where:{obligation:{visit:{enrollmentId}}}}),0)
    if(anchor==='COMPLETION'){
      const held=await load()
      assert.equal(held.status,'BLOCKED')
      await transaction(db,tx=>decide(tx,actor,key+'-retry',{enrollmentId,version:held.version,command:'RETRY',reason:'Reviewed'},day(143)))
    }
    const active=await load()
    assert.equal(active.status,'ACTIVE')
    const taskId=(await pending()).id
    const observed={command:'REPORT',enrollmentId,version:active.version,taskId,physicallyCompleted:true,performedAt:day(143).toISOString()}
    for(let i=0;i<2;i++) await transaction(db,tx=>decide(tx,actor,key+'-observe',observed,day(143)))
    const second=await pending()
    assert.equal(second.occurrence,2)
    assert.equal(+second.dueAt,anchor==='COMPLETION'?+day(145):+day(143)+1)
    const updated=await load()
    await assert.rejects(transaction(db,tx=>decide(tx,actor,key+'-same-time',
      {...observed,version:updated.version,taskId:second.id},day(143))),/not eligible/)
    assert.equal(await db.protocolEvidence.count({where:{obligation:{visit:{enrollmentId}}}}),1)
    const late=()=>transaction(db,tx=>decide(tx,actor,key+'-before-clock',
      {...observed,version:updated.version,taskId:second.id,performedAt:day(147).toISOString()},day(147)))
    if(anchor==='COMPLETION'){
      await assert.rejects(late(),/manager must review/)
      assert.equal((await pending()).id,second.id)
      await tickProtocols(worker,day(147))
      assert.equal((await load()).status,'BLOCKED')
    }else{
      await late()
      await late()
      assert.equal((await load()).status,'COMPLETED')
      assert.equal(await db.protocolHistory.count({where:{enrollmentId,kind:'MISSED_WINDOW'}}),2)
      const plant=await db.plantInstance.create({data:{collectionId,plantDefinitionId,plantId:'SCHEDULE-LATE',instanceType:'ACQUIRED'}})
      await transaction(db,tx=>previewEnrollment(tx,actor,'fixed-preview',{...selection,revisionId:revision.id,
        targets:{by:'ACCESSION',ids:[plant.id]}},day(140)))
      const fixed=await transaction(db,tx=>activate(tx,actor,'fixed-start','fixed-preview',day(140)))
      const entry=await db.protocolEnrollment.findUniqueOrThrow({where:{id:fixed.enrollments[0].id}})
      const task=await db.protocolObligation.findFirstOrThrow({where:{visit:{enrollmentId:entry.id},status:'PENDING'}})
      await transaction(db,tx=>decide(tx,actor,'fixed-first',{...observed,enrollmentId:entry.id,version:entry.version,
        taskId:task.id,performedAt:day(144).toISOString()},day(144)))
      continue
    }
    const cancel={command:'CANCEL',enrollmentId,version:(await load()).version,reason:'Fixture complete'}
    await transaction(db,tx=>decide(tx,actor,key+'-cancel',cancel,day(147)))
    assert.equal((await db.protocolObligation.findUniqueOrThrow({where:{id:second.id}})).status,'CANCELLED')
  }
  console.log('Missed windows, manager review, retry, distinct recurrence anchors, report replay and cancellation passed')

  const lateDraft=await transaction(db,tx=>editProtocol(tx,actor,'held-create',{operation:'CREATE',kind:'BOTANICAL',name:'ZZ late watering',
    draft:{description:'Record review',category:'Review',outcome:'Watering',stages:[{key:'water',title:'Water',next:'complete',
      actions:[{key:'watering',kind:'WATER',title:'Water the accession',
        repeat:{count:2,interval:{unit:'DAY',amount:2},anchor:'COMPLETION',missed:'REVIEW'}}]}]}}))
  await transaction(db,tx=>editProtocol(tx,actor,'held-publish',{operation:'PUBLISH',...lateDraft}))
  const lateRevision=await db.protocolRevision.findFirstOrThrow({where:{protocolId:lateDraft.id}})
  await transaction(db,tx=>previewEnrollment(tx,actor,'held-preview',{...selection,revisionId:lateRevision.id},day(150)))
  const held=await transaction(db,tx=>activate(tx,actor,'held-activate','held-preview',day(150)))
  const enrollmentId=held.enrollments[0].id
  const load=()=>db.protocolEnrollment.findUniqueOrThrow({where:{id:enrollmentId}})
  await tickProtocols(worker,day(152))
  const stopped=await load()
  assert.equal(stopped.status,'BLOCKED')
  const fact=await db.plantCareEvent.create({data:{collectionId,plantInstanceId,userId,eventType:'WATERED',performedAt:day(151)}})
  const event=await db.domainEvent.create({data:{collectionId,eventType:'care.watered',aggregateType:'PlantCareEvent',
    aggregateId:fact.id,actorUserId:userId,occurredAt:day(151),visibility:'COLLECTION_MEMBER',payloadJson:{},idempotencyKey:'held-water'}})
  for(let i=0;i<2;i++) await reconcileProtocolEvent(worker,event,day(152))
  assert.deepEqual(await load(),stopped)
  assert.equal(await db.protocolHistory.count({where:{enrollmentId,kind:'AMBIGUOUS'}}),1)
  const task=await db.protocolObligation.findFirstOrThrow({where:{visit:{enrollmentId},status:'PENDING'}})
  const link=(version:number)=>transaction(db,tx=>resolveEvidence(tx,actor,'held-link',{enrollmentId,taskId:task.id,eventId:event.id,version},day(152)))
  await assert.rejects(link(stopped.version),/evidence or obligation/)
  await transaction(db,tx=>decide(tx,actor,'held-retry',{enrollmentId,version:stopped.version,command:'RETRY',reason:'Review record'},day(152)))
  await reconcileProtocolEvent(worker,event,day(152))
  assert.equal(await db.protocolEvidence.count({where:{sourceId:fact.id}}),0)
  const active=await load()
  await assert.rejects(link(stopped.version),/evidence or obligation/)
  await link(active.version)
  await link(active.version)
  await reconcileProtocolEvent(worker,event,day(152))
  assert.equal(await db.protocolEvidence.count({where:{sourceId:fact.id}}),1)
  const following=await db.protocolObligation.findFirstOrThrow({where:{visit:{enrollmentId},status:'PENDING'}})
  assert.equal(+following.dueAt,+day(153))
  await transaction(db,tx=>decide(tx,actor,'held-cancel',{enrollmentId,version:active.version+1,command:'CANCEL',reason:'Fixture complete'},day(152)))
  await transaction(db,tx=>previewEnrollment(tx,actor,'held-browser-preview',{...additional,revisionId:lateRevision.id},day(150)))
  await transaction(db,tx=>activate(tx,actor,'held-browser-activate','held-browser-preview',day(150)))
  // Deliver before the clock tick at the exact review boundary.
  const delayed=await db.plantCareEvent.create({data:{collectionId,plantInstanceId:second.id,userId,eventType:'WATERED',performedAt:day(151)}})
  const delayedEvent=await db.domainEvent.create({data:{collectionId,eventType:'care.watered',aggregateType:'PlantCareEvent',
    aggregateId:delayed.id,actorUserId:userId,occurredAt:day(151),visibility:'COLLECTION_MEMBER',payloadJson:{},idempotencyKey:'held-browser-water'}})
  for(let i=0;i<2;i++) await reconcileProtocolEvent(worker,delayedEvent,day(152))
  const lateVisit=await db.protocolEnrollment.findFirstOrThrow({where:{plantInstanceId:second.id,revisionId:lateRevision.id}})
  assert.equal(lateVisit.status,'BLOCKED')
  assert.equal(await db.protocolEvidence.count({where:{sourceId:delayed.id}}),0)
  for(const kind of ['MISSED_WINDOW','AMBIGUOUS'])
    assert.equal(await db.protocolHistory.count({where:{enrollmentId:lateVisit.id,kind}}),1)
  console.log('Held care event retained for manager selection, linked once and scheduled from the actual care date')

  {
    const draft=await transaction(db,tx=>editProtocol(tx,actor,'exit-create',{operation:'CREATE',kind:'BOTANICAL',name:'ZZ exit work',
      draft:{description:'Review after waiting',category:'Review',outcome:'Opened',stages:[{key:'hold',title:'Wait',
        anchor:'ACTIONS',wait:{unit:'DAY',amount:2},next:'complete',actions:[
          {key:'water',kind:'WATER',title:'Water'},
          {key:'extra',kind:'OBSERVE',title:'Optional observations',required:false,
            repeat:{count:3,interval:{unit:'DAY',amount:1},anchor:'COMPLETION',missed:'OUTSTANDING'}},
          {key:'uncover',kind:'UNCOVER',title:'Remove cover',phase:'EXIT',initial:{unit:'DAY',amount:1}}]}]}}))
    await transaction(db,tx=>editProtocol(tx,actor,'exit-publish',{operation:'PUBLISH',...draft}))
    const rev=await db.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
    const preview=await transaction(db,tx=>previewEnrollment(tx,actor,'exit-preview',{...selection,revisionId:rev.id},day(160)))
    assert.equal(preview.projection.earliestCompletion,day(163).toISOString())
    const activated=await transaction(db,tx=>activate(tx,actor,'exit-start','exit-preview',day(160)))
    const enrollmentId=activated.enrollments[0].id
    const load=()=>db.protocolEnrollment.findUniqueOrThrow({where:{id:enrollmentId}})
    const task=(kind:string)=>db.protocolObligation.findFirst({where:{visit:{enrollmentId},kind}})
    const report=async(kind:string,n:number)=>{
      const version=(await load()).version,taskId=(await task(kind))!.id
      return transaction(db,tx=>decide(tx,actor,randomUUID(),{command:'REPORT',enrollmentId,version,taskId,
        physicallyCompleted:true,performedAt:day(n).toISOString()},day(n)))
    }
    assert.equal(await task('UNCOVER'),null)
    const watering=await db.plantCareEvent.create({data:{collectionId,plantInstanceId,userId,eventType:'WATERED',performedAt:day(161)}})
    const watered=await db.domainEvent.create({data:{collectionId,eventType:'care.watered',aggregateType:'PlantCareEvent',
      aggregateId:watering.id,actorUserId:userId,occurredAt:day(161),visibility:'COLLECTION_MEMBER',payloadJson:{},idempotencyKey:'exit-water'}})
    await reconcileProtocolEvent(worker,watered,day(161))
    await tickProtocols(worker,day(162))
    assert.equal(await task('UNCOVER'),null)
    await tickProtocols(worker,day(164))
    const exit=await task('UNCOVER')
    assert.equal(+exit!.eligibleAt,+day(165))
    await assert.rejects(transaction(db,async tx=>{
      await tx.plantCareEvent.update({where:{id:watering.id},data:{performedAt:day(163)}})
      await reviewCorrection(tx,collectionId,userId,'PlantCareEvent',watering.id,'Corrected date',day(164))
      const disputed=await tx.protocolEnrollment.findUniqueOrThrow({where:{id:enrollmentId}})
      const evidence=await tx.protocolEvidence.findFirstOrThrow({where:{sourceId:watering.id}})
      await resolveCorrection(tx,actor,'exit-unsafe',{enrollmentId,version:disputed.version,decision:'ACCEPT_DATE',
        reason:'Test conflicting correction',evidenceId:evidence.id,performedAt:day(163).toISOString()},day(164))
    }),/conflicts with exit work/)
    await assert.rejects(report('UNCOVER',164),/not eligible/)
    assert.equal((await load()).status,'ACTIVE')
    await report('UNCOVER',165)
    assert.equal((await load()).status,'COMPLETED')
    const optional=await task('OBSERVE')
    assert.equal(optional?.status,'SUPERSEDED')
    assert.equal(await db.protocolEvidence.count({where:{obligationId:optional!.id}}),0)
    assert.equal(await db.protocolHistory.count({where:{enrollmentId,kind:'MISSED_WINDOW'}}),1)
    console.log('Late entry completion and worker delay postponed exit work. Optional observations superseded without evidence.')
  }
  {
    const draft=await transaction(db,tx=>editProtocol(tx,actor,'waive-create',{operation:'CREATE',kind:'BOTANICAL',name:'ZZ waiver review',
      draft:{description:'Check administrative gates',category:'Review',outcome:'Reviewed',stages:[{
        key:'hold',title:'Confirm readiness',anchor:'ACTIONS',wait:{unit:'DAY',amount:2},manual:true,next:'complete',
        actions:[{key:'vent',kind:'VENT',title:'Vent enclosure',waivable:true}]}]}}))
    await transaction(db,tx=>editProtocol(tx,actor,'waive-publish',{operation:'PUBLISH',...draft}))
    const rev=await db.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
    await transaction(db,tx=>previewEnrollment(tx,actor,'waive-preview',{...selection,revisionId:rev.id},day(170)))
    const activated=await transaction(db,tx=>activate(tx,actor,'waive-start','waive-preview',day(170)))
    const enrollmentId=activated.enrollments[0].id
    const load=()=>db.protocolEnrollment.findUniqueOrThrow({where:{id:enrollmentId}})
    const task=(kind:string)=>db.protocolObligation.findFirst({where:{visit:{enrollmentId},kind}})
    const count=()=>db.plantCareEvent.count({where:{collectionId,plantInstanceId}})
    const before=await count()
    const params={enrollmentId,version:(await load()).version,taskId:(await task('VENT'))!.id}
    const waiver={...params,command:'WAIVE',reason:'No enclosure present'}
    const submit=(data:object)=>transaction(db,tx=>decide(tx,actor,'waive-request',data,day(171)))
    await assert.rejects(submit({...params,command:'ADVANCE'}),/factual record/)
    await assert.rejects(submit({...waiver,reason:'  '}))
    await db.collectionMembership.updateMany({where:actor,data:{role:'GARDENER'}})
    await assert.rejects(submit(waiver),/Active membership/)
    await db.collectionMembership.updateMany({where:actor,data:{role:'MANAGER'}})
    assert.deepEqual(await submit(waiver),await submit(waiver))
    assert.equal((await task('VENT'))?.status,'WAIVED')
    const audit=await db.protocolHistory.findMany({where:{enrollmentId,kind:'WAIVER'}})
    assert.equal(audit.length,1)
    assert.equal(audit[0].actorId,userId)
    const records=await db.protocolEvidence.findMany({where:{obligationId:params.taskId}})
    assert.deepEqual(records.map(r=>r.sourceType),['WAIVER'])
    assert.equal((records[0].snapshot as {reason:string}).reason,waiver.reason)
    await tickProtocols(worker,day(172))
    assert.equal(await task('ADVANCE'),null)
    await tickProtocols(worker,day(174))
    assert.equal((await load()).status,'ACTIVE')
    const gate=(await task('ADVANCE'))!
    assert.equal(+gate.eligibleAt,+day(173))
    const manual={enrollmentId,version:(await load()).version,taskId:gate.id}
    await assert.rejects(transaction(db,tx=>decide(tx,actor,'waive-gate',{...waiver,...manual},day(174))),/cannot be waived/)
    const attempts=await Promise.allSettled(['a','b'].map(key=>transaction(db,tx=>
      decide(tx,actor,'manual-gate-'+key,{...manual,command:'ADVANCE'},day(174)))))
    assert.equal(attempts.filter(a=>a.status==='fulfilled').length,1)
    assert.match(attempts.find(a=>a.status==='rejected')!.reason.message,/no longer active|updated enrollment/)
    assert.equal((await load()).status,'COMPLETED')
    assert.equal(await count(),before)
    const milestones=(await workflowTimeline(db,collectionId,plantInstanceId,'/workflows',[]))
      .filter(item=>item.href==='/workflows/accessions/'+enrollmentId&&['protocol.WAIVER','protocol.ADVANCE'].includes(item.type))
    assert.deepEqual(milestones.map(item=>item.title).sort(),['Workflow milestone waived','Workflow transition confirmed'])
    assert(milestones.every(item=>item.summary==='ZZ waiver review · revision 1 · Confirm readiness'))
    console.log('Manager waiver retained its reason, waited two days and required manual advancement without recording care.')
  }
  {
    const draft=await transaction(db,tx=>editProtocol(tx,actor,'review-create',{operation:'CREATE',kind:'BOTANICAL',name:'ZZ recurring evaluation',
      draft:{description:'Manager review interval',category:'Review',outcome:'Ready',stages:[{
        key:'check',title:'Readiness',wait:{unit:'DAY',amount:1},evaluation:{question:'Ready?',reviewEvery:2,
          answers:[{label:'Yes',to:'complete'},{label:'Uncertain',to:'check'}]}}]}}))
    const published=await transaction(db,tx=>editProtocol(tx,actor,'review-publish',{operation:'PUBLISH',...draft}))
    const rev=await db.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
    await transaction(db,tx=>previewEnrollment(tx,actor,'review-preview',{...selection,revisionId:rev.id},day(180)))
    const activated=await transaction(db,tx=>activate(tx,actor,'review-start','review-preview',day(180)))
    const enrollmentId=activated.enrollments[0].id
    const load=()=>db.protocolEnrollment.findUniqueOrThrow({where:{id:enrollmentId}})
    const answer=async(n:number,answer:string)=>{
      const version=(await load()).version
      const task=await db.protocolObligation.findFirstOrThrow({where:{visit:{enrollmentId},kind:'EVALUATE',status:'PENDING'}})
      return transaction(db,tx=>decide(tx,actor,randomUUID(),{command:'EVALUATE',enrollmentId,version,
        taskId:task.id,observedAt:day(n).toISOString(),answer},day(n)))
    }
    for(const n of [181,182,183,184,185]){
      if(n===183){
        const update=await transaction(db,tx=>editProtocol(tx,actor,'review-update',{operation:'SAVE',...published,
          name:'ZZ recurring evaluation',draft:{...rev.definition as object,description:'Same stages after migration'}}))
        await transaction(db,tx=>editProtocol(tx,actor,'review-republish',{operation:'PUBLISH',...update}))
        const next=await db.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id,number:2}})
        const input={enrollmentId,version:(await load()).version,revisionId:next.id}
        const review=await transaction(db,tx=>reviewMigration(tx,actor,input))
        await transaction(db,tx=>migrate(tx,actor,'review-migrate',input,review.hash))
        assert.equal((await load()).revisionId,next.id)
      }
      await tickProtocols(worker,day(n))
      const e=await load()
      if(n===183||n===185){
        assert.equal(e.status,'BLOCKED')
        assert.match(e.attention!,/Manager review required/)
        await assert.rejects(answer(n,'Yes'),/not eligible/)
        const retry=()=>transaction(db,tx=>decide(tx,actor,'eval-retry-'+n,{command:'RETRY',enrollmentId,
          version:e.version,reason:'Continue monitoring'},day(n)))
        await db.collectionMembership.updateMany({where:actor,data:{role:'GARDENER'}})
        await assert.rejects(retry(),/Active membership/)
        await db.collectionMembership.updateMany({where:actor,data:{role:'MANAGER'}})
        await retry()
      }
      assert.equal((await load()).status,'ACTIVE')
      await answer(n,n===185?'Yes':'Uncertain')
    }
    assert.equal((await load()).status,'COMPLETED')
    assert.equal(await db.protocolHistory.count({where:{enrollmentId,kind:'EVALUATION_REVIEW'}}),2)
    assert.equal(await db.protocolEvidence.count({where:{obligation:{visit:{enrollmentId}},sourceType:'EVALUATE'}}),5)
    console.log('Review required after answers two and four. Only the fifth explicit answer completed the workflow.')
    const fixture=await db.plantInstance.create({data:{collectionId,plantDefinitionId,plantId:'MEASURE-TEST',instanceType:'ACQUIRED'}})
    const latestRevision=(await load()).revisionId
    await transaction(db,tx=>previewEnrollment(tx,actor,'measure-preview',{...selection,revisionId:latestRevision,
      targets:{by:'ACCESSION',ids:[fixture.id]}},day(190)))
    await transaction(db,tx=>activate(tx,actor,'measure-start','measure-preview',day(190)))
    await tickProtocols(worker,day(191))
    const issue=await db.plantIssue.create({data:{plantInstanceId:fixture.id,title:'Root condition',category:'Other'}})
    for(const n of [189,191]){
      await db.issueObservation.create({data:{issueId:issue.id,userId,observedAt:day(n),status:'Open',severity:'Minor',
        certainty:'Suspected',trend:'Stable',eventIds:[]}})
    }
  }
}

export async function inspectionChecks(db:PrismaClient,worker:PrismaClient,actor:Actor){
  const {collectionId,userId}=actor
  const collection=await db.collection.findUniqueOrThrow({where:{id:collectionId}})
  const user=await db.user.findUniqueOrThrow({where:{id:userId}})
  const membership=await db.collectionMembership.findFirstOrThrow({where:actor})
  const {id:plantDefinitionId}=await db.plantDefinition.create({data:{collectionId,genus:'Checks'}})
  const {id:plantInstanceId}=await db.plantInstance.create({data:{collectionId,plantDefinitionId,plantId:'CHECKS',instanceType:'ACQUIRED'}})
  const now=new Date('2025-06-10T16:00:00Z')
  const inspectedAt=new Date(+now+60000)
  const draft=await transaction(db,tx=>editProtocol(tx,actor,'checks-create',{operation:'CREATE',
    name:'Inspect growth',kind:'BOTANICAL',draft:{category:'Test',description:'Inspection',outcome:'Checked',
      stages:[{key:'inspect',title:'Inspect',actions:[
        {key:'bloom',title:'Check bloom',kind:'BLOOM_CHECK'},
        {key:'propagation',title:'Check propagation',kind:'PROPAGATION_CHECK'}],next:'complete'}]}}))
  await transaction(db,tx=>editProtocol(tx,actor,'checks-publish',{operation:'PUBLISH',...draft}))
  const revision=await db.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
  await transaction(db,tx=>previewEnrollment(tx,actor,'checks-preview',{revisionId:revision.id,title:'Growth checks',
    targets:{by:'ACCESSION',ids:[plantInstanceId]},values:{}},now))
  const {campaignId}=await transaction(db,tx=>activate(tx,actor,'checks-start','checks-preview',now))
  const read=()=>db.protocolEnrollment.findFirstOrThrow({where:{collectionId,campaignId}})
  const bloom=await db.bloomEvent.create({data:{collectionId,plantInstanceId,bloomStartDate:new Date(+now-4*86400000)}})
  const queue=async()=> (await getCareQueue(db,{collectionId,collectionSlug:collection.slug,userId,now:inspectedAt,
    internalWorkflows:true,workflowSessionVerified:true,persistQuietPlan:false,timezone:'UTC'})).filter(x=>x.plantInstanceId===plantInstanceId)
  const only=await queue()
  assert.equal(only.find(x=>x.bloomEventId===bloom.id)?.workflows?.length,1)
  const second=await db.bloomEvent.create({data:{collectionId,plantInstanceId,bloomStartDate:new Date(+now-2*86400000)}})
  const multiple=await queue()
  assert(!multiple.some(x=>x.bloomEventId&&x.workflows?.length))
  assert(multiple.some(x=>x.source==='protocol'&&x.title==='Check bloom'))
  await db.bloomEvent.update({where:{id:second.id},data:{bloomEndDate:now}})
  for(const [kind,eventType] of [['BLOOM_CHECK','care.bloom_checked'],['PROPAGATION_CHECK','care.propagation_checked']]){
    const e=await read()
    const task=await db.protocolObligation.findFirstOrThrow({where:{collectionId,visit:{enrollmentId:e.id},kind,status:'PENDING'}})
    const report=(changes:object={},key='inspection-'+kind)=>transaction(db,tx=>recordInspection(tx,
      {collection,user,membership,role:'MANAGER'},key,{enrollmentId:e.id,version:e.version,kind,taskId:task.id,
        confirmed:true,...changes},inspectedAt))
    // An earlier inspection on the same day cannot satisfy this occurrence.
    const before=new Date(+task.eligibleAt-60000)
    const previous=await db.plantCareEvent.create({data:{collectionId,plantInstanceId,userId,eventType:kind,performedAt:before}})
    const priorEvent=await db.domainEvent.create({data:{collectionId,eventType,aggregateType:'PlantCareEvent',
      aggregateId:previous.id,actorUserId:userId,occurredAt:before,visibility:'COLLECTION_MEMBER',
      payloadJson:{},idempotencyKey:'care:'+previous.id+':created'}})
    await reconcileProtocolEvent(worker,priorEvent,inspectedAt)
    assert.equal(await db.protocolEvidence.count({where:{obligationId:task.id}}),0)
    await assert.rejects(report({confirmed:false}))
    await assert.rejects(report({kind:kind==='BLOOM_CHECK'?'PROPAGATION_CHECK':'BLOOM_CHECK'}))
    await assert.rejects(report({version:e.version+1}))
    const submitted=await Promise.all([report(),report({},'duplicate-'+kind)])
    assert.deepEqual(submitted.map(r=>r.skipped).sort(),[false,true])
    const fact=await db.plantCareEvent.findFirstOrThrow({where:{collectionId,plantInstanceId,eventType:kind,performedAt:inspectedAt}})
    const event=await db.domainEvent.findFirstOrThrow({where:{collectionId,eventType,aggregateId:fact.id}})
    await reconcileProtocolEvent(worker,event,inspectedAt)
    await reconcileProtocolEvent(worker,event,inspectedAt)
    assert.deepEqual(await report(),submitted[0])
    assert.equal((await read()).status,kind==='BLOOM_CHECK'?'ACTIVE':'COMPLETED')
    await reconcileProtocolEvent(worker,priorEvent,inspectedAt)
    assert.equal(await db.protocolEvidence.count({where:{sourceId:previous.id,sourceType:'PlantCareEvent'}}),0)
    assert.equal(await db.protocolEvidence.count({where:{sourceId:fact.id,sourceType:'PlantCareEvent'}}),1)
  }
  assert.equal(await db.plantCareEvent.count({where:{collectionId,plantInstanceId}}),4)
  console.log('Earlier same-day checks stayed separate. Concurrent bloom and propagation reports recorded one eligible check each')
}

export async function correctionChecks(db:PrismaClient,worker:PrismaClient){
  const {id:collectionId}=await db.collection.create({data:{slug:'retime-fixture',name:'Schedule review'}})
  const member=async(name:string)=>{
    const {id:userId}=await db.user.create({data:{email:name+'@retime.invalid',passwordHash:'disabled'}})
    await db.userTwoFactor.create({data:{userId,enabledAt:new Date(),secretCiphertext:'fixture'}})
    await db.collectionMembership.create({data:{collectionId,userId,status:'ACTIVE',role:'MANAGER'}})
    return {collectionId,userId}
  }
  const actor=await member('initiator'),reviewer=await member('reviewer')
  const {id:plantDefinitionId}=await db.plantDefinition.create({data:{collectionId,genus:'Timing'}})
  const {id:plantInstanceId}=await db.plantInstance.create({data:{collectionId,plantDefinitionId,plantId:'TIMING',instanceType:'ACQUIRED'}})
  const start=new Date('2025-06-01T13:00:00Z')
  const hour=(n:number)=>new Date(+start+n*3600000)
  const draft=await transaction(db,tx=>editProtocol(tx,actor,'schedule-create',{operation:'CREATE',
    name:'Fixed watering',kind:'BOTANICAL',draft:{category:'Test',description:'Check timing',outcome:'Review',
      stages:[{key:'water',title:'Water',actions:[{key:'water',title:'Water',kind:'WATER',
        repeat:{count:3,anchor:'SCHEDULE',missed:'OUTSTANDING',interval:{unit:'HOUR',amount:24}}}],next:'complete'}]}}))
  await transaction(db,tx=>editProtocol(tx,actor,'schedule-publish',{operation:'PUBLISH',...draft}))
  const {id:revisionId}=await db.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
  await transaction(db,tx=>previewEnrollment(tx,actor,'schedule-preview',{revisionId,title:'Check timing',
    targets:{by:'ACCESSION',ids:[plantInstanceId]},values:{}},start))
  const {campaignId}=await transaction(db,tx=>activate(tx,actor,'schedule-start','schedule-preview',start))
  const read=()=>db.protocolEnrollment.findFirstOrThrow({where:{collectionId,campaignId}})
  const enrollmentId=(await read()).id
  const pending=()=>db.protocolObligation.findFirstOrThrow({where:{collectionId,visit:{enrollmentId},status:'PENDING'}})
  const record=async(n:number)=>{
    const performedAt=hour(n)
    const fact=await db.plantCareEvent.create({data:{collectionId,plantInstanceId,userId:actor.userId,eventType:'WATERED',performedAt}})
    const event=await db.domainEvent.create({data:{collectionId,eventType:'care.watered',aggregateType:'PlantCareEvent',
      aggregateId:fact.id,actorUserId:actor.userId,occurredAt:performedAt,visibility:'COLLECTION_MEMBER',payloadJson:{},idempotencyKey:'water-'+fact.id}})
    await reconcileProtocolEvent(worker,event,hour(36))
    return fact.id
  }
  const id=await record(1)
  const evidence=await db.protocolEvidence.findFirstOrThrow({where:{collectionId,sourceId:id}})
  const correct=async(n:number)=>{
    await transaction(db,async tx=>{
      await tx.plantCareEvent.update({where:{collectionId,id},data:{performedAt:hour(n)}})
      await reviewCorrection(tx,collectionId,reviewer.userId,'PlantCareEvent',id,'Log corrected',hour(36))
    })
    const {version}=await read()
    return (key='initial')=>transaction(db,tx=>resolveCorrection(tx,reviewer,'schedule-accept-'+version+'-'+key,{
      enrollmentId,version,decision:'ACCEPT_DATE',reason:'Reviewed log',evidenceId:evidence.id,
      performedAt:hour(n).toISOString()},hour(36)))
  }
  const late=await correct(32)
  await db.collectionMembership.updateMany({where:actor,data:{role:'VIEWER'}})
  await assert.rejects(late(),/authority/)
  assert.equal((await read()).status,'BLOCKED')
  await db.collectionMembership.updateMany({where:actor,data:{role:'MANAGER'}})
  const resolutions=await Promise.allSettled([late(),late('competing')])
  assert.equal(resolutions.filter(r=>r.status==='fulfilled').length,1)
  assert.equal(resolutions.find(r=>r.status==='rejected')!.reason.code,'P2025')
  await late(resolutions[0].status==='fulfilled'?'initial':'competing')
  assert.equal(await db.protocolHistory.count({where:{collectionId,enrollmentId,kind:'CORRECTION_RESOLVED'}}),1)
  assert.equal(+(await pending()).eligibleAt,+hour(32)+1)
  for(const n of [28,32]){
    const sourceId=await record(n)
    assert.equal(await db.protocolEvidence.count({where:{collectionId,sourceId}}),0)
  }
  await (await correct(8))()
  assert.equal(+(await pending()).eligibleAt,+hour(24))
  await record(34)
  assert.equal(+(await pending()).eligibleAt,+hour(48))
  await assert.rejects(await correct(9),/Dependent work/)
  assert.equal((await read()).status,'BLOCKED')
  assert.equal(await db.protocolEvidence.count({where:{collectionId}}),2)
  assert.equal((await db.protocolEvidence.findUniqueOrThrow({where:{id:evidence.id}})).occurredAt.toISOString(),hour(1).toISOString())
  console.log('Corrected schedule preserved nominal dates, separate evidence, authority and downstream review')
}
