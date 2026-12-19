import type { DB } from './store'

export async function guardAccessions(db:DB,collectionId:string,ids:string[],deleting=false,receiving=false){
  if(!ids.length) return
  const scope={collectionId,plantInstanceId:{in:ids}}
  if(await db.protocolEnrollment.findFirst({where:{...scope,...(deleting?{}:{endedAt:null})},select:{id:true}})||
    await db.workflowRunPlant.findFirst({where:{...scope,...(deleting?{}:{run:{status:'ACTIVE'}})},select:{id:true}}))
    throw Error(receiving?'The source collection needs to review this transfer.':deleting?'This accession retains workflow history. Archive it instead.':'Review active enrollments and historical checklists before changing accession status.')
}
