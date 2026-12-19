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
client.$on('query',event=>{
  queries++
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
  await client.collectionMembership.create({data:{collectionId,userId,status:'ACTIVE',role:'MANAGER'}})
  const actor={collectionId,userId}
  const {id:plantDefinitionId}=await client.plantDefinition.create({data:{collectionId,genus:'Fixture'}})
  async function template(key:string){
    const draft=await transaction(client,db=>editProtocol(db,actor,'scale-create-'+key,{operation:'CREATE',
      kind:'BOTANICAL',name:'Monitor '+key,draft:{category:'Scale',description:'Repeat review',outcome:'Observed',
        stages:[{key:'observe',title:'Monitor',next:'complete',actions:[{key:'look',kind:'OBSERVE',title:'Observe',
          repeat:{count:5,interval:{unit:'DAY',amount:7},anchor:'COMPLETION',missed:'OUTSTANDING'}}]}]}}))
    await transaction(client,db=>editProtocol(db,actor,'scale-publish-'+key,{operation:'PUBLISH',...draft}))
    const {id:revisionId}=await client.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
    return {collectionId,protocolId:draft.id,revisionId}
  }
  const protocols=await Promise.all(['primary','additional','preview'].map(template))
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
      return result
    }
    const page=await measure('dashboard',()=>dashboard(client,collectionId,userId,{},'UTC',now))
    assert.equal(page.total,expected)
    assert.equal(page.accessions,size)
    assert.equal(page.rows.length,25)
    const preview=await measure('preview',()=>transaction(client,db=>previewEnrollment(db,actor,'scale-test-'+size,{
      revisionId:protocols[2].revisionId,title:'Preview',targets:{by:'ACCESSION',ids:ids.slice(0,100)},values:{}},now)))
    assert.equal(preview.count,100)
    revisionReads=0
    const queue=await measure('queue',()=>getCareQueue(client,{...actor,collectionSlug,internalWorkflows:true,
      timezone:'UTC',persistQuietPlan:false,now}))
    const tasks=queue.filter(row=>row.source==='protocol')
    assert.equal(tasks.length,expected)
    assert.equal(new Set(tasks.map(t=>t.key)).size,expected)
    assert.equal(new Set(tasks.map(t=>t.plantInstanceId)).size,size)
    assert(revisionReads<=2)
    console.log('Workflow scale',JSON.stringify({...metrics,revisionReads}))
  }
  const start=performance.now()
  assert.deepEqual(await tickProtocols(worker,new Date(+now+10*86400000)),{advanced:25,failed:0})
  assert.equal(await client.protocolHistory.count({where:{collectionId,kind:'MISSED_WINDOW'}}),25)
  assert.equal(await client.protocolEvidence.count({where:{collectionId}}),0)
  console.log('Delayed worker batch of 25 from',expected,'enrollments in ms',Math.round(performance.now()-start))
}
main().finally(async()=>{await Promise.all([client.$disconnect(),worker.$disconnect()])})
