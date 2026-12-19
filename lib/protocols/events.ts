import { maxPendingActions } from './definition'
import { evidenceAttention, clearResolvedAlerts } from './evidence-review'
import { sharedInspection } from './shared-care'
import type { DomainEvent, PrismaClient } from '@prisma/client'
import { validateDefinition, type Values } from './definition'
import { advance, recurrenceWindow, missedReviewAttention, history, lockEnrollment, removeCare, satisfy } from './engine'
import { enrollmentAuthorized, once, transaction, type Actor, type DB } from './store'

const care=new Map([
  ['care.watered',['WATERED','WATER']],['care.fertilized',['FERTILIZED','FERTILIZE']],
  ['care.health_checked',['HEALTH_CHECK','HEALTH_CHECK']],['care.pest_checked',['PEST_CHECK','PEST_CHECK']],
  ['care.bloom_checked',['BLOOM_CHECK','BLOOM_CHECK']],
  ['care.propagation_checked',['PROPAGATION_CHECK','PROPAGATION_CHECK']],
  ['care.repotting_completed',['REPOTTED','REPOT']],
])
export const workflowEventTypes=[...care.keys(),'plant.location_moved','plant.photo_added']
async function canonical(db:DB,event:DomainEvent,collectionId:string){
  const expected=care.get(event.eventType)
  if(expected){
    const row=await db.plantCareEvent.findFirst({where:{collectionId,id:event.aggregateId,eventType:expected[0],
      userId:event.actorUserId,performedAt:event.occurredAt},
      select:{id:true,plantInstanceId:true,performedAt:true,createdAt:true,substrateRecipeVersionId:true}})
    if(row) return {sourceType:'PlantCareEvent',sourceId:row.id,plantInstanceId:row.plantInstanceId,
      kind:expected[1],occurredAt:row.performedAt,createdAt:row.createdAt,reference:row.substrateRecipeVersionId}
  }
  const id=(event.payloadJson as {subjectId?:unknown}|null)?.subjectId
  if(typeof id!=='string') return
  if(event.eventType==='plant.location_moved'){
    if(event.idempotencyKey!=='location-move:'+id) return
    const row=await db.plantLocationMove.findFirst({where:{collectionId,id,plantInstanceId:event.aggregateId,movedByUserId:event.actorUserId}})
    if(row) return {sourceType:'PlantLocationMove',sourceId:id,plantInstanceId:row.plantInstanceId,
      kind:'MOVE',occurredAt:row.movedAt,createdAt:event.recordedAt,reference:row.toLocationId}
  }
  if(event.eventType==='plant.photo_added'){
    if(!event.actorUserId||event.idempotencyKey!=='photo:'+id+':added') return
    const row=await db.photo.findFirst({where:{collectionId,id,entityType:'PLANT_INSTANCE',entityId:event.aggregateId,
      uploadedByUserId:event.actorUserId,createdAt:event.occurredAt,moderationStatus:'APPROVED',nsfwFlagged:false},select:{createdAt:true}})
    if(row) return {sourceType:'Photo',sourceId:id,plantInstanceId:event.aggregateId,
      kind:'PHOTO',occurredAt:row.createdAt,createdAt:row.createdAt,reference:null}
  }
}

export async function reconcileProtocolEvent(client:PrismaClient,event:DomainEvent,now=new Date()){
  if(!event.collectionId||!workflowEventTypes.includes(event.eventType)) return
  return transaction(client,async db=>{await matchEvent(db,event,now)})
}

type Choice={enrollmentId:string;taskId:string;eventId:string;version:number}
export async function resolveEvidence(db:DB,actor:Actor,key:string,choice:Choice,now:Date){
  return once(db,actor,key,{command:'LINK_EVIDENCE',...choice},'MANAGER',async()=>{
    const event=await db.domainEvent.findFirstOrThrow({where:{id:choice.eventId,collectionId:actor.collectionId}})
    const result=await matchEvent(db,event,now,{...choice,userId:actor.userId})
    if(!result) throw Error('The evidence or obligation has changed. Review the accession again.')
    return {id:result.id}
  })
}

async function matchEvent(db:DB,event:DomainEvent,now:Date,choice?:Choice & {userId:string}){
    const current=await db.domainEvent.findFirst({where:{id:event.id,collectionId:event.collectionId,reconstructed:false,
      redactedAt:null,supersededByEventId:null}})
    if(!current?.actorUserId||!current.collectionId) return
    const {collectionId,actorUserId}=current
    const fact=await canonical(db,current,collectionId)
    if(!fact||fact.occurredAt>now) return
    const {kind,plantInstanceId,sourceType,sourceId,occurredAt}=fact
    if(await db.protocolEvidence.findFirst({where:{collectionId,sourceType,sourceId}})) return
    const candidates=await db.protocolObligation.findMany({where:{collectionId,status:'PENDING',kind,eligibleAt:{lte:occurredAt},
      visit:{enteredAt:{lte:fact.createdAt},exitedAt:null,enrollment:{plantInstanceId,OR:[
        {status:'ACTIVE'},{status:'BLOCKED',attention:missedReviewAttention}] }}},
      orderBy:{id:'asc'},take:maxPendingActions+1,include:{visit:{include:{enrollment:{include:{revision:true,campaign:{select:{initiatedBy:true}}}}}}}})
    if(candidates.length>maxPendingActions) throw Error('Too many workflow candidates')
    const definitions=new Map<string,ReturnType<typeof validateDefinition>>()
    const matches=candidates.flatMap(task=>{
      const e=task.visit.enrollment
      const definition=definitions.get(e.revisionId)??validateDefinition(e.revision.definition)
      definitions.set(e.revisionId,definition)
      const stage=definition.stages.find(s=>s.key===task.visit.stageKey)!
      const action=stage.actions.find(a=>a.key===task.actionKey)
      if(!action||action.kind!==kind) return []
      if(action.reference && (e.parameters as Values)[action.reference]!==fact.reference) return []
      if(action.recommendedSubstrate&&(!fact.reference||(task.visit.context as {substrate?:string}).substrate!==fact.reference)) return []
      return [{task,e,stage,action}]
    })
    if(!matches.length) return
    // An incoming event can arrive before the next clock tick. Recheck the
    // original authority before it can open a stage or install temporary care.
    const checked=new Set<string>()
    const blocked=new Set<string>()
    for(const {e,task} of matches){
      if(checked.has(e.id)) continue
      checked.add(e.id)
      // A held visit can collect candidates, but only a manager can link one
      // after retry. Preserve the hold even if authority has changed.
      if(e.status==='BLOCKED'||await enrollmentAuthorized(db,e)) continue
      if(choice) throw Error('Enrollment authority requires review')
      blocked.add(e.id)
      const attention='Enrollment authority requires review'
      await db.protocolEnrollment.update({where:{id:e.id,collectionId,version:e.version,status:'ACTIVE'},
        data:{status:'BLOCKED',attention,nextWakeAt:null,version:{increment:1}}})
      await removeCare(db,e,'system:protocol-events',now,task.visitId)
      await history(db,e,'system:protocol-events','BLOCKED',{attention,eventId:event.id})
    }
    if(blocked.size===checked.size) return
    // A canonical care record must survive a missed review deadline. Establish
    // the hold before choosing a match, then retain the event for manager review.
    if(!choice){
      const heldIds=new Set<string>()
      for(const {task,e,action} of [...matches].sort((a,b)=>a.e.id.localeCompare(b.e.id))){
        if(blocked.has(e.id)||heldIds.has(e.id)||e.status!=='ACTIVE'||!task.required) continue
        const window=recurrenceWindow(e,task.visit,task,action)
        if(window?.policy!=='REVIEW'||window.deadline>now) continue
        const saved=await advance(db,collectionId,e.id,'system:protocol-events',now)
        if(saved.status!=='BLOCKED'||saved.attention!==missedReviewAttention) blocked.add(e.id)
        else heldIds.add(e.id)
      }
      for(const {e} of matches) if(heldIds.has(e.id)){
        e.status='BLOCKED'
        e.attention=missedReviewAttention
      }
    }
    const prior=await db.protocolHistory.findMany({where:{collectionId,kind:'AMBIGUOUS',
      details:{path:['eventId'],equals:event.id}},select:{enrollmentId:true,details:true}})
    const recorded=(id:string,taskId:string)=>prior.some(row=>row.enrollmentId===id&&
      (row.details as {taskId:string}).taskId===taskId)
    const eligible=matches.filter(m=>!blocked.has(m.e.id))
    const held=eligible.some(m=>m.e.status==='BLOCKED')
    if(!choice && !held && !prior.length && !blocked.size && sharedInspection(eligible.map(({task,e,action,stage})=>({
      enrollmentId:e.id,timezone:e.timezone,dueAt:task.dueAt,kind,title:action.title,instructions:action.instructions,stageInstructions:stage.instructions,
    })))){
      // Lock in the same order across event consumers. All links commit or none do.
      for(const {task,e,stage} of eligible.sort((a,b)=>a.e.id.localeCompare(b.e.id))){
        const locked=await lockEnrollment(db,collectionId,e.id)
        await satisfy(db,locked,stage,task,{sourceType,sourceId,occurredAt,recordedBy:actorUserId,
          snapshot:{eventId:event.id,kind,reference:fact.reference,shared:true}},now,{executor:'system:protocol-events'})
      }
      return
    }
    if(!choice&&(held||matches.length>1||prior.length)){
      const alerted=new Set<string>()
      for(const {e,task} of matches){
        if(blocked.has(e.id)||recorded(e.id,task.id)) continue
        await history(db,e,'system:protocol-events','AMBIGUOUS',{eventId:event.id,taskId:task.id,
          sourceType,sourceId,occurredAt:occurredAt.toISOString(),reference:fact.reference,deferred:e.status==='BLOCKED'})
        if(e.attention||alerted.has(e.id)) continue
        alerted.add(e.id)
        await db.protocolEnrollment.updateMany({where:{id:e.id,version:e.version},
          data:{attention:evidenceAttention,version:{increment:1}}})
      }
      return
    }
    const selected=choice?matches.find(m=>m.task.id===choice.taskId&&m.e.id===choice.enrollmentId):eligible[0]
    if(!selected||selected.e.status!=='ACTIVE') return
    const {task,e,stage}=selected
    const locked=await lockEnrollment(db,collectionId,e.id)
    if(choice){
      const snapshot=prior.find(row=>row.enrollmentId===e.id&&
        (row.details as {taskId:string}).taskId===task.id)?.details as Record<string,unknown>|undefined
      if(locked.version!==choice.version||!snapshot||snapshot.sourceId!==sourceId||
         snapshot.sourceType!==sourceType||snapshot.occurredAt!==occurredAt.toISOString()||
         snapshot.reference!==fact.reference) return
      await history(db,e,choice.userId,'EVIDENCE_SELECTED',{eventId:event.id,taskId:task.id})
    }
    const saved=await satisfy(db,locked,stage,task,{sourceType,sourceId,occurredAt,recordedBy:actorUserId,
      snapshot:{eventId:event.id,kind,reference:fact.reference}},now,{executor:choice?.userId??'system:protocol-events'})
    // Only after the evidence is linked can we tell which other enrollments
    // have no unresolved candidates left. Preserve independent review alerts.
    if(choice) await clearResolvedAlerts(db,collectionId,[...new Set(prior.map(row=>row.enrollmentId))].filter(id=>id!==e.id))
    return saved
}

// Moderation may finish after the upload event has already been processed.
// Revisit only eligible, approved uploads without replaying other consumers.
export async function reconcileApprovedPhotos(client:PrismaClient,now=new Date()){
  const candidates=await client.$queryRaw<{id:string}[]>`
    SELECT d.id FROM "DomainEvent" d
    JOIN "Photo" p ON p.id = d."payloadJson"->>'subjectId'
      AND p."collectionId"=d."collectionId" AND p."entityId"=d."aggregateId"
      AND p."uploadedByUserId"=d."actorUserId" AND p."createdAt"=d."occurredAt"
    WHERE d."eventType"='plant.photo_added' AND d."processingStatus"='PROCESSED'
      AND d."idempotencyKey"='photo:'||p.id||':added'
      AND NOT d.reconstructed AND d."redactedAt" IS NULL AND d."supersededByEventId" IS NULL
      AND p."entityType"='PLANT_INSTANCE' AND p."moderationStatus"='APPROVED'
      AND NOT p."nsfwFlagged" AND p."createdAt"<=${now}
      AND EXISTS (
        SELECT 1 FROM "ProtocolObligation" o
        JOIN "ProtocolVisit" v ON v.id=o."visitId" AND v."collectionId"=o."collectionId"
        JOIN "ProtocolEnrollment" e ON e.id=v."enrollmentId" AND e."collectionId"=v."collectionId"
        WHERE o."collectionId"=p."collectionId" AND e."plantInstanceId"=p."entityId"
          AND e.status='ACTIVE' AND v."exitedAt" IS NULL AND v."enteredAt"<=p."createdAt"
          AND o.kind='PHOTO' AND o.status='PENDING' AND o."eligibleAt"<=p."createdAt"
      )
      AND NOT EXISTS (SELECT 1 FROM "ProtocolEvidence" x WHERE x."collectionId"=p."collectionId"
        AND x."sourceType"='Photo' AND x."sourceId"=p.id)
      AND NOT EXISTS (SELECT 1 FROM "ProtocolHistory" h WHERE h."collectionId"=p."collectionId"
        AND h.kind='AMBIGUOUS' AND h.details->>'eventId'=d.id)
    ORDER BY d."occurredAt",d.id LIMIT 25`
  let failed=0
  for(const {id} of candidates){
    try {
      const event=await client.domainEvent.findUniqueOrThrow({where:{id}})
      await reconcileProtocolEvent(client,event,now)
    } catch { failed++ }
  }
  return {checked:candidates.length,failed}
}
