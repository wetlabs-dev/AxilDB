import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { emitDomainEvent } from '../lib/events/emit'
import { processDomainEventBatch } from '../lib/events/process'
import { activate, previewEnrollment } from '../lib/protocols/enrollment'
import { editProtocol, transaction } from '../lib/protocols/store'
import { reconcileProtocolEvent } from '../lib/protocols/events'
import { tickProtocols } from '../lib/protocols/worker'
import { previewBulk, commitBulk } from '../lib/protocols/bulk'
import { reviewDigest } from '../lib/protocols/store'

const url=new URL(process.env.DATABASE_URL!)
assert.equal(url.hostname,'127.0.0.1')
assert.equal(url.pathname,'/axildb_integrations')
assert.equal(url.username,'axil_app')
const source=new PrismaClient()
const slug='workflow-backup-boundary'

async function seed(){
  const {id:userId}=await source.user.findUniqueOrThrow({where:{email:'protocol@example.invalid'}})
  const {id:collectionId}=await source.collection.create({data:{name:'Recovery fixture',slug}})
  const actor={userId,collectionId}
  await source.collectionMembership.create({data:{...actor,status:'ACTIVE',role:'MANAGER'}})
  const {id:plantDefinitionId}=await source.plantDefinition.create({data:{collectionId,genus:'Fixture'}})
  const {id:locationTypeId}=await source.locationType.create({data:{collectionId,name:'Room',abbreviation:'RM'}})
  const {id:currentLocationId}=await source.location.create({data:{collectionId,locationTypeId,name:'Room',code:'RM'}})
  const ids:string[]=[]
  for(const plantId of ['BEFORE','AFTER']){
    const plant=await source.plantInstance.create({data:{collectionId,plantDefinitionId,currentLocationId,plantId,instanceType:'PLANT'}})
    ids.push(plant.id)
  }
  const draft=await transaction(source,tx=>editProtocol(tx,actor,'boundary-create',{operation:'CREATE',
    kind:'BOTANICAL',name:'Backup boundary',draft:{category:'Test',description:'Test',outcome:'Water',
      stages:[{key:'water',title:'Water',actions:[{key:'water',kind:'WATER',title:'Water'}],
        care:[{dimension:'WATERING',days:3}],anchor:'ACTIONS',wait:{unit:'HOUR',amount:2},next:'complete'}]}}))
  await transaction(source,tx=>editProtocol(tx,actor,'boundary-publish',{operation:'PUBLISH',...draft}))
  const revision=await source.protocolRevision.findFirstOrThrow({where:{collectionId,protocolId:draft.id}})
  const now=new Date(Date.now()-60000)
  await transaction(source,tx=>previewEnrollment(tx,actor,'boundary-preview',{revisionId:revision.id,
    title:'Recovery fixture',targets:{by:'ACCESSION',ids},values:{}},now))
  const group=await transaction(source,tx=>activate(tx,actor,'boundary-activate','boundary-preview',now))
  const targets=await source.protocolEnrollment.findMany({where:{collectionId,campaignId:group.campaignId},select:{id:true,version:true}})
  await transaction(source,tx=>previewBulk(tx,actor,'boundary-bulk',{campaignId:group.campaignId,targets,
    command:'PAUSE',reason:'Pending review'},now))
  const extra=await source.plantInstance.create({data:{collectionId,plantDefinitionId,currentLocationId,plantId:'EXTRA',instanceType:'PLANT'}})
  await transaction(source,tx=>previewEnrollment(tx,actor,'boundary-unused',{revisionId:revision.id,
    title:'Pending review',targets:{by:'ACCESSION',ids:[extra.id]},values:{}},now))
  await water('BEFORE')
}

async function water(plantId:string){
  const {id:collectionId}=await source.collection.findUniqueOrThrow({where:{slug}})
  const {id:userId}=await source.user.findUniqueOrThrow({where:{email:'protocol@example.invalid'}})
  const {id:plantInstanceId}=await source.plantInstance.findFirstOrThrow({where:{collectionId,plantId}})
  await source.$transaction(async tx=>{
    const {id,performedAt}=await tx.plantCareEvent.create({data:{collectionId,plantInstanceId,userId,
      eventType:'WATERED',performedAt:new Date()}})
    assert(await emitDomainEvent(tx,{eventType:'care.watered',collectionId,aggregateId:id,actor:{id:userId},
      occurredAt:performedAt,idempotencyKey:'care:'+id+':created',payload:{subjectId:id,recordId:id,
        recordType:'PlantCareEvent',plantInstanceId,plantId,displayName:plantId,taskType:'WATERING'}}))
  })
}

async function verify(){
  const held=process.env.AXILDB_BACKUP_ROOT
  assert(held&&held.endsWith('/held'))
  assert.equal(process.env.RELEASED_FIXTURE_ROOT,held.slice(0,-4)+'released')
  await water('AFTER')
  const {id:collectionId}=await source.collection.findUniqueOrThrow({where:{slug}})
  const events={collectionId,eventType:'care.watered'}
  assert.equal(await source.domainEvent.count({where:events}),2)
  url.pathname='/after_protocols'
  const restored=new PrismaClient({datasourceUrl:url.href})
  url.username='axil_worker'
  const worker=new PrismaClient({datasourceUrl:url.href})
  try {
    const {id:userId}=await restored.user.findUniqueOrThrow({where:{email:'protocol@example.invalid'}})
    const actor={collectionId,userId}
    const now=new Date()
    assert.notEqual(await reviewDigest(source,'same'),await reviewDigest(restored,'same'))
    const receipt=await transaction(restored,tx=>activate(tx,actor,'boundary-activate','boundary-preview',now))
    assert.equal(receipt.enrollments.length,2)
    await assert.rejects(transaction(restored,tx=>activate(tx,actor,'boundary-late','boundary-unused',now)),/changed/)
    await assert.rejects(transaction(restored,tx=>commitBulk(tx,actor,'boundary-bulk',now)),/Review changed/)
    assert.equal(await restored.protocolEnrollment.count({where:{collectionId}}),2)
    console.log('Restore invalidated unused enrollment and campaign reviews but retained the committed activation receipt.')
    const [event]=await restored.domainEvent.findMany({where:events})
    assert.equal(await restored.domainEvent.count({where:events}),1)
    assert.equal((await source.domainEvent.findUniqueOrThrow({where:{id:event.id}})).aggregateId,event.aggregateId)
    assert.equal(event.processingStatus,'PENDING')
    assert.equal(await restored.protocolEvidence.count({where:{collectionId}}),0)
    assert.equal(await restored.protocolContribution.count({where:{collectionId,endsAt:null}}),2)
    const config={batchSize:1,maxAttempts:3,staleMinutes:15}
    await assert.rejects(processDomainEventBatch(worker,config),/held after restore/)
    assert.equal(await restored.domainEventProcessingAttempt.count({where:{eventId:event.id}}),0)
    // Switch only this test process to a separate, released fixture directory.
    process.env.AXILDB_BACKUP_ROOT=process.env.RELEASED_FIXTURE_ROOT!
    // Keep unrelated test consumers out of this isolated restore exercise.
    await restored.domainEvent.updateMany({where:{id:{not:event.id},processingStatus:{in:['PENDING','FAILED']}},
      data:{nextAttemptAt:new Date(Date.now()+3600000)}})
    const result=await processDomainEventBatch(worker,config)
    assert.equal(result.processed,1)
    assert.equal((await restored.domainEvent.findUniqueOrThrow({where:{id:event.id}})).processingStatus,'PROCESSED')
    await reconcileProtocolEvent(worker,event)
    const due=new Date(+event.occurredAt+7200000)
    assert.equal(await restored.protocolEnrollment.count({where:{collectionId,status:'ACTIVE',nextWakeAt:due}}),1)
    await tickProtocols(worker,new Date(+due-1))
    assert.equal(await restored.protocolEnrollment.count({where:{collectionId,status:'ACTIVE'}}),2)
    await tickProtocols(worker,due)
    await tickProtocols(worker,due)
    assert.equal(await restored.protocolContribution.count({where:{collectionId,endsAt:null}}),1)
    assert.equal(await restored.protocolHistory.count({where:{collectionId,kind:'TRANSITION'}}),1)
    assert.equal(await restored.domainEventProcessingAttempt.count({where:{eventId:event.id,status:'PROCESSED'}}),1)
    assert.equal(await restored.protocolEvidence.count({where:{collectionId}}),1)
    assert.equal(await restored.protocolEvidence.count({where:{collectionId,sourceId:event.aggregateId}}),1)
    for(const plantId of ['BEFORE','AFTER']){
      const {id:plantInstanceId}=await restored.plantInstance.findFirstOrThrow({where:{collectionId,plantId}})
      const scope={collectionId,plantInstanceId}
      const present=plantId==='BEFORE'
      assert.equal(await source.plantCareEvent.count({where:scope}),1)
      assert.equal(await restored.plantCareEvent.count({where:scope}),present?1:0)
      if(present) assert.equal((await restored.plantCareEvent.findFirstOrThrow({where:scope})).id,event.aggregateId)
      const enrollment=await restored.protocolEnrollment.findFirstOrThrow({where:scope})
      assert.equal(enrollment.status,present?'COMPLETED':'ACTIVE')
      assert.equal(await restored.protocolObligation.count({where:{collectionId,visit:{enrollmentId:enrollment.id},
        status:present?'DONE':'PENDING'}}),1)
    }
    console.log('Restore hold prevented consumption. Only the backed-up watering progressed and replay added no evidence.')
    await backlog(restored,worker,actor)
  } finally { await Promise.all([worker.$disconnect(),restored.$disconnect()]) }
}

async function backlog(db:PrismaClient,worker:PrismaClient,actor:{collectionId:string;userId:string}){
  const {collectionId}=actor
  const parent=await db.plantInstance.findFirstOrThrow({where:{collectionId,plantId:'BEFORE'},
    select:{plantDefinitionId:true,currentLocationId:true}})
  const ids:string[]=[]
  for(let i=0;i<28;i++){
    const row=await db.plantInstance.create({data:{collectionId,...parent,plantId:'CLOCK-'+i,instanceType:'PLANT'}})
    ids.push(row.id)
  }
  const draft=await transaction(db,tx=>editProtocol(tx,actor,'backlog-create',{operation:'CREATE',
    kind:'BOTANICAL',name:'Delayed checks',draft:{category:'Test',description:'Test',outcome:'Water',stages:[
      {key:'hold',title:'Wait',wait:{unit:'DAY',amount:1},next:'water'},
      {key:'water',title:'Water',actions:[{key:'water',kind:'WATER',title:'Water'}],next:'complete'},
    ]}}))
  await transaction(db,tx=>editProtocol(tx,actor,'backlog-publish',{operation:'PUBLISH',...draft}))
  const revision=await db.protocolRevision.findFirstOrThrow({where:{collectionId,protocolId:draft.id}})
  // Use an isolated historical clock so unrelated fixtures are not due.
  const start=new Date('2001-01-01T12:00:00Z')
  const wake=new Date('2001-02-01T12:00:00Z')
  await transaction(db,tx=>previewEnrollment(tx,actor,'backlog-preview',{revisionId:revision.id,
    title:'Delayed checks',targets:{by:'ACCESSION',ids},values:{}},start))
  const group=await transaction(db,tx=>activate(tx,actor,'backlog-activate','backlog-preview',start))
  const scope={collectionId,campaignId:group.campaignId}
  for(const [advanced,remaining] of [[25,3],[3,0],[0,0]]){
    assert.deepEqual(await tickProtocols(worker,wake),{advanced,failed:0})
    assert.equal(await db.protocolEnrollment.count({where:{...scope,nextWakeAt:{lte:wake}}}),remaining)
    assert.equal(await db.protocolObligation.count({where:{collectionId,visit:{enrollment:scope},
      kind:'WATER',status:'PENDING',eligibleAt:wake}}),28-remaining)
  }
  assert.equal(await db.plantCareEvent.count({where:{collectionId,plantInstanceId:{in:ids}}}),0)
  assert.equal(await db.protocolEvidence.count({where:{collectionId,obligation:{visit:{enrollment:scope}}}}),0)
  console.log('A month of downtime advanced 28 accessions in bounded batches without inventing physical care.')
}

// Capture both crash windows in a second dump. One workflow committed before
// its event acknowledgement. The other worker stopped immediately after claim.
async function interrupt(){
  const {id:collectionId}=await source.collection.findUniqueOrThrow({where:{slug}})
  const events=await source.domainEvent.findMany({where:{collectionId,eventType:'care.watered',processingStatus:'PENDING'},
    orderBy:{recordedAt:'asc'}})
  assert.equal(events.length,2)
  const startedAt=new Date(Date.now()-120000)
  for(const event of events){
    await source.domainEvent.update({where:{id:event.id},data:{
      processingStatus:'PROCESSING',processingAttempts:1,updatedAt:startedAt}})
    await source.domainEventProcessingAttempt.create({data:{eventId:event.id,attempt:1,status:'PROCESSING',startedAt}})
  }
  const workerUrl=new URL(url)
  workerUrl.username='axil_worker'
  const worker=new PrismaClient({datasourceUrl:workerUrl.href})
  try {await reconcileProtocolEvent(worker,events[0])} finally {await worker.$disconnect()}
  assert.equal(await source.protocolEvidence.count({where:{collectionId}}),1)
}

async function recoverClaims(){
  url.pathname='/after_claims'
  const restored=new PrismaClient({datasourceUrl:url.href})
  url.username='axil_worker'
  const worker=new PrismaClient({datasourceUrl:url.href})
  try {
    const {id:collectionId}=await restored.collection.findUniqueOrThrow({where:{slug}})
    const events=await restored.domainEvent.findMany({where:{collectionId,eventType:'care.watered',processingStatus:'PROCESSING'},
      orderBy:{recordedAt:'asc'}})
    assert.equal(events.length,2)
    const evidence=await restored.protocolEvidence.findFirstOrThrow({where:{collectionId}})
    assert.equal(evidence.sourceId,events[0].aggregateId)
    const userId=events[0].actorUserId!
    await restored.collectionMembership.updateMany({where:{collectionId,userId},data:{role:'VIEWER'}})
    await restored.domainEvent.updateMany({where:{processingStatus:{in:['PENDING','FAILED']}},
      data:{nextAttemptAt:new Date(Date.now()+3600000)}})
    const config={batchSize:2,maxAttempts:3,staleMinutes:15}
    assert.equal((await processDomainEventBatch(worker,config)).claimed,0)
    const result=await processDomainEventBatch(worker,{...config,staleMinutes:1})
    assert.equal(result.staleRecovered,2)
    assert.equal(result.claimed,2,JSON.stringify(result))
    assert.equal(result.processed,2,JSON.stringify(result))
    assert.equal((await processDomainEventBatch(worker,config)).claimed,0)
    for(const event of events){
      const saved=await restored.domainEvent.findUniqueOrThrow({where:{id:event.id}})
      assert.equal(saved.processingAttempts,2)
      assert.equal(saved.processingStatus,'PROCESSED')
      assert.equal(await restored.domainEventProcessingAttempt.count({
        where:{eventId:event.id,status:'PROCESSED',attempt:2}}),1)
    }
    await tickProtocols(worker,new Date(+events[0].occurredAt+7200000))
    assert.deepEqual(await restored.protocolEvidence.findMany({where:{collectionId}}),[evidence])
    assert.equal(await restored.plantCareEvent.count({where:{collectionId}}),2)
    assert.equal(await restored.protocolEnrollment.count({where:{collectionId,status:'BLOCKED',
      attention:'Enrollment authority requires review',nextWakeAt:null}}),2)
    assert.equal(await restored.protocolContribution.count({where:{collectionId,endsAt:null}}),0)
    assert.equal(await restored.protocolHistory.count({where:{collectionId,kind:'TRANSITION'}}),0)
    console.log('Restored claims respected the lease and revoked authority before both event and clock progression.')
  } finally {await Promise.all([restored.$disconnect(),worker.$disconnect()])}
}

const action=new Map([['seed',seed],['verify',verify],['interrupt',interrupt],['recover',recoverClaims]]).get(process.argv[2])
assert(action)
void action().finally(()=>source.$disconnect())
