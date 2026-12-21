import { rankedSubstrate } from '../substrate-recommendations'
import { maxActiveSettings } from './definition'
import { destinationConflict,destinationHold } from './destinations'
import { evidenceAttention, openMatches } from './evidence-review'
import { changedSubstrateHold, conflictPrefix, substrateHold } from './insights'
import { reviewApplicationDate } from './application-review'
import { evaluationMeasurement, evaluationLink } from './evaluation'
import { acceptsReport } from './requirements'
import { applicationEligibility, postponedTime } from './treatment-timing'
import { compareSetting,settingDescription } from './care-conflict'
import { eligibleAssignee } from './responsibility'
import { z } from 'zod'
import type { ProtocolEnrollment, ProtocolObligation, ProtocolVisit } from '@prisma/client'
import { after, anchorDate, scheduledOccurrence, quantityOf, validateDefinition, type Action, type Stage, type Values } from './definition'
import { reviewDigest, enrollmentAuthorized, json, once, type Actor, type DB } from './store'

import { missedReviewAttention } from './shared-care'
export { missedReviewAttention }

export async function history(db: DB, e: ProtocolEnrollment, actorId: string, kind: string, details: unknown) {
  // A clock tick can cross several stages while the locked enrollment still holds its initial visit.
  const event=details as {stage?:string;from?:string}
  const stage=kind==='TRANSITION'?event.from:event.stage
  await db.protocolHistory.create({ data: { collectionId: e.collectionId, enrollmentId:e.id, actorId,kind,details:json({
    ...details as object,recordedRevisionId:e.revisionId,
    recordedStage:stage??(e as ProtocolEnrollment & {visits?:ProtocolVisit[]}).visits?.[0]?.stageKey
  }) } })
}

export async function lockEnrollment(db: DB, collectionId: string, id: string) {
  const rows = await db.$queryRaw<{id:string}[]>`SELECT id FROM "ProtocolEnrollment"
    WHERE id=${id} AND "collectionId"=${collectionId} FOR UPDATE`
  if (rows.length !== 1) throw Error('Enrollment unavailable')
  const e = await db.protocolEnrollment.findFirstOrThrow({ where: { id,collectionId },
    include: { revision:true, campaign:{select:{initiatedBy:true}}, plant: { select: { status:true, plantDefinitionId:true } }, visits:{ where:{exitedAt:null}, take:1 } } })
  if (e.endedAt || e.plant.status !== 'ACTIVE') throw Error('This enrollment is no longer active.')
  return e
}

export async function enter(db: DB, e: ProtocolEnrollment, stage: Stage, ordinal: number, now: Date, actorId: string) {
  const values = e.parameters as Values
  const visit = await db.protocolVisit.create({ data: {
    collectionId:e.collectionId,protocolId:e.protocolId,enrollmentId:e.id,revisionId:e.revisionId,
    ordinal,stageKey:stage.key,enteredAt:now,context:json(e.context),
    obligations: { create: stage.actions.filter(a=>a.phase!=='EXIT').map(action => {
      const dueAt = after(now,action.initial,values,e.timezone)
      return {actionKey:action.key,kind:action.kind,occurrence:1,
        required:action.required,eligibleAt:dueAt,dueAt}
    }) },
  } })
  await history(db,e,actorId,'ENTER',{visitId:visit.id,stage:stage.key,revisionId:e.revisionId,at:now})
  return visit
}

// Audit only rows changed in this transaction. Keep the private instructions
// on the contribution itself, referenced by ID rather than copied to history.
const careIdentity={id:true,dimension:true,visitId:true} as const
export async function removeCare(db:DB,e:ProtocolEnrollment,actorId:string,now:Date,visitId?:string) {
  const ended=await db.$queryRaw<{id:string;dimension:string;visitId:string;stageKey:string}[]>`
    UPDATE "ProtocolContribution" c SET "endsAt"=${now}
    FROM "ProtocolVisit" v
    WHERE c."visitId"=v.id AND c."collectionId"=${e.collectionId} AND v."collectionId"=c."collectionId"
      AND v."enrollmentId"=${e.id} AND (${visitId??null}::text IS NULL OR v.id=${visitId??null}::text)
      AND c."endsAt" IS NULL
    RETURNING c.id,c.dimension,c."visitId",v."stageKey"`
  for(const id of new Set(ended.map(row=>row.visitId))){
    const rows=ended.filter(row=>row.visitId===id)
    await history(db,e,actorId,'TEMPORARY_CARE_ENDED',{visitId:id,stage:rows[0].stageKey,at:now,
      contributions:rows.map(({id,dimension,visitId})=>({id,dimension,visitId}))})
  }
}

async function applyCare(db: DB,e: ProtocolEnrollment,visit: ProtocolVisit,stage: Stage,ready:boolean,now:Date,actorId:string) {
  const desired = stage.care.filter(c=>ready || c.start==='ENTRY')
  if (!desired.length) return
  const existing = await db.protocolContribution.findMany({
    where:{collectionId:e.collectionId,endsAt:null,visit:{enrollment:{plantInstanceId:e.plantInstanceId}}},
    take:maxActiveSettings+1,
  })
  if (existing.length > maxActiveSettings) throw Error('Too many active care contributions')
  const values = e.parameters as Values
  const pending = []
  for (const c of desired) {
    const {value,conflict}=compareSetting(c,values,(e.context as {references?:Record<string,unknown>}).references,existing)
    if(conflict) return c.dimension
    const matching=existing.filter(r=>r.dimension===c.dimension)
    if (!matching.some(r=>r.visitId===visit.id)) pending.push({
      collectionId:e.collectionId, visitId:visit.id,dimension:c.dimension,value:json(value),
      startsAt:now,policy:'IDENTICAL_ONLY',
    })
  }
  if (pending.length) {
    const contributions=await db.protocolContribution.createManyAndReturn({data:pending,select:careIdentity})
    await history(db,e,actorId,'TEMPORARY_CARE_STARTED',{visitId:visit.id,stage:visit.stageKey,at:now,contributions})
  }
}

export async function closeVisit(db:DB,e:ProtocolEnrollment,actorId:string,visitId:string,at:Date,reason:string) {
  await removeCare(db,e,actorId,at,visitId)
  await db.protocolObligation.updateMany({where:{visitId,status:'PENDING'},
    data:{status:reason==='CANCELLED'?'CANCELLED':'SUPERSEDED',resolvedAt:at}})
  await db.protocolVisit.update({where:{id:visitId,exitedAt:null},data:{exitedAt:at,exitReason:reason}})
}

// Event delivery and manual reports can race the clock worker. Use the same
// inclusive deadline and per-occurrence acknowledgement in all three paths.
export function recurrenceWindow(e:ProtocolEnrollment,visit:ProtocolVisit,task:ProtocolObligation,action?:Action){
  if(!action?.repeat||(visit.context as {missedWindows?:Record<string,string>}).missedWindows?.[task.actionKey]===task.id)
    return null
  const deadline=after(task.dueAt,action.repeat.interval,e.parameters as Values,e.timezone)
  return {visitId:visit.id,stage:visit.stageKey,taskId:task.id,title:action.title,
    occurrence:task.occurrence,dueAt:task.dueAt,deadline,policy:action.repeat.missed}
}

// Preview and transition must resolve the same pending recommendation. A
// stage keeps its selected version even if the definition changes later.
export async function reviewRepot(db:DB,collectionId:string,plantDefinitionId:string,visit:ProtocolVisit,stage:Stage){
  const keys=stage.actions.filter(a=>a.recommendedSubstrate&&a.kind==='REPOT').map(a=>a.key)
  if(!keys.length) return null
  const recommendations=await db.protocolObligation.findMany({
    where:{collectionId,visitId:visit.id,status:'PENDING',actionKey:{in:keys}},
    orderBy:{id:'asc'},select:{id:true,required:true}})
  if(!recommendations.length) return null
  const pinned=(visit.context as {substrate?:string}).substrate??null
  return {recommendations,...await resolveSubstrate(db,collectionId,plantDefinitionId,pinned)}
}

async function resolveSubstrate(db:DB,collectionId:string,plantDefinitionId:string,pinned:string|null){
  const options=await db.plantDefinitionSubstrateRecommendation.findMany({
    where:{collectionId,plantDefinitionId,suitability:'RECOMMENDED',
      recipeVersion:{collectionId,status:'ACTIVE',activeForRecipe:{collectionId,archivedAt:null},recipe:{collectionId,archivedAt:null}}},
    orderBy:[{rank:'asc'},{id:'asc'}],take:2,select:{rank:true,substrateRecipeVersionId:true}})
  const substrate=rankedSubstrate(options).workflowVersionId
  const reason=!substrate?substrateHold:pinned&&pinned!==substrate?changedSubstrateHold:null
  return {substrate,pinned,reason}
}

export async function advance(db:DB, collectionId:string, id:string, actorId:string, now:Date, retimeGate=false) {
  const e = await lockEnrollment(db,collectionId,id)
  if (e.status !== 'ACTIVE' || !e.activatedAt) throw Error('Enrollment is not running.')
  const def = validateDefinition(e.revision.definition)
  const values = e.parameters as Values
  let current = e.visits[0] ?? await enter(db,e,def.stages[0],1,now,actorId)
  const save = async (nextWakeAt:Date|null, attention:string|null=null, complete=false) => {
    const unresolved=!complete&&!attention&&(e.attention||retimeGate)&&
      (await openMatches(db,collectionId,id,0,true)).length>0
    return db.protocolEnrollment.update({where:{id,version:e.version},data:{ version:{increment:1},
      nextWakeAt,attention:unresolved?evidenceAttention:attention,attempts:0,status:complete?'COMPLETED':attention?'BLOCKED':'ACTIVE',endedAt:complete?now:null }})
  }
  for (let hop=0;hop<def.stages.length;hop++) {
    const stage = def.stages.find(s=>s.key===current.stageKey)
    if (!stage) throw Error('Unmapped stage')
    const visitId = current.id
    const open = await db.protocolObligation.count({where:{visitId,status:'PENDING',required:true,kind:{notIn:['EVALUATE','ADVANCE']}}})
    const exits=stage.actions.filter(a=>a.phase==='EXIT')
    const exitKeys=exits.map(a=>a.key)
    const exitStarted=exits.length>0&&await db.protocolObligation.count({where:{visitId,actionKey:{in:exitKeys}}})>0
    const conflict = await applyCare(db,e,current,stage,!open||exitStarted,now,actorId)
    if (conflict) {
      await removeCare(db,e,actorId,now,visitId)
      await history(db,e,actorId,'CONFLICT',{visitId,stage:stage.key,conflict})
      return save(null,conflictPrefix+conflict)
    }
    const repot=await reviewRepot(db,collectionId,e.plant.plantDefinitionId,current,stage)
    if(repot){
      const {recommendations,substrate,pinned,reason}=repot
      if(reason){
        if(recommendations.some(t=>t.required)){
          await removeCare(db,e,actorId,now,visitId)
          return save(null,reason)
        }
        // A missing optional target must neither block exit nor invite an unverified repot.
        const ids=recommendations.map(t=>t.id)
        await db.protocolObligation.updateMany({where:{visitId,id:{in:ids},status:'PENDING',required:false},
          data:{status:'SUPERSEDED',resolvedAt:now}})
        await history(db,e,actorId,'OPTIONAL_REPOT_SUPERSEDED',{visitId,stage:stage.key,ids,reason})
      }else if(!pinned){
        await db.protocolVisit.update({where:{id:visitId},data:{context:json({...current.context as object,substrate})}})
        await history(db,e,actorId,'SUBSTRATE_SELECTED',{visitId,stage:stage.key,substrate})
      }
    }
    const destination=await destinationConflict(db,e,visitId,stage)
    if(destination){
      await removeCare(db,e,actorId,now,visitId)
      await history(db,e,actorId,'CONFLICT',{visitId,stage:stage.key,conflict:destination})
      return save(null,destination)
    }
    // A full recurrence interval without a record is a missed window.
    // Keep one live occurrence and remember which windows were already flagged.
    let wake:Date|null=null
    if(stage.actions.some(a=>a.repeat)){
      const pending=await db.protocolObligation.findMany({where:{visitId,status:'PENDING'},orderBy:{id:'asc'}})
      const context=(await db.protocolVisit.findUniqueOrThrow({where:{id:visitId},select:{context:true}})).context as
        {missedWindows?:Record<string,string>}
      const flagged={...context.missedWindows}
      let changed=false,review=false
      for(const task of pending){
        const action=stage.actions.find(a=>a.key===task.actionKey)
        const window=recurrenceWindow(e,current,task,action)
        if(!window) continue
        const {deadline}=window
        if(deadline>now){
          if(!wake||deadline<wake) wake=deadline
          continue
        }
        flagged[task.actionKey]=task.id
        changed=true
        review ||= window.policy==='REVIEW'&&task.required
        await history(db,e,actorId,'MISSED_WINDOW',window)
      }
      if(changed) await db.protocolVisit.update({where:{id:visitId},data:{context:json({...context,missedWindows:flagged})}})
      if(review){
        await removeCare(db,e,actorId,now,visitId)
        return save(null,missedReviewAttention)
      }
    }
    if (open) return save(wake)
    const latest = await db.protocolObligation.findFirst({where:{visitId,required:true,actionKey:{notIn:exitKeys},status:{in:['DONE','WAIVED']},
      kind:{notIn:['EVALUATE','ADVANCE']}},orderBy:{resolvedAt:'desc'}})
    const anchorAt = anchorDate(stage,current.enteredAt,e.activatedAt,latest?.resolvedAt ?? current.enteredAt,values,e.timezone)
    const due = after(anchorAt,stage.wait,values,e.timezone)
    const lastExit=exitStarted?await db.protocolObligation.findFirst({where:{visitId,actionKey:{in:exitKeys},
      status:{in:['DONE','WAIVED']}},orderBy:{resolvedAt:'desc'}}):null
    const eligibleAt = new Date(Math.max(+due,+current.enteredAt,+(latest?.resolvedAt ?? current.enteredAt),
      +(lastExit?.resolvedAt??current.enteredAt)))
    await db.protocolVisit.update({where:{id:visitId},data:{anchorAt,eligibleAt}})
    if(retimeGate&&(stage.evaluation||stage.manual)) await db.protocolObligation.updateMany({
      where:{visitId,status:'PENDING',kind:{in:['EVALUATE','ADVANCE']}},
      data:{eligibleAt,dueAt:eligibleAt}})
    if (eligibleAt>now) return save(wake&&wake<eligibleAt?wake:eligibleAt)
    if(exits.length&&!exitStarted){
      // Use the actual opening time. A delayed clock must not count earlier work.
      await db.protocolObligation.createMany({data:exits.map(action=>{
        const dueAt=after(now,action.initial,values,e.timezone)
        return {collectionId,visitId,actionKey:action.key,kind:action.kind,occurrence:1,required:true,eligibleAt:dueAt,dueAt}
      })})
      await history(db,e,actorId,'EXIT_ACTIONS_OPENED',{visitId,stage:stage.key,at:now,actions:exitKeys})
      // All exit actions are required. The next pass stops at the open actions.
      return advance(db,collectionId,id,actorId,now)
    }
    let next = stage.next
    if (stage.evaluation || stage.manual) {
      const kind = stage.evaluation ? 'EVALUATE':'ADVANCE'
      const gate = await db.protocolObligation.findFirst({where:{visitId,kind},include:{evidence:{take:1}}})
      if (!gate) {
        await db.protocolObligation.create({data:{collectionId,visitId,kind,required:true,actionKey:'_'+kind,
          occurrence:1,eligibleAt,dueAt:eligibleAt}})
        // Create the gate and the hold together. Manager retry reuses this
        // pending gate without answering it or raising the same hold twice.
        const interval=stage.evaluation?.reviewEvery
        if(interval){
          const answers=await db.protocolObligation.count({where:{collectionId,kind:'EVALUATE',status:'DONE',
            // A compatible migration preserves every visited stage and its review interval.
            visit:{enrollmentId:id,stageKey:stage.key}}})
          if(answers>0&&answers%interval===0){
            await removeCare(db,e,actorId,now,visitId)
            await history(db,e,actorId,'EVALUATION_REVIEW',{visitId,stage:stage.key,answers,interval})
            return save(null,'Manager review required before another evaluation. Previous answers · '+answers)
          }
        }
        return save(wake)
      }
      if (gate.status!=='DONE') return save(wake)
      if (stage.evaluation) {
        const answer = (gate.evidence[0].snapshot as {answer:string}).answer
        next = stage.evaluation.answers.find(a=>a.label===answer)?.to
      }
    }
    if (!next) throw Error('Missing transition')
    await closeVisit(db,e,actorId,visitId,now,next==='complete'?'COMPLETED':'ADVANCED')
    await history(db,e,actorId,'TRANSITION',{visitId,from:stage.key,to:next,at:now})
    if (next==='complete') {
      return save(null,null,true)
    }
    current=await enter(db,e,def.stages.find(s=>s.key===next)!,current.ordinal+1,now,actorId)
  }
  return save(now)
}

// Corrections and first-time reports must preserve the same calendar series.
// Even a late occurrence needs a separate, strictly later record for its successor.
export async function nextOccurrenceDate(db:DB,e:ProtocolEnrollment,task:ProtocolObligation,
  repeat:NonNullable<Action['repeat']>,performedAt:Date){
  const values=e.parameters as Values
  if(repeat.anchor==='COMPLETION') return after(performedAt,repeat.interval,values,e.timezone)
  const first=await db.protocolObligation.findFirstOrThrow({where:{
    collectionId:e.collectionId,visitId:task.visitId,actionKey:task.actionKey,occurrence:1},select:{dueAt:true}})
  const nominal=scheduledOccurrence(first.dueAt,task.occurrence+1,repeat.interval,values,e.timezone)
  return new Date(Math.max(+nominal,+performedAt+1))
}

export async function satisfy(db:DB,e:ProtocolEnrollment, stage:Stage, task:ProtocolObligation,
  record:{ sourceType:string;sourceId:string;occurredAt:Date;recordedBy:string;snapshot:object }, now:Date,
  provenance:{approval?:Actor['approval'];executor?:string;performedBy?:string}={}) {
  if (task.status!=='PENDING' || record.occurredAt < task.eligibleAt || record.occurredAt>now ||
      e.status!=='ACTIVE' || task.collectionId!==e.collectionId) throw Error('This occurrence is not eligible.')
  const { collectionId } = e
  if(task.kind==='TREAT'&&record.sourceType!=='TreatmentApplication') throw Error('An actual application is required.')
  const action=stage.actions.find(a=>a.key===task.actionKey)
  if(action?.repeat){
    const visit=await db.protocolVisit.findFirstOrThrow({where:{id:task.visitId,collectionId,enrollmentId:e.id,exitedAt:null}})
    const window=recurrenceWindow(e,visit,task,action)
    if(window&&window.deadline<=now){
      if(window.policy==='REVIEW'&&task.required) throw Error(missedReviewAttention)
      await history(db,e,provenance.executor??record.recordedBy,'MISSED_WINDOW',window)
    }
  }
  const result = await db.protocolObligation.updateMany({where:{id:task.id,collectionId,status:'PENDING',
    visit:{enrollmentId:e.id,exitedAt:null,stageKey:stage.key}},
    data:{status:record.sourceType==='WAIVER'?'WAIVED':'DONE',resolvedAt:record.occurredAt}})
  if (result.count!==1) throw Error('The obligation has changed.')
  await db.protocolEvidence.create({ data: { ...record,collectionId,obligationId:task.id,snapshot:json(record.snapshot) } })
  const repeat=action?.repeat
  const values=e.parameters as Values
  if (repeat && task.occurrence<quantityOf(repeat.count,values)) {
    const projected=await nextOccurrenceDate(db,e,task,repeat,record.occurredAt)
    const at = task.kind==='TREAT' ? applicationEligibility(projected,record.occurredAt,
      (e.context as {regimen:{recipe:{safety:{minimumIntervalDays:number}}}}).regimen.recipe.safety.minimumIntervalDays) : projected
    await db.protocolObligation.create({data:{collectionId,visitId:task.visitId,actionKey:task.actionKey,
      kind:task.kind,required:task.required,occurrence:task.occurrence+1,eligibleAt:at,dueAt:at}})
  }
  await history(db,e,record.recordedBy,record.sourceType,{taskId:task.id,stage:stage.key,sourceId:record.sourceId,at:record.occurredAt,...provenance,
    ...(['WAIVER','ADVANCE'].includes(record.sourceType)?{title:action?.title??stage.title,occurrence:task.occurrence}:{})})
  return advance(db,collectionId,e.id,provenance.executor??record.recordedBy,now)
}

const id = z.string().min(1).max(100)
const base = { enrollmentId:id, version:z.number().int().positive() }
const reason = z.string().trim().min(1).max(1000)
const task = { ...base, taskId:id }
export const decisionSchema = z.discriminatedUnion('command',[
  z.strictObject({...task,command:z.literal('REPORT'),performedAt:z.iso.datetime({offset:true}),physicallyCompleted:z.literal(true),notes:reason.optional()}),
  z.strictObject({...task,command:z.literal('EVALUATE'),answer:z.string().min(1).max(160),notes:reason.optional(),photoId:id.optional(),
    observedAt:z.iso.datetime({offset:true}),observationId:id.optional(),
    noteLink:evaluationLink.optional(),quarantineLink:evaluationLink.optional(),measurement:evaluationMeasurement.optional()}),
  z.strictObject({...task,command:z.literal('POSTPONE'),localTime:z.iso.datetime({local:true,precision:-1}),reason}),
  z.strictObject({...task,command:z.literal('WAIVE'),reason}),
  z.strictObject({...task,command:z.literal('ADVANCE')}),
  z.strictObject({...base,command:z.enum(['CANCEL','PAUSE','RETRY']),reason}),
  z.strictObject({...base,command:z.literal('RESUME'),preview:z.string().length(64)}),
  z.strictObject({...base,command:z.literal('ASSIGN'),assigneeId:id.nullable()}),
])

export async function resumePreview(db:DB,collectionId:string,id:string,now:Date) {
  const e=await lockEnrollment(db,collectionId,id)
  if(e.status!=='PAUSED') throw Error('Only paused enrollments can resume.')
  const visit=e.visits[0]
  const {stages}=validateDefinition(e.revision.definition)
  const stage=stages.find(s=>s.key===visit.stageKey)!
  const pending=await db.protocolObligation.findMany({where:{visitId:visit.id,status:'PENDING'},orderBy:{id:'asc'}})
  const values=e.parameters as Values
  const references=(e.context as {references?:Record<string,unknown>}).references
  const existing=stages.some(s=>s.care.length)?await db.protocolContribution.findMany({
    where:{collectionId,endsAt:null,visit:{enrollment:{plantInstanceId:e.plantInstanceId}}},
    select:{dimension:true,value:true},take:maxActiveSettings+1
  }):[]
  if(existing.length>maxActiveSettings) throw Error('Too many active care contributions')
  const tasks=pending.map(t=>{
    const action=stage.actions.find(a=>a.key===t.actionKey)
    const window=recurrenceWindow(e,visit,t,action)
    return {id:t.id,kind:t.kind,title:action?.title??stage.evaluation?.question??stage.title,occurrence:t.occurrence,
      due:t.dueAt,overdue:t.dueAt<now,review:t.required&&window?.policy==='REVIEW'&&window.deadline<=now}
  })
  const entryOpen=pending.some(t=>t.required&&stage.actions.some(a=>a.key===t.actionKey&&a.phase!=='EXIT'))
  const care=stage.care.map(c=>{
    const deferred=c.start==='AFTER_ACTIONS'&&entryOpen
    const {value,conflict}=compareSetting(c,values,references,existing)
    return {dimension:c.dimension,description:settingDescription(value),deferred,conflict:!deferred&&conflict}
  })
  const repot=await reviewRepot(db,collectionId,e.plant.plantDefinitionId,visit,stage)
  const required=repot?.recommendations.some(t=>t.required)
  const omitted=repot?.reason&&!required?repot.recommendations.map(t=>t.id):[]
  let hold=care.some(c=>c.conflict)?'A temporary setting conflicts with another workflow.':
    required&&repot?.reason?repot.reason:
    tasks.some(t=>t.review)?'A missed recurrence requires manager review.':await destinationConflict(db,e,visit.id,stage,omitted)
  // Follow only automatic edges. Relative deadlines are bound as durations so
  // an unchanged approval remains usable between rendering and submission.
  const projection:string[]=[]
  let current=stage
  let ready=!!visit.eligibleAt&&visit.eligibleAt<=now&&!pending.some(t=>t.required)
  const describeDelay=(delay:Stage['wait'])=>delay?
    quantityOf(delay.amount,values)+' '+delay.unit.toLowerCase()+'(s) later':'immediately'
  const projectActions=async (actions:Action[],replace:boolean)=>{
    const pinned=replace?null:repot?.substrate??(visit.context as {substrate?:string}).substrate??null
    const choice=actions.some(a=>a.recommendedSubstrate)?
      await resolveSubstrate(db,collectionId,e.plant.plantDefinitionId,pinned):null
    const keys:string[]=[]
    for(const a of actions){
      const target=a.recommendedSubstrate?choice?.substrate:a.reference?values[a.reference]:null
      const skip=a.recommendedSubstrate&&choice?.reason&&!a.required
      projection.push([a.phase==='EXIT'?'Exit':'Entry',a.title,a.required?'Required':'Optional',
        skip?'Skipped':describeDelay(a.initial),target,a.recommendedSubstrate&&choice?.reason].filter(Boolean).join(' · '))
      if(!skip) keys.push(a.key)
      if(a.recommendedSubstrate&&choice?.reason&&a.required) hold??=choice.reason
    }
    hold??=await destinationConflict(db,e,visit.id,current,omitted,{keys,substrate:choice?.substrate??null,replace})
  }
  for(let i=0;!hold&&ready&&i<stages.length;i++){
    const exits=current.actions.filter(a=>a.phase==='EXIT')
    if(exits.length&&(i||!await db.protocolObligation.count({where:{visitId:visit.id,actionKey:{in:exits.map(a=>a.key)}}}))){
      await projectActions(i?current.actions:exits,i>0)
      break
    }
    if(current.evaluation||current.manual){
      projection.push(current.evaluation?.question??'Manual advancement required')
      const interval=current.evaluation?.reviewEvery
      if(interval){
        const answers=await db.protocolObligation.count({where:{collectionId,kind:'EVALUATE',status:'DONE',
          visit:{enrollmentId:id,stageKey:current.key}}})
        if(answers&&answers%interval===0) hold='Manager review required before another evaluation. Previous answers · '+answers
      }
      break
    }
    if(current.next==='complete'){projection.push('Workflow completes on resume.');break}
    const next=stages.find(s=>s.key===current.next)
    if(!next) throw Error('Missing transition')
    current=next
    projection.push('Enter · '+current.title)
    const entry=current.actions.filter(a=>a.phase!=='EXIT')
    const open=entry.some(a=>a.required)
    for(const c of current.care){
      const {value,conflict}=compareSetting(c,values,references,existing)
      const deferred=c.start==='AFTER_ACTIONS'&&open
      projection.push([c.dimension,settingDescription(value),deferred?'After required entry work':conflict?'Conflict':'On entry'].join(' · '))
      if(!deferred&&conflict) hold='A temporary setting conflicts with another workflow.'
    }
    const anchor=anchorDate(current,now,e.activatedAt!,now,values,e.timezone)
    const due=after(anchor,current.wait,values,e.timezone)
    ready=!open&&due<=now
    if(!open&&!ready) projection.push('Wait · '+(['DATE','ACTIVATION'].includes(current.anchor)?due.toISOString():describeDelay(current.wait)))
    if(!ready||!current.actions.some(a=>a.phase==='EXIT')) await projectActions(entry,true)
  }
  const preview={id,version:e.version,projection,care,pending:tasks,hold,repot,omitted,eligibleAt:visit.eligibleAt,
    elapsed:!!visit.eligibleAt && visit.eligibleAt<=now,
    policy:'Time continued during the pause. Existing due dates stay fixed. Resuming does not record missed work.'}
  return {...preview,digest:await reviewDigest(db,preview)}
}

export async function evaluationEvidence(db:DB,collectionId:string,plantInstanceId:string,enteredAt:Date,
  stage:Stage,input:{answer:string;photoId?:string;observedAt:string;observationId?:string},eligibleAt:Date,now:Date){
  const q=stage.evaluation
  const observedAt=new Date(input.observedAt)
  if(!q?.answers.some(a=>a.label===input.answer)||!Number.isFinite(+observedAt)||observedAt<eligibleAt||observedAt>now)
    throw Error('Invalid evaluation or observation time')
  if((q.photo==='REQUIRED'&&!input.photoId)||(q.photo==='NONE'&&input.photoId)) throw Error('Check photo requirements')
  const observation=input.observationId?await db.issueObservation.findFirstOrThrow({
    where:{id:input.observationId,issue:{plantInstanceId,plant:{collectionId,status:'ACTIVE'}},
      observedAt:{gte:enteredAt,lte:observedAt},recordedAt:{lte:now}},
    select:{id:true,issueId:true,observedAt:true,status:true,severity:true,trend:true,certainty:true}
  }):null
  if(!input.photoId) return observation?{observation}:null
  const photo=await db.photo.findFirstOrThrow({where:{collectionId,id:input.photoId,entityType:'PLANT_INSTANCE',entityId:plantInstanceId,
    moderationStatus:'APPROVED',nsfwFlagged:false,createdAt:{gte:enteredAt,lte:observedAt}},
    select:{id:true,createdAt:true,entityId:true}})
  return observation?{observation,photo}:photo
}

// Browser and integration reviews must bind the same accession and observation window.
export async function evaluationContext(db:DB,collectionId:string,plantInstanceId:string,enteredAt:Date,
  input:{noteLink?:z.infer<typeof evaluationLink>;quarantineLink?:z.infer<typeof evaluationLink>},occurredAt:Date){
  const {noteLink,quarantineLink}=input
  if(!noteLink&&!quarantineLink) return
  const note=noteLink?await db.note.findFirst({where:{collectionId,entityType:'PLANT_INSTANCE',
    entityId:plantInstanceId,id:noteLink.id,createdAt:{gte:enteredAt,lte:occurredAt},
    updatedAt:{equals:new Date(noteLink.updatedAt),lte:occurredAt}},select:{id:true,createdAt:true,updatedAt:true}}):null
  const quarantine=quarantineLink?await db.plantQuarantine.findFirst({where:{collectionId,
    plantInstanceId,id:quarantineLink.id,startDate:{lte:occurredAt},
    updatedAt:{equals:new Date(quarantineLink.updatedAt),lte:occurredAt},status:'ACTIVE'},
    select:{id:true,startDate:true,updatedAt:true,status:true}}):null
  if((noteLink&&!note)||(quarantineLink&&!quarantine))
    throw Error('Review the current accession note or quarantine before linking it.')
  return {note,quarantine}
}

export async function decide(db:DB,actor:Actor,requestKey:string,raw:unknown,now:Date) {
  const p=decisionSchema.parse(raw)
  const {collectionId,userId}=actor
  return once(db,actor,requestKey,p,['CANCEL','WAIVE','RETRY','ASSIGN','POSTPONE'].includes(p.command)?'MANAGER':'GARDENER',async()=>{
    const e=await lockEnrollment(db,collectionId,p.enrollmentId)
    if(e.version!==p.version) throw Error('Review the updated enrollment.')
    const visit=e.visits[0]
    const stage=validateDefinition(e.revision.definition).stages.find(s=>s.key===visit?.stageKey)
    if (!stage) throw Error('No active stage')
    if(await db.protocolObligation.count({where:{status:'REVIEW',visit:{enrollmentId:e.id}}}))
      throw Error('Resolve corrected evidence before continuing.')
    const where={id:e.id,version:p.version}
    if('taskId' in p) {
      if(!await enrollmentAuthorized(db,e)) throw Error('Enrollment authority requires review')
      const t=await db.protocolObligation.findFirstOrThrow({where:{id:p.taskId,collectionId,visitId:visit.id,status:'PENDING'}})
      if(p.command==='POSTPONE'){
        if(e.status!=='ACTIVE'||!e.treatmentPlanId||t.kind!=='TREAT')
          throw Error('Review the active treatment plan.')
        const next=postponedTime(p.localTime,e.timezone)
        if(next<=now||next<=t.dueAt) throw Error('Choose a later treatment time.')
        const repeat=stage.actions.find(a=>a.key===t.actionKey)?.repeat
        const flagged=(visit.context as {missedWindows?:Record<string,string>}).missedWindows
        if(repeat&&after(t.dueAt,repeat.interval,e.parameters as Values,e.timezone)<=now&&flagged?.[t.actionKey]!==t.id)
          throw Error('Review missed work before changing the schedule.')
        const {recipe}=await reviewApplicationDate(db,e,next)
        await db.treatmentPlanStep.update({where:{id:t.id,collectionId,treatmentPlanId:e.treatmentPlanId,
          treatmentDefinitionId:recipe.id,status:'PENDING',scheduledAt:t.eligibleAt,
          plan:{status:'ACTIVE',plantInstanceId:e.plantInstanceId,collectionId}},data:{scheduledAt:next}})
        await db.protocolObligation.update({where:{id:t.id,collectionId,status:'PENDING',dueAt:t.dueAt},
          data:{eligibleAt:next,dueAt:next}})
        if(flagged?.[t.actionKey]===t.id){
          const remaining={...flagged}
          delete remaining[t.actionKey]
          await db.protocolVisit.update({where:{id:visit.id},data:{context:json({...visit.context as object,missedWindows:remaining})}})
        }
        await history(db,e,userId,p.command,{taskId:t.id,occurrence:t.occurrence,from:t.dueAt,to:next,reason:p.reason})
        const saved=await advance(db,collectionId,e.id,userId,now)
        return {id:e.id,version:saved.version}
      }
      let contextRecords:object|undefined
      let occurredAt=now
      if(p.command==='REPORT') {
        if(!acceptsReport(t.kind)) throw Error('Use the corresponding domain record.')
        occurredAt=new Date(p.performedAt)
      } else if(p.command==='EVALUATE') {
        if(t.kind!=='EVALUATE') throw Error('Invalid evaluation')
        await evaluationEvidence(db,collectionId,e.plantInstanceId,visit.enteredAt,stage,p,t.eligibleAt,now)
        occurredAt=new Date(p.observedAt)
        contextRecords=await evaluationContext(db,collectionId,e.plantInstanceId,visit.enteredAt,p,occurredAt)
      } else if(p.command==='WAIVE') {
        if(!stage.actions.some(a=>a.key===t.actionKey&&a.waivable)) throw Error('This milestone cannot be waived.')
      } else if(!['ADVANCE','MANUAL'].includes(t.kind)) throw Error('A factual record or evaluation is required.')
      const saved=await satisfy(db,e,stage,t,{sourceType:p.command==='WAIVE'?'WAIVER':p.command,
        sourceId:requestKey,recordedBy:userId,occurredAt,snapshot:contextRecords?{...p,contextRecords}:p},now,{approval:actor.approval})
      return {id:e.id,version:saved.version}
    }
    // Reject stale or ineligible requests before recording a decision or changing a linked plan.
    if(p.command==='PAUSE'&&e.status!=='ACTIVE') throw Error('Only active enrollments can pause.')
    if(p.command==='RESUME'||p.command==='RETRY') {
      if(p.command==='RESUME') {
        if((await resumePreview(db,collectionId,e.id,now)).digest!==p.preview) throw Error('Review the resume preview again.')
      } else if(e.status!=='BLOCKED') throw Error('Only blocked enrollments can retry.')
      if(!await enrollmentAuthorized(db,e)) throw Error('Enrollment authority requires review')
    }
    if(p.command==='ASSIGN'&&p.assigneeId) await eligibleAssignee(db,collectionId,p.assigneeId)
    if(e.treatmentPlanId) {
      const status=p.command==='PAUSE'?'PAUSED':p.command==='CANCEL'?'CANCELLED':'ACTIVE'
      await db.treatmentPlan.update({where:{collectionId,id:e.treatmentPlanId},
        data:p.command==='ASSIGN'?{assignedToUserId:p.assigneeId}:{status,cancelledAt:status==='CANCELLED'?now:null}})
    }
    await history(db,e,userId,p.command,{...p,approval:actor.approval,...(p.command==='ASSIGN'?{previousAssigneeId:e.assigneeId}:{})})
    if(p.command==='ASSIGN') {
      await db.protocolEnrollment.update({where,data:{assigneeId:p.assigneeId,version:{increment:1}}})
    } else if(p.command==='CANCEL') {
      if(e.treatmentPlanId) await db.treatmentPlanStep.updateMany({
        where:{collectionId,treatmentPlanId:e.treatmentPlanId,status:'PENDING'},data:{status:'CANCELLED'}})
      await closeVisit(db,e,userId,visit.id,now,'CANCELLED')
      await db.protocolEnrollment.update({where,data:{status:'CANCELLED',endedAt:now,nextWakeAt:null,attention:null,version:{increment:1}}})
    } else if(p.command==='PAUSE') {
      await removeCare(db,e,userId,now,visit.id)
      await db.protocolEnrollment.update({where,data:{status:'PAUSED',pausedAt:now,nextWakeAt:null,version:{increment:1}}})
    } else {
      await db.protocolEnrollment.update({where,data:{status:'ACTIVE',pausedAt:null}})
      const updated=await advance(db,collectionId,e.id,userId,now)
      if(p.command==='RETRY'&&(e.attention?.startsWith(conflictPrefix)||e.attention?.startsWith(destinationHold))&&updated.status!=='BLOCKED')
        await history(db,e,userId,'CONFLICT_RESOLVED',{visitId:visit.id})
    }
    return {id:e.id,version:e.version+1}
  })
}
