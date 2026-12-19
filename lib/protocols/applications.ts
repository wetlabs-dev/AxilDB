import { reviewApplicationDate } from './application-review'
import { applicationDelay } from './treatment-timing'
import type { TreatmentApplication } from '@prisma/client'
import { validateDefinition } from './definition'
import { lockEnrollment, satisfy } from './engine'
import { authorize, enrollmentAuthorized, type Actor, type DB } from './store'

import { checkPreparation } from './concentration'

export async function recordRegimenApplication(db:DB,app:TreatmentApplication,now:Date,
  preparation:Pick<TreatmentApplication,'doseAmount'|'doseUnit'|'waterVolumeMl'>=app, timingReviewed=false,
  provenance:{performedBy?:string;approval?:Actor['approval']}={}){
  if(provenance.performedBy&&provenance.performedBy!==app.appliedByUserId) throw Error('Application actor mismatch.')
  const {collectionId,plantInstanceId,treatmentPlanId,treatmentPlanStepId,appliedAt,appliedByUserId}=app
  if(!treatmentPlanId||!treatmentPlanStepId) return
  const enrollment=await db.protocolEnrollment.findFirst({where:{collectionId,treatmentPlanId},select:{id:true}})
  if(!enrollment) return
  const e=await lockEnrollment(db,collectionId,enrollment.id)
  if(!await enrollmentAuthorized(db,e)) throw Error('Enrollment authority requires review')
  if(app.voidedAt||!appliedByUserId||e.plantInstanceId!==plantInstanceId||!app.treatmentDefinitionId||appliedAt>now)
    throw Error('Review application identity and date.')
  await authorize(db,{collectionId,userId:appliedByUserId},'GARDENER')
  const plan=await db.treatmentPlan.findFirst({where:{id:treatmentPlanId,collectionId,plantInstanceId,
    plantConditionId:app.plantConditionId,...(app.plantConditionId ? {
      condition:{collectionId,plantInstanceId,status:{in:['OPEN','IMPROVING']}}
    } : {})},select:{id:true}})
  if(!plan) throw Error('Review the linked plant condition before recording this application.')
  const task=await db.protocolObligation.findFirstOrThrow({where:{collectionId,id:treatmentPlanStepId,visitId:e.visits[0].id,
    kind:'TREAT',status:'PENDING',eligibleAt:{lte:appliedAt}}})
  const stage=validateDefinition(e.revision.definition).stages.find(s=>s.key===e.visits[0].stageKey)!
  const {recipe,current}=await reviewApplicationDate(db,e,appliedAt,app.id)
  if(recipe.id!==app.treatmentDefinitionId) throw Error('Recipe mismatch.')
  checkPreparation(current,preparation)
  if(app.strength && app.strength!==current.defaultStrength?.trim())
    throw Error('The strength label must match the reviewed treatment.')
  if((recipe.products.length&&!recipe.products.some(r=>r.id===app.treatmentProductId))||
    current.applicationMethod!==app.applicationMethod) throw Error('Review the product and application method.')
  const delayDays=applicationDelay(task.dueAt,appliedAt,e.timezone)
  if(delayDays && !timingReviewed) throw Error('Review late application timing before recording this treatment.')
  await satisfy(db,e,stage,task,{sourceType:'TreatmentApplication',sourceId:app.id,recordedBy:appliedByUserId,occurredAt:appliedAt,
    snapshot:{dueAt:task.dueAt,delayDays,timingReviewed,recipeId:recipe.id,productId:app.treatmentProductId,method:app.applicationMethod,batchItem:app.treatmentApplicationBatchItemId}},now,provenance)
}
