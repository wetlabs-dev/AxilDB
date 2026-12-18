import { z } from 'zod'
import { emitDomainEvent } from '../events/emit'
import { reviewCorrection } from './corrections'
import { once, type Actor, type DB } from './store'

const input=z.strictObject({
  applicationId:z.string().min(1),planId:z.string().min(1),updatedAt:z.iso.datetime(),
  enrollmentVersion:z.number().int().positive(),reason:z.string().trim().min(1).max(1000),
  recordedInError:z.literal(true),
})

// A disputed schedule alone cannot invalidate an actual treatment. The manager
// must identify one erroneous application in the reviewed accession and plan.
export async function voidRegimenApplication(db:DB,actor:Actor,key:string,raw:unknown,now:Date){
  const request=input.parse(raw)
  const {collectionId,userId}=actor
  return once(db,actor,key,{voidRegimenApplication:request},'MANAGER',async()=>{
    const {applicationId:id,planId,reason}=request
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${collectionId + ':catalog'}, 0))`
    const where={id,collectionId,treatmentPlanId:planId,updatedAt:new Date(request.updatedAt),voidedAt:null}
    const row=await db.treatmentApplication.findFirstOrThrow({where})
    const stepId=row.treatmentPlanStepId
    if(!stepId) throw Error('Review the original plan step.')
    const enrollment=await db.protocolEnrollment.findFirstOrThrow({where:{collectionId,treatmentPlanId:planId,
      plantInstanceId:row.plantInstanceId,version:request.enrollmentVersion}})
    await db.protocolEvidence.findFirstOrThrow({where:{collectionId,sourceType:'TreatmentApplication',sourceId:id,
      obligation:{id:stepId,kind:'TREAT',visit:{enrollmentId:enrollment.id}}}})
    await db.treatmentApplication.update({where,data:{voidedAt:now,voidedByUserId:userId,voidReason:reason}})
    if(row.treatmentApplicationBatchItemId) await db.treatmentApplicationBatchItem.update({
      where:{id:row.treatmentApplicationBatchItemId,collectionId,plantInstanceId:row.plantInstanceId,
        treatmentPlanStepId:stepId},data:{status:'VOIDED'}})
    await reviewCorrection(db,collectionId,userId,'TreatmentApplication',id,reason,now)
    await db.auditLog.create({data:{collectionId,userId,action:'VOID_TREATMENT_APPLICATION',entityType:'TreatmentApplication',
      entityId:id,summary:'Voided one application recorded in error. Original evidence retained.',
      metadata:JSON.stringify({planId,stepId,enrollmentId:enrollment.id,reason,at:now})}})
    await emitDomainEvent(db,{collectionId,eventType:'treatment.application_voided',aggregateId:id,actor:{id:userId},
      occurredAt:now,idempotencyKey:'treatment-void:'+id,payload:{subjectId:id,plantInstanceId:row.plantInstanceId,
        displayName:row.treatmentNameSnapshot}})
    return {id,planId}
  })
}
