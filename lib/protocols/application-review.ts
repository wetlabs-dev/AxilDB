import { hasTreatmentConflict, treatmentConflict } from './treatment-conflict'
import { documentedInterval } from './treatment-timing'
import type { DB } from './store'
import type { ProtocolEnrollment } from '@prisma/client'

// A schedule change never substitutes for another check at actual application.
export async function reviewApplicationDate(db:DB,e:ProtocolEnrollment,appliedAt:Date,excludeId?:string){
  const {collectionId,plantInstanceId}=e
  const recipe=(e.context as unknown as {regimen:{recipe:{id:string;updatedAt:string;products:{id:string;updatedAt:string;amount:number|null;unit:string|null}[]}}}).regimen.recipe
  const current=await db.treatmentDefinition.findFirstOrThrow({where:{collectionId,id:recipe.id,active:true,archivedAt:null,
    updatedAt:new Date(recipe.updatedAt)},include:{products:{include:{product:true}},
      cautionTags:{where:{collectionId,severity:'BLOCKING',plantTag:{collectionId,definitions:{some:{
        collectionId,plantDefinition:{collectionId,instances:{some:{collectionId,id:plantInstanceId}}},
      }}}},select:{id:true},take:1}}})
  if(current.cautionTags.length) throw Error('Resolve the blocking plant tag before continuing this regimen.')
  const where={collectionId,plantInstanceId,voidedAt:null,treatmentDefinitionId:recipe.id,...(excludeId?{id:{not:excludeId}}:{})}
  const latest=await db.treatmentApplication.findFirst({where,orderBy:{appliedAt:'desc'},select:{appliedAt:true}})
  if(latest){
    if(!documentedInterval(current.minimumIntervalDays)) throw Error('Check the documented minimum application interval.')
    if(+appliedAt- +latest.appliedAt<current.minimumIntervalDays*86400000)
      throw Error('The application conflicts with recorded treatment timing.')
  }
  if(current.maximumApplications!=null&&await db.treatmentApplication.count({where})>=current.maximumApplications)
    throw Error('The maximum application count has been reached.')
  if(current.products.length!==recipe.products.length||current.products.some(({product:p,amount,unit})=>!p.active||p.archivedAt||(p.expirationDate&&p.expirationDate<=appliedAt)||
    p.collectionId!==collectionId||!recipe.products.some(r=>r.id===p.id&&r.updatedAt===p.updatedAt.toISOString()&&r.amount===amount&&r.unit===unit)))
    throw Error('Review the product and application method.')
  if(await hasTreatmentConflict(db,collectionId,[plantInstanceId],recipe.id,recipe.products.map(p=>p.id),e.treatmentPlanId?[e.treatmentPlanId]:[]))
    throw Error(treatmentConflict)
  return {recipe,current}
}
