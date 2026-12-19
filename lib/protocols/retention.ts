import type { DB } from './store'

// Merges explicitly move active standalone plans to the survivor.
export async function guardWorkflowHistory(db:DB,collectionId:string,ids:string[],deleting=false,receiving=false){
  if(!ids.length) return
  const scope={collectionId,plantInstanceId:{in:ids}}
  if(await db.protocolEnrollment.findFirst({where:{...scope,...(deleting?{}:{endedAt:null})},select:{id:true}})||
    await db.workflowRunPlant.findFirst({where:{...scope,...(deleting?{}:{run:{status:'ACTIVE'}})},select:{id:true}}))
    throw Error(receiving?'The source collection needs to review this transfer.':deleting?'This accession retains workflow history. Archive it instead.':'Review active enrollments and historical checklists before changing accession status.')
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
