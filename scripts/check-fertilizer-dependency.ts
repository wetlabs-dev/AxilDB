import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {PrismaClient} from '@prisma/client'
import {persistCadenceRecommendations} from '../lib/cadence-research'
import {reviewFertilizer,reconcileFertilizers,followUp} from '../lib/fertilizer-research'
import {pollCurator,processClaimedCuratorJob,enqueueAiCuratorJob} from '../lib/ai-curator'
import {retryDatabaseBlockedCuratorJobs} from '../lib/ai-curator-job-recovery'

const url=new URL(process.env.DATABASE_URL!)
assert.equal(url.host,'127.0.0.1:55445')
assert.equal(url.pathname,'/axildb_deferred_test')
assert(!process.env.OPENAI_API_KEY)
const db=new PrismaClient()
url.username='axil_worker'
const worker=new PrismaClient({datasourceUrl:url.href})
const id=randomUUID()
const model='gpt-6-luna'
const opts={enabled:true,model,deferredCurator:true,dailyBudgetDollars:10,monthlyBudgetDollars:100}
const original=globalThis.fetch
async function main(){
  const before=await db.aiCuratorSettings.findUnique({where:{id:'global'}})
  const settings=await db.aiCuratorSettings.upsert({where:{id:'global'},create:opts,update:opts})
  const user=await db.user.create({data:{id,email:id+'@example.invalid',role:'SERVER_ADMIN',passwordHash:'disabled'}})
  try{
    for(const key of [id,id+'x'])await db.collection.create({data:{id:key,name:'Fixture',slug:key,aiFeaturesEnabled:true,aiCuratorEnabled:true}})
    const collectionId=id
    const d=await db.plantDefinition.create({data:{collectionId,genus:'Hoya',species:'carnosa'}})
    const scope={plantDefinitionId:d.id,collectionId}
    const product=await db.fertilizerProduct.create({data:{collectionId,name:'Existing'}})
    const foreign=await db.fertilizerProduct.create({data:{collectionId:id+'x',name:'Foreign'}})
    const recipe=await db.fertilizerRecipe.create({data:{collectionId,name:'Existing mix',products:{create:{productId:product.id,unit:'ML',amount:'1'}}}})
    const rec={activity:'FERTILIZING',confidence:'HIGH',applicability:'BLOCKED_BY_DEPENDENCY',rationale:'No recipe'}
    const legacy = async () => db.aiCuratorSettings.update({where:{id:'global'},data:{model:'gpt-5.4-mini',deferredCurator:false}})
    const restore = async () => db.aiCuratorSettings.update({where:{id:'global'},data:opts})
    await legacy()
    const [block]=await persistCadenceRecommendations(worker,{definitionId:d.id,collectionId,source:'BULK_RESEARCH',recommendations:[rec]})
    assert.equal(await db.aiCuratorJob.count({where:scope}),0)
    await restore()
    await Promise.all([reconcileFertilizers(worker),reconcileFertilizers(worker)])
    assert.equal(await db.aiCuratorJob.count({where:scope}),1)
    assert.equal(await enqueueAiCuratorJob(worker,{...scope,jobType:'ENRICH_IMAGES',targetField:'images',phase:'ENRICHMENT',priority:1,reason:'Fixture',dataHash:id}),null)
    const job=await db.aiCuratorJob.findFirstOrThrow({where:scope})
    const running=await db.aiCuratorJob.update({where:{id:job.id},data:{status:'RUNNING',claimedBy:id,claimedAt:new Date(),attempts:1}})
    let calls=0
    process.env.OPENAI_API_KEY='fixture'
    const newProduct={name:'Synthetic',brand:'Fixture',sourceUrl:'https://example.invalid/label',gap:'Test'}
    const value={gap:'Incompatible formulation',newRecipe:{name:'Fixture mix',waterVolume:1,waterVolumeUnit:'L',
      dilutionInstructions:'Fixture only',applicationMethod:'ROOT_DRENCH',products:[
        {newProduct,amount:2,unit:'G'},{productId:product.id,amount:1,unit:'ML'}]}}
    let result:unknown=value
    globalThis.fetch=async (url,init)=>{
      if(init?.method==='POST'){
        calls++
        const body=JSON.parse(String(init.body))
        assert.equal(body.background,true)
        assert(body.instructions.includes(calls===1?'existingFertilizerRecipes':'careCadenceRecommendations'))
        if(calls===1)assert(String(init.body).includes(recipe.id))
        return Response.json({id:'resp_'+id.replaceAll('-','')+calls,status:'queued',model})
      }
      return Response.json({id:String(url).split('/').at(-1),status:'completed',model,service_tier:'default',
        usage:{input_tokens:100,output_tokens:100},output_text:JSON.stringify({title:'Test',confidence:.95,reasoning:'Fixture',suggestedValue:result})})
    }
    async function run(row:typeof running){
      await processClaimedCuratorJob(worker,settings,row)
      await db.deferredAiRequest.updateMany({where:{collectionId,state:'PENDING'},data:{dueAt:new Date(0)}})
      await pollCurator(worker)
      const done=await db.aiCuratorJob.findUniqueOrThrow({where:{id:row.id}})
      assert.equal(done.status,'COMPLETED',done.blockingReason||done.resultSummary||'No result')
    }
    await run(running)
    const s=await db.aiCuratorSuggestion.findFirstOrThrow({where:scope})
    const bad=structuredClone(value)
    bad.newRecipe.products[1].productId=foreign.id
    await db.aiCuratorSuggestion.update({where:{id:s.id},data:{suggestedValue:bad}})
    await assert.rejects(reviewFertilizer(db,s.id,user,true,null,block.id))
    assert.equal(await db.fertilizerProduct.count({where:{collectionId}}),1)
    await db.aiCuratorSuggestion.update({where:{id:s.id},data:{suggestedValue:value}})
    const decisions=await Promise.allSettled([1,2].map(()=>reviewFertilizer(db,s.id,user,true,null,block.id)))
    assert.equal(decisions.filter(r=>r.status==='fulfilled').length,1,JSON.stringify(decisions))
    assert.equal(await db.fertilizerProduct.count({where:{collectionId}}),2)
    const assigned=await db.plantHusbandryGuide.findUniqueOrThrow({where:{plantDefinitionId:d.id},include:{fertilizerRecipe:true}})
    assert(assigned.fertilizerRecipe?.active&&!assigned.fertilizerRecipe.draft)
    const cadence=await db.aiCuratorJob.findFirstOrThrow({where:{...scope,reason:followUp}})
    result={careCadenceRecommendations:[{...rec,applicability:'RECOMMENDED',recommendedInterval:14,recommendedUnit:'DAY'}]}
    await run(await db.aiCuratorJob.update({where:{id:cadence.id},data:{status:'RUNNING',claimedBy:id,claimedAt:new Date(),attempts:1}}))
    assert.equal(await db.careCadenceProposal.count({where:{plantDefinitionId:d.id,status:'PENDING',interval:14}}),1)
    assert.equal(await db.plantDefinitionCareCadence.count({where:{plantDefinitionId:d.id}}),0)
    const d2=await db.plantDefinition.create({data:{collectionId,genus:'Hoya',species:'bella'}})
    const s2=await db.aiCuratorSuggestion.create({data:{collectionId,plantDefinitionId:d2.id,phase:'ENRICHMENT',targetField:'fertilizer',
      title:'Existing',suggestionType:'ENRICH_FERTILIZER',reasoning:'Fixture',suggestedValue:{fertilizerRecipeId:recipe.id}}})
    await persistCadenceRecommendations(db,{definitionId:d2.id,collectionId,source:'BULK_RESEARCH',recommendations:[rec]})
    assert.equal(await db.aiCuratorJob.count({where:{plantDefinitionId:d2.id}}),0)
    await legacy()
    assert.equal(await reviewFertilizer(db,s2.id,user,true,null),recipe.id)
    assert.equal(await db.aiCuratorJob.count({where:{plantDefinitionId:d2.id}}),0)
    await restore()
    await reconcileFertilizers(worker)
    assert.equal(await db.aiCuratorJob.count({where:{plantDefinitionId:d2.id,reason:followUp}}),1)
    const errorJob=await db.aiCuratorJob.create({data:{...scope,jobType:'REFERENCE_RESEARCH',targetField:'references',phase:'ENRICHMENT',
      status:'WAITING_FOR_HUMAN',blockingReason:'42501 permission denied for table TaxonomicAuthorityScopeRule'}})
    await retryDatabaseBlockedCuratorJobs(db)
    assert.equal((await db.aiCuratorJob.findUniqueOrThrow({where:{id:errorJob.id}})).status,'QUEUED')
    assert.equal(calls,2)
    console.log('Restricted worker, blocked cadence, proposal reuse, atomic mixed ingredients, existing recipe, follow-up and permission recovery passed.')
  }finally{
    globalThis.fetch=original
    delete process.env.OPENAI_API_KEY
    await db.deferredAiRequest.deleteMany({where:{collectionId:id}})
    await db.fertilizerRecipeProduct.deleteMany({where:{recipe:{collectionId:id}}})
    await db.collection.deleteMany({where:{id:{in:[id,id+'x']}}})
    await db.user.delete({where:{id}})
    if(before)await db.aiCuratorSettings.update({where:{id:'global'},data:{enabled:before.enabled,model:before.model,deferredCurator:before.deferredCurator,dailyBudgetDollars:before.dailyBudgetDollars,monthlyBudgetDollars:before.monthlyBudgetDollars}})
    else await db.aiCuratorSettings.delete({where:{id:'global'}})
  }
}
main().finally(()=>Promise.all([db.$disconnect(),worker.$disconnect()]))
