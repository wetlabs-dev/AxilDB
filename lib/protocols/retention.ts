import { retainsLegacyEffects } from './legacy-outputs'
import type { DB } from './store'

export class WorkflowHistoryConflict extends Error {}

// Lock the entire selection before reading the merge snapshot. Enrollment takes
// shared locks in the same order. The survivor retains its own active workflows.
export async function lockMergeSelection(db:DB,collectionId:string,ids:string[],survivor:string){
  if(ids.length<2||!ids.includes(survivor)) throw Error('Choose the surviving specimen and its constituents.')
  const active=await db.$queryRaw<{id:string}[]>`SELECT id FROM "PlantInstance"
    WHERE "collectionId"=${collectionId} AND id=ANY(${ids}::text[]) AND status='ACTIVE'
    ORDER BY id FOR UPDATE`
  if(active.length!==ids.length) throw Error('Every selected specimen must still be active and unmerged.')
  await guardWorkflowHistory(db,collectionId,ids.filter(id=>id!==survivor))
}

// Merges explicitly move active standalone plans to the survivor.
export async function guardWorkflowHistory(db:DB,collectionId:string,ids:string[],deleting=false,receiving=false){
  if(!ids.length) return
  const scope={collectionId,plantInstanceId:{in:ids}}
  if((deleting && await retainsLegacyEffects(db,collectionId,ids)) ||
    await db.protocolEnrollment.findFirst({where:{...scope,...(deleting?{}:{endedAt:null})},select:{id:true}})||
    await db.workflowRunPlant.findFirst({where:{...scope,...(deleting?{}:{run:{status:'ACTIVE'}})},select:{id:true}}))
    throw new WorkflowHistoryConflict(receiving?'The source collection needs to review this transfer.':deleting?'This accession retains workflow history. Archive it instead.':'Review active enrollments and historical checklists before changing accession status.')
}

export async function guardAccessions(db:DB,collectionId:string,ids:string[],deleting=false,receiving=false){
  await guardWorkflowHistory(db,collectionId,ids,deleting,receiving)
  if(!ids.length) return
  const plan=await db.treatmentPlan.findFirst({
    where:{collectionId,plantInstanceId:{in:ids},protocolEnrollment:null,
      ...(deleting?{}:{status:{notIn:['COMPLETED','CANCELLED']}})},
    select:{id:true}
  })
  if(!plan) return
  if(receiving) throw Error('The source collection needs to review this transfer.')
  if(deleting) throw Error('This accession retains treatment history. Archive it instead.')
  throw Error('Review outstanding treatment plans before changing accession status.')
}
