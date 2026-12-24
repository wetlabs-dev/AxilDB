import { existingReview, type PriorEnrollments } from './plan-pairing'
import { designerReferences } from './review-designer'
import { campaignSummary } from '../protocols/campaign'
import { timeZoneForPreference } from '../time'
import { workflowInsights } from '../protocols/insights'
import { visitWorkload } from '../protocols/requirements'
import { historyPage } from '../protocols/history'
import { fail } from './contracts'
import { findAssignee, responsibilityLabel } from '../protocols/responsibility'
import { regimenTotal } from '../protocols/progress'
import { reviewMigration,migrate } from '../protocols/migrate'
import { authorize,editProtocol,reviewPublication,enrollmentAuthorized,type DB,type Actor } from '../protocols/store'
import { validateDefinition } from '../protocols/definition'
import type { IncomingPlant } from '../protocols/context'
import { reviewIncoming,resolve,selectionSchema,previewEnrollment,activate } from '../protocols/enrollment'
import { decide,evaluationEvidence,recurrenceWindow,resumePreview,reviewRepot } from '../protocols/engine'
import { starters } from '../protocols/starters'
import * as contracts from './protocol-contracts'

export async function protocolRead(db:DB,actor:Actor,id:string,raw:unknown){
  const {collectionId}=actor
  await authorize(db,actor,'GARDENER')
  if(id==='protocols.campaigns.read'){
    const request=contracts.campaign.parse(raw)
    if(request.collectionId!==collectionId) return fail(403,'scope_denied')
    const zone=timeZoneForPreference(await db.emailPreference.findUnique({where:{userId:actor.userId},select:{timezone:true}}))
    const now=new Date()
    const result=await campaignSummary(db,collectionId,request.campaignId,zone,request.page,now,true)
    if(!result) return fail(404,'resource_not_found')
    const {campaign,summary:{groups,dates,...counts}}=result
    return {campaignId:campaign.id,title:campaign.title,originalRevisionId:campaign.revisionId,
      originalRevision:campaign.revision.number,zone,asOf:now.toISOString(),...counts,
      groups:groups.slice(0,25),dates:dates.slice(0,25),more:groups.length>25||dates.length>25}
  }
  if(id==='protocols.insights.read'){
    if(contracts.insights.parse(raw).collectionId!==collectionId) return fail(403,'scope_denied')
    return workflowInsights(db,collectionId)
  }
  if(id==='protocols.templates.read'){
    const {protocolId,revisionId,limit,offset}=contracts.templates.parse(raw)
    const rows=await db.protocolRevision.findMany({where:{id:revisionId,protocolId,collectionId,protocol:{archivedAt:null}},
      include:{protocol:{select:{published:true}}},orderBy:[{publishedAt:'desc'},{id:'asc'}],skip:offset,take:limit+1})
    return {more:rows.length>limit,items:rows.slice(0,limit).map(r=>{
      const {name,kind,category,parameters,stages}=validateDefinition(r.definition)
      return {name,kind,category,parameters,protocolId:r.protocolId,revisionId:r.id,number:r.number,
        current:r.number===r.protocol.published,stages:stages.map(s=>({key:s.key,title:s.title,
          actions:s.actions.map(a=>a.kind),question:s.evaluation?.question,reviewEvery:s.evaluation?.reviewEvery,photo:s.evaluation?.photo,answers:s.evaluation?.answers.map(a=>a.label)}))}
    })}
  }
  if(id==='protocols.history.read'){
    const {enrollmentId,limit,offset,beforeId}=contracts.history.parse(raw)
    const page=await historyPage(db,collectionId,enrollmentId,{limit,offset,anchor:beforeId})
    return {more:!!page.older,nextBeforeId:page.older,items:page.items.map(r=>({
      id:r.id,at:r.createdAt.toISOString(),kind:r.kind,taskId:(r.details as {taskId?:string}).taskId,
      visitNumber:r.visitNumber??undefined,stageTitle:r.stageTitle??undefined,revisionNumber:r.revisionNumber??undefined,
      sourceId:r.applicationId??undefined,measurement:r.evaluation?.measurement,answer:r.evaluation?.answer
    }))}
  }
  const {limit,offset,enrollmentId,plantInstanceId,campaignId,status}=contracts.progress.parse(raw)
  const rows=await db.protocolEnrollment.findMany({where:{collectionId,id:enrollmentId,plantInstanceId,campaignId,status},
    include:{campaign:{select:{title:true}},plant:{select:{plantId:true}},visits:{where:{exitedAt:null},
      include:{obligations:{where:{status:'PENDING'},orderBy:{id:'asc'},take:21}}}},orderBy:{id:'asc'},skip:offset,take:limit+1})
  const planIds=rows.slice(0,limit).flatMap(e=>e.treatmentPlanId?[e.treatmentPlanId]:[])
  const counts=planIds.length?await db.treatmentApplication.groupBy({by:['treatmentPlanId','plantInstanceId'],
    where:{collectionId,treatmentPlanId:{in:planIds},treatmentPlanStepId:{not:null},voidedAt:null},_count:{_all:true}}):[]
  return {more:rows.length>limit,items:rows.slice(0,limit).map(e=>({
    applications:e.treatmentPlanId?{planned:regimenTotal(e.context),completed:counts.find(c=>
      c.treatmentPlanId===e.treatmentPlanId&&c.plantInstanceId===e.plantInstanceId)?._count._all??0}:null,
    enrollmentId:e.id,revisionId:e.revisionId,version:e.version,plantInstanceId:e.plantInstanceId,plantId:e.plant.plantId,
    campaignId:e.campaignId,campaign:e.campaign.title,status:e.status,stage:e.visits[0]?.stageKey??null,assigneeId:e.assigneeId,
    nextWakeAt:e.nextWakeAt?.toISOString()??null,attention:e.attention,
    pending:e.visits[0]?.obligations.map(t=>({id:t.id,kind:t.kind,required:t.required,dueAt:t.dueAt.toISOString(),occurrence:t.occurrence}))??[]
  }))}
}

export const changes=[contracts.migration,contracts.enroll,contracts.edit,contracts.publish,contracts.control,contracts.evaluate,contracts.observation,contracts.evidence,contracts.report] as const
type Change=ReturnType<(typeof changes)[number]['parse']>
export function isProtocol(p:object):p is Change {
  return ['protocolMigration','enrollProtocol','protocolEdit','protocolPublish','protocolControl','protocolEvaluation','protocolObservation','protocolEvidence','protocolReport'].some(k=>Object.hasOwn(p,k))
}

export function protocolReviewRole(operation:string){
  return /^protocols\.(edit|publish|control|migrate)\./.test(operation)?'MANAGER':'GARDENER'
}

export async function inspectEnrollment(db:DB,actor:Actor,p:ReturnType<typeof contracts.enroll.parse>,now:Date,purchase?:{plants:IncomingPlant[],step:number,positions:number[]},prior?:PriorEnrollments){
    const {plantInstanceIds,values,...fields}=p.enrollProtocol
    if(new Set(values.map(v=>v.key)).size!==values.length) throw Error('Duplicate parameter')
    const input=selectionSchema.parse({...fields,targets:{by:'ACCESSION',ids:plantInstanceIds},
      values:Object.fromEntries(values.map(v=>[v.key,v.value]))})
    const plan=purchase?await reviewIncoming(db,actor,input,now,purchase.plants):existingReview(await resolve(db,actor,input,now),prior)
    if(plan.regimen||plan.count!==plantInstanceIds.length) throw Error('Use native safety review or select eligible accessions.')
    return {state:plan,summary:[plan.def.name+' · revision '+plan.revision,plan.input.title,
      input.campaignId?'Add to existing campaign · '+input.campaignId:'Create a new campaign',plan.timezone,
      ...plan.members.map((m,i)=>purchase
        ?'Purchase step '+purchase.step+' · New accession '+purchase.positions[i]+' · '+m.plantId+' · '+(m.routine.location?.name??'Unplaced')
        :m.plantId+' · '+m.id+' · '+m.overlaps.length+' overlapping settings'),
      JSON.stringify(plan.values),'Estimated obligations per stage visit if all selected accessions reach it. Stages may repeat.',
      ...plan.def.stages.map(s=>{
        const work=visitWorkload(s,plan.values,plan.count)
        return s.title+' · '+work.totalRequired+' required · '+work.totalOptional+' optional · '+JSON.stringify(s.care)
      })],input}
  }

export async function inspectProtocol(db:DB,actor:Actor,p:Change,prior?:PriorEnrollments){
  const {collectionId}=actor
  const now=new Date()
  const manager='protocolMigration' in p||'protocolEdit' in p||'protocolPublish' in p||'protocolControl' in p
  await authorize(db,actor,manager?'MANAGER':'GARDENER')
  if('protocolMigration' in p){
    const review=await reviewMigration(db,actor,p.protocolMigration)
    if(!review.compatible) throw Error('Incompatible revision')
    const summary=[
      'Accession · '+review.accession,
      'Protocol · '+review.protocolName+(review.protocolName===review.proposedName?'':' → '+review.proposedName),
      'Revision '+review.from+' → '+review.to,
      'Existing deadlines, prior visits and completed work are retained.',
      ...review.mappings.map(m=>m.from+' → '+(m.to??'Removed')+(m.visited?' (visited)':'')),
      ...review.changes.filter(c=>!c.from).map(c=>'Added stage · '+c.to?.title),
      ...review.visits.flatMap(v=>v.obligations.map(t=>v.stageKey+' · '+t.actionKey+' · '+t.status.toLowerCase()+
        (t.resolvedAt?' · resolved '+t.resolvedAt.toISOString():t.dueAt?' · due '+t.dueAt.toISOString():''))),
      ...review.changes.map(c=>'Changed stage · '+(c.to??c.from)!.title+' · '+JSON.stringify({current:c.from,proposed:c.to})),
      JSON.stringify(review),
    ]
    return {state:review,summary,migration:review}
  }
  if('enrollProtocol' in p){
    const review=await inspectEnrollment(db,actor,p,now,undefined,prior)
    return {...review,enrollmentPlan:review.state}
  }
  if('protocolEdit' in p||'protocolPublish' in p){
    const edit='protocolEdit' in p?p.protocolEdit:{operation:'PUBLISH' as const,...p.protocolPublish}
    if(edit.operation==='STARTER') return {state:starters[edit.index],summary:['Add draft · '+starters[edit.index].name,JSON.stringify(starters[edit.index])],edit}
    const row=await db.protocol.findFirstOrThrow({where:{collectionId,id:edit.id,version:edit.version}})
    if(edit.operation==='PUBLISH'){
      const review=await reviewPublication(db,collectionId,row)
      const linked=await designerReferences(db,collectionId,review.definition)
      return {state:{row,review,linked},edit,summary:['PUBLISH · '+row.name+' · revision '+((row.published??0)+1),JSON.stringify(review.definition),
        ...Object.entries(review.references).map(([key,value])=>key+' · '+JSON.stringify(value)),
        ...(review.recipe?['Treatment at review · '+JSON.stringify(review.recipe)]:[])]}
    }
    return {state:row,summary:[edit.operation+' · '+row.name,JSON.stringify(edit),JSON.stringify(row.draft)],
      edit:edit.operation==='RENAME'?{...edit,operation:'SAVE',draft:row.draft}:edit}
  }
  const input='protocolReport' in p?{...p.protocolReport,command:'REPORT' as const}:
    'protocolObservation' in p?{...p.protocolObservation,command:'EVALUATE' as const}:
    'protocolEvidence' in p?{...p.protocolEvidence,command:'EVALUATE' as const}:
    'protocolEvaluation' in p?{...p.protocolEvaluation,command:'EVALUATE' as const}:p.protocolControl
  const e=await db.protocolEnrollment.findFirstOrThrow({where:{id:input.enrollmentId,version:input.version,collectionId,endedAt:null},
    include:{campaign:{select:{initiatedBy:true}},plant:{select:{plantId:true,status:true,plantDefinitionId:true}},visits:{where:{exitedAt:null},include:{obligations:{where:{status:'PENDING'},orderBy:{id:'asc'}}}}}})
  if(e.treatmentPlanId) throw Error('Use native treatment review')
  if('taskId' in input&&!e.visits[0]?.obligations.some(t=>t.id===input.taskId&&t.kind===('action' in input?input.action:'EVALUATE')))
    throw Error('No matching obligation')
  if(e.plant.status!=='ACTIVE'||!e.visits.length||
    await db.protocolObligation.findFirst({where:{collectionId,status:'REVIEW',visit:{enrollmentId:e.id}},select:{id:true}}))
    return fail(409,'protocol_review_required')
  if((input.command==='PAUSE'&&e.status!=='ACTIVE')||(input.command==='RETRY'&&e.status!=='BLOCKED'))
    return fail(409,'protocol_state_changed')
  if(('taskId' in input||input.command==='RESUME'||input.command==='RETRY')&&!await enrollmentAuthorized(db,e))
    return fail(409,'protocol_authority_changed')
  if(input.command==='ASSIGN'){
    const member=input.assigneeId?await findAssignee(db,collectionId,input.assigneeId):null
    if(input.assigneeId&&!member) return fail(409,'assignee_unavailable')
    return {state:[e,member],summary:['Accession · '+e.plant.plantId,
      member?'Assign responsibility to '+responsibilityLabel(member,actor.userId):'Remove assignment',
      'This does not change collection permissions.',JSON.stringify(input)],decision:input}
  }
  let evidence=null
  if(input.command==='EVALUATE'||input.command==='REPORT'){
    const visit=e.visits[0]
    const task=visit?.obligations.find(t=>t.id===input.taskId)
    const revision=await db.protocolRevision.findFirstOrThrow({where:{id:e.revisionId,collectionId}})
    const stage=validateDefinition(revision.definition).stages.find(s=>s.key===visit?.stageKey)
    if(!stage||!task||e.status!=='ACTIVE') return fail(409,'protocol_task_unavailable')
    if(input.command==='REPORT'){
      const at=new Date(input.performedAt)
      const action=stage.actions.find(a=>a.key===task.actionKey&&a.kind===input.action)
      if(!action||!Number.isFinite(+at)||at<task.eligibleAt||at>now) return fail(409,'protocol_report_ineligible')
      const window=recurrenceWindow(e,visit,task,action)
      if(task.required&&window?.policy==='REVIEW'&&window.deadline<=now)
        return fail(409,'protocol_review_required')
    }else evidence=await evaluationEvidence(db,collectionId,e.plantInstanceId,visit.enteredAt,stage,input,task.eligibleAt,now)
  }
  const resume=input.command==='RESUME'?await resumePreview(db,collectionId,e.id,now):null
  if(input.command==='RETRY'&&e.visits[0].obligations.some(t=>t.kind==='REPOT')){
    const visit=e.visits[0]
    const revision=await db.protocolRevision.findFirstOrThrow({where:{id:e.revisionId,collectionId}})
    const stage=validateDefinition(revision.definition).stages.find(s=>s.key===visit.stageKey)
    if(!stage) return fail(409,'protocol_task_unavailable')
    const repot=await reviewRepot(db,collectionId,e.plant.plantDefinitionId,visit,stage)
    if(repot) return {state:[e,repot],decision:input,summary:[e.plant.plantId+' · '+e.revisionId,JSON.stringify(input),
      repot.reason??'Recommended substrate version · '+repot.substrate]}
  }
  const decision=input.command==='REPORT'?{...input,action:undefined}:input
  if('action' in decision) delete decision.action
  return {state:evidence?[e,resume,evidence]:[e,resume],summary:[e.plant.plantId+' · '+e.revisionId,JSON.stringify(input),...(resume?[
    resume.policy,...(resume.eligibleAt?[(resume.elapsed?'Wait ended':'Waiting until')+' · '+resume.eligibleAt.toISOString()]:[]),
    ...(resume.hold?[resume.hold+' Resuming will block this workflow and leave temporary settings off.']:[]),
    ...resume.pending.map(t=>t.title+' · occurrence '+t.occurrence+(t.overdue?' · Overdue ':' · Due ')+t.due.toISOString()+
      (t.review?' · Manager review required':'')+(resume.omitted.includes(t.id)?' · Optional repotting will be skipped.':'')),
    ...resume.projection,
    ...resume.care.map(c=>c.dimension+' · '+c.description+' · '+(c.conflict?'Conflict':resume.hold?'On hold':c.deferred?'After required entry work':'On resume'))
  ]:[])],
    decision:resume?{...decision,preview:resume.digest}:decision}
}

export async function applyProtocol(db:DB,actor:Actor,p:Change,previewId:string){
  const review=await inspectProtocol(db,actor,p)
  const key='integration.'+previewId
  if('protocolMigration' in p && review.migration) return migrate(db,actor,key,p.protocolMigration,review.migration.hash)
  if('input' in review && review.input){
    await previewEnrollment(db,actor,key+'.preview',review.input,new Date())
    const result=await activate(db,actor,key,key+'.preview',new Date())
    return {id:result.campaignId}
  }
  if(review.edit) return editProtocol(db,actor,key,review.edit)
  return decide(db,actor,key,review.decision,new Date())
}
