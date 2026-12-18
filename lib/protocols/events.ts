import type { DomainEvent, PrismaClient } from '@prisma/client'
import { validateDefinition, type Values } from './definition'
import { history, lockEnrollment, satisfy } from './engine'
import { transaction, type DB } from './store'

const care=new Map([
  ['care.watered',['WATERED','WATER']],['care.fertilized',['FERTILIZED','FERTILIZE']],
  ['care.health_checked',['HEALTH_CHECK','HEALTH_CHECK']],['care.pest_checked',['PEST_CHECK','PEST_CHECK']],
  ['care.repotting_completed',['REPOTTED','REPOT']],
])
async function canonical(db:DB,event:DomainEvent,collectionId:string){
  const expected=care.get(event.eventType)
  if(expected){
    const row=await db.plantCareEvent.findFirst({where:{collectionId,id:event.aggregateId,eventType:expected[0]},
      select:{id:true,plantInstanceId:true,performedAt:true,createdAt:true,substrateRecipeVersionId:true}})
    if(row) return {sourceType:'PlantCareEvent',sourceId:row.id,plantInstanceId:row.plantInstanceId,
      kind:expected[1],occurredAt:row.performedAt,createdAt:row.createdAt,reference:row.substrateRecipeVersionId}
  }
  const id=(event.payloadJson as {subjectId?:unknown}|null)?.subjectId
  if(typeof id!=='string') return
  if(event.eventType==='plant.location_moved'){
    const row=await db.plantLocationMove.findFirst({where:{collectionId,id,plantInstanceId:event.aggregateId}})
    if(row) return {sourceType:'PlantLocationMove',sourceId:id,plantInstanceId:row.plantInstanceId,
      kind:'MOVE',occurredAt:row.movedAt,createdAt:event.recordedAt,reference:row.toLocationId}
  }
  if(event.eventType==='plant.photo_added'){
    const row=await db.photo.findFirst({where:{collectionId,id,entityType:'PLANT_INSTANCE',entityId:event.aggregateId,
      moderationStatus:'APPROVED',nsfwFlagged:false},select:{createdAt:true}})
    if(row) return {sourceType:'Photo',sourceId:id,plantInstanceId:event.aggregateId,
      kind:'PHOTO',occurredAt:row.createdAt,createdAt:row.createdAt,reference:null}
  }
}

export async function reconcileProtocolEvent(client:PrismaClient,event:DomainEvent,now=new Date()){
  if(!event.collectionId||(!care.has(event.eventType)&&!['plant.location_moved','plant.photo_added'].includes(event.eventType))) return
  return transaction(client,async db=>{
    const current=await db.domainEvent.findFirst({where:{id:event.id,collectionId:event.collectionId,reconstructed:false,
      redactedAt:null,supersededByEventId:null}})
    if(!current?.actorUserId||!current.collectionId) return
    const {collectionId,actorUserId}=current
    const fact=await canonical(db,current,collectionId)
    if(!fact||fact.occurredAt>now) return
    const {kind,plantInstanceId,sourceType,sourceId,occurredAt}=fact
    if(await db.protocolEvidence.findFirst({where:{collectionId,sourceType,sourceId}})) return
    const candidates=await db.protocolObligation.findMany({where:{collectionId,status:'PENDING',kind,eligibleAt:{lte:occurredAt},
      visit:{enteredAt:{lte:fact.createdAt},exitedAt:null,enrollment:{plantInstanceId,status:'ACTIVE'}}},
      orderBy:{id:'asc'},take:101,include:{visit:{include:{enrollment:{include:{revision:true}}}}}})
    if(candidates.length>100) throw Error('Too many workflow candidates')
    const matches=candidates.flatMap(task=>{
      const e=task.visit.enrollment
      const stage=validateDefinition(e.revision.definition).stages.find(s=>s.key===task.visit.stageKey)!
      const action=stage.actions.find(a=>a.key===task.actionKey)
      if(!action||action.kind!==kind) return []
      if(action.reference && (e.parameters as Values)[action.reference]!==fact.reference) return []
      if(action.recommendedSubstrate&&(!fact.reference||(task.visit.context as {substrate?:string}).substrate!==fact.reference)) return []
      return [{task,e,stage}]
    })
    if(!matches.length) return
    if(matches.length>1){
      for(const {e,task} of matches){
        const attention='Review ambiguous evidence'
        if(e.attention===attention) continue
        const changed=await db.protocolEnrollment.updateMany({where:{id:e.id,version:e.version},
          data:{attention,version:{increment:1}}})
        if(changed.count) await history(db,e,'system:protocol-events','AMBIGUOUS',{eventId:event.id,taskId:task.id})
      }
      return
    }
    const {task,e,stage}=matches[0]
    const locked=await lockEnrollment(db,collectionId,e.id)
    await satisfy(db,locked,stage,task,{sourceType,sourceId,occurredAt,recordedBy:actorUserId,
      snapshot:{eventId:event.id,kind,reference:fact.reference}},now)
  })
}
