import { authorizedInitiator,authorityHold } from './authority'
import type { PrismaClient } from '@prisma/client'
import { advance, history, removeCare } from './engine'
import { enrollmentAuthorized, transaction } from './store'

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
        if(!await enrollmentAuthorized(db,e)) attention=authorityHold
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

// An enrollment waiting for physical work may never have a wake time.
// Select only revoked enrollments, so valid rows cannot starve later pages.
// Lock and recheck the original actor separately for each candidate.
export async function holdRevokedEnrollments(client:PrismaClient,now=new Date()){
  const candidates=await client.$queryRaw<{id:string;collectionId:string;version:number}[]>`
    SELECT e.id,e."collectionId",e.version FROM "ProtocolEnrollment" e
    WHERE e.status='ACTIVE' AND e."endedAt" IS NULL AND NOT ${authorizedInitiator}
    ORDER BY e."updatedAt",e.id LIMIT 25`
  let blocked=0,failed=0
  for(const {id,collectionId,version} of candidates){
    try{
      const changed=await transaction(client,async db=>{
        const locked=await db.$queryRaw<{id:string}[]>`SELECT id FROM "ProtocolEnrollment"
          WHERE id=${id} AND "collectionId"=${collectionId} AND version=${version}
          AND status='ACTIVE' AND "endedAt" IS NULL FOR UPDATE SKIP LOCKED`
        if(!locked.length) return false
        const e=await db.protocolEnrollment.findFirstOrThrow({where:{id,collectionId,version},
          include:{campaign:{select:{initiatedBy:true}}}})
        if(await enrollmentAuthorized(db,e)) return false
        await db.protocolContribution.updateMany({where:{collectionId,endsAt:null,visit:{enrollmentId:id}},data:{endsAt:now}})
        await db.protocolEnrollment.update({where:{id,collectionId,version,status:'ACTIVE'},
          data:{status:'BLOCKED',attention:authorityHold,nextWakeAt:null,version:{increment:1}}})
        await history(db,e,system,'BLOCKED',{attention:authorityHold,at:now})
        return true
      })
      if(changed) blocked++
    }catch{failed++}
  }
  return {blocked,failed}
}
