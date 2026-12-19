import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { readFileSync } from 'node:fs'
import { recordBatchTreatmentApplicationsService } from '../lib/catalog-service'
import { advance } from '../lib/protocols/engine'
import { transaction } from '../lib/protocols/store'

async function interrupt() {
  const url=new URL(process.env.DATABASE_URL!)
  assert(url.hostname==='127.0.0.1'&&url.pathname==='/axildb_integrations')
  const [phase,collectionId,id,instant]=process.argv.slice(2)
  assert(phase==='before'||phase==='after')
  if(instant==='batch'){
    assert.equal(url.username,'axil_app')
    const app=new PrismaClient()
    const fd=new FormData()
    for(const [key,value] of JSON.parse(readFileSync(0,'utf8'))) fd.append(key,value)
    assert.equal(fd.getAll('plantInstanceId').length,67)
    await transaction(app,async db=>{
      const collection=await db.collection.findFirstOrThrow({where:{id:collectionId,slug:'protocol-fixture'}})
      const user=await db.user.findFirstOrThrow({where:{id,email:'protocol@example.invalid'}})
      const batch=await recordBatchTreatmentApplicationsService(db,{collection,user},fd)
      assert.equal(await db.treatmentApplicationBatchItem.count({where:{batchId:batch.id}}),67)
      assert.equal(await db.domainEvent.count({where:{collectionId,correlationId:batch.id}}),68)
      assert.equal(await db.protocolEvidence.count({where:{collectionId,sourceType:'TreatmentApplication'}}),135)
      if(phase==='before') process.exit(81)
    })
    process.exit(82)
  }
  assert.equal(url.username,'axil_worker')
  const worker=new PrismaClient()
  await transaction(worker,async db=>{
    await advance(db,collectionId,id,'system:protocol-clock',new Date(instant))
    assert.equal(await db.protocolVisit.count({where:{collectionId,enrollmentId:id}}),2)
    assert.equal(await db.protocolContribution.count({where:{collectionId,visit:{enrollmentId:id},endsAt:null}}),0)
    // Intentionally terminate this disposable process without Prisma cleanup.
    if(phase==='before') process.exit(81)
  })
  process.exit(82)
}
interrupt().catch(error=>{console.error(error);process.exit(1)})
