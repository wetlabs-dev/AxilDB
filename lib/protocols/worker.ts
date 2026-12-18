import type { PrismaClient } from '@prisma/client'
import { advance, history, removeCare } from './engine'
import { authorize, transaction } from './store'

const system='system:protocol-clock'
export async function tickProtocols(client:PrismaClient, now=new Date()) {
  const due=await client.protocolEnrollment.findMany({where:{status:'ACTIVE',nextWakeAt:{lte:now}},
    select:{id:true,collectionId:true,version:true},orderBy:[{nextWakeAt:'asc'},{id:'asc'}],take:25})
  let advanced=0, failed=0
  for(const row of due) {
    const {id,collectionId,version}=row
    const where={id,collectionId,version,status:'ACTIVE',nextWakeAt:{lte:now}}
    try {
      const changed=await transaction(client,async db=>{
        const locked=await db.$queryRaw<{id:string}[]>`SELECT id FROM "ProtocolEnrollment"
          WHERE id=${id} AND version=${version} FOR UPDATE SKIP LOCKED`
        if(!locked.length) return false
        const e=await db.protocolEnrollment.findFirst({where,include:{
          campaign:{select:{initiatedBy:true}},plant:{select:{status:true}},
          visits:{where:{exitedAt:null},select:{id:true}}}})
        if(!e) return false
        let attention=e.plant.status==='ACTIVE'?null:'Accession inactive'
        try {
          await authorize(db,{collectionId,userId:(e.context as {initiatedBy?:string}).initiatedBy??e.campaign.initiatedBy},'GARDENER')
        } catch(err) {
          if(!(err instanceof Error && err.message==='Active membership and two-factor authentication required.')) throw err
          attention='Enrollment authority requires review'
        }
        if(attention){
          for(const v of e.visits) await removeCare(db,v.id,now)
          await db.protocolEnrollment.update({where,data:{status:'BLOCKED',attention,nextWakeAt:null,version:{increment:1}}})
          await history(db,e,system,'BLOCKED',{attention})
        } else await advance(db,collectionId,id,system,now)
        return true
      })
      if(changed) advanced++
    } catch {
      failed++
      await transaction(client,async db=>{
        const e=await db.protocolEnrollment.findFirst({where})
        if(!e) return
        const attempts=e.attempts+1
        const blocked=attempts>=5
        const result=await db.protocolEnrollment.updateMany({where,data:{attempts,version:{increment:1},
          nextWakeAt:blocked?null:new Date(+now+60000*2**attempts),status:blocked?'BLOCKED':'ACTIVE',
          attention:'Automatic transition failed'}})
        if(!result.count) return
        if(blocked) await db.protocolContribution.updateMany({where:{endsAt:null,visit:{enrollmentId:id}},data:{endsAt:now}})
        await history(db,e,system,'CLOCK_FAILED',{attempts,blocked})
      })
    }
  }
  return {advanced,failed}
}
