import {reviewDigest} from '../protocols/store'
import {exactSelection,recordingSummary,workStatement} from './care-evidence'
import {historyPage} from './history-page'
import {findSameDayCareRecords} from '../bulk-care'
import {measuredFields} from './fertilizer-measurements'
import { visibleApplications } from '@/lib/protocols/plan-scope'
import { documentedInterval } from '../protocols/treatment-timing'
import { legacyOutputIds } from '@/lib/protocols/legacy-outputs'
import type { Prisma } from '@prisma/client'
import { scheduledCareAllowed } from '../care-queue-view'
import { getCareQueue, type CareQueueItem } from '@/lib/care-queue'
import { careOccurrence } from '@/lib/visible-care-service'
import { applyCareQueueMutation } from '@/lib/care-queue-mutations'
import { recordBatchTreatmentApplicationsService } from '@/lib/catalog-service'
import { treatmentSafetyWarnings } from '@/lib/treatments'
import { parseDateLocal, dateInputValue, timeZoneForPreference } from '@/lib/time'
import { resourceWhere, type IntegrationContext } from './authorization'
import { collectionContext, requestHash, requireCollectionScope } from './mutations'
import { operations, type Operation } from './registry'
import { fail } from './contracts'
import { publicBaseUrl } from './config'
import { productAccess, readRecipe, validateRecipe } from './catalog'
import * as schemas from './workflow-contracts'

const findOp=(id:string)=>operations.find(op=>op.id===id)!
type Care = ReturnType<typeof schemas.carePreview.parse>
type Treatment = Omit<ReturnType<typeof schemas.treatmentPreview.parse>, "doseAmount"|"doseUnit"|"waterVolumeMl">
export async function workflowTargets(db: Prisma.TransactionClient, context: IntegrationContext, op: Operation, data: Care|Treatment) {
  const actor=await collectionContext(db,context,data.collectionId,'LOGGER')
  const scope=await resourceWhere(context,op,db)
  const ids=[...new Set(data.plantInstanceIds)].sort()
  if(ids.length!==data.plantInstanceIds.length)return fail(400,'duplicate_target')
  const plants=await db.plantInstance.findMany({where:{AND:[scope.instance,{id:{in:ids},collectionId:data.collectionId,status:'ACTIVE'}]},orderBy:{id:'asc'}})
  if(plants.length!==ids.length)return fail(404,'target_unavailable')
  // Both preview and commit permissions independently constrain every target.
  {
    const paired=findOp(op.id.endsWith('.preview') ? op.id.replace(/preview$/, 'commit') : op.id.replace(/commit$/, 'preview'))
    const commitScope=await resourceWhere(context,paired,db)
    if(await db.plantInstance.count({where:{AND:[commitScope.instance,{id:{in:ids},collectionId:data.collectionId}]}})!==ids.length)return fail(403,'commit_scope_denied')
  }
  return {actor,plants,ids}
}
export function careAvailability(item: CareQueueItem, timezone: string, now = new Date()) {
  const date = dateInputValue(item.dueAt,timezone)
  return {
    scheduledDate: item.schedulingConflict ? null : date,
    actionableToday: scheduledCareAllowed(item) && date <= dateInputValue(now,timezone),
    schedulingConflict: Boolean(item.schedulingConflict),
  }
}
export async function queue(db: Prisma.TransactionClient, context: IntegrationContext, collectionId:string) {
  if (await db.plantInstance.count({where:{collectionId,status:'ACTIVE'}})>5000) return fail(422,'collection_too_large_for_queue')
  const collection=await db.collection.findUniqueOrThrow({where:{id:collectionId}})
  const timezone=timeZoneForPreference(await db.emailPreference.findUnique({where:{userId:context.user.id}}))
  const items=await getCareQueue(db,{collectionId,collectionSlug:collection.slug,userId:context.user.id,timezone,persistQuietPlan:false,scopedWorkflowReads:true})
  return {items,timezone}
}
export async function previewState(db: Prisma.TransactionClient, context: IntegrationContext, op: Operation, data: Care|Treatment, conditionLinks?:ReadonlyMap<string,string|null>, advancesRegimen=!!conditionLinks) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${data.collectionId + ':catalog'}, 0))`
  const {actor,plants,ids}=await workflowTargets(db,context,op,data)
  const warnings:string[]=[]
  let extra:unknown
  let recipeName:string|null=null
  let calendarZone:string|null=null
  if('taskType' in data) {
    const {items,timezone}=await queue(db,context,data.collectionId)
    calendarZone=timezone
    if(data.fertilizer&&(data.taskType!=='FERTILIZE'||ids.length!==1||!Object.keys(data.fertilizer).length))return fail(400,'measure_one_fertilized_plant')
    const performed=parseDateLocal(data.performedDate,timezone)
    if(!performed||dateInputValue(performed,timezone)!==data.performedDate||data.performedDate>dateInputValue(new Date(),timezone))return fail(400,'invalid_performed_date')
    if(data.mode==='PROACTIVE'&&data.occurrences.length)return fail(400,'unexpected_occurrences')
    const selected=items.filter(item=>item.plantInstanceId&&ids.includes(item.plantInstanceId)&&item.taskType===data.taskType)
    if(data.mode==='SCHEDULED') {
      if(data.performedDate!==dateInputValue(new Date(),timezone))return fail(422,'scheduled_completion_requires_today')
      if(data.occurrences.length!==ids.length||new Set(data.occurrences.map(e=>e.plantInstanceId)).size!==ids.length)return fail(400,'occurrences_required')
      for(const entry of data.occurrences) {
        const item=selected.find(i=>i.key===entry.key&&i.plantInstanceId===entry.plantInstanceId)
        if(!item||!scheduledCareAllowed(item)||careOccurrence(item)!==entry.occurrence||item.reminderId||item.condition||item.bloomEventId)return fail(409,'occurrence_changed')
        if(!careAvailability(item,timezone).actionableToday){
          // Keep the existing duplicate receipt when today's care already advanced the queue.
          // A later occurrence must never authorize a new factual record.
          const careType=({WATER:'WATERING',FERTILIZE:'FERTILIZING',PRUNE:'PRUNING',HEALTH_CHECK:'HEALTH_CHECK',PEST_CHECK:'PEST_CHECK'} as const)[data.taskType]
          const previous=await findSameDayCareRecords(db,{collectionId:data.collectionId,plantInstanceIds:[entry.plantInstanceId],careType,referenceDate:performed,timezone,fertilizerRecipeId:data.fertilizerRecipeId})
          if(!previous.length)return fail(409,'occurrence_unavailable')
        }
        if(item.fertilizerRecipeId&&item.fertilizerRecipeId!==data.fertilizerRecipeId)return fail(409,'recipe_changed')
      }
    }
    let recipe:unknown=null
    if(data.fertilizerRecipeId) {
      if(data.taskType!=='FERTILIZE')return fail(400,'unexpected_recipe')
      await requireCollectionScope(db,context,findOp('recipes.read'),data.collectionId);await productAccess(db,context,data.collectionId)
      const resolved=await readRecipe(db,data.collectionId,'FERTILIZER',data.fertilizerRecipeId)
      recipe=resolved;recipeName=resolved.name
      if(data.fertilizer){
        if(resolved.lifecycleStatus!=='ACTIVE'||resolved.ingredients.some(i=>!i.active))return fail(409,'recipe_unavailable')
        recipe=await db.fertilizerRecipe.findUniqueOrThrow({where:{collectionId:data.collectionId,id:data.fertilizerRecipeId},include:{products:{include:{product:true},orderBy:{id:'asc'}}}})
      }
    }
    const adjustments=await db.plantCareAdjustment.findMany({where:{collectionId:data.collectionId,plantInstanceId:{in:ids}},orderBy:{id:'asc'}})
    const history=await db.plantCareEvent.groupBy({by:['plantInstanceId'],where:{collectionId:data.collectionId,plantInstanceId:{in:ids}},_count:true,_max:{performedAt:true},orderBy:{plantInstanceId:'asc'}})
    extra={occurrences:selected.map(i=>[i.key,careOccurrence(i)]).sort(([a],[b])=>a.localeCompare(b)),adjustments,history,recipe,timezone,...(data.fertilizer?{reported:data}:{})}
    warnings.push('Record only care that was physically completed. Existing same-day records may be reported as already completed.')
  } else {
    if(new Date(data.appliedAt)>new Date())return fail(400,'future_application')
    await requireCollectionScope(db,context,findOp('recipes.read'),data.collectionId);await productAccess(db,context,data.collectionId)
    const treatment=await db.treatmentDefinition.findFirst({where:{id:data.treatmentDefinitionId,collectionId:data.collectionId,active:true},include:{products:{include:{product:true}},conditionTypes:true,cautionTags:true}})
    if(!treatment)return fail(404,'recipe_unavailable')
    const recipe=await readRecipe(db,data.collectionId,'TREATMENT',treatment.id)
    recipeName=recipe.name
    if(!validateRecipe(recipe).structurallyValid)return fail(422,'recipe_incomplete')
    const states=[]
    for(const plant of plants) {
      const [conditions,blooms,quarantines,tags,applications]=await Promise.all([
        db.plantCondition.findMany({where:{plantInstanceId:plant.id,collectionId:data.collectionId,status:{in:['OPEN','IMPROVING']}},orderBy:{observedAt:'desc'}}),
        db.bloomEvent.findMany({where:{plantInstanceId:plant.id,collectionId:data.collectionId,bloomEndDate:null},select:{id:true}}),
        db.plantQuarantine.findMany({where:{plantInstanceId:plant.id,collectionId:data.collectionId,status:'ACTIVE'},select:{id:true}}),
        db.plantDefinition.findUnique({where:{id:plant.plantDefinitionId},select:{tags:true}}),
        db.treatmentApplication.aggregate({where:{voidedAt:null,plantInstanceId:plant.id,collectionId:data.collectionId,treatmentDefinitionId:treatment.id},_count:true,_max:{appliedAt:true,updatedAt:true}}),
      ])
      if(conditionLinks&&applications._count&&!documentedInterval(treatment.minimumIntervalDays))
        return fail(422,'treatment_interval_required')
      const linked=conditionLinks?.get(plant.id)
      const condition=linked ? conditions.find(c=>c.id===linked) : undefined
      if(linked&&!condition)return fail(409,'review_linked_condition')
      const plantWarnings=treatmentSafetyWarnings({treatment,conditionCategory:condition?.category,applicableConditionTypes:treatment.conditionTypes.map(c=>c.conditionType),tagCautions:treatment.cautionTags.filter(c=>tags?.tags.some(t=>t.plantTagId===c.plantTagId)),activeBloom:!!blooms.length,activeQuarantine:!!quarantines.length,lastAppliedAt:applications._max.appliedAt??undefined,now:new Date(data.appliedAt)})
      if(plantWarnings.some(w=>w.severity==='BLOCKING')||(treatment.maximumApplications!=null&&applications._count>=treatment.maximumApplications))return fail(422,'treatment_safety_conflict')
      for(const warning of plantWarnings)warnings.push(`${plant.plantId}: ${warning.message}`)
      states.push({conditions,blooms,quarantines,tags,applications})
    }
    if (!conditionLinks) warnings.push('This standalone treatment leaves plant conditions unlinked.')
    warnings.push(advancesRegimen
      ? 'Review the product label. Only the selected treatment steps and their dependent workflow stages can advance.'
      : 'These quantities are reported facts, not verified pesticide directions. No follow-ups or treatment plan steps will be changed.')
    extra={treatment,recipe,states}
  }
  const targets=exactSelection(ids,plants)
  // Preparation and allocation routes carry their own batch measurements.
  const summary='taskType' in data ? recordingSummary(data,recipeName,calendarZone)
    : 'doseAmount' in data ? recordingSummary(data as ReturnType<typeof schemas.treatmentPreview.parse>,recipeName,null) : []
  const review={targets,summary,warnings,recipeName,statement:workStatement}
  const hash=await reviewDigest(db,['recording-v2',context.user.id,context.authorizationId,data,review,
    requestHash({plants,extra,grants:context.grants,max:context.maxPermissions,disabled:context.disabledOperations})])
  return {actor,plants,recipeName,hash,warnings,review}
}
export function matchesRecording(preview:{stateHash:string;review:unknown},state:{hash:string;review:unknown}){
  return preview.stateHash===state.hash && requestHash(preview.review)===requestHash(state.review)
}

export async function loadPreview(db: Prisma.TransactionClient, context: IntegrationContext, op: Operation, previewId:string) {
  const preview=await db.integrationMutationPreview.findFirst({where:{id:previewId,authorizationId:context.authorizationId,userId:context.user.id,operation:op.id}})
  if(!preview)return fail(404,'preview_not_found')
  const data=op.handler==='careCommit'?schemas.carePreview.parse(preview.parameters):schemas.treatmentPreview.parse(preview.parameters)
  if(preview.collectionId!==data.collectionId)return fail(409,'preview_stale')
  await workflowTargets(db,context,op,data)
  if('treatmentDefinitionId' in data || data.fertilizerRecipeId) {
    await requireCollectionScope(db,context,findOp('recipes.read'),data.collectionId);await productAccess(db,context,data.collectionId)
  }
  return {preview,data}
}
export async function executeWorkflow(db: Prisma.TransactionClient, context: IntegrationContext, op: Operation, input: unknown) {
  if(op.handler==='carePreview'||op.handler==='treatmentPreview') {
    const data=op.handler==='carePreview'?schemas.carePreview.parse(input):schemas.treatmentPreview.parse(input)
    const state=await previewState(db,context,op,data),expiresAt=new Date(Date.now()+15*60000)
    const {targets,summary}=state.review
    const preview=await db.integrationMutationPreview.create({data:{authorizationId:context.authorizationId,userId:context.user.id,operation:op.handler==='carePreview'?'care.record.commit':'treatments.record.commit',collectionId:data.collectionId,parameters:JSON.parse(JSON.stringify(data)),stateHash:state.hash,review:state.review,expiresAt}})
    return {status:'confirmation_required',previewId:preview.id,approvalUrl:`${publicBaseUrl()}/account/integrations/review/${preview.id}`,expiresAt:expiresAt.toISOString(),targets,summary,warnings:state.warnings}
  }
  const {previewId}=schemas.commitInput.parse(input)
  await db.$queryRaw`SELECT "id" FROM "IntegrationMutationPreview" WHERE "id"=${previewId} FOR UPDATE`
  const {preview,data}=await loadPreview(db,context,op,previewId)
  if(preview.consumedAt)return fail(409,'preview_already_consumed')
  if(preview.deniedAt)return fail(409,'preview_denied')
  if(preview.expiresAt<=new Date())return fail(409,'preview_expired')
  if(!preview.approvedAt)return fail(409,'confirmation_required')
  // Lock the fixed target set before validating state and writing. Never rerun a search to expand it.
  if ('taskType' in data) {
    await db.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${data.collectionId + ':catalog'}, 0))`
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'care-calendar:' + data.collectionId}, 0))`
  } else await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${data.collectionId + ':catalog'}, 0))`
  const ids=[...data.plantInstanceIds].sort()
  for(const id of ids)await db.$queryRaw`SELECT "id" FROM "PlantInstance" WHERE "id"=${id} FOR UPDATE`
  const state=await previewState(db,context,op,data)
  if(!matchesRecording(preview,state))return fail(409,'preview_stale')
  let completed=0,alreadyCompleted=0
  const recordIds:string[]=[]
  if('taskType' in data) {
    const result=await applyCareRecords(db,context,data,state.actor,previewId)
    recordIds.push(...result.recordIds)
    completed=result.completed
    alreadyCompleted=result.alreadyCompleted
  } else {
    const fd=new FormData();for(const id of ids)fd.append('plantInstanceId',id)
    for(const [key,value] of Object.entries(data))if(!['plantInstanceIds','idempotencyKey'].includes(key))fd.set(key,String(value))
    fd.set('idempotencyKey',`integration:${preview.id}`);fd.set('acknowledgeWarnings','on')
    const batch=await recordBatchTreatmentApplicationsService(db,state.actor,fd,true)
    await db.treatmentApplicationBatch.update({where:{id:batch.id},data:{sharedValuesJson:{...batch.sharedValuesJson as Prisma.JsonObject,integration:{authorizationId:context.authorizationId,clientId:context.clientId,previewId,requestId:context.requestId??null}}}})
    const items=await db.treatmentApplication.findMany({where:{collectionId:data.collectionId,batchItem:{batchId:batch.id}},select:{id:true}})
    recordIds.push(...items.map(i=>i.id));completed=items.length
  }
  await db.integrationMutationPreview.update({where:{id:preview.id},data:{consumedAt:new Date()}})
  return {status:'completed',previewId,completed,alreadyCompleted,recordIds}
}
export async function executeHistory(db: Prisma.TransactionClient, context: IntegrationContext, op: Operation, input: unknown) {
  const data=schemas.historyQuery.parse(input),scope=await resourceWhere(context,op,db)
  const where={collectionId:data.collectionId,...(data.plantInstanceId?{id:data.plantInstanceId}:{}),AND:[scope.instance]}
  if(op.handler==='careQueue') {
    const plants=await db.plantInstance.findMany({where,select:{id:true},take:5001})
    if(plants.length>5000)return fail(422,'scope_too_large')
    if(!plants.length)return {items:[],timezone:'UTC',limitedToSupportedPlantTasks:true}
    const ids=new Set(plants.map(p=>p.id)),result=await queue(db,context,data.collectionId)
    return {items:result.items.filter(i=>i.plantInstanceId&&ids.has(i.plantInstanceId)&&schemas.careTask.safeParse(i.taskType).success&&!i.condition&&!i.reminderId&&!i.bloomEventId).slice(data.offset,data.offset+data.limit).map(i=>({key:i.key,occurrence:careOccurrence(i),...careAvailability(i,result.timezone),plantInstanceId:i.plantInstanceId,taskType:i.taskType,dueAt:i.dueAt.toISOString(),reason:i.reason??null})),timezone:result.timezone,limitedToSupportedPlantTasks:true}
  }
  const {after,paging:page,result}=await historyPage(db,context,op,data)
  const relation={collectionId:data.collectionId,plantInstance:where}
  if(op.handler==='careHistory'){
    if(after&&!await db.plantCareEvent.findFirst({where:{...relation,id:after.id,performedAt:after.at},select:{id:true}}))return fail(409,'cursor_changed')
    const boundary=after?{OR:[{performedAt:{lt:after.at}},{performedAt:after.at,id:{gt:after.id}}]}:{}
    const records=await db.plantCareEvent.findMany({where:{...relation,...boundary},orderBy:[{performedAt:'desc'},{id:'asc'}],...page,
      select:{id:true,plantInstanceId:true,eventType:true,performedAt:true,notes:true}})
    const visible=records.slice(0,data.limit)
    const internal=await legacyOutputIds(db,data.collectionId,visible.filter(r=>r.notes).map(r=>r.id))
    const items=visible.map(r=>({...r,performedAt:r.performedAt.toISOString(),notes:internal.has(r.id)?null:r.notes}))
    return result(items,records.length>data.limit,r=>r.performedAt)
  }
  const authorized={...relation,...visibleApplications(context.user.id),voidedAt:null}
  if(after&&!await db.treatmentApplication.findFirst({where:{...authorized,id:after.id,appliedAt:after.at},select:{id:true}}))return fail(409,'cursor_changed')
  const boundary=after?{OR:[{appliedAt:{lt:after.at}},{appliedAt:after.at,id:{gt:after.id}}]}:{}
  const items=(await db.treatmentApplication.findMany({where:{AND:[authorized,boundary]},orderBy:[{appliedAt:'desc'},{id:'asc'}],...page,select:{id:true,plantInstanceId:true,appliedAt:true,treatmentNameSnapshot:true,productNameSnapshot:true,doseAmount:true,doseUnit:true,waterVolumeMl:true,notes:true}})).map(r=>({id:r.id,plantInstanceId:r.plantInstanceId,appliedAt:r.appliedAt.toISOString(),treatmentName:r.treatmentNameSnapshot,productName:r.productNameSnapshot,doseAmount:r.doseAmount,doseUnit:r.doseUnit,waterVolumeMl:r.waterVolumeMl,notes:r.notes}))
  return result(items.slice(0,data.limit),items.length>data.limit,r=>r.appliedAt)
}

export async function applyCareRecords(db:Prisma.TransactionClient,context:IntegrationContext,data:Care,actor:Awaited<ReturnType<typeof collectionContext>>,previewId:string){
  const ids=[...data.plantInstanceIds].sort()
  let completed=0,alreadyCompleted=0
  const recordIds:string[]=[]
    for(const id of ids) {
      const fd=new FormData();fd.set('plantInstanceId',id);fd.set('taskType',data.taskType);fd.set('performedAt',data.performedDate);fd.set('notes',data.notes);fd.set('queueCompletion','on')
      if(data.fertilizerRecipeId)fd.set('fertilizerRecipeId',data.fertilizerRecipeId)
      measuredFields(fd,data.fertilizer)
      const result=await applyCareQueueMutation(db,actor,'complete',fd)
      if(result.skipped)alreadyCompleted++;else completed++
      if(result.eventId) {
        recordIds.push(result.eventId)
        if(!result.skipped) {
          const event=await db.plantCareEvent.findUniqueOrThrow({where:{id:result.eventId}})
          await db.plantCareEvent.update({where:{id:event.id},data:{metadata:{...event.metadata as Prisma.JsonObject,integration:{authorizationId:context.authorizationId,clientId:context.clientId,previewId,requestId:context.requestId??null}}}})
        }
      }
    }
  return {recordIds,completed,alreadyCompleted}
}
