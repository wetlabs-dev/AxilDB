import type { TreatmentApplication } from '@prisma/client'
import { validateDefinition } from './definition'
import { lockEnrollment, satisfy } from './engine'
import { authorize, type DB } from './store'

export async function recordRegimenApplication(db:DB,app:TreatmentApplication,now:Date,
  preparation:Pick<TreatmentApplication,'doseAmount'|'doseUnit'|'waterVolumeMl'>=app){
  const {collectionId,plantInstanceId,treatmentPlanId,treatmentPlanStepId,appliedAt,appliedByUserId}=app
  if(!treatmentPlanId||!treatmentPlanStepId) return
  const enrollment=await db.protocolEnrollment.findFirst({where:{collectionId,treatmentPlanId},select:{id:true}})
  if(!enrollment) return
  const e=await lockEnrollment(db,collectionId,enrollment.id)
  if(app.voidedAt||!appliedByUserId||e.plantInstanceId!==plantInstanceId||!app.treatmentDefinitionId||appliedAt>now)
    throw Error('Review application identity and date.')
  await authorize(db,{collectionId,userId:appliedByUserId},'GARDENER')
  const task=await db.protocolObligation.findFirstOrThrow({where:{collectionId,id:treatmentPlanStepId,visitId:e.visits[0].id,
    kind:'TREAT',status:'PENDING',eligibleAt:{lte:appliedAt}}})
  const stage=validateDefinition(e.revision.definition).stages.find(s=>s.key===e.visits[0].stageKey)!
  const recipe=(e.context as unknown as {regimen:{recipe:{id:string;updatedAt:string;products:{id:string;updatedAt:string}[]}}}).regimen.recipe
  if(recipe.id!==app.treatmentDefinitionId) throw Error('Recipe mismatch.')
  const current=await db.treatmentDefinition.findFirstOrThrow({where:{collectionId,id:recipe.id,active:true,archivedAt:null,
    updatedAt:new Date(recipe.updatedAt)},include:{products:{include:{product:true}}}})
  const where={collectionId,plantInstanceId,voidedAt:null,treatmentDefinitionId:recipe.id,id:{not:app.id}}
  const latest=await db.treatmentApplication.findFirst({where,orderBy:{appliedAt:'desc'},select:{appliedAt:true}})
  if(latest&&+appliedAt- +latest.appliedAt<(current.minimumIntervalDays??0)*86400000)
    throw Error('The application conflicts with recorded treatment timing.')
  if(current.maximumApplications!=null&&await db.treatmentApplication.count({where})>=current.maximumApplications)
    throw Error('The maximum application count has been reached.')
  const {defaultDoseAmount:dose,defaultDoseUnit:unit,defaultWaterVolumeMl:volume}=current
  if(dose!=null){
    const {doseAmount,doseUnit,waterVolumeMl}=preparation
    if(!unit||unit!==doseUnit||!doseAmount||doseAmount<=0||dose<=0||
      (volume==null ? doseAmount!==dose : !waterVolumeMl||waterVolumeMl<=0||volume<=0||
        Math.abs(doseAmount*volume-dose*waterVolumeMl)>Number.EPSILON*4*Math.abs(dose*waterVolumeMl)))
      throw Error('The preparation does not match the reviewed dose or concentration.')
  }
  if(current.products.length!==recipe.products.length||current.products.some(({product:p})=>!p.active||p.archivedAt||(p.expirationDate&&p.expirationDate<=appliedAt)||
    p.collectionId!==collectionId||!recipe.products.some(r=>r.id===p.id&&r.updatedAt===p.updatedAt.toISOString()))||
    (recipe.products.length&&!recipe.products.some(r=>r.id===app.treatmentProductId))||
    current.applicationMethod!==app.applicationMethod) throw Error('Review the product and application method.')
  await satisfy(db,e,stage,task,{sourceType:'TreatmentApplication',sourceId:app.id,recordedBy:appliedByUserId,occurredAt:appliedAt,
    snapshot:{recipeId:recipe.id,productId:app.treatmentProductId,method:app.applicationMethod,batchItem:app.treatmentApplicationBatchItemId}},now)
}
