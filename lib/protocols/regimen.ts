import type { ProtocolEnrollment } from '@prisma/client'
import { treatmentSafetyWarnings, treatmentSnapshot } from '../treatments'
import { quantityOf, type Definition, type Values } from './definition'
import { json, type DB } from './store'

export async function regimenReview(db:DB,collectionId:string,def:Definition,values:Values,plantIds:string[],now:Date) {
  if(def.kind!=='TREATMENT') return null
  const actions=def.stages.flatMap(s=>s.actions.filter(a=>a.kind==='TREAT'))
  if(actions.length!==1) throw Error('Use one recurring application series per regimen.')
  const action=actions[0]
  const treatmentDefinitionId=String(values[action.reference!])
  const count=action.repeat?quantityOf(action.repeat.count,values):1
  const recipe=await db.treatmentDefinition.findFirstOrThrow({where:{collectionId,id:treatmentDefinitionId,active:true,archivedAt:null},
    include:{cautionTags:{orderBy:{id:'asc'}},products:{orderBy:{id:'asc'},include:{product:true}}}})
  if(!recipe.instructions||!recipe.applicationMethod||recipe.products.some(p=>p.collectionId!==collectionId||
      p.product.collectionId!==collectionId||!p.product.active||p.product.archivedAt||
      (p.product.expirationDate&&p.product.expirationDate<=now)))
    throw Error('Review instructions, method and active products before enrollment.')
  if(count>1&&action.repeat&&(action.repeat.interval.unit!=='DAY'||!recipe.minimumIntervalDays||
    quantityOf(action.repeat.interval.amount,values)<recipe.minimumIntervalDays))
    throw Error('Check the documented minimum application interval.')
  const plants=await db.plantInstance.findMany({where:{collectionId,id:{in:plantIds},status:'ACTIVE'},orderBy:{id:'asc'},
    select:{id:true,plantId:true,plantDefinition:{select:{tags:{select:{plantTagId:true}}}},
      blooms:{where:{bloomEndDate:null},select:{id:true},take:1},
      quarantines:{where:{status:'ACTIVE'},select:{id:true},take:1},
      treatmentApplications:{where:{collectionId,treatmentDefinitionId},orderBy:{appliedAt:'desc'},take:1,select:{appliedAt:true}},
      _count:{select:{treatmentApplications:{where:{collectionId,treatmentDefinitionId}}}}}})
  if(plants.length!==plantIds.length||await db.treatmentPlan.count({where:{collectionId,plantInstanceId:{in:plantIds},
    status:{in:['ACTIVE','PAUSED','BLOCKED']},steps:{some:{treatmentDefinitionId}}}})) throw Error('Review existing treatment plans.')
  const reviews=plants.map(p=>{
    if(recipe.maximumApplications!==null&&p._count.treatmentApplications+count>recipe.maximumApplications)
      throw Error('This regimen exceeds the configured application limit.')
    const lastAppliedAt=p.treatmentApplications[0]?.appliedAt
    const warnings=treatmentSafetyWarnings({treatment:recipe,now,lastAppliedAt,activeBloom:!!p.blooms.length,
      activeQuarantine:!!p.quarantines.length,tagCautions:recipe.cautionTags.filter(c=>p.plantDefinition.tags.some(t=>t.plantTagId===c.plantTagId))})
    if(warnings.some(w=>w.severity==='BLOCKING')) throw Error('Resolve blocking treatment warnings before activation.')
    return {plantId:p.plantId,lastAppliedAt,warnings,count:p._count.treatmentApplications}
  })
  return {reviews,count,recipe:{...treatmentSnapshot(recipe),updatedAt:recipe.updatedAt,products:recipe.products.map(p=>({
    id:p.product.id,name:p.product.name,amount:p.amount,unit:p.unit,concentration:p.product.concentration,updatedAt:p.product.updatedAt}))}}
}

// The plan step is the domain projection of this occurrence. Its ID is the obligation ID.
export async function projectApplication(db:DB,e:ProtocolEnrollment,visitId:string) {
  if(!e.treatmentPlanId) return
  const task=await db.protocolObligation.findFirst({where:{visitId,kind:'TREAT',status:'PENDING'}})
  if(!task) return
  const recipe=(e.context as unknown as {regimen:NonNullable<Awaited<ReturnType<typeof regimenReview>>>}).regimen.recipe
  await db.treatmentPlanStep.create({data:{id:task.id,collectionId:e.collectionId,treatmentPlanId:e.treatmentPlanId,
    stepType:'APPLY_TREATMENT',title:'Apply '+recipe.name,treatmentDefinitionId:recipe.id,instructions:recipe.instructions,
    scheduledAt:task.eligibleAt,sortOrder:task.occurrence-1,treatmentSnapshotJson:json(recipe)}})
}
