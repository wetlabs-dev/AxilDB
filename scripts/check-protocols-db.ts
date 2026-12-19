import { collectPlantTimelineEvents } from '../lib/timeline/plantTimeline'
import { workflowTimeline } from '../lib/protocols/timeline'
import { forecast } from '../lib/protocols/forecast'
import { readinessStages } from '../lib/protocols/regimen-editor'
import { recipeDraft } from '../lib/protocols/recipe-draft'
import { checkQueuePages } from './check-protocol-queue'
import { workflowInsights } from '../lib/protocols/insights'
import { checkTreatmentSafety } from './check-protocol-safety'
import { routineContexts } from '../lib/protocols/context'
import { deleteAccessionRecords } from '../lib/accession-deletion'
import { archiveAccession } from '../lib/botanical-lifecycle'
import { acceptPlantTransferPackage, buildPlantTransferPreview } from '../lib/transfers'
import { measuredVolume } from '../lib/protocols/volumes'
import {previewBulk,commitBulk} from '../lib/protocols/bulk'
import { campaignSummary } from '../lib/protocols/campaign'
import { dashboard, dateBounds } from '../lib/protocols/dashboard'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validateDefinition as migrationDefinition } from '../lib/protocols/definition'
import {sharedInspectionFixture} from './check-shared-inspections'
import {sendCareQueueDigestAlerts, type CareQueueDigest} from '../lib/email-alerts'
import { voidRegimenApplication } from '../lib/protocols/void-application'
import { starters, treatmentExample } from '../lib/protocols/starters'
import { acknowledgeInterruption, legacyReviewRequest, legacyReviewNote, pendingLegacyReviews, retireLegacyRun } from '../lib/protocols/legacy'
import { historyPage } from '../lib/protocols/history'
import { correctionChecks,inspectionChecks,lifecycle } from "./check-protocol-lifecycle"
import { reviewMigration, migrate } from '../lib/protocols/migrate'
import { getCareQueue } from '../lib/care-queue'
import { reviewCorrection, resolveCorrection } from '../lib/protocols/corrections'
import { guardAccessions, lockMergeSelection } from '../lib/protocols/retention'
import { recordBatchTreatmentApplicationsService } from '../lib/catalog-service'
import { inspectionCadence, inspectionInclude } from '../lib/inspections'
import { reconcileApprovedPhotos, reconcileProtocolEvent, resolveEvidence } from '../lib/protocols/events'
import { tickProtocols } from '../lib/protocols/worker'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { editProtocol, transaction } from '../lib/protocols/store'
import { activate, previewEnrollment } from '../lib/protocols/enrollment'
import { advance, decide, resumePreview } from '../lib/protocols/engine'

import { movePlantsService } from '../lib/plant-movement-service'
import { addCalendarDays } from '../lib/time'

async function individualCampaign(collectionId:string,userId:string,locationTypeId:string,plants:string[]){
  const actor={collectionId,userId}
  const collection=await client.collection.findUniqueOrThrow({where:{id:collectionId}})
  const user=await client.user.findUniqueOrThrow({where:{id:userId}})
  const start=new Date('2025-07-01T15:00:00Z')
  const day=(n:number)=>addCalendarDays(start,n,'America/New_York')
  const draft=await transaction(client,db=>editProtocol(db,actor,'individual-create',{operation:'CREATE',
    name:'Individual timing',kind:'BOTANICAL',draft:{category:'Test',description:'Compare timing',outcome:'Review',
      stages:[{key:'vent',title:'Vent',anchor:'ACTIONS',wait:{unit:'DAY',amount:2},
        care:[{dimension:'WATERING',days:2}],actions:[{key:'open',title:'Open cover',kind:'VENT'}],next:'review'},
        {key:'review',title:'Check',evaluation:{question:'Ready?',answers:[{label:'Yes',to:'complete'},{label:'No',to:'hold'},{label:'Uncertain',to:'hold'}]}},
        {key:'hold',title:'Hold',manual:true,care:[{dimension:'WATERING',days:4}],next:'complete'}]}}))
  await transaction(client,db=>editProtocol(db,actor,'individual-publish',{operation:'PUBLISH',...draft}))
  const revision=await client.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
  await transaction(client,db=>previewEnrollment(db,actor,'individual-preview',{revisionId:revision.id,title:'Independent',
    targets:{by:'ACCESSION',ids:plants},values:{}},start))
  const {campaignId}=await transaction(client,db=>activate(db,actor,'individual-start','individual-preview',start))
  const members=()=>client.protocolEnrollment.findMany({where:{collectionId,campaignId},orderBy:{id:'asc'},
    include:{visits:{orderBy:{ordinal:'asc'},include:{contributions:{where:{endsAt:null}},
      obligations:{orderBy:{id:'asc'},include:{evidence:true}}}}}})
  const original=await members()
  assert.deepEqual(original.map(e=>e.plantInstanceId).sort(),[...plants].sort())
  const destination=await client.location.create({data:{collectionId,locationTypeId,name:'Growing bench',code:'GB'}})
  const plant=original[1].plantInstanceId
  await transaction(client,db=>movePlantsService(db,{collection,user},{collectionSlug:collection.slug,
    plantInstanceIds:[plant],destinationLocationId:destination.id}))
  assert.equal((await client.plantInstance.findUniqueOrThrow({where:{id:plant}})).currentLocationId,destination.id)
  assert.deepEqual(await members(),original)
  async function act(index:number,n:number,command:'PAUSE'|'CANCEL'|'REPORT'|'EVALUATE',answer?:string){
    const rows=await members()
    const {id,version,visits}=rows[index]
    const when=day(n)
    const taskId=visits.at(-1)?.obligations.find(t=>t.status==='PENDING')?.id
    const details=command==='REPORT'?{taskId,performedAt:when.toISOString(),physicallyCompleted:true}:
      command==='EVALUATE'?{taskId,observedAt:when.toISOString(),answer}:{reason:'Individual review'}
    await transaction(client,db=>decide(db,actor,'individual-'+index+command,{enrollmentId:id,version,command,...details},when))
    const peers=(list:typeof rows)=>list.filter(e=>e.id!==id)
    assert.deepEqual(peers(await members()),peers(rows))
  }
  await act(0,0,'REPORT')
  await act(2,0,'PAUSE')
  await act(3,0,'CANCEL')
  await act(1,1,'REPORT')
  const waiting=await members()
  assert.deepEqual(waiting.map(e=>e.nextWakeAt),[day(2),day(3),null,null])
  for(const i of [0,1]){
    await transaction(client,db=>advance(db,collectionId,original[i].id,userId,day(i+2)))
    const current=await members()
    assert.equal(current[i].visits[1].stageKey,'review')
    assert.deepEqual(current[i].visits[1].obligations[0].dueAt,day(i+2))
    if(!i) assert.deepEqual(current[1],waiting[1])
    await act(i,i+2,'EVALUATE',i?'No':'Yes')
  }
  const final=await members()
  assert.deepEqual(final.map(e=>e.id),original.map(e=>e.id))
  assert.deepEqual(final.map(e=>e.status),['COMPLETED','ACTIVE','PAUSED','CANCELLED'])
  assert.deepEqual(final.map(e=>e.visits.flatMap(v=>v.contributions).length),[0,1,0,0])
  assert.equal(final[1].visits.at(-1)?.stageKey,'hold')
  assert.deepEqual(final.slice(2),waiting.slice(2))
  assert.deepEqual(final.slice(0,2).map(e=>e.visits[1].obligations[0].evidence[0].snapshot).map(s=>(s as {answer:string}).answer),['Yes','No'])
  for(const [index,e] of final.entries()){
    const entries=(await workflowTimeline(client,collectionId,e.plantInstanceId,'/workflows',[]))
      .filter(item=>item.href==='/workflows/accessions/'+e.id)
    assert(entries.every(item=>item.summary.includes('Individual timing · revision 1')))
    const seen=entries.map(item=>[item.title,item.summary.split(' · ')[2]??'']).sort()
    const expected=[['Workflow enrollment activated',''],['Workflow stage entered','Vent']]
    if(index<2) expected.push(['Workflow milestone reported','Vent'],['Workflow stage completed','Vent'],
      ['Workflow stage entered','Check'],['Workflow evaluation recorded','Check'],
      [index===0?'Workflow completed':'Workflow stage completed','Check'])
    if(index===1) expected.push(['Workflow stage entered','Hold'])
    if(index>=2) expected.push([index===2?'Workflow paused':'Workflow cancelled','Vent'])
    assert.deepEqual(seen,expected.sort())
  }
  console.log('Verified stage and revision labels for completion, continued progression, pause and cancellation')
  console.log('One campaign retained four members through movement, different milestone dates, evaluations, care settings, pause and cancellation')
}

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
  const timeline=async(plantInstanceId:string,staff=true)=>{
    const original=await collectPlantTimelineEvents(client,{collectionId,collectionSlug:'protocol-fixture',plantInstanceId,
      visibleEventVisibilities:staff?['COLLECTION_MEMBER','STAFF']:['COLLECTION_MEMBER']})
    return workflowTimeline(client,collectionId,plantInstanceId,'/workflows',original)
  }
  const {id:plantDefinitionId}=await client.plantDefinition.create({data:{collectionId,genus:'Fixture'}})
  const {id:locationTypeId}=await client.locationType.create({data:{collectionId,name:'Room',abbreviation:'RM'}})
  const {id:currentLocationId}=await client.location.create({data:{collectionId,locationTypeId,name:'Room',code:'RM'}})
  const plant=(plantId:string)=>client.plantInstance.create({data:{collectionId,plantDefinitionId,plantId,currentLocationId,instanceType:'PLANT'}})
  await assert.rejects(transaction(client,async db=>{
    const recipe=await db.treatmentDefinition.create({data:{collectionId,name:'Access fixture',slug:'access-fixture',
      category:'OTHER',instructions:'Test only',applicationMethod:'OTHER',minimumIntervalDays:7,
      defaultRepeatCount:2,defaultRepeatIntervalDays:7,defaultFollowUpDays:8,
      defaultDoseAmount:1,defaultDoseUnit:'ML',defaultWaterVolumeMl:1000}})
    const attempt=()=>recipeDraft(db,actor,'draft-permission',recipe.id)
    await db.collectionMembership.updateMany({where:actor,data:{role:'GARDENER'}})
    await assert.rejects(attempt(),/Active membership/)
    await db.collectionMembership.updateMany({where:actor,data:{role:'MANAGER'}})
    await db.treatmentDefinition.update({where:{id:recipe.id},data:{archivedAt:now}})
    await assert.rejects(attempt(),{code:'P2025'})
    await db.treatmentDefinition.update({where:{id:recipe.id},data:{archivedAt:null,active:false}})
    await assert.rejects(attempt(),{code:'P2025'})
    assert.equal(await db.protocol.count({where:{collectionId}}),0)
    await db.treatmentDefinition.update({where:{id:recipe.id},data:{active:true}})
    const draft=await attempt()
    assert.deepEqual(await attempt(),draft)
    assert.equal(await db.protocol.count({where:{collectionId,published:null}}),1)
    throw Error('Discard recipe authorization fixture')
  }),/Discard recipe authorization fixture/)
  console.log('Recipe drafts required an active recipe and manager membership, and retried without duplication')
  await checkQueuePages(client,actor,plantDefinitionId,now)
  await plant('A')
  {
    const edit=(key:string,input:unknown)=>transaction(client,db=>editProtocol(db,actor,key,input))
    await client.collectionMembership.updateMany({where:actor,data:{role:'GARDENER'}})
    for(const index of starters.keys()) {
      await assert.rejects(edit('denied-example-'+index,{operation:'STARTER',index}),/Active membership/)
    }
    assert.equal(await client.protocol.count({where:{collectionId}}),0)
    await client.collectionMembership.updateMany({where:actor,data:{role:'MANAGER'}})
    for(const [index,definition] of starters.entries()) {
      const input={operation:'STARTER',index}
      const created=await edit('install-example-'+index,input)
      const where={id:created.id,collectionId}
      const original=await client.protocol.findFirstOrThrow({where,include:{revisions:true}})
      assert.deepEqual(original.draft,definition)
      assert.equal(original.revisions.length,0)
      const changed=await edit('rename-example-'+index,{operation:'SAVE',...created,name:'My '+definition.name,draft:definition})
      const saved=await client.protocol.findFirstOrThrow({where})
      assert.equal(saved.name,'My '+definition.name)
      assert.equal((await edit('repeat-example-'+index,input)).id,created.id)
      assert.deepEqual(await client.protocol.findFirstOrThrow({where}),saved)
      assert.equal(await client.protocol.count({where:{collectionId}}),1)
      await edit('delete-example-'+index,{operation:'DELETE',...changed})
    }
    console.log('All five starters required manager access and retained edits without publishing or duplicating drafts')
    const example={operation:'STARTER',index:1}
    const [original,same]=await Promise.all([edit('example-first',example),edit('example-again',example)])
    assert.deepEqual(original,same)
    const removed=await edit('example-delete',{operation:'DELETE',...original})
    const next=await edit('example-readd',example)
    assert.notEqual(original.id,next.id)
    assert.deepEqual(await edit('example-delete',{operation:'DELETE',...original}),removed)
    await assert.rejects(edit('example-old-save',{operation:'SAVE',...original,name:'Stale',draft:{}}))
    const results=await Promise.allSettled(['First','Second'].map(name=>
      edit('example-edit-'+name,{operation:'SAVE',...next,name,draft:{}})))
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
    await assert.rejects(edit('example-old-remove',{operation:'DELETE',...next}))
    await edit('example-remove',{operation:'DELETE',id:next.id,version:next.version+1})
    console.log('Concurrent starter creation, deletion replay, recreated identity and stale edits passed')
  }
  const draft=await transaction(client,db=>editProtocol(db,actor,'fixture-create',{operation:'STARTER',index:0}))
  await transaction(client,db=>editProtocol(db,actor,'fixture-publish',{operation:'PUBLISH',...draft}))
  await assert.rejects(transaction(client,db=>editProtocol(db,actor,'published-delete',
    {operation:'DELETE',id:draft.id,version:draft.version+1})),/preserve history/)
  const revision=await client.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
  await assert.rejects(client.protocolRevision.update({where:{id:revision.id},data:{digest:'changed'}}),/immutable/)
  const input={title:'Test',revisionId:revision.id,targets:{by:'LOCATION',id:currentLocationId,descendants:true},values:{}}
  // Roll the hierarchy and tags back so the independent clock fixtures retain their original plants.
  await assert.rejects(transaction(client,async db=>{
    const child=await db.location.create({data:{collectionId,locationTypeId,name:'Bench',code:'BN',parentLocationId:currentLocationId}})
    const shelf=await db.location.create({data:{collectionId,locationTypeId,name:'Shelf',code:'SH',parentLocationId:child.id}})
    const seed={collectionId,plantDefinitionId,instanceType:'PLANT',currentLocationId:shelf.id}
    const extra=await db.plantInstance.create({data:{...seed,plantId:'Deep'}})
    await db.plantInstance.create({data:{...seed,plantId:'Inactive',status:'ARCHIVED'}})
    const other=await db.plantDefinition.create({data:{collectionId,genus:'Unrelated'}})
    await db.plantInstance.create({data:{...seed,plantId:'Other',plantDefinitionId:other.id,currentLocationId:child.id}})
    const tag=await db.plantTag.create({data:{collectionId,name:'Trial',slug:'trial'}})
    await db.plantDefinitionTag.create({data:{collectionId,plantDefinitionId,plantTagId:tag.id}})
    const review=(key:string,targets:object,exclude:string[]=[])=>previewEnrollment(db,actor,'filter-'+key,{...input,targets,exclude},now)
    const direct=await review('direct',{...input.targets,descendants:false})
    assert.deepEqual(direct.members.map(m=>m.plantId),['A'])
    const nested=await review('nested',input.targets,[extra.id])
    assert.equal(nested.count,2)
    assert.deepEqual(nested.members.filter(m=>!m.excluded).map(m=>m.plantId).sort(),['A','Other'])
    assert.equal(nested.members.find(m=>m.id===extra.id)?.excluded,'Excluded by operator')
    assert.equal(nested.members.find(m=>m.plantId==='Inactive')?.excluded,'Inactive accession')
    const definition=await review('definition',{by:'DEFINITION',id:plantDefinitionId})
    const tagged=await review('tag',{by:'TAG',id:tag.id})
    assert.deepEqual(tagged.members,definition.members)
    assert.deepEqual(tagged.members.filter(m=>!m.excluded).map(m=>m.plantId).sort(),['A','Deep'])
    await db.plantTag.update({where:{id:tag.id},data:{active:false}})
    await assert.rejects(activate(db,actor,'activate-tag','filter-tag',now),/No eligible/)
    await assert.rejects(review('missing',{by:'ACCESSION',ids:[extra.id,'missing']}),/could not be resolved/)
    await assert.rejects(review('none',{by:'ACCESSION',ids:[]}),/No eligible/)
    assert.equal(await db.protocolEnrollment.count({where:{collectionId}}),0)
    throw Error('End of target fixture')
  }),/End of target fixture/)
  console.log('Direct and nested locations, tag drift, definition, exclusions and empty or incomplete targets passed')
  const preview=(k:string)=>transaction(client,db=>previewEnrollment(db,actor,k,input,now))
  assert.equal((await preview('preview-1')).count,1)
  await plant('B')
  await assert.rejects(transaction(client,db=>activate(db,actor,'activate-1','preview-1',now)),/changed/)
  await preview('preview-location')
  await client.location.update({where:{id:currentLocationId},data:{name:'Updated room'}})
  await assert.rejects(transaction(client,db=>activate(db,actor,'location-stale','preview-location',now)),/changed/)
  await client.location.update({where:{id:currentLocationId},data:{name:'Room'}})
  const enrollmentReview=await preview('preview-2')
  assert.equal(enrollmentReview.count,2)
  assert.equal((await preview('preview-2')).hash,enrollmentReview.hash)
  const previews=await client.auditLog.findMany({where:{collectionId,userId,entityType:'ProtocolRevision',
    entityId:revision.id,action:'PREVIEW_ENROLLMENT'}})
  assert.equal(previews.length,3)
  assert(previews.some(entry=>entry.metadata===JSON.stringify({hash:enrollmentReview.hash,by:'LOCATION',selected:2,excluded:0})))
  assert.equal(await client.auditLog.count({where:{collectionId,userId,action:'ACTIVATE_ENROLLMENT'}}),0)
  const enroll=()=>transaction(client,db=>activate(db,actor,'activate-2','preview-2',now))
  const [enrolled,replayedEnrollment]=await Promise.all([enroll(),enroll()])
  assert.deepEqual(replayedEnrollment,enrolled)
  assert.deepEqual(await enroll(),enrolled)
  await assert.rejects(transaction(client,db=>activate(db,actor,'different-key','preview-2',now)),/already activated/)
  const activations=await client.auditLog.findMany({where:{collectionId,userId,entityType:'ProtocolCampaign',
    entityId:enrolled.campaignId,action:'ACTIVATE_ENROLLMENT'}})
  assert.equal(activations.length,1)
  assert.deepEqual(JSON.parse(activations[0].metadata!),{hash:enrollmentReview.hash,revisionId:revision.id,added:2,existingCampaign:false})
  console.log('Preview and activation audit matched the reviewed selection without a duplicate or stale activation')
  const [one,two]=enrolled.enrollments
  const task=await client.protocolObligation.findFirstOrThrow({where:{visit:{enrollmentId:one.id},kind:'DEFLASK'}})
  const report={command:'REPORT',performedAt:now.toISOString(),physicallyCompleted:true,taskId:task.id,enrollmentId:one.id,version:2}
  const record=()=>transaction(client,db=>decide(db,actor,'report-test',report,now))
  const results=await Promise.all([record(),record()])
  assert.deepEqual(results[0],results[1])
  assert.equal(await client.protocolEvidence.count(),1)
  assert.equal(await client.protocolObligation.count({where:{visit:{enrollmentId:two.id},status:'PENDING'}}),4)
  await assert.rejects(transaction(client,db=>decide(db,actor,'stale-test',report,now)),/updated/)
  const cancellations=await Promise.allSettled(['a','b'].map(key=>transaction(client,db=>decide(db,actor,
    'cancel-test-'+key,{command:'CANCEL',reason:'Test',enrollmentId:one.id,version:3},now))))
  assert.equal(cancellations.filter(r=>r.status==='fulfilled').length,1)
  assert(cancellations.some(r=>r.status==='rejected'&&/no longer active/.test(r.reason.message)))
  assert.equal(await client.protocolHistory.count({where:{enrollmentId:one.id,kind:'CANCEL'}}),1)
  assert.equal(await client.protocolEvidence.count(),1)
  assert.equal(await client.protocolObligation.count({where:{visit:{enrollmentId:one.id},status:'PENDING'}}),0)
  assert.equal((await client.protocolEnrollment.findUniqueOrThrow({where:{id:two.id}})).status,'ACTIVE')
  const timed=await transaction(client,db=>editProtocol(db,actor,'fixture-clock',{operation:'CREATE',name:'Timed',kind:'BOTANICAL',
    draft:{category:'Test',description:'Test',outcome:'Review',stages:[{key:'wait',title:'Wait',wait:{amount:1,unit:'DAY'},
      care:[{dimension:'WATERING',days:2}],next:'review'},{key:'review',title:'Review',manual:true,next:'complete'}]}}))
  await transaction(client,db=>editProtocol(db,actor,'fixture-publish-clock',{operation:'PUBLISH',...timed}))
  const clockRevision=await client.protocolRevision.findFirstOrThrow({where:{protocolId:timed.id}})
  await transaction(client,db=>previewEnrollment(db,actor,'preview-clock',{...input,revisionId:clockRevision.id},now))
  await transaction(client,db=>activate(db,actor,'activate-clock','preview-clock',now))
  const view=(q:Record<string,string>)=>dashboard(client,collectionId,userId,q,'UTC',now)
  assert.equal(await campaignSummary(client,'outside',enrolled.campaignId,'UTC'),null)
  const originalGroup=await campaignSummary(client,collectionId,enrolled.campaignId,'UTC')
  assert(originalGroup)
  assert.deepEqual(originalGroup.summary.groups.map(g=>g.status).sort(),['ACTIVE','CANCELLED'])
  assert.equal(originalGroup.summary.cancelled,1)
  assert.equal(originalGroup.summary.dates[0].count,2)
  const overview=await view({})
  assert.deepEqual([overview.total,overview.campaigns,overview.accessions],[3,2,2])
  assert.equal((await view({tab:'history',status:'CANCELLED'})).total,1)
  assert.equal((await view({template:'Timed',stageName:'Wait',attention:'upcoming'})).total,2)
  assert.equal((await view({search:'%'})).total,0)
  assert.equal((await view({status:'PAUSED'})).upcoming,0)
  assert.equal((await dashboard(client,'outside',userId,{},'UTC',now)).total,0)
  assert.equal(dateBounds({from:'2026-02-30'},'UTC'),null)
  assert.equal(await client.protocolContribution.count({where:{endsAt:null}}),2)
  // Roll back this branch of the fixture so the clock interruption tests start unchanged.
  await assert.rejects(transaction(client,async db=>{
    const existing=await db.protocolEnrollment.findFirstOrThrow({where:{collectionId,revisionId:clockRevision.id}})
    const enrollmentId=existing.id
    const paused=await decide(db,actor,'clock-pause',{command:'PAUSE',enrollmentId,version:existing.version,reason:'Review'},now)
    const initial=await resumePreview(db,collectionId,enrollmentId,now)
    assert.equal(initial.hold,null)
    const future=await editProtocol(db,actor,'elapsed-clock',{operation:'CREATE',name:'Elapsed interval',kind:'BOTANICAL',
      draft:{category:'Test',description:'Conflict',outcome:'Review',stages:[
        {key:'wait',title:'Wait',wait:{amount:1,unit:'DAY'},next:'inspect'},
        {key:'inspect',title:'Inspect',manual:true,care:[{dimension:'WATERING',days:3}],next:'complete'}]}})
    await editProtocol(db,actor,'elapsed-publish',{operation:'PUBLISH',...future})
    const latest=await db.protocolRevision.findFirstOrThrow({where:{protocolId:future.id}})
    await previewEnrollment(db,actor,'elapsed-preview',{...input,revisionId:latest.id,targets:{by:'ACCESSION',ids:[existing.plantInstanceId]}},now)
    const futureId=(await activate(db,actor,'elapsed-start','elapsed-preview',now)).enrollments[0].id
    const futureState=await db.protocolEnrollment.findUniqueOrThrow({where:{id:futureId}})
    await decide(db,actor,'elapsed-pause',{command:'PAUSE',enrollmentId:futureId,version:futureState.version,reason:'Review'},now)
    const later=new Date(+now+48*3600000)
    const projected=await resumePreview(db,collectionId,futureId,later)
    assert.equal(projected.hold,null)
    assert.match(projected.projection.join(' '),/Inspect.*3 days.*Manual advancement/)
    assert.equal(await db.protocolVisit.count({where:{enrollmentId:futureId}}),1)
    const rival=await editProtocol(db,actor,'other-clock',{operation:'CREATE',name:'Competing interval',kind:'BOTANICAL',
      draft:{category:'Test',description:'Conflict',outcome:'Review',stages:[{key:'hold',title:'Hold',manual:true,
        care:[{dimension:'WATERING',days:4}],next:'complete'}]}})
    await editProtocol(db,actor,'other-publish',{operation:'PUBLISH',...rival})
    const rev=await db.protocolRevision.findFirstOrThrow({where:{protocolId:rival.id}})
    await previewEnrollment(db,actor,'other-preview',{...input,revisionId:rev.id,targets:{by:'ACCESSION',ids:[existing.plantInstanceId]}},now)
    const competing=await activate(db,actor,'other-start','other-preview',now)
    const changedProjection=await resumePreview(db,collectionId,futureId,later)
    assert.match(changedProjection.hold??'',/conflicts/)
    assert.notEqual(changedProjection.digest,projected.digest)
    await assert.rejects(decide(db,actor,'elapsed-stale',{command:'RESUME',enrollmentId:futureId,version:projected.version,
      preview:projected.digest},later),/Review the resume preview/)
    const changed=await resumePreview(db,collectionId,enrollmentId,now)
    assert(changed.hold&&changed.care[0].conflict)
    assert.notEqual(changed.digest,initial.digest)
    await assert.rejects(decide(db,actor,'resume-stale',{command:'RESUME',enrollmentId,version:paused.version,
      preview:initial.digest},now),/Review the resume preview/)
    assert.equal(await db.protocolHistory.count({where:{enrollmentId,kind:'RESUME'}}),0)
    await decide(db,actor,'resume-new',{command:'RESUME',enrollmentId,version:paused.version,preview:changed.digest},now)
    assert.equal((await db.protocolEnrollment.findUniqueOrThrow({where:{id:enrollmentId}})).status,'BLOCKED')
    assert.equal(await db.protocolContribution.count({where:{visit:{enrollmentId},endsAt:null}}),0)
    const rivalState=await db.protocolEnrollment.findUniqueOrThrow({where:{id:competing.enrollments[0].id}})
    await decide(db,actor,'end-other',{command:'CANCEL',enrollmentId:rivalState.id,version:rivalState.version,reason:'Resolve conflict'},now)
    const blockedState=await db.protocolEnrollment.findUniqueOrThrow({where:{id:enrollmentId}})
    await decide(db,actor,'retry-clock',{command:'RETRY',enrollmentId,version:blockedState.version,reason:'Reviewed interval'},now)
    assert.equal((await db.protocolEnrollment.findUniqueOrThrow({where:{id:enrollmentId}})).status,'ACTIVE')
    const events=(await workflowTimeline(db,collectionId,existing.plantInstanceId,'/workflows',[]))
      .filter(item=>item.href==='/workflows/accessions/'+enrollmentId)
    assert(!events.some(item=>item.type==='protocol.RETRY'))
    for(const kind of ['PAUSE','RESUME','CONFLICT','CONFLICT_RESOLVED']){
      const matching=events.filter(item=>item.type==='protocol.'+kind)
      assert.equal(matching.length,1)
      assert(matching[0].summary.includes('revision 1 · Wait'))
    }
    throw Error('Resume conflict verified')
  }),/Resume conflict verified/)
  console.log('Competing care invalidated resume review. Fresh review blocked conflicting settings.')
  const workerUrl=new URL(url)
  workerUrl.username='axil_worker'
  const interrupt=(phase:'before'|'after',id:string,when:Date)=>{
    const child=spawnSync(process.execPath,['--import','tsx','scripts/check-protocol-interruption.ts',
      phase,collectionId,id,when.toISOString()],{env:{NODE_ENV:'test',PATH:process.env.PATH,DATABASE_URL:workerUrl.href},
      timeout:30000,encoding:'utf8'})
    assert.equal(child.status,phase==='before'?81:82,child.error?.message||child.stderr)
  }
  const worker=new PrismaClient({datasourceUrl:workerUrl.href})
  try {
    const {plantInstanceId}=await client.protocolEnrollment.findUniqueOrThrow({where:{id:two.id}})
    const readCare=async(at:Date)=>inspectionCadence('WATERING',await client.plantInstance.findUniqueOrThrow({
      where:{id:plantInstanceId},include:inspectionInclude}),at)
    assert.equal((await readCare(now)).cadence?.interval,2)
    await client.plantDefinitionCareCadence.create({data:{plantDefinitionId,activity:'WATERING',interval:11,unit:'DAY'}})
    assert.equal((await readCare(now)).source,'Workflow')
    // Isolate the care facts so the later recovery checks retain their original evidence.
    await assert.rejects(transaction(client,async db=>{
      const observed=new Date(+now+3600000)
      await db.plantCareEvent.createMany({data:[observed,observed,now].map(performedAt=>({
        plantInstanceId,collectionId,userId,eventType:'WATERED',performedAt
      }))})
      const readWater=async(member?:string)=>{
        const rows=await getCareQueue(db,{collectionId,collectionSlug:'protocol-fixture',internalWorkflows:true,workflowSessionVerified:true,
          userId:member,timezone:'UTC',now:observed,persistQuietPlan:false})
        const match=rows.filter(row=>row.key==='WATER:'+plantInstanceId)
        assert.equal(match.length,1)
        assert.deepEqual(match[0].lastCompletedCareAt,observed)
        return match[0]
      }
      const overlay=await readWater(userId),ordinary=await readWater()
      assert(overlay.reason.startsWith('Workflow · '))
      assert(!ordinary.reason.startsWith('Workflow · '))
      assert.equal(+ordinary.dueAt- +overlay.dueAt,9*86400000)
      throw Error('Queue timestamps and temporary interval verified')
    }),/Queue timestamps and temporary interval verified/)
    console.log('Queue retained one latest watering from tied records and applied temporary timing only for authorized reads')
    const routine=(await routineContexts(client,collectionId,[plantInstanceId],now,'UTC')).get(plantInstanceId)!
    const saved=(await client.protocolEnrollment.findUniqueOrThrow({where:{id:two.id}})).context as {routine:typeof routine}
    assert.equal(saved.routine.watering.cadence,null)
    assert.equal(saved.routine.location?.name,'Room')
    assert.equal(routine.definitionWatering.cadence?.interval,11)
    assert.equal(routine.watering.cadence?.interval,11)
    assert.equal((await readCare(now)).cadence?.interval,2)
    await assert.rejects(routineContexts(client,'wrong-collection',[plantInstanceId],now,'UTC'))
    console.log('Snapshot preserved, location drift rejected and normal watering excludes workflow settings')
    const occurredAt=new Date(+now+1000)
    const fact=await client.plantCareEvent.create({data:{collectionId,plantInstanceId,userId,eventType:'HEALTH_CHECK',performedAt:occurredAt}})
    const event=await client.domainEvent.create({data:{collectionId,eventType:'care.health_checked',aggregateType:'PlantCareEvent',
      aggregateId:fact.id,actorUserId:userId,occurredAt,visibility:'COLLECTION_MEMBER',payloadJson:{},idempotencyKey:'health-fixture'}})
    await reconcileProtocolEvent(worker,event,occurredAt)
    await reconcileProtocolEvent(worker,event,occurredAt)
    assert.equal(await client.protocolEvidence.count({where:{sourceId:fact.id}}),1)
    const linked=await client.protocolHistory.findFirstOrThrow({where:{collectionId,kind:'PlantCareEvent',details:{path:['sourceId'],equals:fact.id}}})
    assert.equal(linked.actorId,userId)
    assert.equal((linked.details as {executor:string}).executor,'system:protocol-events')
    const next=new Date(+now+36*3600000)
    assert.equal((await tickProtocols(worker,now)).advanced,0)
    const due=await client.protocolEnrollment.findFirstOrThrow({where:{revisionId:clockRevision.id,plantInstanceId}})
    const state=()=>client.protocolEnrollment.findUniqueOrThrow({where:{id:due.id},include:{
      history:{orderBy:{id:'asc'}},visits:{orderBy:{ordinal:'asc'},include:{obligations:{orderBy:{id:'asc'}},
        contributions:{orderBy:{id:'asc'}}}}}})
    const beforeClock=await state()
    await assert.rejects(worker.$transaction(async db=>{
      await advance(db,collectionId,due.id,'system:protocol-clock',next)
      assert.equal(await db.protocolVisit.count({where:{enrollmentId:due.id}}),2)
      assert.equal(await db.protocolContribution.count({where:{visit:{enrollmentId:due.id},endsAt:null}}),0)
      throw Error('Fixture interruption before clock commit')
    }),/Fixture interruption before clock commit/)
    await worker.$disconnect()
    assert.deepEqual(await state(),beforeClock)
    interrupt('before',due.id,next)
    // Wait for PostgreSQL to observe the lost connection before inspecting the rollback.
    await client.$queryRaw`SELECT id FROM "ProtocolEnrollment" WHERE id=${due.id} FOR UPDATE`
    assert.deepEqual(await state(),beforeClock)
    const clocks=await Promise.all([tickProtocols(worker,next),tickProtocols(worker,next)])
    assert.equal(clocks.reduce((n,c)=>n+c.failed,0),0)
    assert.equal(clocks.reduce((n,c)=>n+c.advanced,0),2)
    assert.equal(await client.protocolContribution.count({where:{endsAt:null}}),0)
    assert.equal(await client.protocolObligation.count({where:{kind:'ADVANCE',status:'PENDING'}}),2)
    assert.equal((await readCare(next)).cadence?.interval,11)
    const committedClock=await state()
    assert.equal(committedClock.visits.length,2)
    for(const [index,visit] of committedClock.visits.entries()){
      const entries=committedClock.history.filter(row=>row.kind==='ENTER'&&
        (row.details as {visitId:string}).visitId===visit.id)
      assert.equal(entries.length,1)
      assert.equal(entries[0].actorId,index===0?userId:'system:protocol-clock')
      assert.equal((entries[0].details as {recordedStage:string}).recordedStage,visit.stageKey)
      assert.equal((entries[0].details as {recordedRevisionId:string}).recordedRevisionId,visit.revisionId)
    }
    await worker.$disconnect()
    assert.deepEqual(await tickProtocols(worker,next),{advanced:0,failed:0})
    assert.deepEqual(await state(),committedClock)
    console.log('Interrupted stage transition rolled back temporary care and history. Reconnected worker advanced exactly once.')
    const previous=await worker.emailPreference.findFirstOrThrow({where:{user:{email:'archive@example.invalid'}}})
    assert.equal(previous.careDigestEmailClaimedAt?.toISOString(),'2026-03-08T07:15:00.000Z')
    assert.deepEqual(previous.careDigestPushClaimedAt,previous.careQueueDigestLastSentAt)
    await client.user.update({where:{id:userId},data:{emailVerifiedAt:now}})
    await client.emailPreference.create({data:{userId,timezone:'America/New_York',careQueueDigestSendTime:'00:00',
      careQueueDigestEmailEnabled:true,careQueueDigestPushEnabled:true}})
    const deliveries:CareQueueDigest[]=[]
    let pushes=0
    const delivery={
      email:async (_user:unknown,digest:CareQueueDigest)=>{deliveries.push(digest);return {mode:'log' as const,messageId:'fixture'}},
      push:async ()=>{pushes++;return {considered:1,sent:1,skipped:false}},
    }
    const dispatch=(date:Date)=>sendCareQueueDigestAlerts(worker,date,delivery)
    const concurrent=await Promise.all([dispatch(next),dispatch(next)])
    assert.equal(concurrent.reduce((sum,r)=>sum+r.failed,0),0)
    assert.equal(deliveries.length,1)
    assert.equal(pushes,1)
    assert.equal(deliveries[0].collections.length,1)
    assert(deliveries[0].totalDue>=2)
    assert(deliveries[0].categories.workflow>=2)
    await dispatch(next)
    assert.equal(deliveries.length,1)
    assert.equal(pushes,1)
    await client.emailPreference.update({where:{userId},data:{careQueueDigestEmailEnabled:false,
      quietHoursStart:'20:00',quietHoursEnd:'07:00'}})
    const morning=new Date(+next+3*86400000)
    morning.setUTCHours(8,0,0,0)
    await dispatch(morning)
    assert.equal(pushes,1)
    morning.setUTCHours(16)
    await dispatch(morning)
    assert.equal(pushes,2)
    assert.equal(deliveries.length,1)
    const later=new Date(+morning+86400000)
    await client.emailPreference.update({where:{userId},data:{careQueueDigestEmailEnabled:true}})
    const skipped=await sendCareQueueDigestAlerts(worker,later,{
      email:async()=>{throw Error('Synthetic ambiguous provider response')},
      push:async()=>({sent:0,considered:0,skipped:true}),
    })
    assert.equal(skipped.failed,1)
    await dispatch(later)
    assert.equal(deliveries.length,1)
    assert.equal(pushes,3)
    await client.emailPreference.update({where:{userId},data:{careQueueDigestEmailEnabled:false,careQueueDigestPushEnabled:false}})
    console.log('Legacy digest timestamps, concurrent channel reservations, retry, quiet hours and opt-out passed')
    await assert.rejects(worker.userTwoFactor.findFirst({select:{secretCiphertext:true}}))
  } finally { await worker.$disconnect() }
  const scope={collectionId,collectionSlug:'protocol-fixture',internalWorkflows:true,workflowSessionVerified:true,persistQuietPlan:false}
  const unverified=await getCareQueue(client,{...scope,userId,workflowSessionVerified:false})
  assert(!unverified.some(i=>i.source==='protocol'||i.workflowTiming))
  const queue=await getCareQueue(client,{...scope,userId})
  assert(queue.some(i=>i.source==='protocol'))
  assert(!(await getCareQueue(client,scope)).some(i=>i.source==='protocol'))
  const current=await client.protocolEnrollment.findUniqueOrThrow({where:{id:two.id}})
  const proposed=migrationDefinition(revision.definition)
  const changeTemplate=(operation:string,version:number)=>transaction(client,db=>editProtocol(db,actor,
    'revision-fixture-'+version,{operation,id:draft.id,version,...(operation==='SAVE'?{name:proposed.name,draft:proposed}:{})}))
  const propose=async(version:number,number:number)=>{
    await changeTemplate('SAVE',version)
    await changeTemplate('PUBLISH',version+1)
    const updated=await client.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id,number}})
    const req={enrollmentId:two.id,version:current.version,revisionId:updated.id}
    const review=()=>transaction(client,db=>reviewMigration(db,actor,req))
    const move=(hash:string)=>transaction(client,db=>migrate(db,actor,'move-revision-'+number,req,hash))
    return {review,move,updated}
  }
  const originalTitle=proposed.stages[0].title
  proposed.stages[0].title='Changed current stage'
  const incompatible=await propose(2,2)
  const blocked=await incompatible.review()
  assert(!blocked.compatible&&blocked.conflicts.some(reason=>reason.includes('visited')))
  await assert.rejects(incompatible.move(blocked.hash),/Keep the current/)
  proposed.stages[0].title=originalTitle
  const originalMax=proposed.parameters[0].max
  proposed.parameters[0].max=1
  const originalDefault=proposed.parameters[0].default
  proposed.parameters[0].default=1
  const narrowed=await propose(4,3)
  const denied=await narrowed.review()
  assert(!denied.compatible&&denied.parameterChange)
  await assert.rejects(narrowed.move(denied.hash),/Keep the current/)
  proposed.parameters[0].max=originalMax
  proposed.parameters[0].default=originalDefault
  proposed.stages[1].wait={amount:27,unit:'DAY'}
  const future=await propose(6,4)
  const reviewed=await future.review()
  assert(reviewed.compatible)
  assert.deepEqual(reviewed.changes.map(c=>c.key),['roots'])
  const archiveRace=await Promise.allSettled(['a','b'].map(key=>transaction(client,db=>editProtocol(db,actor,
    'archive-race-'+key,{operation:'ARCHIVE',id:draft.id,version:8}))))
  assert.equal(archiveRace.filter(result=>result.status==='fulfilled').length,1)
  const pinned=await client.protocolEnrollment.findUniqueOrThrow({where:{id:two.id},include:{revision:true}})
  assert.deepEqual(pinned.revision,revision)
  await assert.rejects(transaction(client,db=>previewEnrollment(db,actor,'archived-preview',
    {...input,revisionId:future.updated.id},now)),{code:'P2025'})
  await assert.rejects(future.move(reviewed.hash))
  await changeTemplate('RESTORE',9)
  await assert.rejects(future.move(reviewed.hash),/Keep the current/)
  const fresh=await future.review()
  assert.deepEqual(fresh.visits,reviewed.visits)
  const [moved,replayedMove]=await Promise.all([future.move(fresh.hash),future.move(fresh.hash)])
  assert.deepEqual(replayedMove,moved)
  assert.equal(await client.protocolHistory.count({where:{collectionId,enrollmentId:two.id,kind:'MIGRATION'}}),1)
  assert.deepEqual(await future.move(fresh.hash),moved)
  assert.equal((await client.protocolEnrollment.findUniqueOrThrow({where:{id:two.id}})).revisionId,future.updated.id)
  assert.equal((await client.protocolVisit.findFirstOrThrow({where:{enrollmentId:two.id}})).revisionId,revision.id)
  assert.deepEqual(await client.protocolObligation.findMany({where:{visit:{enrollmentId:two.id}},orderBy:{id:'asc'},
    select:{id:true,actionKey:true,occurrence:true,status:true,dueAt:true,resolvedAt:true}}),fresh.visits[0].obligations)
  const migrationHistory=(await timeline(current.plantInstanceId)).filter(e=>e.href==='/workflows/accessions/'+current.id)
  assert(migrationHistory.some(e=>e.type==='protocol.ENTER'&&e.summary.includes('revision 1')&&e.summary.includes(originalTitle)))
  assert(migrationHistory.some(e=>e.type==='protocol.MIGRATION'&&e.summary.includes('revision 4')&&e.summary.includes(originalTitle+' · previous revision 1')))
  assert(!migrationHistory.some(e=>e.type==='protocol.RETRY'))
  console.log('Accession history kept stage entry on revision 1 and labeled the change to revision 4')
  console.log('Changed stages, incompatible parameter bounds, archived and stale migration reviews and retained deadlines passed')
  const recipe=await client.treatmentDefinition.create({data:{collectionId,name:'Magic Gardener fungus gnat treatment (synthetic)',slug:'fixture',category:'OTHER',
    instructions:'Synthetic test only',applicationMethod:'OTHER',minimumIntervalDays:7,maximumApplications:3,defaultDoseAmount:1,defaultDoseUnit:'ML',defaultWaterVolumeMl:1000}})
  const regimen=await transaction(client,db=>editProtocol(db,actor,'fixture-regimen',{operation:'STARTER',index:4}))
  await transaction(client,db=>editProtocol(db,actor,'fixture-publish-regimen',{operation:'PUBLISH',...regimen}))
  const rx=await client.protocolRevision.findFirstOrThrow({where:{protocolId:regimen.id}})
  for(const finish of ['cancel','apply','closed']) await assert.rejects(transaction(client,async db=>{
    const definition=treatmentExample(false)
    definition.stages[0].actions[0].initial={unit:'DAY',amount:2}
    definition.stages.unshift(...readinessStages('Is the plant ready?',3))
    const draft=await editProtocol(db,actor,'assess-create',{operation:'CREATE',name:'Conditional treatment',kind:'TREATMENT',draft:definition})
    await editProtocol(db,actor,'assess-publish',{operation:'PUBLISH',...draft})
    const revision=await db.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
    const target=await db.plantInstance.create({data:{collectionId,plantDefinitionId,plantId:'ASSESS',instanceType:'ACQUIRED'}})
    const at=(days:number)=>new Date(Date.UTC(2025,1,1+days,12))
    const issue=await db.plantCondition.create({data:{collectionId,plantInstanceId:target.id,category:'OTHER'}})
    const quarantine=await db.plantQuarantine.create({data:{collectionId,plantInstanceId:target.id,
      reason:'Fixture observation',createdByUserId:userId,startDate:at(0),targetReleaseDate:at(30),createdAt:at(0),updatedAt:at(0)}})
    const noteData={collectionId,entityType:'PLANT_INSTANCE',note:'Private fixture context',createdAt:at(0),updatedAt:at(0)}
    const note=await db.note.create({data:{...noteData,entityId:target.id}})
    const unrelated=await db.note.create({data:{...noteData,entityId:(await db.plantInstance.findFirstOrThrow({where:{collectionId,id:{not:target.id}}})).id}})
    const proposal={title:'Pre-treatment check',revisionId:revision.id,singlePlan:{conditionId:issue.id},
      targets:{by:'ACCESSION',ids:[target.id]},values:{recipe:recipe.id,count:1}}
    await previewEnrollment(db,actor,'assess-preview',proposal,at(0))
    const result=await activate(db,actor,'assess-activate','assess-preview',at(0))
    const enrollmentId=result.enrollments[0].id
    const state=()=>db.protocolEnrollment.findUniqueOrThrow({where:{id:enrollmentId},include:{
      treatmentPlan:{include:{steps:true}},visits:{where:{exitedAt:null},include:{obligations:{where:{status:'PENDING'}}}}}})
    const assess=async(answer:string,days:number)=>{
      const current=await state()
      const task=current.visits[0].obligations[0]
      assert.equal(task.kind,'EVALUATE')
      const command={command:'EVALUATE',enrollmentId,version:current.version,taskId:task.id,answer,observedAt:at(days).toISOString(),
        ...(days===0?{noteLink:{id:note.id,updatedAt:note.updatedAt.toISOString()},
          quarantineLink:{id:quarantine.id,updatedAt:quarantine.updatedAt.toISOString()}}:{})}
      if(days===0){
        await assert.rejects(decide(db,actor,'wrong-note',{...command,noteLink:{id:unrelated.id,updatedAt:at(0).toISOString()}},at(days)),/Review the current accession/)
        await assert.rejects(decide(db,actor,'stale-context',{...command,quarantineLink:{id:quarantine.id,updatedAt:at(-1).toISOString()}},at(days)),/Review the current accession/)
      }
      for(let retry=0;retry<2;retry++) await decide(db,actor,'assess-'+days,command,at(days))
      if(days===0){
        const records=await db.protocolEvidence.findMany({where:{obligationId:task.id}})
        assert.equal(records.length,1)
        const snapshot=JSON.stringify(records[0].snapshot)
        assert(!snapshot.includes(note.note)&&!snapshot.includes(quarantine.reason))
        const context=JSON.parse(snapshot).contextRecords
        assert.equal(context.note.id,note.id)
        assert.equal(context.quarantine.id,quarantine.id)
        assert.equal(context.quarantine.status,'ACTIVE')
      }
    }
    const duplicate=()=>previewEnrollment(db,actor,'assess-other',{...proposal,singlePlan:undefined,revisionId:rx.id},at(0))
    await assert.rejects(previewEnrollment(db,actor,'assess-same-issue',proposal,at(0)),/ongoing plan for this condition/)
    assert.equal((await state()).treatmentPlan!.steps.length,0)
    await assert.rejects(duplicate(),/existing treatment plans/)
    for(const [day,answer] of [[0,'Uncertain'],[3,'Not ready']] as const){
      await assess(answer,day)
      await advance(db,collectionId,enrollmentId,'system:protocol-clock',at(day+2))
      assert.equal((await state()).visits[0].stageKey,'reassess')
      await advance(db,collectionId,enrollmentId,'system:protocol-clock',at(day+3))
      assert.equal((await state()).visits[0].stageKey,'readiness')
      assert.equal((await state()).treatmentPlan!.steps.length,0)
      await assert.rejects(duplicate(),/existing treatment plans/)
    }
    await assess('Ready',6)
    const ready=await state()
    assert.equal(ready.treatmentPlan!.steps.length,1)
    assert.equal(+ready.treatmentPlan!.steps[0].scheduledAt,+at(8))
    assert.equal(ready.treatmentPlan!.plantConditionId,issue.id)
    if(finish==='cancel'){
      await decide(db,actor,'assess-cancel',{command:'CANCEL',enrollmentId,version:ready.version,reason:'Stop before application'},at(7))
      const stopped=await state()
      assert.equal(stopped.treatmentPlan!.status,'CANCELLED')
      assert.equal(stopped.treatmentPlan!.steps[0].status,'CANCELLED')
      assert.equal(await db.treatmentApplication.count({where:{plantInstanceId:target.id}}),0)
      assert.equal((await duplicate()).count,1)
    }else{
      const form=new FormData()
      for(const [key,value] of Object.entries({plantInstanceId:target.id,treatmentDefinitionId:recipe.id,
        doseAmount:'1',doseUnit:'ML',waterVolumeMl:'1000',applicationMethod:'OTHER',
        physicallyApplied:'on',timingReviewed:'on',acknowledgeWarnings:'on',
        appliedAt:at(9).toISOString().slice(0,16),idempotencyKey:'assess-application'})) form.set(key,value)
      form.set('planStep:'+target.id,ready.treatmentPlan!.steps[0].id)
      const user=await db.user.findUniqueOrThrow({where:{id:userId}})
      const collection=await db.collection.findUniqueOrThrow({where:{id:collectionId}})
      if(finish==='closed'){
        await db.plantCondition.update({where:{id:issue.id},data:{status:'RESOLVED',resolvedAt:at(8)}})
        await assert.rejects(recordBatchTreatmentApplicationsService(db,{user,collection},form),/linked plant condition/)
        assert.equal(await db.treatmentApplication.count({where:{plantInstanceId:target.id}}),0)
        assert.deepEqual(await state(),ready)
        throw Error('Discard pre-treatment assessment fixture')
      }
      for(let retry=0;retry<2;retry++) await recordBatchTreatmentApplicationsService(db,{user,collection},form)
      const completed=await state()
      assert.equal(completed.status,'COMPLETED')
      assert.equal(completed.visits.length,0)
      assert.equal(completed.treatmentPlan!.status,'COMPLETED')
      assert.equal(completed.treatmentPlan!.finalOutcome,null)
      assert.equal(completed.treatmentPlan!.steps[0].status,'COMPLETED')
      const applications=await db.treatmentApplication.findMany({where:{plantInstanceId:target.id},include:{outcomes:true}})
      assert.equal(applications.length,1)
      assert.equal(applications[0].plantConditionId,issue.id)
      assert.equal((await db.treatmentApplicationBatchItem.findUniqueOrThrow({
        where:{id:applications[0].treatmentApplicationBatchItemId!}})).plantConditionId,issue.id)
      assert.equal(applications[0].outcomes.length,0)
    }
    assert.deepEqual(await db.plantCondition.findUniqueOrThrow({where:{id:issue.id}}),issue)
    assert.deepEqual(await db.plantQuarantine.findUniqueOrThrow({where:{id:quarantine.id}}),quarantine)
    assert.equal(await db.protocolEvidence.count({where:{obligation:{visit:{enrollmentId}},sourceType:'EVALUATE'}}),3)
    throw Error('Discard pre-treatment assessment fixture')
  }),/Discard pre-treatment assessment fixture/)
  console.log('Readiness, repeated deferral, delayed first step, duplicate-plan rejection, cancellation and completion without inferring outcome or releasing quarantine passed')
  await checkTreatmentSafety(client,actor,rx.id,plantDefinitionId)
  for(const [field,value,error] of [['interval',5,/minimum/],['count',4,/application limit/]] as const){
    const unsafe=migrationDefinition(rx.definition)
    unsafe.parameters.find(p=>p.key==='recipe')!.default=recipe.id
    unsafe.parameters.find(p=>p.key===field)!.default=value
    const create=await transaction(client,db=>editProtocol(db,actor,'unsafe-create-'+field,
      {operation:'CREATE',name:'Unsafe defaults',kind:'TREATMENT',draft:unsafe}))
    await assert.rejects(transaction(client,db=>editProtocol(db,actor,'unsafe-publish-'+field,
      {operation:'PUBLISH',...create})),error)
    assert.equal(await client.protocolRevision.count({where:{protocolId:create.id}}),0)
    await transaction(client,db=>editProtocol(db,actor,'unsafe-delete-'+field,{operation:'DELETE',...create}))
  }
  console.log('Unsafe default count and interval rejected before publication without creating revisions')
  for(let i=0;i<66;i++) await plant('BATCH-'+i)
  const selection={...input,revisionId:rx.id,values:{recipe:recipe.id}}
  await assert.rejects(transaction(client,db=>previewEnrollment(db,actor,'unsafe-preview',{...selection,
    values:{...selection.values,interval:5}},now)),/minimum/)
  const start=new Date(+now-28*86400000)
  const trial=(accession:string,values:unknown=selection.values)=>client.$transaction(async tx=>{
    await tx.$executeRaw`SET TRANSACTION READ ONLY`
    return forecast(tx,actor,rx.protocolId,accession,rx.definition,values,start)
  })
  const hypothetical=await trial('')
  assert(hypothetical.warnings.some(w=>w.includes('Select an accession')))
  assert.equal(hypothetical.minimumDays,7)
  assert(hypothetical.resolved.includes(recipe.name+' · 3 projected applications'))
  const actualTrial=await trial('BATCH-0')
  assert.equal(actualTrial.recipe?.id,recipe.id)
  assert(!actualTrial.warnings.some(w=>w.includes('Select an accession')))
  await assert.rejects(trial('BATCH-0',{recipe:recipe.id,interval:5}),/minimum/)
  await assert.rejects(trial('BATCH-0',{recipe:'missing-recipe'}))
  const review=await transaction(client,db=>previewEnrollment(db,actor,'preview-regimen',selection,start))
  await transaction(client,db=>activate(db,actor,'activate-regimen','preview-regimen',start))
  await assert.rejects(trial('BATCH-0'),/existing treatment plans/)
  console.log('Read-only treatment simulation resolved recipe, count, minimum interval, missing reference and existing plan')
  {
    const enrolled=await client.protocolEnrollment.findFirstOrThrow({where:{revisionId:rx.id,plantInstanceId:review.members[0].id}})
    const planId=enrolled.treatmentPlanId!
    const steps=()=>client.treatmentPlanStep.findMany({where:{treatmentPlanId:planId},orderBy:{id:'asc'},
      select:{id:true,status:true,scheduledAt:true}})
    const original=await steps()
    assert(original.length>0)
    const compete=async(command:'PAUSE'|'RESUME',version:number,preview?:string)=>{
      const changes=await Promise.allSettled(['a','b'].map(key=>transaction(client,db=>decide(db,actor,
        'rx-'+command+'-'+key,{enrollmentId:enrolled.id,version,...(command==='PAUSE'?
          {command,reason:'Timing review'}:{command,preview})},command==='PAUSE'?start:now))))
      const saved=changes.filter(change=>change.status==='fulfilled')
      const rejected=changes.filter(change=>change.status==='rejected')
      assert.equal(saved.length,1)
      assert.equal(rejected.length,1)
      assert.match(rejected[0].reason.message,/updated enrollment/)
      assert.equal(await client.protocolHistory.count({where:{collectionId,enrollmentId:enrolled.id,kind:command}}),1)
      return saved[0].value
    }
    const paused=await compete('PAUSE',enrolled.version)
    const status=async()=>(await client.treatmentPlan.findUniqueOrThrow({where:{id:planId}})).status
    assert.equal(await status(),'PAUSED')
    assert.equal((await workflowInsights(client,collectionId,now)).lateTreatment,67)
    assert.equal((await view({attention:'lateTreatment'})).total,67)
    assert.equal((await workflowInsights(client,'outside',now)).open,0)
    const preview=await transaction(client,db=>resumePreview(db,collectionId,enrolled.id,now))
    assert(preview.pending.some(t=>t.kind==='TREAT'&&t.overdue&&+t.due===+original[0].scheduledAt))
    await compete('RESUME',paused.version,preview.digest)
    assert.equal(await status(),'ACTIVE')
    assert.deepEqual(await steps(),original)
    assert.equal(await client.treatmentApplication.count(),0)
    console.log('Paused treatment kept the original overdue step and resumed without application or timing changes')
  }
  const plans=new Map<number,Map<string,string>>()
  const batch=async(day:number,dose=1,confirm=true,timing=true,interruptAt?:'before'|'after',override?:{strength?:string;appliedAt?:string})=>{
    if(!plans.has(day)){
      const steps=await client.treatmentPlanStep.findMany({where:{collectionId,status:'PENDING',treatmentDefinitionId:recipe.id},
        include:{plan:true}})
      plans.set(day,new Map(steps.map(s=>[s.plan.plantInstanceId,s.id])))
    }
    const fd=new FormData()
    if(confirm) fd.set('physicallyApplied','on')
    if(timing) fd.set('timingReviewed','on')
    review.members.filter((_,i)=>day===26?i===67:day!==10||i!==67).forEach(m=>{
      fd.append('plantInstanceId',m.id)
      fd.set('planStep:'+m.id,plans.get(day)!.get(m.id)!)
    })
    fd.set('treatmentDefinitionId',recipe.id)
    fd.set('doseAmount',String(dose))
    fd.set('doseUnit','ML')
    fd.set('waterVolumeMl','1000')
    if(day===1) fd.set('individualVolumeMl:'+review.members[0].id,'12.5')
    fd.set('applicationMethod','OTHER')
    fd.set('acknowledgeWarnings','on')
    fd.set('idempotencyKey','fixture-'+day)
    const date=new Date(+start+day*86400000)
    fd.set('appliedAt',date.toISOString().slice(0,10)+'T12:00')
    for(const [key,value] of Object.entries(override??{})) fd.set(key,value)
    if(interruptAt){
      assert.equal(day,10)
      const child=spawnSync(process.execPath,['--import','tsx','scripts/check-protocol-interruption.ts',
        interruptAt,collectionId,userId,'batch'],{input:JSON.stringify([...fd.entries()]),encoding:'utf8',timeout:60000,
        env:{NODE_ENV:'test',PATH:process.env.PATH,DATABASE_URL:url.href}})
      assert.equal(child.status,interruptAt==='before'?81:82,child.error?.message||child.stderr)
      return
    }
    const submit=(db:import('../lib/protocols/store').DB)=>recordBatchTreatmentApplicationsService(db,{collection:{id:collectionId,slug:'protocol-fixture'},
      user:{id:userId,email:'protocol@example.invalid',role:'USER'}},fd)
    if(day!==26) return transaction(client,submit)
    // Branch from the 203-application state, then roll back to exercise the dispute path separately.
    await assert.rejects(transaction(client,async db=>{
      await submit(db)
      const group=await campaignSummary(db,collectionId,allRows[0].campaignId,'UTC')
      assert.equal(group?.summary.applications,204)
      assert.equal((await workflowInsights(db,collectionId,now)).lateTreatment,0)
      const plans=await db.treatmentPlan.findMany({where:{collectionId,protocolEnrollment:{revisionId:rx.id}},
        select:{finalOutcome:true,plantInstanceId:true,steps:{where:{status:'COMPLETED'},select:{id:true}}}})
      assert.equal(plans.length,68)
      assert(plans.every(p=>p.steps.length===3&&p.finalOutcome===null))
      assert.equal(await db.treatmentApplicationOutcome.count(),0)
      const last=await db.treatmentApplicationBatch.findUniqueOrThrow({where:{collectionId_idempotencyKey:{collectionId,idempotencyKey:'fixture-26'}},include:{items:true}})
      assert.deepEqual(last.items.map(i=>i.plantInstanceId),[review.members[67].id])
      throw Error('Verified separate catch-up')
    }),/Verified separate catch-up/)
  }
  await assert.rejects(batch(1,1,false),/actually occurred/)
  await client.collectionMembership.updateMany({where:actor,data:{role:'LOGGER'}})
  await assert.rejects(batch(1),/membership/)
  await client.collectionMembership.updateMany({where:actor,data:{role:'MANAGER'}})
  await assert.rejects(batch(1,2),/concentration/)
  await assert.rejects(batch(1,1,true,true,undefined,{strength:'double'}),/strength label/)
  await assert.rejects(batch(1,1,true,true,undefined,{appliedAt:'invalid'}),/local treatment time/)
  assert.equal(await client.treatmentApplication.count(),0)
  console.log('Invalid application time and conflicting strength rejected without recording the batch')
  assert.equal(await client.treatmentApplicationBatch.count(),0)
  await Promise.all([batch(1),batch(1)])
  await batch(1)
  assert.equal(await client.treatmentApplication.count(),68)
  assert.equal(await client.treatmentApplication.count({where:{waterVolumeMl:{not:null}}}),0)
  const measured=(await client.treatmentApplication.findMany()).filter(row=>measuredVolume(row.safetySnapshotJson)!==null)
  assert.equal(measured.length,1)
  assert.equal(measured[0].plantInstanceId,review.members[0].id)
  assert.equal(measuredVolume(measured[0].safetySnapshotJson),12.5)
  assert.equal(review.members.length,68)
  const pages=await Promise.all(['0','1','2'].map(page=>view({revision:rx.id,sort:'accession',page})))
  assert.deepEqual(pages.map(p=>p.rows.length),[25,25,18])
  assert(pages.every(p=>p.total===68&&p.accessions===68&&p.campaigns===1))
  const allRows=pages.flatMap(p=>p.rows)
  const treatmentGroup=await campaignSummary(client,collectionId,allRows[0].campaignId,'UTC')
  assert.equal(treatmentGroup?.summary.applications,68)
  assert.equal(treatmentGroup?.summary.accessions,68)
  assert.equal(new Set(allRows.map(r=>r.id)).size,68)
  assert(allRows.every(r=>r.completed===1&&r.planned!=null))
  await assert.rejects(batch(10,1,true,false),/Review late application timing/)
  assert.equal(await client.treatmentApplication.count(),68)
  const recorded=async()=>Promise.all([
    client.treatmentApplicationBatch.count({where:{collectionId}}),
    client.treatmentApplication.count({where:{collectionId}}),
    client.domainEvent.count({where:{collectionId,eventType:'treatment.applied'}}),
    client.domainEvent.count({where:{collectionId,eventType:'treatment.batch_applied'}}),
    client.protocolEvidence.count({where:{collectionId,sourceType:'TreatmentApplication'}}),
    client.treatmentPlanStep.count({where:{collectionId,status:'COMPLETED'}})
  ])
  await batch(10,1,true,true,'before')
  assert.deepEqual(await recorded(),[1,68,68,1,68,68])
  await batch(10,1,true,true,'after')
  assert.deepEqual(await recorded(),[2,135,135,2,135,135])
  await batch(10)
  assert.deepEqual(await recorded(),[2,135,135,2,135,135])
  console.log('Treatment request exit before commit rolled back. Lost response after commit replayed without duplicate facts, events or progress.')
  assert.equal((await campaignSummary(client,collectionId,allRows[0].campaignId,'UTC'))?.summary.applications,135)
  assert.equal(await client.treatmentApplication.count({where:{plantInstanceId:review.members[67].id}}),1)
  const delayed=await client.treatmentApplication.findFirstOrThrow({where:{plantInstanceId:review.members[0].id},orderBy:{appliedAt:'desc'}})
  const evidence=await client.protocolEvidence.findFirstOrThrow({where:{sourceType:'TreatmentApplication',sourceId:delayed.id}})
  assert.equal((evidence.snapshot as {timingReviewed:boolean}).timingReviewed,true)
  assert((evidence.snapshot as {delayDays:number}).delayDays>0)
  const applicationTimeline=(await timeline(delayed.plantInstanceId)).filter(e=>e.sourceId===delayed.id&&e.type==='treatment.applied')
  assert.equal(applicationTimeline.length,1)
  assert.equal(applicationTimeline[0].workflowLinks?.length,1)
  assert(!(await timeline(delayed.plantInstanceId,false)).some(e=>e.sourceId===delayed.id))
  const nextDose=await client.treatmentPlanStep.findFirstOrThrow({where:{treatmentPlanId:delayed.treatmentPlanId!,status:'PENDING'}})
  assert(+nextDose.scheduledAt>=+delayed.appliedAt+7*86400000)
  await assert.rejects(batch(12),/timing|interval|eligible|P2025|found/i)
  assert.equal(await client.treatmentApplication.count(),135)
  const batchStart=performance.now()
  await batch(18)
  const batchElapsed=Math.round(performance.now()-batchStart)
  const batches=await client.treatmentApplicationBatch.findMany({orderBy:{appliedAt:'asc'},include:{items:true}})
  assert.deepEqual(batches.map(b=>b.items.length),[68,67,68])
  for(const [index,b] of batches.entries()){
    assert.deepEqual(b.items.map(i=>i.plantInstanceId).sort(),review.members.slice(0,index===1?67:68).map(m=>m.id).sort())
    assert.equal((b.sharedValuesJson as {waterVolumeMl:number}).waterVolumeMl,1000)
  }
  assert.equal(await client.treatmentApplication.count({where:{plantInstanceId:review.members[67].id}}),2)
  assert.equal(await client.protocolEvidence.count({where:{sourceType:'TreatmentApplication'}}),203)
  assert.equal(await client.protocolEnrollment.count({where:{revisionId:rx.id,status:'ACTIVE'}}),68)
  assert.equal(await client.treatmentPlanStep.count({where:{status:'PENDING'}}),1)
  const counts=await workflowInsights(client,collectionId,now)
  console.log('Third application batch including enrollment reconciliation for 68 plants in ms',batchElapsed)
  assert.equal(counts.lateTreatment,1)
  assert.equal((await view({attention:'lateTreatment'})).total,1)
  for(const attention of ['conflict','lateEvaluation','substrate'] as const)
    assert.equal((await view({attention})).total,counts[attention])
  await batch(26)
  assert.equal((await workflowInsights(client,collectionId,now)).lateTreatment,1)
  console.log('Workflow insights matched dashboard filters and excluded paused, completed and out-of-scope applications')
  console.log('Separate catch-up completed 204 applications without assuming an outcome. Restored omission for dispute checks.')
  const second=await client.treatmentApplication.findFirstOrThrow({where:{plantInstanceId:review.members[0].id},orderBy:{appliedAt:'asc'},skip:1})
  const initial=await client.protocolEnrollment.findUniqueOrThrow({where:{treatmentPlanId:second.treatmentPlanId!}})
  await assert.rejects(transaction(client,async db=>{
    const campaign=initial.campaignId
    const another=await db.treatmentApplication.findFirstOrThrow({where:{collectionId,plantInstanceId:review.members[1].id}})
    assert.notEqual(another.id,second.id)
    await db.treatmentApplicationOutcome.createMany({data:[
      {collectionId,treatmentApplicationId:second.id,observedAt:second.appliedAt,effectiveness:'SLIGHT',outcome:'NO_CHANGE'},
      {collectionId,treatmentApplicationId:second.id,observedAt:now,effectiveness:'HIGH',outcome:'IMPROVED'},
      {collectionId,treatmentApplicationId:another.id,observedAt:now,effectiveness:'UNCERTAIN',outcome:'UNKNOWN'},
    ]})
    assert.deepEqual((await campaignSummary(db,collectionId,campaign,'UTC'))?.summary.outcomes,[])
    const totals=await campaignSummary(db,collectionId,campaign,'UTC',0,now,true)
    assert(totals)
    assert.equal(totals.summary.applications,203)
    assert.deepEqual(totals.summary.outcomes,[{outcome:'IMPROVED',count:1},{outcome:'UNKNOWN',count:1},{outcome:null,count:201}])
    throw Error('Outcome count verified')
  }),/Outcome count verified/)
  const request={planId:second.treatmentPlanId,applicationId:second.id,updatedAt:second.updatedAt.toISOString(),
    recordedInError:true,reason:'Incorrect second application',enrollmentVersion:initial.version}
  const invalidate=(input=request)=>transaction(client,db=>voidRegimenApplication(db,actor,'void-second',input,now))
  await assert.rejects(invalidate({...request,recordedInError:false}))
  await assert.rejects(invalidate({...request,enrollmentVersion:initial.version-1}),{code:'P2025'})
  await assert.rejects(invalidate({...request,updatedAt:new Date(0).toISOString()}),{code:'P2025'})
  await client.collectionMembership.updateMany({where:actor,data:{role:'GARDENER'}})
  await assert.rejects(invalidate(),/membership/)
  await client.collectionMembership.updateMany({where:actor,data:{role:'MANAGER'}})
  assert.equal(await client.treatmentApplication.count({where:{voidedAt:{not:null}}}),0)
  assert.deepEqual(await invalidate(),await invalidate())
  assert.equal(await client.treatmentApplication.count({where:{voidedAt:null}}),202)
  assert.equal(await client.treatmentApplication.count({where:{plantInstanceId:review.members[0].id,voidedAt:null}}),2)
  assert.equal(await client.treatmentApplication.count({where:{plantInstanceId:review.members[1].id,voidedAt:null}}),3)
  assert.equal(await client.treatmentApplicationBatchItem.count({where:{status:'VOIDED'}}),1)
  assert.equal(await client.domainEvent.count({where:{aggregateId:second.id,eventType:'treatment.application_voided'}}),1)
  assert.equal(await client.auditLog.count({where:{entityId:second.id,action:'VOID_TREATMENT_APPLICATION'}}),1)
  await assert.rejects(client.treatmentApplication.update({where:{id:second.id},data:{voidedAt:null,voidReason:null,voidedByUserId:null}}),/immutable/)
  console.log('Scoped application void retained original records, invalidated one batch item and rejected stale or unauthorized submissions')
  assert.equal(await client.treatmentPlanStep.count({where:{status:'COMPLETED'}}),202)
  assert.equal(await client.protocolEnrollment.count({where:{revisionId:rx.id,status:'BLOCKED'}}),1)
  assert.equal(await client.protocolEvidence.count({where:{sourceType:'TreatmentApplication'}}),203)
  await assert.rejects(guardAccessions(client,collectionId,[review.members[0].id],true),/retains/)
  await assert.rejects(guardAccessions(client,collectionId,[review.members[1].id]),/active/)
  const disputed=await client.protocolEnrollment.findFirstOrThrow({where:{treatmentPlanId:second.treatmentPlanId!}})
  const retirement={enrollmentId:disputed.id,version:disputed.version,decision:'RETIRE',reason:'Insufficient evidence'}
  const reconcile=()=>transaction(client,db=>resolveCorrection(db,actor,'resolve-treatment',retirement,new Date()))
  const [retired,replayedRetirement]=await Promise.all([reconcile(),reconcile()])
  assert.deepEqual(retired,replayedRetirement)
  assert.deepEqual(await reconcile(),retired)
  assert.equal(await client.treatmentPlanStep.count({where:{treatmentPlanId:second.treatmentPlanId!,status:'DISPUTED'}}),1)
  assert.equal(await client.treatmentPlanStep.count({where:{treatmentPlanId:second.treatmentPlanId!,status:'COMPLETED'}}),2)
  assert.equal(await client.protocolEnrollment.count({where:{id:disputed.id,status:'RETIRED',nextWakeAt:null}}),1)
  assert.equal(await client.treatmentApplication.count(),203)
  const afterRetirement=await campaignSummary(client,collectionId,disputed.campaignId,'UTC',0,now,true)
  assert(afterRetirement)
  assert.equal(afterRetirement.summary.retired,1)
  assert.equal(afterRetirement.summary.applications,202)
  assert.deepEqual(afterRetirement.summary.outcomes,[{outcome:null,count:202}])
  const group=afterRetirement.summary.groups.find(g=>g.status==='RETIRED')
  assert(group?.ended)
  const archived=await view({tab:'history',status:group.status,campaign:disputed.campaignId,revision:group.revision,stage:group.stage!})
  assert.deepEqual(archived.rows.map(row=>row.id),[disputed.id])
  assert.equal(archived.rows[0].completed,2)
  console.log('Latest outcomes counted once, voided dose excluded and retired campaign group matched history')
  const clockClient=new PrismaClient({datasourceUrl:workerUrl.href})
  try {
    const due=await getCareQueue(clockClient,{...scope,digestOnly:true,userId,now:new Date(+now+30*86400000)})
    assert.equal(due.filter(i=>i.taskType==='TREATMENT').length,1)
    const visible=await getCareQueue(client,{...scope,userId,now:new Date(+now+30*86400000)})
    assert.deepEqual(due.map(i=>i.key).sort(),visible.map(i=>i.key).sort())
    await lifecycle(client,clockClient,actor,future.updated.id)
    await inspectionChecks(client,clockClient,actor)
    await correctionChecks(client,clockClient)
    for(let i=0;i<2;i++) assert.equal((await tickProtocols(clockClient,new Date(+now+3*86400000))).failed,0)
    const outcome=await tickProtocols(clockClient,new Date(+now+3*86400000))
    assert.equal(outcome.failed,0)
    assert.equal(await client.protocolObligation.count({where:{kind:'EVALUATE',status:'PENDING',visit:{enrollment:{revisionId:rx.id}}}}),66)
    const response=await client.protocolObligation.findFirstOrThrow({where:{kind:'EVALUATE',status:'PENDING',
      visit:{enrollment:{revisionId:rx.id}}},include:{visit:{include:{enrollment:true}}}})
    const respondent=response.visit.enrollment
    const observedAt=new Date(+now+3*86400000)
    const later=new Date(+observedAt+1)
    const beforeResponse=await workflowInsights(client,collectionId,later)
    assert(beforeResponse.lateEvaluation>=66)
    assert.equal((await dashboard(client,collectionId,userId,{attention:'lateEvaluation'},'UTC',later)).total,beforeResponse.lateEvaluation)
    await transaction(client,db=>decide(db,actor,'regimen-response',{command:'EVALUATE',enrollmentId:respondent.id,
      taskId:response.id,version:respondent.version,observedAt:observedAt.toISOString(),answer:'Uncertain'},observedAt))
    const assessed=await client.treatmentPlan.findUniqueOrThrow({where:{id:respondent.treatmentPlanId!}})
    assert.equal(assessed.status,'COMPLETED')
    assert.equal(assessed.finalOutcome,null)
    assert.equal(await client.treatmentApplicationOutcome.count(),0)
    assert.equal(await client.protocolObligation.count({where:{kind:'EVALUATE',status:'PENDING',visit:{enrollment:{revisionId:rx.id}}}}),65)
    assert.equal((await workflowInsights(client,collectionId,later)).lateEvaluation,beforeResponse.lateEvaluation-1)
    const delayed=treatmentExample(false)
    const {name,kind,...config}=delayed
    const staged=await transaction(client,db=>editProtocol(db,actor,'delayed-treatment',{operation:'CREATE',
      name:'Delayed treatment',kind,draft:{...config,stages:[{key:'wait',title:'Wait before application',
        wait:{amount:1,unit:'HOUR'},next:'applications'},...config.stages]}}))
    await transaction(client,db=>editProtocol(db,actor,'delayed-publish',{operation:'PUBLISH',...staged}))
    const delayedRevision=await client.protocolRevision.findFirstOrThrow({where:{protocolId:staged.id}})
    const delayPlant=await plant('DELAYED')
    await transaction(client,db=>previewEnrollment(db,actor,'preview-delayed',{...selection,revisionId:delayedRevision.id,
      targets:{by:'ACCESSION',ids:[delayPlant.id]}},now))
    const {enrollments:[delayedEnrollment]}=await transaction(client,db=>activate(db,actor,'activate-delay','preview-delayed',now))
    const readDelayed=()=>client.protocolEnrollment.findUniqueOrThrow({where:{id:delayedEnrollment.id},include:{
      treatmentPlan:{include:{steps:true}}}})
    const at=new Date(+now+3600000)
    await client.collectionMembership.updateMany({where:actor,data:{role:'VIEWER'}})
    assert.equal((await tickProtocols(clockClient,at)).failed,0)
    const stopped=await readDelayed()
    assert.equal(stopped.treatmentPlan?.status,'BLOCKED')
    assert.equal(stopped.treatmentPlan?.steps.length,0)
    const second=await client.user.create({data:{email:'protocol-reviewer@example.invalid',passwordHash:'disabled'}})
    await client.userTwoFactor.create({data:{userId:second.id,enabledAt:now,secretCiphertext:'fixture'}})
    const reviewer={collectionId,userId:second.id}
    await client.collectionMembership.create({data:{...reviewer,status:'ACTIVE',role:'MANAGER'}})
    await assert.rejects(transaction(client,db=>decide(db,reviewer,'retry-revoked',{command:'RETRY',version:stopped.version,
      enrollmentId:stopped.id,reason:'Attempt while original authority remains revoked'},at)),/authority/)
    assert.equal((await readDelayed()).treatmentPlan?.steps.length,0)
    await assert.rejects(clockClient.treatmentPlan.update({where:{id:stopped.treatmentPlanId!},data:{status:'ACTIVE'}}))
    await client.collectionMembership.updateMany({where:actor,data:{role:'MANAGER'}})
    await transaction(client,db=>decide(db,actor,'retry-delayed',{command:'RETRY',version:stopped.version,
      enrollmentId:stopped.id,reason:'Membership restored'},at))
    const retried=await readDelayed()
    assert.equal(retried.treatmentPlan?.steps[0].status,'PENDING')
    await transaction(client,db=>decide(db,actor,'cancel-delayed',{command:'CANCEL',version:retried.version,
      enrollmentId:retried.id,reason:'Cancel test'},at))
    assert.equal((await readDelayed()).treatmentPlan?.steps[0].status,'CANCELLED')
    const photographed=await plant('PHOTO')
    const photoDraft=await transaction(client,db=>editProtocol(db,actor,'photo-draft',{operation:'CREATE',kind:'BOTANICAL',
      name:'Photo review',draft:{category:'Test',description:'Test',outcome:'Review',stages:[{key:'picture',title:'Picture',
        actions:[{key:'image',title:'Photo',kind:'PHOTO'}],evaluation:{question:'Healthy?',photo:'REQUIRED',
          answers:[{label:'Yes',to:'complete'},{label:'Uncertain',to:'complete'}]}}]}}))
    await transaction(client,db=>editProtocol(db,actor,'photo-publish',{operation:'PUBLISH',...photoDraft}))
    const photoRev=await client.protocolRevision.findFirstOrThrow({where:{protocolId:photoDraft.id}})
    await transaction(client,db=>previewEnrollment(db,actor,'photo-preview',{revisionId:photoRev.id,title:'Photo review',
      targets:{by:'ACCESSION',ids:[photographed.id]},values:{}},now))
    const {enrollments:[picture]}=await transaction(client,db=>activate(db,actor,'photo-activate','photo-preview',now))
    const makePhoto=(entityId:string,createdAt:Date)=>client.photo.create({data:{collectionId,entityId,entityType:'PLANT_INSTANCE',
      uploadedByUserId:userId,createdAt,path:'/uploads/example.jpg',filename:'example.jpg'}})
    const image=await makePhoto(photographed.id,now)
    const wrong=await makePhoto(delayPlant.id,now)
    const stale=await makePhoto(photographed.id,new Date(+now-1000))
    const upload=await client.domainEvent.create({data:{collectionId,eventType:'plant.photo_added',aggregateType:'PlantInstance',
      aggregateId:photographed.id,actorUserId:userId,occurredAt:now,visibility:'COLLECTION_MEMBER',payloadJson:{subjectId:image.id},
      idempotencyKey:'photo:'+image.id+':added',processingStatus:'PROCESSED'}})
    await reconcileProtocolEvent(clockClient,upload,now)
    assert.equal((await reconcileApprovedPhotos(clockClient,now)).checked,0)
    await client.photo.updateMany({where:{id:{in:[image.id,wrong.id,stale.id]}},data:{moderationStatus:'APPROVED'}})
    await client.photo.update({where:{id:image.id},data:{nsfwFlagged:true}})
    assert.equal((await reconcileApprovedPhotos(clockClient,now)).checked,0)
    await client.photo.update({where:{id:image.id},data:{nsfwFlagged:false}})
    assert.deepEqual(await reconcileApprovedPhotos(clockClient,now),{checked:1,failed:0})
    assert.equal((await reconcileApprovedPhotos(clockClient,now)).checked,0)
    assert.equal(await client.protocolEvidence.count({where:{sourceId:image.id}}),1)
    const pictureHistory=(await timeline(photographed.id)).filter(e=>e.sourceId===image.id)
    assert.equal(pictureHistory.length,1)
    assert.equal(pictureHistory[0].thumbnailUrl,image.path)
    assert.equal(pictureHistory[0].workflowLinks?.[0].href,'/workflows/accessions/'+picture.id)
    console.log('Approved photo and staff treatment each linked once without exposing restricted application events')
    const question=await client.protocolObligation.findFirstOrThrow({where:{visit:{enrollmentId:picture.id},kind:'EVALUATE'},
      include:{visit:{include:{enrollment:true}}}})
    const evaluateImage=(photoId?:string,answer='Uncertain')=>transaction(client,db=>decide(db,actor,'photo-evaluate-'+answer,{command:'EVALUATE',
      enrollmentId:picture.id,version:question.visit.enrollment.version,taskId:question.id,photoId,observedAt:now.toISOString(),
      answer},now))
    await assert.rejects(evaluateImage())
    await assert.rejects(evaluateImage(wrong.id))
    await assert.rejects(evaluateImage(stale.id))
    const answers=['Uncertain','Yes']
    const evaluations=await Promise.allSettled(answers.map(answer=>evaluateImage(image.id,answer)))
    assert.equal(evaluations.filter(r=>r.status==='fulfilled').length,1)
    const winningAnswer=answers[evaluations.findIndex(r=>r.status==='fulfilled')]
    const recorded=await client.protocolEvidence.findMany({where:{obligationId:question.id}})
    assert.equal(recorded.length,1)
    assert.equal((recorded[0].snapshot as {answer:string}).answer,winningAnswer)
    await evaluateImage(image.id,winningAnswer)
    assert.equal(await client.protocolEvidence.count({where:{obligationId:question.id}}),1)
    console.log('Competing evaluation answers and duplicate treatment submissions preserved exactly one outcome each')
    const beforeRemoval=await client.protocolEnrollment.findUniqueOrThrow({where:{id:picture.id}})
    const photoTasks={collectionId,visit:{enrollmentId:picture.id}}
    await assert.rejects(transaction(client,async db=>{
      await db.photo.delete({where:{collectionId,id:image.id}})
      await reviewCorrection(db,collectionId,userId,'Photo',image.id,'Removed image',now)
      await reviewCorrection(db,collectionId,userId,'Photo',image.id,'Repeated removal',now)
      const after=await db.protocolEnrollment.findUniqueOrThrow({where:{id:picture.id}})
      assert.equal(after.version,beforeRemoval.version+1)
      assert.equal(after.endedAt?.toISOString(),beforeRemoval.endedAt?.toISOString())
      assert.equal(await db.protocolObligation.count({where:{...photoTasks,status:'REVIEW'}}),2)
      assert.equal(await db.protocolEvidence.count({where:{obligation:photoTasks}}),2)
      throw Error('Injected rollback after photo review')
    }),/Injected rollback after photo review/)
    assert.equal(await client.photo.count({where:{id:image.id}}),1)
    assert.equal(await client.protocolObligation.count({where:{...photoTasks,status:'DONE'}}),2)
    console.log('Delayed photo approval, replay, required evidence, accession and stage boundaries passed')
    const ambiguous=await plant('AMBIGUOUS')
    const pair=await transaction(client,db=>editProtocol(db,actor,'pair-draft',{operation:'CREATE',kind:'BOTANICAL',
      name:'Two observations',draft:{category:'Test',description:'Test',outcome:'Review',stages:[{key:'observe',title:'Observe',
        actions:['first','second'].map(key=>({key,title:key,kind:'WATER'})),next:'complete'}]}}))
    await transaction(client,db=>editProtocol(db,actor,'pair-publish',{operation:'PUBLISH',...pair}))
    const pairRev=await client.protocolRevision.findFirstOrThrow({where:{protocolId:pair.id}})
    await transaction(client,db=>previewEnrollment(db,actor,'pair-preview',{revisionId:pairRev.id,title:'Pair',
      targets:{by:'ACCESSION',ids:[ambiguous.id]},values:{}},now))
    const {enrollments:[paired]}=await transaction(client,db=>activate(db,actor,'pair-activate','pair-preview',now))
    const fact=await client.plantCareEvent.create({data:{collectionId,plantInstanceId:ambiguous.id,userId,eventType:'WATERED',performedAt:now}})
    const ambiguousEvent=await client.domainEvent.create({data:{collectionId,eventType:'care.watered',aggregateType:'PlantCareEvent',
      aggregateId:fact.id,actorUserId:userId,occurredAt:now,visibility:'COLLECTION_MEMBER',payloadJson:{},idempotencyKey:'pair-history'}})
    for(const [actorUserId,occurredAt] of [[reviewer.userId,now],[userId,new Date(+now-1000)]] as const){
      const stale=await client.domainEvent.create({data:{collectionId,eventType:'care.watered',aggregateType:'PlantCareEvent',
        aggregateId:fact.id,actorUserId,occurredAt,visibility:'COLLECTION_MEMBER',payloadJson:{},idempotencyKey:'mismatch-'+actorUserId}})
      await reconcileProtocolEvent(clockClient,stale,now)
      assert.equal(await client.protocolHistory.count({where:{enrollmentId:paired.id,kind:'AMBIGUOUS'}}),0)
      assert.equal(await client.protocolEvidence.count({where:{sourceId:fact.id}}),0)
    }
    for(let i=0;i<2;i++) await reconcileProtocolEvent(clockClient,ambiguousEvent,now)
    const matching={visit:{enrollmentId:paired.id}}
    assert.equal(await client.protocolHistory.count({where:{enrollmentId:paired.id,kind:'AMBIGUOUS'}}),2)
    const tasks=await client.protocolObligation.findMany({where:{...matching,status:'PENDING'}})
    assert.equal(tasks.length,2)
    const {version}=await client.protocolEnrollment.findUniqueOrThrow({where:{id:paired.id}})
    const choice={version,enrollmentId:paired.id,eventId:ambiguousEvent.id,taskId:tasks[1].id}
    await assert.rejects(transaction(client,db=>resolveEvidence(db,reviewer,'pair-stale',{...choice,version:version-1},now)))
    for(let i=0;i<2;i++) await transaction(client,db=>resolveEvidence(db,reviewer,'pair-resolve',choice,now))
    await reconcileProtocolEvent(clockClient,ambiguousEvent,now)
    assert.equal(await client.protocolObligation.count({where:{...matching,status:'PENDING',id:tasks[0].id}}),1)
    assert.equal(await client.protocolEvidence.count({where:{sourceId:fact.id,obligationId:tasks[1].id}}),1)
    const manualLink=await client.protocolHistory.findFirstOrThrow({where:{collectionId,enrollmentId:paired.id,
      kind:'PlantCareEvent',details:{path:['sourceId'],equals:fact.id}}})
    assert.notEqual(reviewer.userId,actor.userId)
    assert.equal(manualLink.actorId,actor.userId)
    assert.equal((manualLink.details as {executor:string}).executor,reviewer.userId)
    assert.equal(await client.protocolHistory.count({where:{collectionId,enrollmentId:paired.id,
      kind:'EVIDENCE_SELECTED',actorId:reviewer.userId}}),1)
    console.log('Separate manager linked the original member’s care record once without taking credit for it')
    const afterRevocation=await client.plantCareEvent.create({data:{collectionId,plantInstanceId:ambiguous.id,userId,
      eventType:'WATERED',performedAt:now}})
    const delayedEvent=await client.domainEvent.create({data:{collectionId,eventType:'care.watered',aggregateType:'PlantCareEvent',
      aggregateId:afterRevocation.id,actorUserId:userId,occurredAt:now,visibility:'COLLECTION_MEMBER',payloadJson:{},idempotencyKey:'pair-delayed'}})
    await client.collectionMembership.updateMany({where:actor,data:{role:'VIEWER'}})
    await reconcileProtocolEvent(clockClient,delayedEvent,now)
    await client.collectionMembership.updateMany({where:actor,data:{role:'MANAGER'}})
    assert.equal(await client.protocolEvidence.count({where:{sourceId:afterRevocation.id}}),0)
    assert.equal((await client.protocolEnrollment.findUniqueOrThrow({where:{id:paired.id}})).status,'BLOCKED')
    assert.equal(await client.protocolObligation.count({where:{...matching,status:'PENDING'}}),1)
    const watered=await plant('RETIME')
    const routine=await transaction(client,db=>editProtocol(db,actor,'water-draft',{operation:'CREATE',kind:'BOTANICAL',
      name:'Watering dates',draft:{category:'Test',description:'Test',outcome:'Review',stages:[{key:'water',title:'Water',
        actions:[{key:'water',title:'Water',kind:'WATER',repeat:{count:2,anchor:'COMPLETION',missed:'OUTSTANDING',
          interval:{amount:24,unit:'HOUR'}}}],next:'complete'}]}}))
    await transaction(client,db=>editProtocol(db,actor,'water-publish',{operation:'PUBLISH',...routine}))
    const revisionId=(await client.protocolRevision.findFirstOrThrow({where:{protocolId:routine.id}})).id
    const hour=3600000
    const before=new Date(+now-4*hour)
    await transaction(client,db=>previewEnrollment(db,actor,'water-preview',{revisionId,title:'Watering dates',
      targets:{by:'ACCESSION',ids:[watered.id]},values:{}},before))
    const {enrollments:[enrollment]}=await transaction(client,db=>activate(db,actor,'water-activate','water-preview',before))
    const original=new Date(+now-3*hour), corrected=new Date(+now-hour)
    const water=await client.plantCareEvent.create({data:{collectionId,plantInstanceId:watered.id,userId,eventType:'WATERED',performedAt:original}})
    const event=await client.domainEvent.create({data:{collectionId,eventType:'care.watered',aggregateType:'PlantCareEvent',
      aggregateId:water.id,actorUserId:userId,occurredAt:original,visibility:'COLLECTION_MEMBER',payloadJson:{},idempotencyKey:'water-history'}})
    await reconcileProtocolEvent(clockClient,event,now)
    await transaction(client,async db=>{
      await db.plantCareEvent.update({where:{id:water.id},data:{performedAt:corrected}})
      await reviewCorrection(db,collectionId,userId,'PlantCareEvent',water.id,'Date corrected',now)
    })
    const evidence=await client.protocolEvidence.findFirstOrThrow({where:{sourceId:water.id}})
    const blocked=await client.protocolEnrollment.findUniqueOrThrow({where:{id:enrollment.id}})
    const acceptDate=(performedAt:Date)=>transaction(client,db=>resolveCorrection(db,actor,'water-resolve',{
      enrollmentId:enrollment.id,version:blocked.version,decision:'ACCEPT_DATE',reason:'Verified watering log',
      evidenceId:evidence.id,performedAt:performedAt.toISOString()},now))
    await assert.rejects(acceptDate(original),/changed/)
    await acceptDate(corrected)
    const pending=await client.protocolObligation.findFirstOrThrow({where:{visit:{enrollmentId:enrollment.id},status:'PENDING'}})
    assert.equal(+pending.eligibleAt,+corrected+24*hour)
    const reviewLog=await client.protocolHistory.findFirstOrThrow({where:{collectionId,
      enrollmentId:enrollment.id,kind:'CORRECTION_RESOLVED'}})
    assert.deepEqual((reviewLog.details as {timing:unknown}).timing,
      {original:original.toISOString(),recalculated:pending.eligibleAt.toISOString()})
    assert.equal(await client.protocolEvidence.count({where:{sourceId:water.id,occurredAt:original}}),1)
    console.log('Disputed treatment retirement and watering correction with recalculated eligibility passed')
    {
      const subject=await plant('MOVE-TIMELINE')
      const destination=await client.location.create({data:{collectionId,locationTypeId,name:'New bench',code:'MB'}})
      const draft=await transaction(client,db=>editProtocol(db,actor,'move-create',{operation:'CREATE',name:'Move review',
        kind:'BOTANICAL',draft:{category:'Test',description:'Move to bench',outcome:'Moved',
          parameters:[{key:'bench',type:'LOCATION',label:'Bench'}],
          stages:[{key:'move',title:'Move',actions:[{key:'transfer',title:'Transfer',kind:'MOVE',reference:'bench'}],next:'complete'}]}}))
      await transaction(client,db=>editProtocol(db,actor,'move-publish',{operation:'PUBLISH',...draft}))
      const revision=await client.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
      await transaction(client,db=>previewEnrollment(db,actor,'move-preview',{revisionId:revision.id,title:'Move review',
        targets:{by:'ACCESSION',ids:[subject.id]},values:{bench:destination.id}},now))
      const activated=await transaction(client,db=>activate(db,actor,'move-start','move-preview',now))
      const collection=await client.collection.findUniqueOrThrow({where:{id:collectionId}})
      const user=await client.user.findUniqueOrThrow({where:{id:userId}})
      await transaction(client,db=>movePlantsService(db,{collection,user},{collectionSlug:collection.slug,
        plantInstanceIds:[subject.id],destinationLocationId:destination.id}))
      const event=await client.domainEvent.findFirstOrThrow({where:{collectionId,aggregateId:subject.id,eventType:'plant.location_moved'}})
      await reconcileProtocolEvent(clockClient,event,new Date())
      await reconcileProtocolEvent(clockClient,event,new Date())
      const movements=(await timeline(subject.id)).filter(e=>e.sourceModel==='PlantLocationMove')
      assert.equal(movements.length,1)
      assert.equal(movements[0].workflowLinks?.[0].href,'/workflows/accessions/'+activated.enrollments[0].id)
      console.log('One canonical movement linked to the destination-bound protocol after redelivery')
    }
    await sharedInspectionFixture(client,clockClient,actor,(await plant('SHARED')).id)
    const interruptedPlant=await plant('Z-INTERRUPT')
    const cancelledPlant=await plant('Z-CANCEL')
    await transaction(client,db=>previewEnrollment(db,actor,'clock-race-preview',{title:'Clock recovery',
      revisionId:clockRevision.id,values:{},targets:{by:'ACCESSION',ids:[interruptedPlant.id,cancelledPlant.id]}},now))
    const raceBatch=await transaction(client,db=>activate(db,actor,'clock-race-activate','clock-race-preview',now))
    const raceActive=await client.protocolEnrollment.findMany({where:{campaignId:raceBatch.campaignId}})
    const raceFirst=raceActive.find(e=>e.plantInstanceId===interruptedPlant.id)!
    const raceSecond=raceActive.find(e=>e.plantInstanceId===cancelledPlant.id)!
    const nextDay=new Date(+now+36*3600000)
    interrupt('after',raceFirst.id,nextDay)
    const raceCapture=(id:string)=>client.protocolEnrollment.findUniqueOrThrow({where:{id},include:{
      history:{orderBy:{id:'asc'}},visits:{orderBy:{ordinal:'asc'},include:{contributions:true,obligations:true}}}})
    const raceCommitted=await raceCapture(raceFirst.id)
    assert.equal(raceCommitted.visits.length,2)
    assert.equal(raceCommitted.visits[1].stageKey,'review')
    await transaction(client,async db=>{
      await decide(db,actor,'cancel-clock-race',{command:'CANCEL',reason:'Fixture cancel during wake',
        enrollmentId:raceSecond.id,version:raceSecond.version},nextDay)
      // Clock sees the last committed due row while cancellation holds its lock.
      await tickProtocols(clockClient,nextDay)
    })
    const raceCancelled=await raceCapture(raceSecond.id)
    for(const [record,executor] of [[raceCommitted,'system:protocol-clock'],[raceCancelled,userId]] as const){
      const visit=record.visits[0]
      assert(visit.contributions.length)
      for(const [kind,expected] of [['TEMPORARY_CARE_STARTED',userId],['TEMPORARY_CARE_ENDED',executor]]){
        const entries=record.history.filter(row=>row.kind===kind)
        assert.equal(entries.length,1)
        assert.equal(entries[0].actorId,expected)
        const details=entries[0].details as {visitId:string;contributions:{id:string;dimension:string;visitId:string}[]}
        assert.equal(details.visitId,visit.id)
        assert.deepEqual(details.contributions,visit.contributions.map(({id,dimension,visitId})=>({id,dimension,visitId})))
      }
    }
    assert.equal(raceCancelled.status,'CANCELLED')
    assert.equal(raceCancelled.visits.length,1)
    assert(raceCancelled.visits[0].contributions.every(c=>c.endsAt))
    await clockClient.$disconnect()
    await tickProtocols(clockClient,nextDay)
    assert.deepEqual(await raceCapture(raceFirst.id),raceCommitted)
    assert.deepEqual(await raceCapture(raceSecond.id),raceCancelled)
    console.log('Worker exit before and after commit, cancellation under clock contention and restart passed')
    const retryPlant=await plant('CLOCK-RETRY')
    const early=new Date('2005-01-01T12:00:00Z')
    await transaction(client,db=>previewEnrollment(db,actor,'retry-seed',{title:'Interrupted transition',
      revisionId:clockRevision.id,values:{},targets:{by:'ACCESSION',ids:[retryPlant.id]}},early))
    const retryGroup=await transaction(client,db=>activate(db,actor,'retry-activate','retry-seed',early))
    const retryId=retryGroup.enrollments[0].id
    const loadRetry=()=>client.protocolEnrollment.findUniqueOrThrow({where:{collectionId,id:retryId}})
    let interrupted=0
    const failingClock=clockClient.$extends({query:{protocolVisit:{
      async create({args,query}){
        const visit=await query(args)
        if(visit.enrollmentId===retryId&&visit.stageKey==='review'){
          interrupted++
          throw Error('Synthetic interruption after entering the next stage')
        }
        return visit
      },
    }}})
    for(let attempt=1;attempt<=5;attempt++){
      const at=(await loadRetry()).nextWakeAt!
      assert(at)
      assert.deepEqual(await tickProtocols(failingClock as unknown as PrismaClient,at),{advanced:0,failed:1})
      const row=await loadRetry()
      assert.equal(interrupted,attempt)
      assert.equal(row.attempts,attempt)
      assert.equal(row.status,attempt===5?'BLOCKED':'ACTIVE')
      assert.equal(row.nextWakeAt?.getTime()??null,attempt===5?null:+at+60000*2**attempt)
      const visit={collectionId,enrollmentId:retryId}
      assert.equal(await client.protocolVisit.count({where:visit}),1)
      assert.equal(await client.protocolHistory.count({where:{...visit,kind:'CLOCK_FAILED'}}),attempt)
      assert.equal(await client.protocolHistory.count({where:{...visit,kind:'TRANSITION'}}),0)
      assert.equal(await client.protocolContribution.count({where:{collectionId,visit,endsAt:null}}),attempt===5?0:1)
    }
    await client.collectionMembership.updateMany({where:actor,data:{role:'GARDENER'}})
    const blockedRetry=await loadRetry()
    await assert.rejects(transaction(client,db=>decide(db,actor,'unprivileged-retry',{command:'RETRY',
      enrollmentId:retryId,version:blockedRetry.version,reason:'Test role restriction'},now)),/membership/)
    assert.deepEqual(await loadRetry(),blockedRetry)
    await client.collectionMembership.updateMany({where:actor,data:{role:'MANAGER'}})
    console.log('Five interrupted transitions rolled back, backed off and blocked pending manager retry.')
  } finally { await clockClient.$disconnect() }
  const legacyPlant=await plant('ARCHIVE')
  const template=await client.workflowTemplate.create({data:{collectionId,name:'Historical custom checklist'}})
  await client.workflowTemplate.create({data:{collectionId,name:'Unused starter',isBuiltIn:true}})
  const run=await client.workflowRun.create({data:{collectionId,templateId:template.id,title:'Unfinished',startedByUserId:userId,
    plants:{create:{collectionId,plantInstanceId:legacyPlant.id}},
    steps:{create:{collectionId,stepType:'WATER',title:'Interrupted',status:'COMPLETING',notes:'Check prior work'}}}})
  const completed=await client.workflowRun.create({data:{collectionId,title:'Finished',startedByUserId:userId,status:'COMPLETED'}})
  const retire=(r=run)=>transaction(client,tx=>retireLegacyRun(tx,{...actor,runId:r.id,updatedAt:r.updatedAt,reason:'Reviewed original work'}))
  await assert.rejects(retire(completed),/changed/)
  const interrupted=await client.workflowRun.create({data:{collectionId,title:'Closed with interrupted evidence',
    startedByUserId:userId,status:'CANCELLED',cancelledAt:now,steps:{create:{collectionId,stepType:'WATER',
      title:'Interrupted',status:'COMPLETING',notes:'Confirm factual state',createdRecordId:'historical-reference'}}},
    include:{steps:true}})
  const acknowledge=(r=interrupted)=>transaction(client,tx=>acknowledgeInterruption(tx,{...actor,runId:r.id,
    updatedAt:r.updatedAt,reason:'Checked the linked record'}))
  {
    const form=new FormData()
    for(const [key,value] of Object.entries({collectionSlug:'protocol-fixture',runId:run.id,updatedAt:run.updatedAt.toISOString(),
      disposition:'retire',reviewed:'on',reason:'Checked existing records'})) form.set(key,value)
    assert.equal(legacyReviewRequest(form).disposition,'retire')
    form.set('disposition','acknowledge')
    assert.equal(legacyReviewRequest(form).disposition,'acknowledge')
    for(const key of [...form.keys()]){
      const value=String(form.get(key))
      form.append(key,value)
      assert.throws(()=>legacyReviewRequest(form))
      form.delete(key)
      assert.throws(()=>legacyReviewRequest(form))
      form.set(key,value)
    }
    form.set('disposition','unknown')
    assert.throws(()=>legacyReviewRequest(form))
    assert.equal(legacyReviewNote('invalid'),null)
    assert.equal(legacyReviewNote('{"reason":42}'),null)
    const staff=await client.user.findUniqueOrThrow({where:{email:'protocol-reviewer@example.invalid'}})
    const member=await client.collectionMembership.findFirstOrThrow({where:{collectionId,userId:staff.id}})
    const where={id:member.id}
    try{
      for(const role of ['VIEWER','LOGGER','GARDENER','MANAGER']){
        await client.collectionMembership.update({where,data:{role,status:role==='MANAGER'?'PENDING':'ACTIVE'}})
        for(const [decision,original] of [[retireLegacyRun,run],[acknowledgeInterruption,interrupted]] as const){
          await assert.rejects(transaction(client,tx=>decision(tx,{collectionId,userId:staff.id,runId:original.id,
            updatedAt:original.updatedAt,reason:'Not authorized'})),/Active membership/)
        }
      }
    }finally{
      await client.collectionMembership.update({where,data:{role:member.role,status:member.status}})
    }
    assert.equal(await client.auditLog.count({where:{entityId:{in:[run.id,interrupted.id]},
      action:{in:['RETIRE_LEGACY_RUN','REVIEW_LEGACY_INTERRUPTION']}}}),0)
    console.log('Explicit archive decisions required. Nonmanagers and inactive managers could not change historical runs.')
  }
  const pendingIds=async()=> (await pendingLegacyReviews(client,collectionId,0)).map(row=>row.id)
  assert.ok((await pendingIds()).includes(interrupted.id))
  for(const effect of [{outputJson:{result:'unknown'}},{createdRecordId:'possible'},{completedAt:now}]){
    const partial=await client.workflowRun.create({data:{collectionId,title:'Partial evidence',status:'CANCELLED',
      startedByUserId:userId,steps:{create:{collectionId,stepType:'WATER',title:'Check',status:'SKIPPED',...effect}}},
      include:{steps:true}})
    assert.ok((await pendingIds()).includes(partial.id))
    await acknowledge(partial)
    assert.ok(!(await pendingIds()).includes(partial.id))
    assert.deepEqual(await client.workflowRun.findUnique({where:{id:partial.id},include:{steps:true}}),partial)
  }
  await assert.rejects(acknowledge({...interrupted,updatedAt:new Date(0)}),/changed/)
  await assert.rejects(acknowledge({...interrupted,id:run.id,updatedAt:run.updatedAt}),/changed/)
  const reviews=await Promise.allSettled([acknowledge(),acknowledge()])
  assert.equal(reviews.filter(r=>r.status==='fulfilled').length,1)
  assert.ok(!(await pendingIds()).includes(interrupted.id))
  assert.deepEqual(await client.workflowRun.findUnique({where:{id:interrupted.id},include:{steps:true}}),interrupted)
  assert.equal(await client.auditLog.count({where:{entityId:interrupted.id,action:'REVIEW_LEGACY_INTERRUPTION'}}),1)
  await assert.rejects(guardAccessions(client,collectionId,[legacyPlant.id]),/active/)
  await retire()
  await assert.rejects(retire(),/changed/)
  await guardAccessions(client,collectionId,[legacyPlant.id])
  await assert.rejects(client.plantInstance.delete({where:{id:legacyPlant.id}}),{code:'P2003'})
  assert.equal(await client.workflowRunStep.count({where:{runId:run.id,status:'COMPLETING',notes:'Check prior work'}}),1)
  assert.equal(await client.plantCareEvent.count({where:{plantInstanceId:legacyPlant.id}}),0)
  assert.equal(await client.auditLog.count({where:{entityId:run.id,action:'RETIRE_LEGACY_RUN'}}),1)
  proposed.stages[1].wait={amount:32,unit:'DAY'}
  await changeTemplate('SAVE',10)
  await changeTemplate('PUBLISH',11)
  {
    const first=await plant('CONDITION-A'),second=await plant('CONDITION-B')
    const problem=await client.plantCondition.create({data:{collectionId,plantInstanceId:first.id,category:'OTHER'}})
    const single=(key:string,ids:string[])=>transaction(client,db=>previewEnrollment(db,actor,key,{
      ...selection,singlePlan:{conditionId:problem.id},targets:{by:'ACCESSION',ids}},now))
    await assert.rejects(single('plan-wrong',[second.id]))
    await assert.rejects(single('plan-multiple',[first.id,second.id]))
    await single('plan-before-change',[first.id])
    await client.plantCondition.update({where:{id:problem.id},data:{severity:'HIGH'}})
    await assert.rejects(transaction(client,db=>activate(db,actor,'plan-changed','plan-before-change',now)),/changed/)
    assert.equal(await client.treatmentPlan.count({where:{plantConditionId:problem.id}}),0)
    await single('plan-before-close',[first.id])
    await client.plantCondition.update({where:{id:problem.id},data:{status:'RESOLVED'}})
    await assert.rejects(transaction(client,db=>activate(db,actor,'plan-closed','plan-before-close',now)))
    assert.equal(await client.treatmentPlan.count({where:{plantConditionId:problem.id}}),0)
    console.log('Condition mismatch, multiple targets, changed severity and resolved condition rejected')
  }
  {
    const ids=await Promise.all(['BULK1','BULK2','BULK3'].map(async name=>(await plant(name)).id))
    await transaction(client,db=>previewEnrollment(db,actor,'bulk-seed',{...input,revisionId:clockRevision.id,
      targets:{by:'ACCESSION',ids}},now))
    const group=await transaction(client,db=>activate(db,actor,'bulk-start','bulk-seed',now))
    const list=()=>client.protocolEnrollment.findMany({where:{campaignId:group.campaignId},orderBy:{id:'asc'}})
    const select=async()=> (await list()).slice(0,2).map(({id,version})=>({id,version}))
    const targets=await select()
    const review=(key:string,params:object)=>transaction(client,db=>previewBulk(db,actor,key,
      {campaignId:group.campaignId,targets,command:'PAUSE',reason:'Test pause',...params},now))
    const commit=(key:string,when=now)=>transaction(client,db=>commitBulk(db,actor,key,when))
    await assert.rejects(review('bulk-other',{campaignId:enrolled.campaignId}))
    await assert.rejects(review('bulk-duplicate',{targets:[targets[0],targets[0]]}))
    await review('bulk-stale',{})
    await assert.rejects(commit('bulk-stale',new Date(+now+900001)),/expired/)
    await transaction(client,db=>decide(db,actor,'bulk-drift',{command:'ASSIGN',assigneeId:userId,
      enrollmentId:targets[1].id,version:targets[1].version},now))
    await assert.rejects(commit('bulk-stale'),/Review/)
    assert.deepEqual((await list()).map(r=>r.status),['ACTIVE','ACTIVE','ACTIVE'])
    const delegate=await client.user.create({data:{email:'bulk-gardener@example.invalid',passwordHash:'disabled'}})
    const membership=await client.collectionMembership.create({data:{
      collectionId,userId:delegate.id,status:'ACTIVE',role:'GARDENER'}})
    const assign=async(key:string)=>transaction(client,async db=>previewBulk(db,actor,key,{
      campaignId:group.campaignId,command:'ASSIGN',assigneeId:delegate.id,targets:await select()},now))
    await assign('bulk-delegate-stale')
    const beforeAssignment=(await list()).map(r=>r.assigneeId)
    await client.collectionMembership.update({where:{id:membership.id},data:{role:'VIEWER'}})
    await assert.rejects(commit('bulk-delegate-stale'),/active gardener/)
    assert.deepEqual((await list()).map(r=>r.assigneeId),beforeAssignment)
    await client.collectionMembership.update({where:{id:membership.id},data:{role:'GARDENER'}})
    await assign('bulk-delegate')
    const assigned=await commit('bulk-delegate')
    assert.equal(assigned.outcomes.length,2)
    assert.deepEqual(await commit('bulk-delegate'),assigned)
    assert.deepEqual((await list()).map(r=>r.assigneeId),[delegate.id,delegate.id,beforeAssignment[2]])
    assert.equal(await client.protocolHistory.count({where:{enrollmentId:{in:targets.map(t=>t.id)},kind:'ASSIGN'}}),3)
    console.log('Bulk responsibility rechecked eligibility, preserved the third enrollment and replayed two assignments')
    await review('bulk-pause',{targets:await select()})
    const results=await Promise.all([commit('bulk-pause'),commit('bulk-pause')])
    assert.deepEqual(results[0],results[1])
    assert.equal(await client.protocolHistory.count({where:{enrollmentId:{in:targets.map(t=>t.id)},kind:'PAUSE'}}),2)
    assert.deepEqual((await list()).map(r=>r.status),['PAUSED','PAUSED','ACTIVE'])
    await review('bulk-cancel',{command:'CANCEL',targets:await select()})
    await client.collectionMembership.updateMany({where:actor,data:{role:'GARDENER'}})
    await assert.rejects(commit('bulk-cancel'),/membership/)
    await client.collectionMembership.updateMany({where:actor,data:{role:'MANAGER'}})
    await commit('bulk-cancel')
    assert.deepEqual((await list()).map(r=>r.status),['CANCELLED','CANCELLED','ACTIVE'])
    console.log('Campaign bulk selection, expiry, stale versions, concurrent replay, revocation and untouched participant passed')
  }
  {
    const target=await client.collection.create({data:{name:'Receiving fixture',slug:'protocol-transfer-test'}})
    await client.collectionMembership.create({data:{collectionId:target.id,userId,role:'MANAGER',status:'ACTIVE'}})
    const moving=await plant('TRANSFER-TEST')
    const existingCare=await client.plantCareEvent.create({data:{collectionId,plantInstanceId:moving.id,userId,
      eventType:'WATERED',performedAt:now,notes:'Transfer history fixture'}})
    const sender={id:userId,email:'protocol@example.invalid',role:'USER'}
    const connection=await client.collectionTransferConnection.create({data:{sourceCollectionId:collectionId,
      targetCollectionId:target.id,status:'ACTIVE',requestedById:userId}})
    const noteScope={collectionId,entityId:moving.id,entityType:'PLANT_INSTANCE'}
    const originalNote=await client.note.create({data:{...noteScope,note:'Independent transfer observation'}})
    const previewSnapshot=await buildPlantTransferPreview(collectionId,moving.id)
    assert.equal(previewSnapshot.counts.noteCount,1)
    const request=await client.plantTransferRequest.create({data:{connectionId:connection.id,sourceCollectionId:collectionId,
      sourcePlantInstanceId:moving.id,targetCollectionId:target.id,requestedById:userId,previewSnapshot}})
    const accept=()=>acceptPlantTransferPackage({requestId:request.id,reviewedBy:sender})
    const originalDirectory=process.cwd()
    const sandbox=await mkdtemp(join(tmpdir(),'ax-transfer-'))
    const uploads=join(sandbox,'public','uploads')
    const asset=await client.photo.create({data:{collectionId,entityId:moving.id,entityType:'PLANT_INSTANCE',
      uploadedByUserId:userId,path:'/uploads/fixture.jpg',filename:'fixture.jpg'}})
    const legacyPlan=await (async()=>{
      let pending:Promise<void>|undefined
      try {
        await mkdir(uploads,{recursive:true})
        await writeFile(join(uploads,'fixture.jpg'),'original')
        process.chdir(sandbox)
        const plan=await client.$transaction(async tx=>{
          await tx.$queryRaw`SELECT id FROM "PlantInstance" WHERE id=${moving.id} FOR UPDATE`
          const created=await tx.treatmentPlan.create({data:{collectionId,plantInstanceId:moving.id,
            title:'Outstanding legacy treatment'}})
          // Acceptance sees the previous committed state until it attempts the row lock.
          pending=assert.rejects(accept(),/source collection needs to review/)
          const until=Date.now()+3500
          while((await readdir(uploads)).length===1 && Date.now()<until)
            await new Promise(resolve=>setTimeout(resolve,20))
          assert.equal((await readdir(uploads)).length,2)
          return created
        })
        await pending
        assert.deepEqual(await readdir(uploads),['fixture.jpg'])
        assert.equal(await readFile(join(uploads,'fixture.jpg'),'utf8'),'original')
        return plan
      } finally {
        process.chdir(originalDirectory)
        await rm(sandbox,{recursive:true,force:true})
        await client.photo.delete({where:{id:asset.id}})
      }
    })()
    await assert.rejects(buildPlantTransferPreview(collectionId,moving.id),/outstanding treatment/)
    await assert.rejects(accept(),/source collection needs to review/)
    await client.treatmentPlan.update({where:{id:legacyPlan.id},data:{status:'CANCELLED',cancelledAt:now,
      finalNotes:'Cancelled before transfer'}})
    await guardAccessions(client,collectionId,[moving.id])
    await assert.rejects(guardAccessions(client,collectionId,[moving.id],true),/retains treatment history/)
    const internalNote=await client.note.create({data:{...noteScope,note:'Internal transfer instructions'}})
    await client.workflowRun.create({data:{collectionId,startedByUserId:userId,status:'COMPLETED',title:'Former checklist',
      steps:{create:{collectionId,title:'Previous notes',stepType:'ADD_NOTE',status:'COMPLETED',
        outputJson:{createdRecords:[{id:internalNote.id,type:'NOTE'}]}}}}})
    assert.equal((await buildPlantTransferPreview(collectionId,moving.id)).counts.noteCount,1)
    await assert.rejects(guardAccessions(client,collectionId,[moving.id],true),/retains workflow history/)
    const draft=await transaction(client,db=>editProtocol(db,actor,'moving-draft',{operation:'STARTER',index:3}))
    await transaction(client,db=>editProtocol(db,actor,'moving-publish',{operation:'PUBLISH',...draft}))
    const botanical=await client.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
    const enroll=async(key:string,revisionId:string,values:Record<string,string>)=>{
      await transaction(client,db=>previewEnrollment(db,actor,key+'-preview',{revisionId,values,title:key,
        targets:{by:'ACCESSION',ids:[moving.id]}},now))
      const result=await transaction(client,db=>activate(db,actor,key+'-activate',key+'-preview',now))
      return client.protocolEnrollment.findUniqueOrThrow({where:{id:result.enrollments[0].id}})
    }
    const survivor=await plant('MERGE-SURVIVOR')
    const selection=[survivor.id,moving.id]
    await transaction(client,db=>previewEnrollment(db,actor,'merge-race-preview',{revisionId:botanical.id,
      values:{},title:'Merge race',targets:{by:'ACCESSION',ids:[moving.id]}},now))
    await client.$transaction(async tx=>{
      await lockMergeSelection(tx,collectionId,selection,survivor.id)
      await assert.rejects(transaction(client,async db=>{
        await db.$executeRaw`SET LOCAL lock_timeout = '250ms'`
        return activate(db,actor,'merge-race-activation','merge-race-preview',now)
      }),/55P03|lock timeout/)
    })
    assert.equal(await client.protocolEnrollment.count({where:{collectionId,plantInstanceId:moving.id}}),0)
    const first=await enroll('moving-botanical',botanical.id,{})
    await assert.rejects(client.$transaction(db=>lockMergeSelection(db,collectionId,selection,survivor.id)),/active enrollments/)
    await client.$transaction(db=>lockMergeSelection(db,collectionId,selection,moving.id))
    console.log('Merge locked the selection against activation and blocked an enrolled constituent while retaining the survivor')
    const second=await enroll('moving-regimen',rx.id,{recipe:recipe.id})
    const scope={visit:{enrollmentId:{in:[first.id,second.id]}}}
    assert(await client.protocolContribution.count({where:{...scope,endsAt:null}})>0)
    await assert.rejects(buildPlantTransferPreview(collectionId,moving.id),/active enrollments/)
    await assert.rejects(transaction(client,db=>archiveAccession(db,sender,collectionId,moving.id,now,'Transferred')),/active enrollments/)
    await assert.rejects(accept(),/source collection needs to review/)
    assert.equal(await client.plantInstance.count({where:{collectionId:target.id}}),0)
    const cancel=(e:typeof first)=>transaction(client,db=>decide(db,actor,'cancel-moving-'+e.id,
      {command:'CANCEL',version:e.version,enrollmentId:e.id,reason:'Transferred to another collection'},now))
    await cancel(first)
    await assert.rejects(accept(),/source collection needs to review/)
    await cancel(second)
    assert.equal(await client.protocolContribution.count({where:{...scope,endsAt:null}}),0)
    assert.equal(await client.protocolObligation.count({where:{...scope,status:'PENDING'}}),0)
    assert.equal(await client.protocolHistory.count({where:{enrollmentId:{in:[first.id,second.id]},kind:'CANCEL',
      details:{path:['reason'],equals:'Transferred to another collection'}}}),2)
    await assert.rejects(guardAccessions(client,collectionId,[moving.id],true),/retains/)
    await transaction(client,db=>previewEnrollment(db,actor,'moving-stale-preview',{revisionId:botanical.id,
      values:{},title:'Late enrollment',targets:{by:'ACCESSION',ids:[moving.id]}},now))
    const accepted=await accept()
    await assert.rejects(transaction(client,db=>activate(db,actor,'moving-stale-activation','moving-stale-preview',now)),/eligible|changed/)
    assert.deepEqual(await client.plantCareEvent.findUnique({where:{id:existingCare.id}}),existingCare)
    assert.equal(await client.treatmentPlanStep.count({where:{treatmentPlanId:second.treatmentPlanId!,status:'PENDING'}}),0)
    assert.equal(await client.treatmentApplication.count({where:{plantInstanceId:moving.id}}),0)
    assert.equal(accepted.targetInstance.collectionId,target.id)
    const receivedNotes=await client.note.findMany({where:{collectionId:target.id,entityId:accepted.targetInstance.id}})
    assert.equal(receivedNotes.filter(n=>n.note===originalNote.note).length,1)
    assert(!receivedNotes.some(n=>n.note.includes(internalNote.note)))
    assert.deepEqual(await client.note.findUnique({where:{id:internalNote.id}}),internalNote)
    console.log('Transfer preserved original checklist text at source and copied only the independent observation')
    assert.equal(await client.protocolEnrollment.count({where:{plantInstanceId:accepted.targetInstance.id}}),0)
    assert.equal(await client.plantInstance.count({where:{id:moving.id,status:'ARCHIVED'}}),1)
    assert.equal(await client.protocolEnrollment.count({where:{plantInstanceId:moving.id,status:'CANCELLED'}}),2)
    const preserved={collectionId,entityId:moving.id,entityType:'PLANT_INSTANCE'}
    const notes=await client.note.count({where:preserved})
    assert(notes>0)
    await assert.rejects(transaction(client,db=>deleteAccessionRecords(db,collectionId,'INSTANCE',moving.id)),/retains/)
    await assert.rejects(transaction(client,db=>deleteAccessionRecords(db,collectionId,'DEFINITION',plantDefinitionId)),/retains/)
    assert.equal(await client.note.count({where:preserved}),notes)
    for(const origin of ['receipt','metadata']){
      const definition=await client.plantDefinition.create({data:{collectionId,genus:'Historical'+origin}})
      const unlisted=await client.plantInstance.create({data:{collectionId,plantDefinitionId:definition.id,
        plantId:'UNLISTED-'+origin,instanceType:'ACQUIRED'}})
      const output=await client.note.create({data:{...preserved,entityId:unlisted.id,note:'Preserved '+origin}})
      if(origin==='receipt'){
        await client.workflowRun.create({data:{collectionId,startedByUserId:userId,status:'COMPLETED',title:'Unlisted target',
          steps:{create:{collectionId,stepType:'ADD_NOTE',status:'COMPLETED',title:'Bulk note',
            outputJson:{createdRecords:[{type:'NOTE',id:output.id}]}}}}})
      }else{
        await client.plantCareEvent.create({data:{collectionId,plantInstanceId:unlisted.id,userId,
          eventType:'WATERED',metadata:{workflowRunStepId:'interrupted-step'}}})
      }
      assert.equal(await client.workflowRunPlant.count({where:{plantInstanceId:unlisted.id}}),0)
      await assert.rejects(transaction(client,db=>deleteAccessionRecords(db,collectionId,'INSTANCE',unlisted.id)),/retains workflow history/)
      await assert.rejects(transaction(client,db=>deleteAccessionRecords(db,collectionId,'DEFINITION',definition.id)),/retains workflow history/)
      assert.deepEqual(await client.note.findUnique({where:{id:output.id}}),output)
    }
    console.log('Receipt and interrupted care independently protected unlisted accessions and parent definitions')
    const disposable=await plant('DELETE-TEST')
    const note=await client.note.create({data:{...preserved,entityId:disposable.id,note:'Rollback fixture'}})
    await assert.rejects(transaction(client,async db=>{
      await deleteAccessionRecords(db,collectionId,'INSTANCE',disposable.id)
      assert.equal(await db.note.count({where:{id:note.id}}),0)
      throw Error('Synthetic interruption')
    }),/Synthetic interruption/)
    assert.equal(await client.note.count({where:{id:note.id}}),1)
    assert.equal(await client.plantInstance.count({where:{id:disposable.id}}),1)
    await transaction(client,db=>deleteAccessionRecords(db,collectionId,'INSTANCE',disposable.id))
    assert.equal(await client.note.count({where:{id:note.id}}),0)
    console.log('Workflow history protected against direct and cascading deletion. Interrupted dependent cleanup rolled back.')
    console.log('Transfer rechecked both workflow types, retained reasons and ended obligations and temporary care')
  }
  {
    const definition=await client.plantDefinition.create({data:{collectionId,genus:'RepotFixture'}})
    const accession=await client.plantInstance.create({data:{collectionId,plantDefinitionId:definition.id,
      plantId:'REPOT-REVIEW',instanceType:'ACQUIRED'}})
    const name='ZZ substrate resolution'
    const draft=await transaction(client,db=>editProtocol(db,actor,'repot-create',{operation:'CREATE',name,
      kind:'BOTANICAL',draft:{description:'Review substrate',category:'Review',outcome:'Actual repotting',
        stages:[{key:'repot',title:'Review repotting',next:'complete',actions:[
          {key:'change',kind:'REPOT',title:'Repot',recommendedSubstrate:true}]}]}}))
    await transaction(client,db=>editProtocol(db,actor,'repot-publish',{operation:'PUBLISH',...draft}))
    const revision=await client.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
    await transaction(client,db=>previewEnrollment(db,actor,'repot-preview',{title:name,revisionId:revision.id,
      targets:{by:'ACCESSION',ids:[accession.id]},values:{}},now))
    const activated=await transaction(client,db=>activate(db,actor,'repot-activate','repot-preview',now))
    assert.equal((await client.protocolEnrollment.findUniqueOrThrow({where:{id:activated.enrollments[0].id}})).status,'BLOCKED')
  }
  await individualCampaign(collectionId,userId,locationTypeId,await Promise.all(
    ['IND1','IND2','IND3','IND4'].map(async name=>(await plant(name)).id)))
  await client.collectionMembership.updateMany({where:actor,data:{role:'VIEWER'}})
  await assert.rejects(retire(),/membership/)
  await assert.rejects(record(),/membership/)
  // Run the long-history fixture in a rolled-back transaction.
  await assert.rejects(client.$transaction(async tx=>{
    const enrollmentId=one.id
    const stamp=new Date(+now+86400000)
    const entries=Array.from({length:5101},(_,i)=>({id:'hist'+String(i).padStart(5,'0'),collectionId,
      enrollmentId,createdAt:stamp,kind:'RETRY',actorId:userId,details:{reason:'Synthetic history'}}))
    for(let i=0;i<entries.length;i+=500) await tx.protocolHistory.createMany({data:entries.slice(i,i+500)})
    const started=performance.now()
    const first=await historyPage(tx,collectionId,enrollmentId,{limit:50})
    assert.equal(first.newer,undefined)
    const seen=first.items.map(h=>h.id)
    await tx.protocolHistory.create({data:{...entries[0],id:'hist-new',createdAt:new Date(+stamp+1)}})
    const second=await historyPage(tx,collectionId,enrollmentId,{limit:50,anchor:first.older})
    const back=await historyPage(tx,collectionId,enrollmentId,{limit:50,anchor:second.newer,newer:true})
    assert.deepEqual(back.items,first.items)
    assert(back.newer)
    assert.equal((await historyPage(tx,collectionId,two.id,{limit:50,anchor:first.older})).items.length,0)
    assert.equal((await historyPage(tx,'other',enrollmentId,{limit:50,anchor:first.older})).items.length,0)
    let page=second
    for(let n=0;n<110;n++){
      seen.push(...page.items.map(h=>h.id))
      if(!page.older) break
      page=await historyPage(tx,collectionId,enrollmentId,{limit:50,anchor:page.older})
    }
    assert(!page.older)
    assert.deepEqual(seen.filter(id=>id.startsWith('hist')),entries.map(h=>h.id).reverse())
    assert.equal(new Set(seen).size,seen.length)
    console.log('Traversed 5,101 tied history rows with concurrent append and scoped anchors in ms',Math.round(performance.now()-started))
    throw Error('History pagination verified')
  },{timeout:30000}),/History pagination verified/)
  console.log('Restricted publication, snapshot drift, independent progression, concurrent replay, cancellation and revocation passed')
}
// Add these only after browser tests that depend on the original library size.
async function overflowFixture(){
  const {id:collectionId}=await client.collection.findUniqueOrThrow({where:{slug:'protocol-fixture'}})
  const {id:userId}=await client.user.findUniqueOrThrow({where:{email:'protocol@example.invalid'}})
  const actor={collectionId,userId}
  const definition=await client.plantDefinition.create({data:{collectionId,genus:'Panel'}})
  const plant=await client.plantInstance.create({data:{collectionId,plantId:'PANEL-OVERFLOW',
    plantDefinitionId:definition.id,instanceType:'ACQUIRED'}})
  for(let i=1;i<=7;i++){
    const key='overflow-protocol-'+i
    const draft=await transaction(client,db=>editProtocol(db,actor,key+'-create',{operation:'CREATE',
      name:'Independent review '+i,kind:'BOTANICAL',draft:{category:'Monitoring',description:'Monitor',outcome:'Review',
        stages:[{key:'observe',title:'Observe',actions:[{key:'look',title:'Observe sample '+i,kind:'OBSERVE'}],next:'complete'}]}}))
    await transaction(client,db=>editProtocol(db,actor,key+'-publish',{operation:'PUBLISH',...draft}))
    const revision=await client.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
    const now=new Date()
    await transaction(client,db=>previewEnrollment(db,actor,key+'-preview',{revisionId:revision.id,title:'Trial '+i,
      targets:{by:'ACCESSION',ids:[plant.id]},values:{}},now))
    await transaction(client,db=>activate(db,actor,key+'-start',key+'-preview',now))
  }
}
async function browserCareFixture(){
  const {id:collectionId}=await client.collection.findUniqueOrThrow({where:{slug:'protocol-fixture'}})
  const {id:userId}=await client.user.findUniqueOrThrow({where:{email:'protocol@example.invalid'}})
  const actor={collectionId,userId}
  const plantId='CARE-TRANSPORT'
  if(process.argv[3]==='seed'){
    const now=new Date(Date.now()-120000)
    const definition=await client.plantDefinition.create({data:{collectionId,genus:'Transport'}})
    const profile=await client.inspectionProfile.create({data:{collectionId,name:'Browser checks',health:7,pest:7}})
    const plant=await client.plantInstance.create({data:{collectionId,plantId,plantDefinitionId:definition.id,
      instanceType:'ACQUIRED',inspectionProfileId:profile.id,inspectionAssignedAt:now}})
    for(const taskType of ['HEALTH_CHECK','PEST_CHECK'])
      await client.plantCareAdjustment.create({data:{collectionId,plantInstanceId:plant.id,taskType,nextDueAt:now}})
    const draft=await transaction(client,db=>editProtocol(db,actor,'browser-care-create',{operation:'CREATE',
      name:'Two browser checks',kind:'BOTANICAL',draft:{category:'Inspection',description:'Test',outcome:'Checked',
        stages:[{key:'inspect',title:'Inspect',actions:[{key:'health',kind:'HEALTH_CHECK',title:'Check health'},
          {key:'pest',kind:'PEST_CHECK',title:'Check pests'}],next:'complete'}]}}))
    await transaction(client,db=>editProtocol(db,actor,'browser-care-publish',{operation:'PUBLISH',...draft}))
    const revision=await client.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
    await transaction(client,db=>previewEnrollment(db,actor,'browser-care-preview',{revisionId:revision.id,title:'Browser checks',
      targets:{by:'ACCESSION',ids:[plant.id]},values:{}},now))
    await transaction(client,db=>activate(db,actor,'browser-care-start','browser-care-preview',now))
    return
  }
  const plant=await client.plantInstance.findFirstOrThrow({where:{collectionId,plantId}})
  const enrollment=await client.protocolEnrollment.findFirstOrThrow({where:{collectionId,plantInstanceId:plant.id}})
  const second=process.argv[3]==='queue'
  const facts=await client.plantCareEvent.findMany({where:{collectionId,plantInstanceId:plant.id},orderBy:{eventType:'asc'}})
  assert.deepEqual(facts.map(f=>f.eventType),second?['HEALTH_CHECK','PEST_CHECK']:['HEALTH_CHECK'])
  const workerUrl=new URL(url)
  workerUrl.username='axil_worker'
  const worker=new PrismaClient({datasourceUrl:workerUrl.href})
  try{
    if(second){
      const repot=await client.protocolEnrollment.findFirstOrThrow({where:{collectionId,status:'ACTIVE',plant:{plantId:'REPOT-REVIEW'}}})
      const task=await client.protocolObligation.findFirstOrThrow({where:{visit:{enrollmentId:repot.id},kind:'REPOT',status:'PENDING'}})
      const recipe=await client.substrateRecipe.findFirstOrThrow({where:{collectionId,slug:'fixture'}})
      assert(recipe.activeVersionId)
      const other=await client.substrateRecipeVersion.create({data:{collectionId,substrateRecipeId:recipe.id,versionNumber:99}})
      for(const variant of ['wrong-version','wrong-plant','too-early','eligible']){
        const performedAt=variant==='too-early'?new Date(+task.eligibleAt-1000):new Date()
        const row:{id:string}=await client.plantCareEvent.create({data:{collectionId,userId,eventType:'REPOTTED',performedAt,
          plantInstanceId:variant==='wrong-plant'?plant.id:repot.plantInstanceId,
          substrateRecipeVersionId:variant==='wrong-version'?other.id:recipe.activeVersionId}})
        const event=await client.domainEvent.create({data:{collectionId,eventType:'care.repotting_completed',
          aggregateType:'PlantCareEvent',aggregateId:row.id,actorUserId:userId,occurredAt:performedAt,
          visibility:'COLLECTION_MEMBER',payloadJson:{},idempotencyKey:'browser-repot-'+variant}})
        for(let n=0;n<2;n++) await reconcileProtocolEvent(worker,event,new Date())
        const links=await client.protocolEvidence.findMany({where:{obligationId:task.id}})
        assert.deepEqual(links.map(link=>link.sourceId),variant==='eligible'?[row.id]:[],variant)
      }
      console.log('Pinned repotting excluded wrong version, wrong accession and early event, then accepted one eligible event')
    }
    for(const fact of facts){
      const events=await client.domainEvent.findMany({where:{collectionId,aggregateId:fact.id}})
      assert.equal(events.length,1)
      for(let n=0;n<2;n++) await reconcileProtocolEvent(worker,events[0],new Date())
      const evidence=await client.protocolEvidence.findMany({where:{collectionId,sourceType:'PlantCareEvent',sourceId:fact.id},
        include:{obligation:{include:{visit:true}}}})
      assert.equal(evidence.length,1)
      assert.equal(evidence[0].obligation.visit.enrollmentId,enrollment.id)
      assert.equal(evidence[0].obligation.kind,fact.eventType)
      assert.equal(evidence[0].obligation.status,'DONE')
    }
    const latest=await client.protocolEnrollment.findUniqueOrThrow({where:{id:enrollment.id}})
    assert.equal(latest.status,second?'COMPLETED':'ACTIVE')
  }finally{await worker.$disconnect()}
}
const run=process.argv[2]==='browser-care'?browserCareFixture:process.argv[2]==='overflow'?overflowFixture:main
run().finally(()=>client.$disconnect())
