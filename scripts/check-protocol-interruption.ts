import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { advance } from '../lib/protocols/engine'
import { transaction } from '../lib/protocols/store'

async function interrupt() {
  const url=new URL(process.env.DATABASE_URL!)
  assert(url.hostname==='127.0.0.1'&&url.username==='axil_worker'&&url.pathname==='/axildb_integrations')
  const [phase,collectionId,id,instant]=process.argv.slice(2)
  assert(phase==='before'||phase==='after')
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
