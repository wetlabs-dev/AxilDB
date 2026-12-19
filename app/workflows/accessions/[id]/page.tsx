import { destinationHold } from '@/lib/protocols/destinations'
import { openMatches,evidencePageSize } from '@/lib/protocols/evidence-review'
import { VisitProgress } from '@/components/workflows/VisitProgress'
import { enrollmentDetail } from '@/lib/protocols/history'
import { enrollmentAuthorized } from '@/lib/protocols/store'
import { conflictsWithExit, wateringSuccessor } from '@/lib/protocols/corrections'
import { routineContexts,type RoutineContext } from '@/lib/protocols/context'
import { RoutineSettings } from '@/components/workflows/RoutineSettings'
import { acceptsReport } from '@/lib/protocols/requirements'
import { Responsibility } from '../../Responsibility'
import { responsibilityLabel, responsibleMembers } from '@/lib/protocols/responsibility'
import { RegimenProgress } from '@/components/RegimenProgress'
import { PlantPhotoUploadForm } from '@/components/PlantPhotoUploadForm'
import { PlantImage } from '@/components/PlantImage'
import { reviewMigration } from '@/lib/protocols/migrate'
import Link from 'next/link'
import { workflowMember } from '@/lib/protocols/access'
import { collectionPath } from '@/lib/collections'
import { collectionRoleAtLeast } from '@/lib/roles'
import { prisma } from '@/lib/prisma'
import { EvaluationMeasurement } from '@/components/workflows/EvaluationMeasurement'
import { formatMeasurement, formatTypography as prose } from '@/lib/typography'
import { formatDateTime } from '@/lib/time'
import { validateDefinition,scheduledOccurrence,quantityOf,type Values } from '@/lib/protocols/definition'
import { settingDescription } from '@/lib/protocols/care-conflict'
import { resumePreview } from '@/lib/protocols/engine'
import { Card,Button,Field,Select } from '@/components/ui'
import { protocolAction } from '@/app/workflow-actions'
import { historyPage } from '@/lib/protocols/history'
import { Scope } from '../../fields'

export default async function Enrollment({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{matches?:string;inspection?:string;resume?:string;schedule?:string;older?:string;newer?:string}>}){
  const {collection:{id:collectionId,slug},role,user:viewer}=await workflowMember()
  const {id}=await params
  const e=await enrollmentDetail(prisma,collectionId,id)
  const query=await searchParams
  const anchor=query.older??query.newer
  const validAnchor=typeof anchor==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(anchor)&&!(query.older&&query.newer)
  const history=await historyPage(prisma,collectionId,id,{limit:50,anchor:validAnchor?anchor:undefined,newer:validAnchor&&!!query.newer})
  const historyPath=collectionPath(slug,'/workflows/accessions/'+encodeURIComponent(id))
  const evaluationIds=history.items.flatMap(h=>h.kind==='EVALUATE'&&h.evidenceId?[h.evidenceId]:[])
  const evaluations=evaluationIds.length&&collectionRoleAtLeast(role,'GARDENER')?await prisma.protocolEvidence.findMany({
    where:{collectionId,sourceType:'EVALUATE',id:{in:evaluationIds},obligation:{visit:{enrollmentId:id}}},
    select:{id:true,snapshot:true,occurredAt:true,recordedBy:true}
  }):[]
  const showActors=collectionRoleAtLeast(role,'GARDENER')
  const initiator=(e.context as {initiatedBy?:string}).initiatedBy
  const people=[e.revision.protocol.createdBy,e.campaign.initiatedBy,e.revision.publishedBy,initiator,
    ...evaluations.map(r=>r.recordedBy),...history.items.flatMap(h=>{
      const assignment=h.kind==='ASSIGN'?h.details as {previousAssigneeId?:string;assigneeId?:string}:{}
      const trace=h.details as {approval?:{approvedBy?:string};executor?:string}
      return [h.actorId,assignment.previousAssigneeId,assignment.assigneeId,trace?.approval?.approvedBy,trace?.executor]
    })].filter((value):value is string=>typeof value==='string'&&!!value)
  const members=showActors?await prisma.collectionMembership.findMany({where:{
    ...responsibleMembers(collectionId),userId:{in:[...new Set(people)]}},select:{id:true,userId:true,role:true}}):[]
  function actorLabel(userId?:string){
    if(userId==='system:protocol-clock') return 'Workflow clock worker'
    if(userId==='system:protocol-events') return 'Workflow event worker'
    const member=members.find(m=>m.userId===userId)
    return member?responsibilityLabel(member,viewer.id):'Member label unavailable'
  }
  const linkedIds=evaluations.flatMap(r=>(r.snapshot as {observationId?:string}).observationId??[])
  const linked=linkedIds.length?await prisma.issueObservation.findMany({where:{id:{in:linkedIds},
    issue:{plantInstanceId:e.plantInstanceId,plant:{collectionId}}},
    select:{id:true,observedAt:true,severity:true,trend:true,issue:{select:{title:true}}}}):[]
  const waiverIds=history.items.flatMap(h=>h.kind==='WAIVER'&&h.evidenceId?[h.evidenceId]:[])
  const waivers=role==='MANAGER'&&waiverIds.length?await prisma.protocolEvidence.findMany({
    where:{collectionId,sourceType:'WAIVER',id:{in:waiverIds},obligation:{visit:{enrollmentId:id}}},
    select:{id:true,snapshot:true}
  }):[]
  const def=validateDefinition(e.revision.definition)
  const visit=e.visits[0]
  const stage=def.stages.find(s=>s.key===visit?.stageKey)
  const scheduled=visit?.obligations.filter(t=>t.occurrence>1&&stage?.actions.some(a=>
    a.key===t.actionKey&&a.repeat?.anchor==='SCHEDULE'))??[]
  const firstDates=scheduled.length?await prisma.protocolObligation.findMany({
    where:{collectionId,visitId:visit.id,occurrence:1,actionKey:{in:scheduled.map(t=>t.actionKey)}},
    select:{actionKey:true,dueAt:true}
  }):[]
  const disputed=await prisma.protocolObligation.findMany({where:{collectionId,status:'REVIEW',visit:{enrollmentId:id}},
    include:{visit:true,evidence:true},orderBy:{dueAt:'asc'}})
  const issue=disputed[0]
  const link=issue?.evidence[0]
  const corrected=disputed.length===1&&issue.kind==='WATER'&&!issue.visit.exitedAt&&!e.pausedAt&&!e.treatmentPlanId&&
    link?.sourceType==='PlantCareEvent'?await prisma.plantCareEvent.findFirst({where:{id:link.sourceId,collectionId,
      eventType:'WATERED',plantInstanceId:e.plantInstanceId,performedAt:{gte:issue.eligibleAt,lte:new Date()}}}):null
  const exitConflict=corrected&&stage&&await conflictsWithExit(prisma,collectionId,e.id,issue.visitId,stage,issue.actionKey,
    corrected.performedAt,e.parameters as Values,e.timezone)
  const successor=corrected&&stage&&!exitConflict&&role==='MANAGER'
    ?await wateringSuccessor(prisma,e,issue,stage,corrected.performedAt):null
  const canResumeCorrection=successor&&!successor.blocked&&await enrollmentAuthorized(prisma,e)
  const edit=!disputed.length&&collectionRoleAtLeast(role,'GARDENER')&&!e.endedAt
  const initiatorActive=!!e.endedAt||await enrollmentAuthorized(prisma,e)
  const canProgress=edit&&initiatorActive
  const reviewPage=typeof query.matches==='string'&&/^\d{1,6}$/.test(query.matches)?Number(query.matches):0
  const showMatches=role==='MANAGER'&&canProgress&&visit
  const candidates=showMatches?await openMatches(prisma,collectionId,id,reviewPage):[]
  const links=candidates.slice(0,evidencePageSize)
  const scope=()=> <Scope slug={slug} mode="decision" id={id} version={e.version}/>
  const now=new Date()
  const evaluating=canProgress&&e.status==='ACTIVE'&&stage?.evaluation&&
    visit?.obligations.some(t=>t.kind==='EVALUATE'&&t.eligibleAt<=now)
  const observations=evaluating?await prisma.issueObservation.findMany({where:{
    issue:{plantInstanceId:e.plantInstanceId,plant:{collectionId,status:'ACTIVE'}},
    observedAt:{gte:visit.enteredAt,lte:now},recordedAt:{lte:now}},
    orderBy:[{observedAt:'desc'},{id:'desc'}],take:24,select:{id:true,observedAt:true,severity:true,trend:true,issue:{select:{title:true}}}}):[]
  const notes=evaluating?await prisma.note.findMany({where:{collectionId,entityType:'PLANT_INSTANCE',
    entityId:e.plantInstanceId,createdAt:{gte:visit.enteredAt,lte:now},updatedAt:{lte:now}},
    orderBy:[{createdAt:'desc'},{id:'desc'}],take:24,select:{id:true,createdAt:true,updatedAt:true}}):[]
  const quarantines=evaluating?await prisma.plantQuarantine.findMany({where:{collectionId,
    plantInstanceId:e.plantInstanceId,status:'ACTIVE',startDate:{lte:now},updatedAt:{lte:now}},
    orderBy:[{startDate:'desc'},{id:'desc'}],take:24,select:{id:true,startDate:true,updatedAt:true}}):[]
  const photoQuestion=evaluating&&stage?.evaluation?.photo!=='NONE'
  const photos=photoQuestion?await prisma.photo.findMany({where:{collectionId,entityType:'PLANT_INSTANCE',
    entityId:e.plantInstanceId,createdAt:{gte:visit.enteredAt,lte:now},moderationStatus:'APPROVED',nsfwFlagged:false},
    orderBy:[{createdAt:'desc'},{id:'desc'}],take:24,select:{id:true,path:true,caption:true,createdAt:true}}):[]
  const resume=canProgress&&e.status==='PAUSED'?await prisma.$transaction(db=>resumePreview(db,collectionId,id,now)):null
  const target=role==='MANAGER'&&canProgress&&e.status!=='BLOCKED'?await prisma.protocolRevision.findFirst({
    where:{collectionId,protocolId:e.protocolId,number:{gt:e.revision.number},protocol:{archivedAt:null}},orderBy:{number:'desc'}}):null
  const migration=target?await prisma.$transaction(db=>reviewMigration(db,{collectionId,userId:viewer.id},
    {enrollmentId:id,version:e.version,revisionId:target.id})).catch(()=>null):null
  const responsible=e.assigneeId?await prisma.collectionMembership.findFirst({where:{
    ...responsibleMembers(collectionId),userId:e.assigneeId},select:{id:true,userId:true,role:true}}):null
  const captured=(e.context as {routine?:RoutineContext}).routine
  const routine=collectionRoleAtLeast(role,'GARDENER')?
    (await routineContexts(prisma,collectionId,[e.plantInstanceId],now,e.timezone)).get(e.plantInstanceId):null
  const repot=canProgress&&visit?.obligations.some(t=>t.kind==='REPOT'&&stage?.actions.some(a=>a.key===t.actionKey&&a.recommendedSubstrate))
  const pinned=repot?(visit?.context as {substrate?:string})?.substrate:undefined
  const version=pinned?await prisma.substrateRecipeVersion.findFirst({where:{collectionId,id:pinned,recipe:{collectionId}},
    select:{versionNumber:true,recipe:{select:{name:true}}}}):null
  const plant=collectionPath(slug,'/instances/'+e.plantInstanceId)
  return <section className="space-y-4">
    <Link className="underline" href={collectionPath(slug,'/workflows')}>Workflows</Link>
    <h1 className="font-serif text-3xl"><Link href={plant}>{e.plant.plantId}</Link> · {prose(def.name)}</h1>
    <p>{prose(e.campaign.title)} · Revision {e.revision.number} · {e.status.toLowerCase()}</p>
    <p>Responsible member · {responsible?responsibilityLabel(responsible,viewer.id):e.assigneeId?'Needs reassignment':'Unassigned'}</p>
    {showActors&&<details>
      <summary>Workflow participants</summary>
      <p>Protocol creator · {actorLabel(e.revision.protocol.createdBy)}</p>
      <p>Revision publisher · {actorLabel(e.revision.publishedBy)}</p>
      <p>Campaign started by · {actorLabel(e.campaign.initiatedBy)}</p>
      <p>Accession enrolled by · {actorLabel(initiator)}</p>
      <p>Member roles reflect current access. Assignment does not grant permissions or confirm physical care.</p>
    </details>}
    {routine&&<details><summary>Compare normal care settings</summary>
      <p>These values exclude workflow changes. A repotting stage checks the recommendation again at entry.</p>
      <div className="grid gap-3 md:grid-cols-2">
        <Card><h2>At enrollment</h2>{captured?<RoutineSettings settings={captured}/>:<p>No snapshot recorded.</p>}</Card>
        <Card><h2>Current settings</h2><RoutineSettings settings={routine}/></Card>
      </div>
    </details>}
    {edit&&role==='MANAGER'&&<details><summary>Change responsibility</summary>
      <form action={protocolAction} className="grid gap-3">{scope()}
        <input type="hidden" name="command" value="ASSIGN"/>
        <Responsibility collectionId={collectionId} viewerId={viewer.id} current={e.assigneeId}/>
        <Button>Save assignment</Button>
      </form></details>}
    {e.treatmentPlanId&&<RegimenProgress userId={viewer.id} collectionId={collectionId} enrollmentId={id} planId={e.treatmentPlanId}/>}
    {edit&&!canProgress&&<p role="alert">Progression is on hold. Check the initiating member’s access and two-factor authentication. A manager can cancel this enrollment.</p>}
    {e.attention&&<p role="alert">{prose(e.attention)}</p>}
    {e.attention?.startsWith(destinationHold)&&<p>
      <Link className="underline" href={plant}>Compare Workflows on this accession</Link>. Review the pending actions before moving or repotting.
      A manager can cancel the conflicting enrollment or retry under Manage enrollment after resolving the conflict.
    </p>}
    {repot&&<Card>
      <h2>Substrate for this stage</h2>
      {version?<p>{prose(version.recipe.name)} · version {version.versionNumber}</p>:<p>No recipe selected for this stage.</p>}
      {pinned&&pinned!==routine?.recommended?.id&&<p role="alert">The recommendation has changed. Review the stage before repotting. A different recipe cannot satisfy this milestone.</p>}
      {role==='MANAGER'&&<Link className="underline" href={collectionPath(slug,'/plants/'+e.plant.plantDefinitionId+'/edit#substrate-recommendations')}>Review substrate recommendations</Link>}
      {e.status==='BLOCKED'&&!e.attention?.startsWith(destinationHold)&&<p>After resolving the recommendation, a manager can retry under Manage enrollment. If the selected recipe is no longer appropriate, cancel and review a new enrollment.</p>}
    </Card>}
    {!!disputed.length&&<Card className="space-y-3">
      <h2 className="text-xl font-semibold">Review corrected evidence</h2>
      <p>Check the original work and all later stages before resolving this enrollment. No physical action will be repeated.</p>
      {disputed.map(t=><div key={t.id}><p>Visit {t.visit.ordinal} · {prose(t.visit.stageKey)} · {t.kind} · occurrence {t.occurrence}</p>
        {t.evidence.map(item=><p key={item.id}>Original record · {formatDateTime(item.occurredAt,e.timezone)}</p>)}
        <p>Subsequent visits · {visit.ordinal-t.visit.ordinal}</p></div>)}
      {e.treatmentPlanId&&<Link className="underline" href={collectionPath(slug,'/treatments/plans/'+e.treatmentPlanId)}>Review treatment applications</Link>}
      {role==='MANAGER'&&<>
        {exitConflict&&<p role="alert">The corrected date would have delayed exit work already opened. Review dependent work before retiring this enrollment.</p>}
        {successor?.blocked&&<p role="alert">Later work depends on this record. Review the history before retiring this enrollment.</p>}
        {successor&&!successor.blocked&&!canResumeCorrection&&<p role="alert">Check the initiating member’s access before resuming this enrollment.</p>}
        {corrected&&canResumeCorrection&&<form action={protocolAction}>
          <Scope slug={slug} mode="reconcile" id={id} version={e.version}/>
          <input type="hidden" name="decision" value="ACCEPT_DATE"/>
          <input type="hidden" name="evidenceId" value={link.id}/>
          <input type="hidden" name="performedAt" value={corrected.performedAt.toISOString()}/>
          <p>Corrected watering · {formatDateTime(corrected.performedAt,e.timezone)}</p>
          {successor?.pending&&<p>Next watering after review · {formatDateTime(successor.dueAt,e.timezone)}</p>}
          <Field required name="reason" label="Why the corrected date qualifies"/>
          <Button>Accept date and recalculate timing</Button>
        </form>}
        <form action={protocolAction}>
          <Scope slug={slug} mode="reconcile" id={id} version={e.version}/>
          <input type="hidden" name="decision" value="RETIRE"/>
          <p>Retiring closes remaining work and any linked plan. Disputed steps stay in history and no longer count as completed.</p>
          <Field required name="reason" label="Reason for retiring after review"/>
          <Button>Retire disputed enrollment</Button>
        </form>
      </>}
    </Card>}
    {stage&&<Card className="space-y-2"><h2 className="text-xl font-semibold">{prose(stage.title)}</h2>
      {stage.instructions&&<p>{prose(stage.instructions)}</p>}
      <p>Entered {formatDateTime(visit.enteredAt,e.timezone)}</p>
      <VisitProgress visit={visit} stage={stage} definition={def} values={e.parameters as Values} zone={e.timezone} now={now} status={e.status}/>
      {e.nextWakeAt&&<p>Next review · {formatDateTime(e.nextWakeAt,e.timezone)}</p>}
      {initiatorActive&&visit.contributions.map(c=><p key={c.id}>{c.dimension.toLowerCase().replaceAll('_',' ')} · {prose(settingDescription(c.value))}</p>)}</Card>}
    {showMatches&&(reviewPage>0||candidates.length>evidencePageSize)&&<nav aria-label="Matching records" className="flex flex-wrap gap-3">
      {reviewPage>0&&<Link className="underline" href={historyPath+'?matches='+(reviewPage-1)}>Previous matching records</Link>}
      {candidates.length>evidencePageSize&&<Link className="underline" href={historyPath+'?matches='+(reviewPage+1)}>More matching records</Link>}
    </nav>}
    {visit?.obligations.map(t=>{
      const action=stage?.actions.find(a=>a.key===t.actionKey)
      const question=stage?.evaluation
      const first=firstDates.find(f=>f.actionKey===t.actionKey)
      const nominal=first&&action?.repeat&&scheduledOccurrence(first.dueAt,t.occurrence,action.repeat.interval,e.parameters as Values,e.timezone)
      const report=acceptsReport(t.kind)
      return <Card key={t.id} className="space-y-2">
        <h2 className="text-lg font-semibold">{prose(action?.title??(t.kind==='EVALUATE'?question?.question??'Evaluate':'Review stage'))}</h2>
        <p>Due {formatDateTime(t.dueAt,e.timezone)} · {t.required?'Required':'Optional'} · Occurrence {t.occurrence}{action?.repeat&&' of '+quantityOf(action.repeat.count,e.parameters as Values)}</p>
        {nominal&&+nominal<+t.eligibleAt&&<p>Originally scheduled for <time dateTime={nominal.toISOString()}>{formatDateTime(nominal,e.timezone)}</time>.
          {' '}The previous occurrence finished late. This one requires a separate record after that completion.</p>}
        {action?.repeat&&<p>{action.repeat.anchor==='SCHEDULE'?'Repeats from the scheduled date.':'Repeats from actual completion.'} {action.repeat.missed==='REVIEW'?'A missed interval requires manager review.':'Missed work stays outstanding.'}</p>}
        {canProgress&&role==='MANAGER'&&t.kind==='TREAT'&&e.status==='ACTIVE'&&e.treatmentPlanId&&<details>
          <summary>Postpone this application</summary>
          <form action={protocolAction} className="mt-2 grid gap-3">{scope()}
            <input type="hidden" name="taskId" value={t.id}/>
            <input type="hidden" name="command" value="POSTPONE"/>
            <p>This changes the earliest application time for {e.plant.plantId} only. The application stays pending.</p>
            <Field label={'New application time · '+e.timezone} type="datetime-local" name="localTime" required/>
            <Field label="Reason for postponing" name="reason" required maxLength={1000}/>
            <Button>Save later application time</Button>
          </form>
        </details>}
        {action?.instructions&&<p>{prose(action.instructions)}</p>}
        {e.status==='BLOCKED'&&links.some(l=>l.deferred&&l.taskId===t.id)&&
          <p>A matching record arrived during review. Retry the enrollment to review the existing record before logging new work.</p>}
        {canProgress&&e.status==='ACTIVE'&&t.eligibleAt<=now&&<>
          {links.filter(l=>l.taskId===t.id).map(l=>
            <form key={l.eventId} action={protocolAction} className="grid gap-2">
              <Scope slug={slug} mode="linkEvidence" id={id} version={e.version}/>
              <input type="hidden" name="taskId" value={t.id}/>
              <input type="hidden" name="eventId" value={l.eventId}/>
              <p>{l.deferred?'This record arrived during a missed interval review. Confirm it belongs to this occurrence.':'This record matches multiple obligations. Linking it here leaves the others open.'}</p>
              <p>{formatDateTime(new Date(l.occurredAt),e.timezone)} · {l.sourceId}</p>
              <Button>Link this record to this obligation</Button>
            </form>)}
          {(t.kind==='PHOTO'||(t.kind==='EVALUATE'&&photoQuestion))&&<details>
            <summary>Upload a photo of {e.plant.plantId}</summary>
            <p>After moderation approves the photo, refresh this page to see the result.</p>
            <PlantPhotoUploadForm collectionSlug={slug} plantInstanceId={e.plantInstanceId} back={collectionPath(slug,'/workflows/accessions/'+id)}/>
          </details>}
          <form action={protocolAction} className="grid gap-3">{scope()}<input type="hidden" name="taskId" value={t.id}/>
            {report?<><label><input type="checkbox" name="confirmed" required/> I completed this action now for {e.plant.plantId}.</label>
              <input type="hidden" name="command" value="REPORT"/><Button>Record completed action</Button></>:
              ['BLOOM_CHECK','PROPAGATION_CHECK'].includes(t.kind)?<>
                <input type="hidden" name="command" value="INSPECT"/>
                <input type="hidden" name="inspectionKind" value={t.kind}/>
                <label><input type="checkbox" name="confirmed" required/> I performed the {t.kind==='BLOOM_CHECK'?'bloom':'propagation'} inspection for {e.plant.plantId} now.</label>
                <p>Only the inspection will be recorded. Record any findings separately on the accession.</p>
                <Button>Record inspection</Button></>:
              t.kind==='EVALUATE'&&question?<><Select name="answer" required label="Observed result"><option value="">Choose a result</option>
                {question.answers.map(a=><option key={a.label} value={a.label}>{prose(a.label)}</option>)}</Select>
                {question.photo!=='NONE'&&<fieldset>
                  <legend>Photo evidence · {question.photo==='REQUIRED'?'Required':'Optional'}</legend>
                  <p>Only approved photos uploaded for this accession during this stage are eligible. Showing the latest 24.</p>
                  {question.photo==='OPTIONAL'&&<label><input type="radio" name="photoId" value="" defaultChecked/> No photo</label>}
                  {!photos.length&&<p>No eligible photos yet.</p>}
                  <div className="grid gap-2 sm:grid-cols-2">{photos.map(photo=><label key={photo.id} className="flex items-center gap-2">
                    <input type="radio" name="photoId" value={photo.id} required={question.photo==='REQUIRED'}/>
                    <PlantImage src={photo.path} alt={photo.caption??'Accession photo'} className="h-16 w-16 rounded object-cover"/>
                    {formatDateTime(photo.createdAt,e.timezone)}
                  </label>)}</div>
                </fieldset>}
                <EvaluationMeasurement/>
                {observations.length>0&&<Select label="Link an issue observation from this visit (latest 24)" name="observationId">
                  <option value="">No linked observation</option>
                  {observations.map(o=><option key={o.id} value={o.id}>{prose(o.issue.title)} · {formatDateTime(o.observedAt,e.timezone)} · {o.severity} · {o.trend}</option>)}
                </Select>}
                {notes.length>0&&<Select label="Link an accession note from this visit (latest 24)" name="noteLink">
                  <option value="">No linked note</option>
                  {notes.map(n=><option key={n.id} value={JSON.stringify({id:n.id,updatedAt:n.updatedAt})}>
                    {formatDateTime(n.createdAt,e.timezone)} · {n.id.slice(-8)}
                  </option>)}
                </Select>}
                {quarantines.length>0&&<Select label="Link active quarantine for context only" name="quarantineLink">
                  <option value="">No linked quarantine</option>
                  {quarantines.map(q=><option key={q.id} value={JSON.stringify({id:q.id,updatedAt:q.updatedAt})}>
                    Started {formatDateTime(q.startDate,e.timezone)} · {q.id.slice(-8)}
                  </option>)}
                </Select>}
                <Field name="notes" label="Observation notes" maxLength={1000}/><input type="hidden" name="command" value="EVALUATE"/><Button disabled={question.photo==='REQUIRED'&&!photos.length}>Record evaluation</Button></>:
              ['MANUAL','ADVANCE'].includes(t.kind)?<><input type="hidden" name="command" value="ADVANCE"/><Button>Confirm administrative step</Button></>:
                <Link className="underline" href={t.kind==='TREAT'&&e.treatmentPlanId?collectionPath(slug,'/treatments/plans/'+e.treatmentPlanId):plant}>Open the record to log the actual work</Link>}
          </form>
          {role==='MANAGER'&&action?.waivable&&<form action={protocolAction}>{scope()}<input type="hidden" name="taskId" value={t.id}/>
            <Field required maxLength={1000} name="reason" label="Reason to waive"/><input type="hidden" name="command" value="WAIVE"/><Button>Waive without recording work</Button></form>}
        </>}
      </Card>})}
    {query.inspection==='existing'&&<p role="status">A matching inspection already exists today. Review the accession history before recording more work.</p>}
    {query.inspection==='saved'&&<p role="status">Check the accession history for the inspection. Workflow progress updates after event processing.</p>}
    {query.schedule&&<p role="alert">{query.schedule==='later'?'Choose a future time later than the current application date.':
      query.schedule==='clock'?'Choose a local time outside the clock change.':
      'Could not postpone this application. Review the current step, missed work, product expiry, recipe and application limits.'}</p>}
    {query.resume==='changed'&&<p role="alert">The enrollment changed. Review the current dates and settings before resuming.</p>}
    {resume&&<Card className="space-y-2 break-words">
      <h2 className="text-xl font-semibold">Review before resuming</h2>
      <p>{resume.policy}</p>
      {resume.eligibleAt&&<p>{resume.elapsed?'Wait ended':'Waiting until'} · {formatDateTime(resume.eligibleAt,e.timezone)}</p>}
      {resume.hold&&<p role="alert">{resume.hold} Resuming will block this workflow. Temporary settings will stay off.</p>}
      <h3>Pending work · {resume.pending.filter(t=>t.overdue).length} overdue</h3>
      {!resume.pending.length&&<p>No pending work in this stage.</p>}
      <ul>{resume.pending.map(t=><li key={t.id}>
        {prose(t.title)} · occurrence {t.occurrence} · {t.overdue?'Overdue':'Due'} {formatDateTime(t.due,e.timezone)}
        {t.review&&' · Manager review required'}
        {resume.omitted.includes(t.id)&&' · Optional repotting will be skipped because the recommendation changed or is unavailable.'}
      </li>)}</ul>
      <h3>Temporary settings for this stage</h3>
      {!resume.care.length&&<p>None</p>}
      <ul>{resume.care.map(c=><li key={c.dimension}>
        {c.dimension.toLowerCase().replaceAll('_',' ')} · {prose(c.description)} · {c.conflict?'Conflict':resume.hold?'On hold':
          c.deferred?'After required entry work':'On resume'}
      </li>)}</ul>
      {!!resume.projection.length&&<><h3>Changes on resume</h3>
        <ul>{resume.projection.map((line,i)=><li key={i}>{prose(line)}</li>)}</ul></>}
      <form action={protocolAction}>{scope()}<input type="hidden" name="preview" value={resume.digest}/><input type="hidden" name="command" value="RESUME"/><Button>Resume</Button></form></Card>}
    {edit&&<details><summary>Manage enrollment</summary>
      {[...(e.status==='ACTIVE'?['PAUSE']:[]),...(canProgress&&role==='MANAGER'&&e.status==='BLOCKED'?['RETRY']:[]),...(role==='MANAGER'?['CANCEL']:[])].map(command=>
        <form key={command} action={protocolAction} className="flex flex-wrap items-end gap-3">{scope()}
          <input type="hidden" name="command" value={command}/><Field required name="reason" label={'Reason to '+command.toLowerCase()}/>
          <Button>{command[0]+command.slice(1).toLowerCase()} enrollment</Button></form>)}</details>}
    {target&&<details><summary>Review revision {target.number}</summary>
      {migration&&<>
        <p>Revision {migration.from} → {migration.to}. Moving preserves elapsed time, completed actions and existing deadlines.</p>
        {migration.conflicts.map(reason=><p key={reason} role="alert">{reason}</p>)}
        <h3>Stage mapping</h3>
        <ul>{migration.mappings.map(m=><li key={m.key}>{m.from} → {m.to??'Removed'}{m.visited?' (visited)':''}</li>)}</ul>
        <h3>Recorded visits and obligations</h3>
        {migration.visits.map(v=><div key={v.id}><p>{v.stageKey} · entered {formatDateTime(v.enteredAt,e.timezone)}</p>
          <ul>{v.obligations.map(t=><li key={t.id}>{t.actionKey} · {t.status.toLowerCase()}
            {t.resolvedAt?' · resolved '+formatDateTime(t.resolvedAt,e.timezone):t.dueAt?' · due '+formatDateTime(t.dueAt,e.timezone):''}</li>)}</ul></div>)}
        {migration.parameterChange&&<details><summary>Parameter changes and enrolled values</summary>
          <pre className="overflow-auto whitespace-pre-wrap">{JSON.stringify({current:migration.oldParameters,proposed:migration.newParameters,values:migration.values},null,2)}</pre></details>}
        {migration.changes.map(c=><details key={c.key}><summary>{c.to?.title??c.from?.title} · {c.from?c.to?'changed':'removed':'added'}</summary>
          <pre className="overflow-auto whitespace-pre-wrap">{JSON.stringify({current:c.from,proposed:c.to},null,2)}</pre></details>)}
      </>}
      {migration?.compatible?<form action={protocolAction}><Scope slug={slug} id={id} version={e.version} mode="migrate"/>
        <input type="hidden" name="hash" value={migration.hash}/><input type="hidden" name="revisionId" value={target.id}/>
        <Button>Move this accession to revision {target.number}</Button></form>:
        <p>Safe migration could not be verified. Continue this revision or cancel and enroll separately.</p>}
    </details>}
    <Card><h2 id="history" className="scroll-mt-24 text-xl font-semibold">Workflow history</h2>
      {!history.items.length&&<p>No history on this page.</p>}
      {history.items.map(h=>{
      const trace=h.details as {approval?:{approvedBy:string;approvedAt:string};executor?:string;performedBy?:string;at?:string}
      const approved=trace?.approval
      const date=[formatDateTime(h.createdAt,e.timezone),h.visitNumber&&'Visit '+h.visitNumber,
        h.stageTitle&&prose(h.stageTitle),h.revisionNumber&&'Revision '+h.revisionNumber,
        showActors&&h.actorId.startsWith('system:protocol-')&&actorLabel(h.actorId),
        showActors&&approved&&'Record change approved by · '+actorLabel(approved.approvedBy)+' · '+formatDateTime(new Date(approved.approvedAt),e.timezone)].filter(Boolean).join(' · ')
      if(showActors&&h.evidenceId&&['REPORT','TreatmentApplication','PlantCareEvent','PlantLocationMove','Photo'].includes(h.kind)){
        const description=h.kind==='REPORT'?'Physical action reported':h.kind==='TreatmentApplication'?'Treatment application':
          h.kind==='PlantCareEvent'?'Care record':h.kind==='PlantLocationMove'?'Movement record':'Photo'
        return <div key={h.id} className="break-words">
          <p>{date} · {description}</p>
          {trace.at&&<p>Occurred · {formatDateTime(new Date(trace.at),e.timezone)}</p>}
          <p>{h.kind==='TreatmentApplication'&&trace.performedBy===h.actorId?'Applied by':h.kind==='REPORT'?'Reported by':'Recorded by'} · {actorLabel(h.actorId)}</p>
          {trace.executor&&<p>Evidence linked by · {actorLabel(trace.executor)}</p>}
        </div>
      }
      if(showActors&&h.kind==='ASSIGN'){
        const change=h.details as {previousAssigneeId?:string;assigneeId?:string}
        return <div key={h.id} className="break-words">
          <p>{date} · Assignment changed by · {actorLabel(h.actorId)}</p>
          <p>Previous · {change.previousAssigneeId?actorLabel(change.previousAssigneeId):'Unassigned'}</p>
          <p>New · {change.assigneeId?actorLabel(change.assigneeId):'Unassigned'}</p>
        </div>
      }
      if(h.kind==='EVALUATE'){
        const record=evaluations.find(r=>r.id===h.evidenceId)
        if(!record) return <p key={h.id}>{date} · Evaluation recorded</p>
        const snapshot=record.snapshot as {answer:string;notes?:string;measurement?:{value:number;unit:string};observationId?:string
          contextRecords?:{note?:{createdAt:string;id:string};quarantine?:{startDate:string;id:string}}}
        const o=linked.find(item=>item.id===snapshot.observationId)
        return <details className="break-words" key={h.id}>
          <summary>{date} · Evaluation · {prose(snapshot.answer)}</summary>
          <p>Observed {formatDateTime(record.occurredAt,e.timezone)} · Recorded by · {actorLabel(record.recordedBy)}</p>
          {snapshot.measurement&&<p>Measurement · {formatMeasurement(snapshot.measurement.value+' '+snapshot.measurement.unit)}</p>}
          {snapshot.notes&&<p>{prose(snapshot.notes)}</p>}
          {snapshot.contextRecords?.note&&<p>Accession note at evaluation · {formatDateTime(new Date(snapshot.contextRecords.note.createdAt),e.timezone)} · {snapshot.contextRecords.note.id.slice(-8)}</p>}
          {snapshot.contextRecords?.quarantine&&<p>Active quarantine at evaluation · Started {formatDateTime(new Date(snapshot.contextRecords.quarantine.startDate),e.timezone)} · {snapshot.contextRecords.quarantine.id.slice(-8)}</p>}
          {snapshot.observationId&&(o?<p>Linked observation · {prose(o.issue.title)} · {formatDateTime(o.observedAt,e.timezone)} · {o.severity} · {o.trend}</p>:<p>Linked observation unavailable</p>)}
        </details>
      }
      if(h.kind==='WAIVER'||h.kind==='ADVANCE'){
        const decision=h.details as {taskId:string;title?:string;stage:string;occurrence?:number}
        const waiver=waivers.find(w=>w.id===h.evidenceId)?.snapshot as {reason:string}|undefined
        return <div className="break-words" key={h.id}>
          <p>{date} · {h.kind==='WAIVER'?'Waived without recording work':'Administrative step confirmed'} · {prose(decision.title??decision.stage)}
            {decision.occurrence&&h.kind==='WAIVER'&&<> · occurrence {decision.occurrence}</>}</p>
          {waiver&&<p>Reason · {prose(waiver.reason)}</p>}
        </div>
      }
      if(h.kind==='EVALUATION_REVIEW'){
        const review=h.details as {answers:number}
        return <p key={h.id}>{date} · Manager review requested · Previous answers · {review.answers}</p>
      }
      if(h.kind==='MISSED_WINDOW'){
        const missed=h.details as {title:string;occurrence:number;dueAt:string}
        return <p key={h.id}>{date} · Missed window · {prose(missed.title)} · occurrence {missed.occurrence} · due {formatDateTime(missed.dueAt,e.timezone)}</p>
      }
      if(h.kind==='CORRECTION_REVIEW'){
        const review=h.details as {dependencies?:Array<{ordinal:number;stageKey:string;exitedAt:string|null}>}
        return <details className="break-words" key={h.id}>
          <summary className="cursor-pointer underline">{date} · Evidence flagged for review</summary>
          <p>Affected visit and later visits at the time of correction</p>
          <ol>{review.dependencies?.map(v=><li key={v.ordinal}>
            Visit {v.ordinal} · {prose(v.stageKey)} · {v.exitedAt?'Exited '+formatDateTime(v.exitedAt,e.timezone):'Open at review'}
          </li>)}</ol>
        </details>
      }
      if(h.kind!=='CORRECTION_RESOLVED'){
        const details=h.details as {from?:number|string;to?:number|string;reason?:string}
        if(h.kind==='POSTPONE'&&details.from&&details.to) return <div key={h.id} className="break-words">
          <p>{date} · Application postponed from {formatDateTime(new Date(details.from),e.timezone)} to {formatDateTime(new Date(details.to),e.timezone)}</p>
          {role==='MANAGER'&&details.reason&&<p>Reason · {prose(details.reason)}</p>}
        </div>
        const label=h.kind==='TRANSITION'?(details.to==='complete'?'Workflow completed':'Stage completed'):
          h.kind==='ENTER'?'Stage entered':h.kind==='MIGRATION'?'Revision '+details.from+' → '+details.to:
          h.kind.toLowerCase().replaceAll('_',' ')
        return <div key={h.id} className="break-words">
          <p>{date} · {label}</p>
          {role==='MANAGER'&&['PAUSE','CANCEL','RETRY'].includes(h.kind)&&details.reason&&<p>Reason · {prose(details.reason)}</p>}
        </div>
      }
      const resolution=h.details as {decision:string;reason:string;performedAt?:string;timing?:{original:string;recalculated?:string}}
      return <details className="break-words" key={h.id}>
        <summary className="cursor-pointer underline">{date} · {resolution.decision==='RETIRE'?
          'Retired after evidence review':'Accepted corrected watering date'}</summary>
        {resolution.decision==='ACCEPT_DATE'&&<>
          {resolution.timing&&<p>Original record · {formatDateTime(resolution.timing.original,e.timezone)}</p>}
          {resolution.performedAt&&<p>Corrected watering · {formatDateTime(resolution.performedAt,e.timezone)}</p>}
          {resolution.timing?.recalculated&&<p>Next watering at review · {formatDateTime(resolution.timing.recalculated,e.timezone)}</p>}
        </>}
        {role==='MANAGER'&&<p>Reason · {prose(resolution.reason)}</p>}
      </details>
    })}
      <nav aria-label="Workflow history pages" className="mt-3 flex flex-wrap gap-4 underline">
        {anchor&&<Link href={historyPath+'#history'}>Latest history</Link>}
        {history.newer&&<Link href={historyPath+'?newer='+encodeURIComponent(history.newer)+'#history'}>Newer entries</Link>}
        {history.older&&<Link href={historyPath+'?older='+encodeURIComponent(history.older)+'#history'}>Older entries</Link>}
      </nav>
    </Card>
  </section>
}
