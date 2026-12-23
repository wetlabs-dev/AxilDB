import { webSearchToolCostDollars } from '../lib/ai-pricing'
import assert from 'node:assert/strict'
import { listModels, validateChanges, type Catalog } from '../lib/project-models'
import { curatorTask, resolveModel, optionsFor, tasks, immediate, defaultChoice } from '../lib/task-models'
import { wishlistEstimate } from '../lib/ai-curator'
import { settings } from '../lib/wishlist-watch/domain'

async function test() {
  const luna = 'gpt-6-luna', terra = 'gpt-6.1-terra', mini = 'gpt-5.4-mini'
  for (const model of [luna,terra,mini]) assert.equal(webSearchToolCostDollars({webSearchPreviewCalls:1},model),0.01)
  const catalog = await listModels('mock', async (url, init) => {
    assert.equal(url,'https://api.openai.com/v1/models')
    assert.equal(init.method,'GET')
    assert.equal(init.redirect,'error')
    assert.equal(init.cache,'no-store')
    assert.equal(new Headers(init.headers).get('authorization'),'Bearer mock')
    return Response.json({data:[terra,'not-supported',luna,mini,terra].map(id=>({id}))})
  })
  assert.deepEqual(catalog,{status:'ready',ids:[luna,terra,mini]})
  assert.deepEqual(await listModels('mock',async()=>Response.json({data:[]})),{status:'ready',ids:[]})
  assert.equal((await listModels('')).status,'missing')
  for (const response of [Response.json({error:'secret'},{status:403}),Response.json({}),new Response('invalid')])
    assert.deepEqual(await listModels('mock',async()=>response),{status:'error',ids:[]})
  assert.deepEqual(await listModels('mock',async()=>{throw Error('secret')}),{status:'error',ids:[]})
  assert.deepEqual(optionsFor('assistant',[terra,mini]),[mini,terra])
  assert.deepEqual(optionsFor('watch',[terra,mini]),[terra])
  assert.deepEqual(optionsFor('image',[mini]),[])
  const current = {model:luna,taskModels:{image:terra}}
  const form = new FormData()
  form.set('task.cadence',terra)
  form.set('task.draft',terra)
  form.set('task.definition','inherit')
  form.set('task.image','inherit')
  form.set('task.briefing',terra)
  const changed = await validateChanges(current, form, async()=>catalog)
  assert.equal(resolveModel(changed,'cadence'),terra)
  assert.equal(resolveModel(changed,'definition'),luna)
  assert.equal(resolveModel(changed,'image'),luna)
  assert.equal(resolveModel(changed,'briefing'),terra)
  assert(wishlistEstimate({...changed,maxTokens:1000}) > wishlistEstimate({...current,maxTokens:1000}))
  assert.equal(resolveModel({...changed, model:terra},'definition'),terra)
  assert.equal(resolveModel({...changed, model:terra},'image'),terra)
  assert.equal(resolveModel({model:terra},'image'),luna)
  const denied = async ():Promise<Catalog>=>({status:'ready',ids:[luna]})
  await assert.rejects(validateChanges(current,form,denied),/access changed/)
  assert.deepEqual(await validateChanges(current,new FormData(),async()=>{throw Error()}),current)
  for(const task of tasks) {
    assert.equal(optionsFor(task,catalog.ids)[0],luna)
    const fd=new FormData()
    fd.set('task.'+task,mini)
    if (!immediate.has(task)) {
      assert(!optionsFor(task,[mini]).length)
      await assert.rejects(validateChanges(current,fd,async()=>catalog),/Unsupported/)
    } else {
      assert.equal(defaultChoice(task),'deployment')
      assert.equal(resolveModel(current,task,mini),mini)
    }
  }
  for (const [jobType,task] of Object.entries({CADENCE_CALIBRATION:'calibration', CADENCE_BULK_RESEARCH:'cadence',CADENCE_RESEARCH:'cadence', ENRICH_FERTILIZER:'fertilizer', WISHLIST_RESEARCH:'draft', COLLECTION_STEWARDSHIP_REVIEW:'stewardship', FACT_CHECK_DEFINITION:'definition'}))
    assert.equal(curatorTask({jobType}),task)
  const watch = async (model:string) => settings({aiCuratorSettings:{findUnique:async()=>({enabled:true,model,wishlistWatch:{enabled:true,inheritModel:true}})}} as any)
  assert.equal((await watch(terra)).model,terra)
  assert.equal((await watch(mini)).enabled,false)
  console.log('Catalog privacy, filters, model defaults, overrides, access loss, pricing and Watch inheritance passed.')
}
test().catch(error=>{console.error(error);process.exitCode=1})
