import { campaignSummary } from '../lib/protocols/campaign'
import { enrollmentDetail,historyPage } from '../lib/protocols/history'
import { workflowInsights } from '../lib/protocols/insights'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { getCareQueue } from '../lib/care-queue'
import { dashboard } from '../lib/protocols/dashboard'
import { previewEnrollment } from '../lib/protocols/enrollment'
import { editProtocol,transaction } from '../lib/protocols/store'
import { tickProtocols } from '../lib/protocols/worker'

const url=new URL(process.env.DATABASE_URL!)
assert.equal(url.hostname,'127.0.0.1')
assert.equal(url.pathname,'/protocol_scale')
assert.equal(url.username,'axil_app')
const client=new PrismaClient({log:[{emit:'event',level:'query'}]})
let queries=0,revisionReads=0
const queueTimes=new Map<string,number>()
let measuringQueue=false
client.$on('query',event=>{
  queries++
  if(measuringQueue){
    const table=event.query.match(/FROM (?:"public"\.)?"(\w+)"/)?.[1]??'other'
    queueTimes.set(table,(queueTimes.get(table)??0)+event.duration)
  }
  if(event.query.includes('FROM "public"."ProtocolRevision"')) revisionReads++
})
url.username='axil_worker'
const worker=new PrismaClient({datasourceUrl:url.href})

async function main(){
  const now=new Date('2025-08-01T12:00:00Z')
  const collectionSlug='workflow-scale'
  const {id:collectionId}=await client.collection.create({data:{name:'Scale fixture',slug:collectionSlug}})
  const {id:userId}=await client.user.create({data:{email:'workflow-scale@example.invalid',passwordHash:'disabled'}})
  await client.userTwoFactor.create({data:{userId,enabledAt:now,secretCiphertext:'fixture'}})
  const membership=await client.collectionMembership.create({data:{collectionId,userId,status:'ACTIVE',role:'MANAGER'}})
  const actor={collectionId,userId}
  const {id:plantDefinitionId}=await client.plantDefinition.create({data:{collectionId,genus:'Fixture'}})
  async function template(key:string){
    const draft=await transaction(client,db=>editProtocol(db,actor,'scale-create-'+key,{operation:'CREATE',
      kind:'BOTANICAL',name:'Monitor '+key,draft:{category:'Scale',description:'Repeat review',outcome:'Observed',
        stages:key==='past'?[{key:'review',title:'Review',evaluation:{question:'Ready?',answers:[
          {label:'Yes',to:'complete'},{label:'Uncertain',to:'complete'}]}}]:[{key:'observe',title:'Monitor',next:'complete',actions:[{key:'look',kind:'OBSERVE',title:'Observe',
          repeat:{count:5,interval:{unit:'DAY',amount:7},anchor:'COMPLETION',missed:'OUTSTANDING'}}]}]}}))
    await transaction(client,db=>editProtocol(db,actor,'scale-publish-'+key,{operation:'PUBLISH',...draft}))
    const {id:revisionId}=await client.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
    return {collectionId,protocolId:draft.id,revisionId}
  }
  const protocols=await Promise.all(['primary','additional','preview'].map(template))
  const past=await template('past')
  const archived=await client.protocol.findUniqueOrThrow({where:{id:past.protocolId}})
  await transaction(client,db=>editProtocol(db,actor,'scale-archive-past',{operation:'ARCHIVE',
    id:archived.id,version:archived.version}))
  const enteredAt=new Date(+now-365*86400000),endedAt=new Date(+now-86400000)
  const ids:string[]=[]
  let expected=0
  for(const size of [150,500,1000,5000]){
    while(ids.length<size){
      const start=ids.length
      const plants=Array.from({length:Math.min(100,size-start)},(_,i)=>'scale-'+(start+i))
      ids.push(...plants)
      await client.plantInstance.createMany({data:plants.map(id=>({collectionId,plantDefinitionId,id,plantId:id,instanceType:'ACQUIRED'}))})
      await client.plantCareEvent.createMany({data:plants.flatMap(plantInstanceId=>Array.from({length:10},(_,i)=>({
        plantInstanceId,collectionId,userId,eventType:'WATERED',performedAt:new Date(+now-(i+1)*86400000)
      })))})
      // Historical records from an archived definition, separate from active work.
      const previous=await client.protocolCampaign.create({data:{...past,initiatedBy:userId,
        selection:plants,parameters:{},title:'Previous '+start}})
      const old=plants.map(plantInstanceId=>({plantInstanceId,id:plantInstanceId+'-past'}))
      await client.protocolEnrollment.createMany({data:old.map(row=>({...past,...row,campaignId:previous.id,
        parameters:{},context:{initiatedBy:userId},timezone:'UTC',status:'COMPLETED',activatedAt:enteredAt,endedAt}))})
      await client.protocolVisit.createMany({data:old.map(({id})=>({...past,id,enrollmentId:id,ordinal:1,
        stageKey:'review',enteredAt,exitedAt:endedAt,context:{}}))})
      await client.protocolObligation.createMany({data:old.map(({id})=>({id,collectionId,visitId:id,kind:'EVALUATE',
        actionKey:'_EVALUATE',occurrence:1,required:true,eligibleAt:enteredAt,dueAt:enteredAt,status:'DONE',resolvedAt:endedAt}))})
      await client.protocolEvidence.createMany({data:old.map(({id})=>({collectionId,obligationId:id,
        sourceType:'EVALUATE',sourceId:id,occurredAt:endedAt,recordedAt:endedAt,recordedBy:userId,snapshot:{answer:'Yes'}}))})
      await client.protocolHistory.createMany({data:old.map(({id})=>({collectionId,enrollmentId:id,
        actorId:userId,kind:'EVALUATE',createdAt:endedAt,details:{taskId:id,sourceId:id}}))})
      for(const [index,protocol] of protocols.slice(0,2).entries()){
        const members=index?plants.filter((_,i)=>i%5===0):plants
        expected+=members.length
        const {id:campaignId}=await client.protocolCampaign.create({data:{...protocol,initiatedBy:userId,
          selection:members,parameters:{},title:'Batch '+start}})
        const entries=members.map(plantInstanceId=>({id:plantInstanceId+'-'+index,plantInstanceId}))
        await client.protocolEnrollment.createMany({data:entries.map(e=>({...protocol,...e,campaignId,parameters:{},
          context:{initiatedBy:userId},timezone:'UTC',status:'ACTIVE',activatedAt:now,nextWakeAt:new Date(+now+7*86400000)}))})
        await client.protocolVisit.createMany({data:entries.map(({id})=>({...protocol,id,enrollmentId:id,ordinal:1,
          stageKey:'observe',enteredAt:now,context:{}}))})
        await client.protocolObligation.createMany({data:entries.map(({id})=>({collectionId,visitId:id,kind:'OBSERVE',
          actionKey:'look',occurrence:1,required:true,eligibleAt:now,dueAt:now}))})
      }
    }
    const metrics:Record<string,number>={size,expected}
    async function measure<T>(name:string,read:()=>Promise<T>){
      const start=performance.now()
      queries=0
      const result=await read()
      metrics[name+'Ms']=Math.round(performance.now()-start)
      metrics[name+'Queries']=queries
      if (process.env.PROTOCOL_SCALE === '1' && ['queue','preview'].includes(name)) {
        const bytes = Buffer.byteLength(JSON.stringify(result))
        const samples:number[]=[]
        if(name==='queue') assert(revisionReads<=2)
        let maximum=queries
        for(let i=0;i<20;i++){
          queries=0
          const before=performance.now()
          const startReads=revisionReads
          const next=await read()
          if(name==='queue') assert(revisionReads-startReads<=2)
          samples.push(Math.ceil(performance.now()-before))
          maximum=Math.max(queries,maximum)
          if(Array.isArray(result)) assert.equal((next as unknown[]).length,result.length)
          else assert.equal((next as {count:number}).count,100)
        }
        samples.sort((a,b)=>a-b)
        const rssKiB=process.resourceUsage().maxRSS
        console.log('Certification scale',JSON.stringify({size,name,first:metrics[name+'Ms'],p50:samples[9],p95:samples[18],maximum,bytes,rssKiB}))
        assert(samples[18]<=(name==='queue'?3000:1000))
        assert(maximum<=(name==='queue'?120:60))
        assert(bytes<=64*1024**2 && rssKiB<=1.5*1024**2)
      }
      return result
    }
    const archive=await measure('archive',()=>dashboard(client,collectionId,userId,{tab:'history',sort:'accession'},'UTC',now))
    assert.equal(archive.completed,size)
    assert.equal(archive.rows.length,25)
    const detail=await measure('detail',()=>enrollmentDetail(client,collectionId,ids[0]+'-0'))
    assert.equal(detail.visits.length,1)
    assert.equal(detail.visits[0].obligations.length,1)
    assert.deepEqual(detail.campaign,{title:'Batch 0',initiatedBy:userId})
    const group=await measure('campaign',()=>campaignSummary(client,collectionId,detail.campaignId,'UTC',0,now,true))
    assert(group)
    assert.deepEqual([group.summary.total,group.summary.accessions,group.summary.due],[100,100,100])
    assert.equal(group.summary.groups.length,1)
    assert.equal(group.summary.groups[0].count,100)
    assert.equal(group.summary.dates[0].day,'2025-08-01')
    assert.equal(metrics.campaignQueries<=4,true)
    const previous=await measure('pastEvaluation',()=>historyPage(client,collectionId,archive.rows[0].id,{limit:50}))
    assert.equal(previous.items[0].evaluation?.answer,'Yes')
    assert.equal(previous.items[0].stageTitle,'Review')
    const insights=await measure('insights',()=>workflowInsights(client,collectionId,now))
    assert.equal(insights.open,expected)
    assert.equal(insights.active,expected)
    assert.equal(insights.lateEvaluation,0)
    assert.equal(metrics.insightsQueries,1)
    const page=await measure('dashboard',()=>dashboard(client,collectionId,userId,{},'UTC',now))
    assert.equal(page.total,expected)
    assert.equal(page.accessions,size)
    assert.equal(page.rows.length,25)
    let sampleNumber=0
    const preview=await measure('preview',()=>transaction(client,db=>previewEnrollment(db,actor,'scale-test-'+size+'-'+sampleNumber++,{
      revisionId:protocols[2].revisionId,title:'Preview',targets:{by:'ACCESSION',ids:ids.slice(0,100)},values:{}},now)))
    assert.equal(preview.count,100)
    revisionReads=0
    queueTimes.clear()
    measuringQueue=true
    const queue=await measure('queue',()=>getCareQueue(client,{...actor,collectionSlug,internalWorkflows:true,workflowSessionVerified:true,
      timezone:'UTC',persistQuietPlan:false,now}))
    measuringQueue=false
    console.log('Queue query durations by table in ms',size,JSON.stringify([...queueTimes].sort((a,b)=>b[1]-a[1]).slice(0,8)))
    const tasks=queue.filter(row=>row.source==='protocol')
    assert.equal(tasks.length,expected)
    assert.equal(new Set(tasks.map(t=>t.key)).size,expected)
    assert.equal(new Set(tasks.map(t=>t.plantInstanceId)).size,size)
    if(process.env.PROTOCOL_SCALE !== '1') assert(revisionReads<=2)
    console.log('Workflow scale',JSON.stringify({...metrics,revisionReads}))
  }
  // Test each filter against the same known row, then change one value at
  // a time. An ignored filter must fail even when another filter is selective.
  const room=await client.locationType.create({data:{collectionId,name:'Room',abbreviation:'RM'}})
  const location=await client.location.create({data:{collectionId,name:'Propagation',code:'PROP',locationTypeId:room.id}})
  await client.plantInstance.update({where:{id:ids[0]},data:{currentLocationId:location.id}})
  const sample=await client.protocolEnrollment.update({where:{id:ids[0]+'-0'},data:{assigneeId:userId}})
  const filter={kind:'BOTANICAL',category:'scale',template:'primary',number:'1',campaignName:'Batch 0',
    taxon:'Fixture',place:'propagation',stageName:'Monitor',status:'ACTIVE',owner:'mine',member:membership.id.slice(-10),
    from:'2025-08-01',through:'2025-08-01',attention:'clear',search:ids[0],plant:ids[0],definition:plantDefinitionId,
    stage:'observe',assignee:userId,location:location.id,campaign:sample.campaignId,protocol:sample.protocolId,revision:sample.revisionId}
  const query=(params:Record<string,string>)=>dashboard(client,collectionId,userId,params,'America/New_York',now)
  assert.deepEqual((await query(filter)).rows.map(e=>e.id),[sample.id])
  for(const key of Object.keys(filter)){
    const mismatch:Record<string,string>={kind:'TREATMENT',owner:'none',status:'PAUSED',attention:'review',number:'2'}
    if(key==='from'||key==='through') continue
    assert.equal((await query({...filter,[key]:mismatch[key]??'unmatched-value'})).total,0,key)
  }
  assert.equal((await query({...filter,from:'2025-08-02',through:''})).total,0)
  assert.equal((await query({...filter,from:'',through:'2025-07-31'})).total,0)
  for(const sort of ['due','recent','accession','campaign']){
    const pages=await Promise.all(['0','1'].map(page=>query({campaign:sample.campaignId,sort,page})))
    assert.equal(new Set(pages.flatMap(p=>p.rows.map(e=>e.id))).size,50)
    assert(pages.every(p=>p.total===100))
  }
  console.log('Combined dashboard filters, individual mismatches and stable pagination across four sort orders passed')
  const start=performance.now()
  assert.deepEqual(await tickProtocols(worker,new Date(+now+10*86400000)),{advanced:25,failed:0})
  assert.equal(await client.protocolHistory.count({where:{collectionId,kind:'MISSED_WINDOW'}}),25)
  assert.equal(await client.protocolEvidence.count({where:{collectionId}}),ids.length)
  console.log('Delayed worker batch of 25 from',expected,'enrollments in ms',Math.round(performance.now()-start))
}
main().finally(async()=>{await Promise.all([client.$disconnect(),worker.$disconnect()])})
