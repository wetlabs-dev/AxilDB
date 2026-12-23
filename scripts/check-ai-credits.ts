import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { prisma as db } from '../lib/prisma'
import { checkTerminalCredits, currentCreditPause, exhausted, pauseForCredits, providerFetch, resumeCredits, CreditPaused, creditIncident } from '../lib/ai-credits'
import { processAiCuratorWake, processClaimedCuratorJob } from '../lib/ai-curator'
import { recoverCreditJobs } from '../lib/ai-curator-job-recovery'
import { sendCreditAlerts } from '../lib/ai-credit-alerts'
import { runWatch } from '../lib/wishlist-watch/worker'
import { processBriefings } from '../lib/briefing/generate'

const target = new URL(process.env.DATABASE_URL!)
assert.equal(target.host, '127.0.0.1:55445')
assert.equal(target.pathname, '/axildb_deferred_test')
assert(!process.env.OPENAI_API_KEY)
const id = randomUUID()
const legacy = 'You have no credits remaining. Add credits to continue using the API at https://platform.openai.com/settings/organization/billing/.'
const original = globalThis.fetch
async function main() {
  assert(!await currentCreditPause(db))
  assert(exhausted({message:legacy}))
  assert(exhausted({code:'credit_balance_exhausted'}))
  for(const code of ['rate_limit_exceeded','project_spend_limit_exceeded','insufficient_quota'])
    assert(!exhausted({code,message:'Try again later.'}))
  const opts = {enabled:true, deferredCurator:true,model:'gpt-6-luna',dailyBudgetDollars:10,monthlyBudgetDollars:100}
  const before=await db.aiCuratorSettings.findUnique({where:{id:'global'}})
  const settings=await db.aiCuratorSettings.upsert({where:{id:'global'},create:opts,update:opts})
  const ids=[id,id+'push',id+'disabled',id+'member',id+'unverified',id+'off']
  const incidentIds:string[]=[]
  let posts=0,gets=0
  process.env.OPENAI_API_KEY='offline'
  globalThis.fetch=async (_url,opts)=>{
    if(opts?.method==='GET'){gets++;return Response.json({status:'queued'})}
    posts++
    return Response.json({error:{message:legacy,code:'credit_balance_exhausted'}},{status:429})
  }
  try {
    for(const [i,key] of ids.entries())await db.user.create({data:{id:key,role:i===3?'USER':'SERVER_ADMIN',
      disabledAt:i===2?new Date():null,emailVerifiedAt:i===4?null:new Date(),email:key+'@example.invalid',passwordHash:'disabled',
      emailPreference:{create:{serverHealthEmailEnabled:i!==1&&i!==5,serverHealthPushEnabled:i===1}}}})
    await db.collection.create({data:{id,name:'Fixture',slug:id,aiFeaturesEnabled:true,aiCuratorEnabled:true}})
    async function job(reason:string|null){
      const def=await db.plantDefinition.create({data:{collectionId:id,genus:'Hoya',species:'carnosa'}})
      return db.aiCuratorJob.create({data:{collectionId:id,plantDefinitionId:def.id,jobType:'REFERENCE_RESEARCH',phase:'ENRICHMENT',
        targetField:'references',status:reason?'WAITING_FOR_HUMAN':'RUNNING',claimedBy:randomUUID(),claimedAt:new Date(),attempts:1,blockingReason:reason}})
    }
    const first=await job(null), old=await job(legacy), other=await job('Missing evidence')
    await processClaimedCuratorJob(db,settings,first)
    const pause=await currentCreditPause(db)
    assert(pause)
    incidentIds.push(pause.id)
    const held=await db.aiCuratorJob.findUniqueOrThrow({where:{id:first.id}})
    assert.equal(held.status,'QUEUED')
    assert.equal(held.attempts,0)
    assert.equal(await db.deferredAiRequest.count({where:{collectionId:id,activeKey:{not:null}}}),0)
    assert.equal((await processAiCuratorWake(db)).status,'WAITING')
    await processBriefings(db)
    await runWatch(db)
    await assert.rejects(providerFetch('https://api.openai.com/v1/responses',{method:'POST'},db),CreditPaused)
    await providerFetch('https://api.openai.com/v1/responses/resp_fixture',{method:'GET'},db)
    assert.equal(posts,1)
    assert.equal(gets,1)
    const emails:string[]=[], pushes:string[]=[]
    const send=()=>sendCreditAlerts(db,{
      email:async message=>{emails.push(String(message.to));assert(!message.text.includes('platform.openai.com'));return {mode:'log',messageId:'fake'}},
      push:async user=>{pushes.push(user);return {sent:1,considered:1,skipped:false}},
    })
    await Promise.all([send(),send()])
    assert.deepEqual(emails,[id+'@example.invalid'])
    assert.deepEqual(pushes,[ids[1]])
    assert.equal((await recoverCreditJobs(db)).queued,0)
    assert(await resumeCredits(db,pause.id,id))
    assert.equal((await recoverCreditJobs(db)).queued,1)
    assert.equal((await db.aiCuratorJob.findUniqueOrThrow({where:{id:old.id}})).status,'QUEUED')
    assert.equal((await db.aiCuratorJob.findUniqueOrThrow({where:{id:other.id}})).status,'WAITING_FOR_HUMAN')
    await Promise.all([pauseForCredits(db),checkTerminalCredits(db,{status:'failed',error:{code:'credit_balance_exhausted'}})])
    const next=await currentCreditPause(db)
    assert(next)
    incidentIds.push(next.id)
    assert.equal(await db.serverIncident.count({where:{type:creditIncident,status:'OPEN'}}),1)
    assert(!await resumeCredits(db,pause.id,id))
    assert(await resumeCredits(db,next.id,id))
    assert.equal(posts,1)
    console.log('Credit pause, job preservation, alert preferences, concurrent claims, selective recovery, stale resume and poll-only access passed.')
  } finally {
    globalThis.fetch=original
    delete process.env.OPENAI_API_KEY
    await db.serverIncident.deleteMany({where:{id:{in:incidentIds}}})
    await db.deferredAiRequest.deleteMany({where:{collectionId:id}})
    await db.collection.deleteMany({where:{id}})
    await db.user.deleteMany({where:{id:{in:ids}}})
    if(before)await db.aiCuratorSettings.update({where:{id:'global'},data:{enabled:before.enabled,deferredCurator:before.deferredCurator,model:before.model,dailyBudgetDollars:before.dailyBudgetDollars,monthlyBudgetDollars:before.monthlyBudgetDollars}})
    else await db.aiCuratorSettings.delete({where:{id:'global'}})
  }
}
main().finally(()=>db.$disconnect())
