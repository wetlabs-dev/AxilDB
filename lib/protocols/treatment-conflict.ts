import type { DB } from './store'

export const treatmentConflict = 'Review existing treatment plans. This accession already has an open plan for the same recipe or product.'

// Product identity is explicit. Never infer compatibility from similar names,
// label text or a concentration conversion. A readiness stage can have no steps.
export async function hasTreatmentConflict(db:DB,collectionId:string,plantIds:string[],
  treatmentDefinitionId:string,productIds:string[],ownPlanIds:string[]=[]) {
  if(!plantIds.length) return false
  const overlap=await db.treatmentPlan.findFirst({
    where:{collectionId,plantInstanceId:{in:plantIds},status:{in:['ACTIVE','PAUSED','BLOCKED','REVIEW']},
      ...(ownPlanIds.length?{id:{notIn:ownPlanIds}}:{}),
      OR:[
        {steps:{some:{collectionId,OR:[
          {treatmentDefinitionId},
          {treatment:{is:{collectionId,products:{some:{collectionId,treatmentProductId:{in:productIds}}}}}},
        ]}}},
        {protocolEnrollment:{is:{collectionId,OR:[
          {context:{path:['regimen','recipe','id'],equals:treatmentDefinitionId}},
          ...productIds.map(id=>({context:{path:['regimen','recipe','products'],array_contains:[{id}]}})),
        ]}}},
      ]},select:{id:true},
  })
  return !!overlap
}
