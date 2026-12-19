import { documentedInterval } from './treatment-timing'
import { reviewedDose } from './concentration'
import { treatmentSafetyWarnings, treatmentSnapshot } from '../treatments'
import { quantityOf, type Definition, type Values } from './definition'
import { type DB } from './store'

// If a schedule parameter has no default, reject only an impossible range.
// Enrollment always validates the actual values again against the current recipe.
export async function validateRegimenDefaults(db:DB,collectionId:string,def:Definition){
  if(def.kind!=='TREATMENT') return
  const action=def.stages.flatMap(s=>s.actions).find(a=>a.kind==='TREAT')!
  const values:Values={}
  for(const p of def.parameters) if(p.default!==undefined) values[p.key]=p.default
  if(!values[action.reference!]) return
  if(action.repeat){
    const {count,interval}=action.repeat
    if(typeof count!=='number') values[count.parameter]??=Math.ceil(def.parameters.find(p=>p.key===count.parameter)!.min!)
    const amount=interval.amount
    if(typeof amount!=='number') values[amount.parameter]??=Math.floor(def.parameters.find(p=>p.key===amount.parameter)!.max!)
  }
  return (await regimenReview(db,collectionId,def,values,[],new Date()))?.recipe
}

export async function regimenReview(db:DB,collectionId:string,def:Definition,values:Values,plantIds:string[],now:Date) {
  if(def.kind!=='TREATMENT') return null
  const actions=def.stages.flatMap(s=>s.actions.filter(a=>a.kind==='TREAT'))
  if(actions.length!==1) throw Error('Use one recurring application series per regimen.')
  const action=actions[0]
  const treatmentDefinitionId=String(values[action.reference!])
  const count=action.repeat?quantityOf(action.repeat.count,values):1
  const recipe=await db.treatmentDefinition.findFirstOrThrow({where:{collectionId,id:treatmentDefinitionId,active:true,archivedAt:null},
    include:{cautionTags:{orderBy:{id:'asc'}},products:{orderBy:{id:'asc'},include:{product:true}}}})
  const dose=reviewedDose(recipe)
  if(recipe.maximumApplications!=null&&count>recipe.maximumApplications)
    throw Error('This regimen exceeds the configured application limit.')
  if(!recipe.instructions||!recipe.applicationMethod||recipe.products.some(p=>p.collectionId!==collectionId||
      p.product.collectionId!==collectionId||!p.product.active||p.product.archivedAt||
      (p.product.expirationDate&&p.product.expirationDate<=now)))
    throw Error('Review instructions, method and active products before enrollment.')
  if(count>1&&action.repeat&&(action.repeat.interval.unit!=='DAY'||!documentedInterval(recipe.minimumIntervalDays)||
    quantityOf(action.repeat.interval.amount,values)<recipe.minimumIntervalDays))
    throw Error('Check the documented minimum application interval.')
  const plants=await db.plantInstance.findMany({where:{collectionId,id:{in:plantIds},status:'ACTIVE'},orderBy:{id:'asc'},
    select:{id:true,plantId:true,plantDefinition:{select:{tags:{select:{plantTagId:true}}}},
      blooms:{where:{bloomEndDate:null},select:{id:true},take:1},
      quarantines:{where:{status:'ACTIVE'},select:{id:true},take:1},
      treatmentApplications:{where:{collectionId,treatmentDefinitionId,voidedAt:null},orderBy:{appliedAt:'desc'},take:1,select:{appliedAt:true}},
      _count:{select:{treatmentApplications:{where:{collectionId,treatmentDefinitionId,voidedAt:null}}}}}})
  if(plants.length!==plantIds.length||await db.treatmentPlan.count({where:{collectionId,plantInstanceId:{in:plantIds},
    status:{in:['ACTIVE','PAUSED','BLOCKED']},OR:[
      {steps:{some:{treatmentDefinitionId}}},
      // A pre-treatment assessment can leave the plan without a step for days.
      {protocolEnrollment:{is:{collectionId,context:{path:['regimen','recipe','id'],equals:treatmentDefinitionId}}}},
    ]}})) throw Error('Review existing treatment plans.')
  const reviews=plants.map(p=>{
    if(recipe.maximumApplications!==null&&p._count.treatmentApplications+count>recipe.maximumApplications)
      throw Error('This regimen exceeds the configured application limit.')
    const lastAppliedAt=p.treatmentApplications[0]?.appliedAt
    if(lastAppliedAt&&!documentedInterval(recipe.minimumIntervalDays))
      throw Error('Check the documented minimum application interval.')
    const warnings=treatmentSafetyWarnings({treatment:recipe,now,lastAppliedAt,activeBloom:!!p.blooms.length,
      activeQuarantine:!!p.quarantines.length,tagCautions:recipe.cautionTags.filter(c=>p.plantDefinition.tags.some(t=>t.plantTagId===c.plantTagId))})
    if(warnings.some(w=>w.severity==='BLOCKING')) throw Error('Resolve blocking treatment warnings before activation.')
    return {plantId:p.plantId,lastAppliedAt,warnings,count:p._count.treatmentApplications}
  })
  return {reviews,count,recipe:{...treatmentSnapshot(recipe),dose,maximumApplications:recipe.maximumApplications,updatedAt:recipe.updatedAt,products:recipe.products.map(p=>({
    id:p.product.id,name:p.product.name,amount:p.amount,unit:p.unit,concentration:p.product.concentration,updatedAt:p.product.updatedAt}))}}
}
