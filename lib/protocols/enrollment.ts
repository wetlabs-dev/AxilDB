import { maxOpenEnrollments } from './definition'
import { settingsOverlap } from './care-conflict'
import { routineContexts, incomingContexts, type IncomingPlant } from './context'
import { Prisma } from '@prisma/client'
import { emitDomainEvent } from '../events/emit'
import { regimenReview } from './regimen'
import { z } from 'zod'
import { timeZoneForPreference } from '../time'
import { parameters, validateDefinition } from './definition'
import { eligibleAssignee } from './responsibility'
import { advance, history } from './engine'
import { simulate } from './simulate'
import { digest, reviewDigest, json, once, validateReferences, type Actor, type DB } from './store'

const id=z.string().trim().min(1).max(100)
const ids=z.array(id).max(100).refine(a=>new Set(a).size===a.length)
export const selectionSchema=z.strictObject({
  revisionId:id,campaignId:id.optional(),title:z.string().trim().min(1).max(160),
  singlePlan:z.strictObject({conditionId:id.optional(),description:z.string().trim().max(2000).optional()}).optional(),
  assigneeId:id.optional(),values:z.record(id,z.union([z.boolean(),z.number(),z.string().max(2000)])),
  targets:z.discriminatedUnion('by',[
    z.strictObject({by:z.literal('ACCESSION'),ids}),
    z.strictObject({by:z.literal('LOCATION'),id,descendants:z.boolean()}),
    z.strictObject({by:z.literal('DEFINITION'),id}),
    z.strictObject({by:z.literal('TAG'),id}),
  ]),exclude:ids.default([]),
})
type Selection=z.infer<typeof selectionSchema>

export function resolve(db:DB,actor:Actor,input:Selection,now:Date) {
  return resolveSelection(db,actor,input,now)
}

// Projection is only available to read-only review. Activation always resolves persisted IDs.
export function reviewIncoming(db:DB,actor:Actor,input:Selection,now:Date,incoming:IncomingPlant[]) {
  if(input.targets.by!=='ACCESSION'||input.singlePlan||input.exclude.length||!incoming.length||
     incoming.length>50||digest(input.targets.ids)!==digest(incoming.map(p=>p.id))) throw Error('Invalid purchase selection.')
  return resolveSelection(db,actor,input,now,incoming)
}
// A purchase projection is never accepted by previewEnrollment or activate.
// Only the read-only, single-condition review may use the proposed accession.
export function reviewIncomingTreatment(db:DB,actor:Actor,input:Selection,now:Date,plant:IncomingPlant,isolated:boolean) {
  if(!input.singlePlan||input.singlePlan.conditionId||input.targets.by!=='ACCESSION'||input.targets.ids.length!==1||
     input.targets.ids[0]!==plant.id||input.campaignId||input.exclude.length) throw Error('Invalid incoming treatment selection.')
  return resolveSelection(db,actor,input,now,[plant],isolated?plant.id:undefined)
}
// Only a read-only projection may include a preceding quarantine start.
// Both previewEnrollment and activate require the actual stored quarantine.
export function reviewAfterIsolation(db:DB,actor:Actor,input:Selection,now:Date) {
  if(!input.singlePlan||input.targets.by!=='ACCESSION'||input.targets.ids.length!==1)
    throw Error('Expected one treatment target.')
  return resolveSelection(db,actor,input,now,undefined,input.targets.ids[0])
}
async function resolveSelection(db:DB,actor:Actor,input:Selection,now:Date,incoming?:IncomingPlant[],pendingIsolation?:string) {
  const {collectionId,userId}=actor
  const {targets,revisionId,assigneeId,campaignId}=input
  const revision=await db.protocolRevision.findFirstOrThrow({where:{id:revisionId,collectionId,protocol:{archivedAt:null}},
    include:{protocol:{select:{published:true}}}})
  if(!campaignId && revision.protocol.published!==revision.number) throw Error('Review the current published revision.')
  const def=validateDefinition(revision.definition)
  if(incoming&&def.kind!==(input.singlePlan?'TREATMENT':'BOTANICAL')) throw Error('Invalid incoming protocol kind.')
  if(input.singlePlan&&(def.kind!=='TREATMENT'||campaignId||targets.by!=='ACCESSION'||targets.ids.length!==1||input.exclude.length))
    throw Error('Choose one accession and a current treatment protocol.')
  const condition=input.singlePlan?.conditionId&&targets.by==='ACCESSION'?await db.plantCondition.findFirstOrThrow({
    where:{collectionId,id:input.singlePlan.conditionId,plantInstanceId:targets.ids[0],status:{in:['OPEN','IMPROVING']}},
    select:{id:true,category:true,severity:true,status:true,updatedAt:true}}):null
  if(condition&&await db.treatmentPlan.count({where:{collectionId,plantConditionId:condition.id,status:{in:['ACTIVE','BLOCKED','PAUSED']}}}))
    throw Error('Review the ongoing plan for this condition before starting another.')
  const values=parameters(def,input.values)
  const references=await validateReferences(db,collectionId,def,values)
  if(campaignId) {
    const original=await db.protocolCampaign.findFirstOrThrow({where:{id:campaignId,collectionId,revisionId}})
    if(digest(original.parameters)!==digest(values)||input.title!==original.title) throw Error('Campaign settings changed.')
  }
  const assignee=assigneeId?await eligibleAssignee(db,collectionId,assigneeId):null
  const timezone=timeZoneForPreference(await db.emailPreference.findUnique({where:{userId},select:{timezone:true}}))
  const locations=new Set<string>()
  if(targets.by==='LOCATION'){
    await db.location.findFirstOrThrow({where:{id:targets.id,collectionId,status:'ACTIVE'}})
    locations.add(targets.id)
    let frontier=[targets.id]
    while(targets.descendants && frontier.length){
      const children=await db.location.findMany({where:{collectionId,status:'ACTIVE',parentLocationId:{in:frontier}},
        take:501,select:{id:true}})
      frontier=children.map(c=>c.id).filter(k=>!locations.has(k))
      frontier.forEach(k=>locations.add(k))
      if(locations.size>500) throw Error('Narrow the location selection.')
    }
  }
  const rows=incoming?incoming.map(({id,plantId,plantDefinitionId,currentLocationId})=>({
    id,plantId,plantDefinitionId,currentLocationId,status:'ACTIVE',protocolEnrollments:[]
  })):await db.plantInstance.findMany({where:{collectionId,plantDefinition:{collectionId},
    ...(targets.by==='ACCESSION'?{id:{in:targets.ids}}:targets.by==='LOCATION'?{currentLocationId:{in:[...locations]}}:
      targets.by==='DEFINITION'?{plantDefinitionId:targets.id}:
      {plantDefinition:{collectionId,tags:{some:{collectionId,plantTagId:targets.id,plantTag:{collectionId,active:true,archivedAt:null}}}}})},
    orderBy:{id:'asc'},take:101,select:{id:true,plantId:true,status:true,currentLocationId:true,plantDefinitionId:true,
      protocolEnrollments:{where:{collectionId,endedAt:null},take:maxOpenEnrollments,orderBy:{id:'asc'},
        select:{id:true,version:true,protocolId:true,status:true,visits:{where:{exitedAt:null},select:{
          contributions:{where:{endsAt:null},orderBy:{dimension:'asc'},select:{dimension:true,value:true}}}}}}}})
  if(rows.length>100) throw Error('Select at most 100 accessions.')
  if((targets.by==='ACCESSION'&&rows.length!==targets.ids.length)||input.exclude.some(k=>!rows.some(r=>r.id===k)))
    throw Error('The selection could not be resolved in this collection.')
  const dimensions=Array.from(new Set(def.stages.flatMap(s=>s.care.map(c=>c.dimension))))
  const routine=incoming?await incomingContexts(db,collectionId,incoming,now,timezone):await routineContexts(db,collectionId,rows.map(r=>r.id),now,timezone)
  const members=rows.map(row=>{
    if(row.protocolEnrollments.length>=maxOpenEnrollments) throw Error('Review concurrent enrollments first.')
    const excluded=input.exclude.includes(row.id)?'Excluded by operator':row.status!=='ACTIVE'?'Inactive accession':
      row.protocolEnrollments.some(e=>e.protocolId===revision.protocolId)?'Already enrolled':null
    const overlaps=row.protocolEnrollments.flatMap(e=>e.visits.flatMap(v=>v.contributions.filter(c=>dimensions.some(d=>settingsOverlap(d,c.dimension)))))
    return {...row,excluded,overlaps,routine:routine.get(row.id)!}
  })
  const count=members.filter(m=>!m.excluded).length
  if(!count) throw Error('No eligible accessions selected.')
  const regimen=await regimenReview(db,collectionId,def,values,members.filter(m=>!m.excluded).map(m=>m.id),now,pendingIsolation,input.singlePlan?incoming?.[0]:undefined)
  return {condition,regimen,input,values,timezone,references,members,count,assignee,protocolId:revision.protocolId,revision:revision.number,def}
}

export async function previewEnrollment(db:DB,actor:Actor,key:string,raw:unknown,now:Date) {
  const input=selectionSchema.parse(raw)
  return once(db,actor,key,{preview:input},'GARDENER',async()=>{
    const plan=await resolve(db,actor,input,now)
    const hash=await reviewDigest(db,plan)
    await db.auditLog.create({data:{collectionId:actor.collectionId,userId:actor.userId,entityType:'ProtocolRevision',
      entityId:input.revisionId,action:'PREVIEW_ENROLLMENT',metadata:JSON.stringify({
        hash,by:input.targets.by,selected:plan.count,excluded:plan.members.length-plan.count,
        campaignId:input.campaignId,approval:actor.approval
      })}})
    return {type:'ENROLL',input,assignee:plan.assignee,hash,count:plan.count,members:plan.members,timezone:plan.timezone,
      condition:plan.condition,regimen:plan.regimen,references:plan.references,revision:plan.revision,expiresAt:+now+900000,
      projection:simulate(plan.def,plan.values,now,plan.timezone, plan.regimen?.recipe.safety.minimumIntervalDays)}
  })
}

export async function activate(db:DB,actor:Actor,key:string,previewKey:string,now:Date) {
  const {collectionId,userId}=actor
  return once(db,actor,key,{activate:previewKey},'GARDENER',async()=>{
    const receipt=await db.protocolReceipt.findFirstOrThrow({where:{collectionId,actorId:userId,requestKey:previewKey}})
    const preview=z.object({type:z.literal('ENROLL'),input:selectionSchema,hash:z.string(),expiresAt:z.number()}).parse(receipt.result)
    if(preview.expiresAt<=+now) throw Error('Preview expired.')
    // Internal keys contain a slash, which caller-supplied keys cannot contain.
    // Claim the preview in the activation transaction. Same-key retries return via once.
    const claim={collectionId,actorId:userId,requestKey:'activation/'+receipt.id}
    if(await db.protocolReceipt.findUnique({where:{collectionId_actorId_requestKey:claim}}))
      throw Error('Preview already activated. Preview again.')
    await db.protocolReceipt.create({data:{...claim,digest:receipt.digest,result:json({key})}})
    const plan=await resolve(db,actor,preview.input,now)
    if(await reviewDigest(db,plan)!==preview.hash) throw Error('Selection or configuration changed. Preview again.')
    const {protocolId,input,values,timezone,references,members}=plan
    // Serialize activation with archival and transfer, in consistent accession order.
    const selected=members.filter(m=>!m.excluded).map(m=>m.id)
    const active=await db.$queryRaw<{id:string}[]>`SELECT id FROM "PlantInstance"
      WHERE "collectionId"=${collectionId} AND id IN (${Prisma.join(selected)}) AND status='ACTIVE'
      ORDER BY id FOR SHARE`
    if(active.length!==selected.length) throw Error('Accession status changed. Preview again.')
    const regimen=plan.regimen
    const {revisionId,title,assigneeId}=input
    const campaignId=input.campaignId??(await db.protocolCampaign.create({data:{
      collectionId,protocolId,revisionId,title,parameters:json(values),selection:json({previewKey,members}),initiatedBy:userId,
    }})).id
    const enrollments=[]
    let planId:string|undefined
    for(const member of members){
      if(member.excluded) continue
      const treatmentPlanId=regimen?(await db.treatmentPlan.create({data:{collectionId,plantInstanceId:member.id,title,
        plantConditionId:plan.condition?.id,description:input.singlePlan?.description,
        startedAt:now,createdByUserId:userId,updatedByUserId:userId,assignedToUserId:assigneeId}})).id:undefined
      const e=await db.protocolEnrollment.create({data:{collectionId,protocolId,revisionId,campaignId,
        plantInstanceId:member.id,treatmentPlanId,context:json({routine:member.routine,initiatedBy:userId,regimen:regimen?{recipe:regimen.recipe,count:regimen.count}:null,references,plantId:member.plantId,location:member.currentLocationId}),
        parameters:json(values),timezone,assigneeId,status:'ACTIVE',activatedAt:now}})
      await history(db,e,userId,'ACTIVATE',{previewKey,revisionId,assigneeId,at:now,approval:actor.approval})
      const state=await advance(db,collectionId,e.id,userId,now)
      if(treatmentPlanId&&regimen){
        if(input.singlePlan) planId=treatmentPlanId
        const actor={id:userId}
        const plant={plantInstanceId:member.id,plantId:member.plantId,displayName:title}
        await emitDomainEvent(db,{eventType:'treatment.plan_started',collectionId,aggregateId:treatmentPlanId,actor,
          idempotencyKey:'treatment-plan-started:'+treatmentPlanId,
          payload:{...plant,subjectId:treatmentPlanId,treatmentDefinitionId:regimen.recipe.id}})
        if(plan.condition) await emitDomainEvent(db,{eventType:'condition.treatment_linked',collectionId,
          aggregateId:plan.condition.id,actor,idempotencyKey:'condition-treatment-linked:'+plan.condition.id+':'+treatmentPlanId,
          payload:{...plant,subjectId:plan.condition.id,treatmentPlanId}})
      }
      enrollments.push({id:e.id,status:state.status})
    }
    await db.auditLog.create({data:{collectionId,userId,entityType:'ProtocolCampaign',entityId:campaignId,
      action:'ACTIVATE_ENROLLMENT',metadata:JSON.stringify({hash:preview.hash,revisionId,
        added:enrollments.length,existingCampaign:!!preview.input.campaignId,approval:actor.approval})}})
    return {campaignId,enrollments,...(planId?{planId}:{})}
  })
}
