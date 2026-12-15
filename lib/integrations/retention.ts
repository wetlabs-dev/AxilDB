import { prisma } from '@/lib/prisma'
import { boundedSetting } from './config'
/** Bound each maintenance pass. Keep key/hash tombstones indefinitely so retries cannot repeat effects. */
export async function pruneMutationRecords() {
  const cutoff=new Date(Date.now()-boundedSetting('AXILDB_INTEGRATION_AUDIT_DAYS',90,1,3650)*86400000)
  const receipts=await prisma.integrationMutationReceipt.findMany({where:{createdAt:{lt:cutoff},NOT:{result:{path:['status'],equals:'receipt_expired'}}},select:{id:true},take:100,orderBy:{createdAt:'asc'}})
  if(receipts.length)await prisma.integrationMutationReceipt.updateMany({where:{id:{in:receipts.map(r=>r.id)}},data:{result:{status:'receipt_expired'}}})
  await prisma.integrationMutationPreview.updateMany({where:{operation:'documents.artifacts.queue',expiresAt:{lt:new Date()},NOT:{review:{path:['status'],equals:'expired'}}},data:{review:{status:'expired'}}})
  const previews=await prisma.integrationMutationPreview.findMany({where:{expiresAt:{lt:cutoff}},select:{id:true},take:100,orderBy:{expiresAt:'asc'}})
  if(previews.length)await prisma.integrationMutationPreview.deleteMany({where:{id:{in:previews.map(p=>p.id)},expiresAt:{lt:cutoff}}})
}
