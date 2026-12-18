import { history, removeCare } from './engine'
import type { DB } from './store'

export async function reviewCorrection(db:DB,collectionId:string,actorId:string,sourceType:string,sourceId:string,
  reason:string,now:Date){
  const links=await db.protocolEvidence.findMany({where:{collectionId,sourceType,sourceId},
    include:{obligation:{include:{visit:{include:{enrollment:true}}}}}})
  for(const link of links){
    const task=link.obligation
    const e=task.visit.enrollment
    const attention='Historical evidence corrected · review dependent work'
    const dependencies=await db.protocolVisit.findMany({where:{collectionId,enrollmentId:e.id,ordinal:{gte:task.visit.ordinal}},
      orderBy:{ordinal:'asc'},select:{id:true,ordinal:true,stageKey:true,exitedAt:true}})
    for(const v of dependencies) if(!v.exitedAt) await removeCare(db,v.id,now)
    await db.protocolObligation.update({where:{id:task.id},data:{status:'REVIEW'}})
    await db.protocolEnrollment.update({where:{id:e.id,version:e.version},data:{attention,nextWakeAt:null,
      status:e.endedAt?e.status:'BLOCKED',version:{increment:1}}})
    if(e.treatmentPlanId){
      await db.treatmentPlanStep.update({where:{id:task.id,treatmentPlanId:e.treatmentPlanId},data:{status:'REVIEW'}})
      await db.treatmentPlan.update({where:{id:e.treatmentPlanId},data:{status:'REVIEW'}})
    }
    await history(db,e,actorId,'CORRECTION_REVIEW',{evidenceId:link.id,sourceType,sourceId,reason,dependencies,at:now})
  }
}
