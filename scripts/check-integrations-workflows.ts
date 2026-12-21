import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { prisma } from '../lib/prisma'
import { hashToken } from '../lib/auth'
import { operations } from '../lib/integrations/registry'
import { restRequest, mcpRequest } from './check-integrations-wire'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { scaleIngredients } from '../lib/recipe-scaling'
import { dateInputValue } from '../lib/time'
import { requestHash } from '../lib/integrations/mutations'

const url=new URL(process.env.DATABASE_URL||'')
assert(['localhost','127.0.0.1'].includes(url.hostname)&&url.port==='55445'&&url.pathname==='/axildb_integrations','Disposable test database required')
process.env.NEXT_PUBLIC_APP_URL='https://axildb.example.test'
for(const key of ['AXILDB_INTEGRATION_RATE_LIMIT','AXILDB_INTEGRATION_USER_RATE_LIMIT','AXILDB_INTEGRATION_CLIENT_RATE_LIMIT','AXILDB_INTEGRATION_INCOMING_RATE_LIMIT'])process.env[key]='10000'
const base=process.env.NEXT_PUBLIC_APP_URL
async function main() {
  assert.equal(scaleIngredients({amount:1,unit:'L'},{amount:2,unit:'US_GAL'},[{productId:'x',amount:1,unit:'G'}])[0].amount,'7.57082357')
  assert.equal(scaleIngredients({amount:1,unit:'L'},{amount:2,unit:'IMP_GAL'},[{productId:'x',amount:1,unit:'G'}])[0].amount,'9.09218')
  assert.notEqual(requestHash(new Date(0)),requestHash(new Date(1)))
  const suffix=randomUUID(),token=`axil_${randomUUID()}`
  const user=await prisma.user.create({data:{email:`workflow-${suffix}@example.test`,passwordHash:'not-a-password',twoFactor:{create:{secretCiphertext:'test-only',enabledAt:new Date()}},emailPreference:{create:{timezone:'America/New_York'}}}})
  const collection=await prisma.collection.create({data:{name:'Workflow test',slug:`workflow-${suffix}`,visibility:'PRIVATE',memberships:{create:{userId:user.id,role:'GARDENER',status:'ACTIVE'}}}})
  const other=await prisma.collection.create({data:{name:'Denied',slug:`denied-${suffix}`,visibility:'PRIVATE'}})
  const client=await prisma.integrationClient.create({data:{name:'Workflow fixture',type:'PERSONAL',maxPermissions:JSON.stringify(operations.map(o=>o.id))}})
  const grants=Object.fromEntries(operations.map(o=>[o.id,[o.supportedScopes.includes('collection')?{type:'collection',ids:[collection.id]}:{type:'self'}]]))
  const auth=await prisma.integrationAuthorization.create({data:{userId:user.id,clientId:client.id,tokenHash:hashToken(token),grantsJson:JSON.stringify(grants),expiresAt:new Date(Date.now()+86400000)}})
  const call=async(path:string,body?:unknown,bearer:string|null=token)=>{
    const res=await restRequest(new Request(`${base}/api/v1/${path}`,{method:body?'POST':'GET',headers:{...(bearer?{authorization:`Bearer ${bearer}`} : {}),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),path.split('?')[0].split('/'))
    return {status:res.status,data:await res.json()}
  }
  const check=async(path:string,body:unknown,status=200)=>{const result=await call(path,body);assert.equal(result.status,status,JSON.stringify(result));return result.data}
  try {
    await prisma.integrationPolicy.upsert({where:{id:'default'},create:{enabled:true},update:{enabled:true,disabledOperations:'[]'}})
    const type=await prisma.locationType.create({data:{collectionId:collection.id,name:'Room',abbreviation:'RM'}})
    const location=await prisma.location.create({data:{collectionId:collection.id,locationTypeId:type.id,name:'Room',code:'ROOM'}})
    const definition=await prisma.plantDefinition.create({data:{collectionId:collection.id,genus:'Hoya',species:'carnosa'}})
    const plants=[]
    for(let i=0;i<2;i++)plants.push(await prisma.plantInstance.create({data:{collectionId:collection.id,plantId:`TEST-${i}`,plantDefinitionId:definition.id,currentLocationId:location.id,instanceType:'ACQUIRED',status:'ACTIVE'}}))
    const target={collectionId:collection.id,plantInstanceId:plants[0].id}
    const issueInput={...target,title:'Thrips',severity:'Minor',trend:'Stable',certainty:'Suspected',status:'Open',idempotencyKey:randomUUID()}
    await check('care/issues/observe',{...issueInput,collectionId:other.id},404)
    const issue=await check('care/issues/observe',issueInput)
    assert.deepEqual(await check('care/issues/observe',issueInput),issue)
    const params=new URLSearchParams(target).toString()
    assert.equal((await check('care/issues?'+params,undefined)).items[0].id,issue.id)
    const monitor={...target,issueId:issue.id,interval:3,unit:'DAY',activity:'PEST_INSPECTION',reason:'Follow up',startsAt:new Date().toISOString(),idempotencyKey:randomUUID()}
    await check('care/inspections/monitor',{...monitor,plantInstanceId:plants[1].id},409)
    const watch=await check('care/inspections/monitor',monitor)
    const settings=await check('care/inspections?'+params,undefined)
    assert.equal(settings.monitoring[0].id,watch.id)
    assert.equal(settings.schedules[1].interval,3)
    const common={collectionId:collection.id,kind:'TREATMENT'}
    const create={...common,name:'Test product',fields:{manufacturer:'Fixture',activeIngredient:'User supplied; no rate advice'},idempotencyKey:randomUUID()}
    assert.equal((await call('products',create,null)).status,401)
    await prisma.integrationAuthorization.update({where:{id:auth.id},data:{grantsJson:'{}'}})
    await check('products',create,403)
    await prisma.integrationAuthorization.update({where:{id:auth.id},data:{grantsJson:JSON.stringify(grants)}})
    await check('products',{...create,collectionId:other.id},404)
    await check('products',{...create,unapprovedField:'x'},400)
    await prisma.collectionMembership.updateMany({where:{collectionId:collection.id,userId:user.id},data:{role:'VIEWER'}})
    await check('products',create,403)
    await prisma.collectionMembership.updateMany({where:{collectionId:collection.id,userId:user.id},data:{role:'GARDENER'}})
    const concurrent=await Promise.all([check('products',create),check('products',create)])
    assert.deepEqual(concurrent[0],concurrent[1]);const product=concurrent[0]
    await check('products',{...create,name:'Changed key'},409)
    await check('products',{...create,idempotencyKey:randomUUID()},409)
    const recipe=await check('recipes',{...common,name:'Test recipe',ingredients:[{productId:product.id,amount:2,unit:'ML'}],referenceWater:{amount:1,unit:'L'},category:'OTHER',applicationMethod:'WIPE_DOWN',idempotencyKey:randomUUID()})
    const query=`collectionId=${collection.id}&kind=TREATMENT`
    const validated=await call(`recipes/${recipe.id}/validate?${query}`);assert.equal(validated.status,200);assert.equal(validated.data.structurallyValid,true);assert.equal(validated.data.labelVerified,false)
    const scaled=await check(`recipes/${recipe.id}/scale`,{...common,targetWater:{amount:2,unit:'L'}});assert.equal(scaled.ingredients[0].amount,'4')
    const sdk=new Client({name:'workflow-tests',version:'1'}),transport=new StreamableHTTPClientTransport(new URL(`${base}/mcp`),{requestInit:{headers:{authorization:`Bearer ${token}`}},fetch:async(input,init)=>mcpRequest(new Request(input,init))})
    await sdk.connect(transport)
    const mcp=await sdk.callTool({name:'recipes_scale',arguments:{...common,id:recipe.id,targetWater:{amount:2,unit:'L'}}})
    assert.deepEqual(mcp.structuredContent,scaled)
    const second=await prisma.location.create({data:{collectionId:collection.id,locationTypeId:type.id,name:'Second room',code:'ROOM2'}})
    await prisma.plantInstance.createMany({data:Array.from({length:68},(_,i)=>({collectionId:collection.id,plantDefinitionId:definition.id,plantId:'SHARED-'+i,instanceType:'MOTHER',currentLocationId:i%2?location.id:second.id}))})
    const group=await prisma.plantInstance.findMany({where:{collectionId:collection.id,plantId:{startsWith:'SHARED-'}}})
    const mix={productId:product.id,preparedAt:new Date(Date.now()-120000).toISOString(),productAmount:2,productUnit:'TSP',preparedVolume:2,volumeUnit:'US_GAL',applicationMethod:'WIPE_DOWN'}
    const shared={collectionId:collection.id,treatmentDefinitionId:recipe.id,preparedAndApplied:true,appliedAt:new Date(Date.now()-60000).toISOString(),mix,plantInstanceIds:group.map(g=>g.id),idempotencyKey:randomUUID()}
    await prisma.treatmentDefinition.update({where:{id:recipe.id},data:{conditionTypes:{create:{collectionId:collection.id,conditionType:'PESTS'}}}})
    for(const plant of [plants[0],group[0]]) await prisma.plantCondition.create({data:{collectionId:collection.id,plantInstanceId:plant.id,category:'PESTS'}})
    const prep=await check('treatments/preparation/preview',shared)
    assert.deepEqual((await sdk.callTool({name:'treatments_preparation_preview',arguments:shared})).structuredContent,prep)
    assert.equal(prep.summary.filter((line:string)=>line.startsWith('SHARED-')).length,68)
    const repeated={...shared,plantInstanceIds:[...shared.plantInstanceIds.slice(0,67),shared.plantInstanceIds[0]],idempotencyKey:randomUUID()}
    await check('treatments/preparation/preview',repeated,400)
    await check('treatments/record/preview',{collectionId:collection.id,plantInstanceIds:shared.plantInstanceIds,treatmentDefinitionId:recipe.id,appliedAt:shared.appliedAt,doseAmount:2,doseUnit:'ML',waterVolumeMl:1000,applicationMethod:'WIPE_DOWN',idempotencyKey:randomUUID()},400)
    const confirm={collectionId:collection.id,previewId:prep.previewId,idempotencyKey:randomUUID()}
    await check('treatments/preparation/commit',confirm,409)
    await prisma.integrationMutationPreview.update({where:{id:prep.previewId},data:{approvedAt:new Date()}})
    const [savedPreparation,otherTransport]=await Promise.all([check('treatments/preparation/commit',confirm),sdk.callTool({name:'treatments_preparation_commit',arguments:confirm})])
    assert.deepEqual(otherTransport.structuredContent,savedPreparation,JSON.stringify(otherTransport.content))
    await check('treatments/preparation/commit',{...confirm,idempotencyKey:randomUUID()},409)
    assert.deepEqual(await check('treatments/preparation/commit',confirm),savedPreparation)
    await prisma.integrationAuthorization.update({where:{id:auth.id},data:{grantsJson:JSON.stringify({...grants,'treatments.preparation.preview':undefined})}})
    await check('treatments/preparation/commit',confirm,403)
    await prisma.integrationAuthorization.update({where:{id:auth.id},data:{grantsJson:JSON.stringify(grants)}})
    const evidence=await check('treatments/preparation/read',{collectionId:collection.id,preparationId:savedPreparation.id})
    assert.deepEqual(evidence.mix,mix)
    assert.equal(evidence.applications.length,68)
    assert.deepEqual(new Set((await prisma.treatmentApplication.findMany({where:{collectionId:collection.id}})).map(a=>a.plantInstanceId)),new Set(shared.plantInstanceIds))
    assert.equal(await prisma.treatmentApplication.count({where:{collectionId:collection.id,plantInstanceId:{in:shared.plantInstanceIds},doseAmount:null,waterVolumeMl:null}}),68)
    console.log('One 2 TSP preparation, 2 US gallons, 68 linked applications with unknown quantities passed')
    const previewInput={collectionId:collection.id,plantInstanceIds:plants.map(p=>p.id),treatmentDefinitionId:recipe.id,appliedAt:new Date(Date.now()-10000).toISOString(),doseAmount:2,doseUnit:'ML',waterVolumeMl:1000,applicationMethod:'WIPE_DOWN',notes:'Reported completed by test user',idempotencyKey:randomUUID()}
    const preview=await check('treatments/record/preview',previewInput)
    assert.equal(preview.targets.length,2)
    assert(preview.summary.some((s:string)=>s.includes(previewInput.appliedAt)))
    assert(preview.summary.includes('Batch dose · 2 mL'))
    const changed=await check('treatments/record/preview',{...previewInput,idempotencyKey:randomUUID()})
    await prisma.integrationMutationPreview.update({where:{id:changed.previewId},data:{approvedAt:new Date(),parameters:{...previewInput,idempotencyKey:randomUUID(),doseAmount:5}}})
    await check('treatments/record/commit',{previewId:changed.previewId,idempotencyKey:randomUUID()},409)
    const commit={previewId:preview.previewId,idempotencyKey:randomUUID()}
    await check('treatments/record/commit',commit,409)
    // Only the browser approval action writes approvedAt in production. Fixtures simulate that human step.
    await prisma.integrationMutationPreview.update({where:{id:preview.previewId},data:{approvedAt:new Date()}})
    const results=await Promise.all([check('treatments/record/commit',commit),check('treatments/record/commit',commit)])
    assert.deepEqual(results[0],results[1]);assert.equal(results[0].completed,2)
    assert.equal(await prisma.treatmentApplication.count({where:{collectionId:collection.id}}),70)
    assert.equal(await prisma.treatmentApplication.count({where:{collectionId:collection.id,plantInstanceId:{in:previewInput.plantInstanceIds}}}),2)
    assert.equal(await prisma.treatmentApplication.count({where:{collectionId:collection.id,plantConditionId:{not:null}}}),0)
    assert.equal(await prisma.treatmentApplicationBatchItem.count({where:{collectionId:collection.id,plantConditionId:{not:null}}}),0)
    const application=await prisma.treatmentApplication.findFirstOrThrow({where:{collectionId:collection.id}})
    assert.ok(JSON.stringify(application.safetySnapshotJson).includes('Test product'))
    assert.equal(await prisma.treatmentPlanStep.count({where:{collectionId:collection.id}}),0)
    const stale=await check('treatments/record/preview',{...previewInput,idempotencyKey:randomUUID()})
    await prisma.integrationMutationPreview.update({where:{id:stale.previewId},data:{approvedAt:new Date()}})
    await prisma.plantInstance.update({where:{id:plants[0].id},data:{plantId:'CHANGED'}})
    const staleResult=await check('treatments/record/commit',{previewId:stale.previewId,idempotencyKey:randomUUID()},409);assert.equal(staleResult.title,'preview_stale')
    const expired=await check('treatments/record/preview',{...previewInput,idempotencyKey:randomUUID()})
    await prisma.integrationMutationPreview.update({where:{id:expired.previewId},data:{approvedAt:new Date(),expiresAt:new Date(0)}})
    assert.equal((await check('treatments/record/commit',{previewId:expired.previewId,idempotencyKey:randomUUID()},409)).title,'preview_expired')
    const care=await check('care/record/preview',{collectionId:collection.id,plantInstanceIds:plants.map(p=>p.id),taskType:'WATER',performedDate:dateInputValue(new Date(),'America/New_York'),mode:'PROACTIVE',notes:'Watered already',idempotencyKey:randomUUID()})
    await prisma.integrationMutationPreview.update({where:{id:care.previewId},data:{approvedAt:new Date()}})
    const careResult=await check('care/record/commit',{previewId:care.previewId,idempotencyKey:randomUUID()});assert.equal(careResult.completed,2)
    assert.equal(await prisma.plantCareEvent.count({where:{collectionId:collection.id,eventType:'WATERED'}}),2)
    assert.equal((await call(`care/history?collectionId=${collection.id}`)).data.items.length,2)
    const storedProduct=(await call(`products/${product.id}?${query}`)).data
    const updatedProduct={...common,expectedUpdatedAt:storedProduct.updatedAt,fields:{notes:'Updated source note'},idempotencyKey:randomUUID()}
    await check(`products/${product.id}/update`,updatedProduct)
    await check(`products/${product.id}/update`,{...updatedProduct,idempotencyKey:randomUUID()},409)
    await prisma.treatmentDefinition.update({where:{id:recipe.id},data:{minimumIntervalDays:7,maximumApplications:3,instructions:'Retain label directions'}})
    const storedRecipe=(await call(`recipes/${recipe.id}?${query}`)).data
    await check(`recipes/${recipe.id}/update`,{...common,name:'Revised recipe',expectedUpdatedAt:storedRecipe.updatedAt,ingredients:[{productId:product.id,amount:3,unit:'ML'}],referenceWater:{amount:1,unit:'L'},category:'OTHER',applicationMethod:'WIPE_DOWN',idempotencyKey:randomUUID()})
    const revised=await prisma.treatmentDefinition.findUniqueOrThrow({where:{id:recipe.id}})
    assert.equal(revised.minimumIntervalDays,7);assert.equal(revised.maximumApplications,3);assert.equal(revised.instructions,'Retain label directions')
    assert.equal((await prisma.treatmentApplication.findUniqueOrThrow({where:{id:application.id}})).treatmentNameSnapshot,'Test recipe')
    assert.ok(JSON.stringify((await prisma.treatmentApplication.findUniqueOrThrow({where:{id:application.id}})).safetySnapshotJson).includes('Test product'))
    const fertilizer=await check('products',{collectionId:collection.id,kind:'FERTILIZER',name:'Test fertilizer',fields:{nitrogen:10,phosphorus:5,potassium:5},idempotencyKey:randomUUID()})
    const feed=await check('recipes',{collectionId:collection.id,kind:'FERTILIZER',name:'Test feed',ingredients:[{productId:fertilizer.id,amount:1,unit:'G'}],referenceWater:{amount:1,unit:'L'},applicationMethod:'ROOT_DRENCH',idempotencyKey:randomUUID()})
    await prisma.plantDefinitionCareCadence.create({data:{plantDefinitionId:definition.id,activity:'WATERING',interval:3,unit:'DAY',activatedAt:null}})
    const scheduled=(await call(`care/queue?collectionId=${collection.id}&plantInstanceId=${plants[0].id}`)).data.items.find((i:{taskType:string})=>i.taskType==='WATER')
    assert.ok(scheduled)
    assert.equal(scheduled.schedulingConflict,false)
    assert.equal(scheduled.scheduledDate,dateInputValue(new Date(scheduled.dueAt),'America/New_York'))
    const closed=await prisma.collectionQuietDay.create({data:{collectionId:collection.id,locationId:location.id,
      quietType:'ONE_TIME',name:'Test closure',date:new Date(),timezone:'America/New_York'}})
    const blocked=(await call(`care/queue?collectionId=${collection.id}&plantInstanceId=${plants[0].id}`)).data.items.find((i:{taskType:string})=>i.taskType==='WATER')
    assert.equal(blocked.actionableToday,false)
    await check('care/record/preview',{collectionId:collection.id,plantInstanceIds:[plants[0].id],taskType:'WATER',performedDate:dateInputValue(new Date(),'America/New_York'),mode:'SCHEDULED',occurrences:[{plantInstanceId:plants[0].id,key:blocked.key,occurrence:blocked.occurrence}],idempotencyKey:randomUUID()},409)
    await prisma.collectionQuietDay.delete({where:{id:closed.id}})
    const scheduledPreview=await check('care/record/preview',{collectionId:collection.id,plantInstanceIds:[plants[0].id],taskType:'WATER',performedDate:dateInputValue(new Date(),'America/New_York'),mode:'SCHEDULED',occurrences:[{plantInstanceId:plants[0].id,key:scheduled.key,occurrence:scheduled.occurrence}],idempotencyKey:randomUUID()})
    await prisma.integrationMutationPreview.update({where:{id:scheduledPreview.previewId},data:{approvedAt:new Date()}})
    assert.equal((await check('care/record/commit',{previewId:scheduledPreview.previewId,idempotencyKey:randomUUID()})).alreadyCompleted,1)
    await check('care/record/preview',{collectionId:collection.id,plantInstanceIds:[plants[0].id],taskType:'WATER',performedDate:dateInputValue(new Date(),'America/New_York'),mode:'SCHEDULED',occurrences:[{plantInstanceId:plants[0].id,key:scheduled.key,occurrence:'0'.repeat(64)}],idempotencyKey:randomUUID()},409)
    const feeding=await check('care/record/preview',{collectionId:collection.id,plantInstanceIds:[plants[0].id],taskType:'FERTILIZE',fertilizerRecipeId:feed.id,performedDate:dateInputValue(new Date(),'America/New_York'),mode:'PROACTIVE',idempotencyKey:randomUUID()})
    await prisma.integrationMutationPreview.update({where:{id:feeding.previewId},data:{approvedAt:new Date()}})
    await check('care/record/commit',{previewId:feeding.previewId,idempotencyKey:randomUUID()})
    assert.ok(JSON.stringify((await prisma.plantCareEvent.findFirstOrThrow({where:{collectionId:collection.id,eventType:'FERTILIZED'}})).metadata).includes('Test fertilizer'))
    assert(feeding.summary.includes('Reported dose · unknown'))
    // Same 68 accessions, two routine activities, 50 action/plant pairs per group.
    // A shared preparation remains one approval above.
    const actions=['PEST_CHECK','HEALTH_CHECK']
    const eventIds=new Set<string>()
    for(let i=0;i<group.length;i+=25){
      const ids=shared.plantInstanceIds.slice(i,i+25)
      const p={collectionId:collection.id,physicallyCompleted:true,idempotencyKey:randomUUID(),
        children:actions.map(taskType=>({taskType,plantInstanceIds:ids,performedDate:'2024-11-03'}))}
      const proposal=await check('care/group/preview',p)
      assert.equal(proposal.summary.filter((line:string)=>line.startsWith('SHARED-')).length,2*ids.length)
      assert(proposal.summary.some((line:string)=>line.includes('2024-11-03 · America/New_York')))
      await prisma.integrationMutationPreview.update({where:{id:proposal.previewId},data:{approvedAt:new Date()}})
      const approval={collectionId:collection.id,previewId:proposal.previewId,idempotencyKey:randomUUID()}
      const saved=await check('care/group/commit',approval)
      assert.deepEqual((await sdk.callTool({name:'care_group_commit',arguments:approval})).structuredContent,saved)
      for(const row of saved.children)for(const id of row.recordIds)eventIds.add(id)
    }
    assert.equal(eventIds.size,136)
    assert.equal(await prisma.plantCareEvent.count({where:{collectionId:collection.id,plantInstanceId:{in:shared.plantInstanceIds},id:{in:[...eventIds]}}}),136)
    const moved=await check('care/record/preview',{collectionId:collection.id,plantInstanceIds:[plants[0].id],taskType:'PRUNE',mode:'PROACTIVE',performedDate:'2024-03-10',idempotencyKey:randomUUID()})
    await prisma.integrationMutationPreview.update({where:{id:moved.previewId},data:{approvedAt:new Date()}})
    await prisma.plantInstance.update({where:{id:plants[0].id},data:{currentLocationId:second.id}})
    await check('care/record/commit',{previewId:moved.previewId,idempotencyKey:randomUUID()},409)
    const perf=[]
    for(const size of [10,50]) {
      const ids=Array.from({length:size},()=>randomUUID())
      await prisma.plantInstance.createMany({data:ids.map((id,i)=>({id,collectionId:collection.id,plantId:`PERF-${size}-${i}`,plantDefinitionId:definition.id,currentLocationId:location.id,instanceType:'ACQUIRED',status:'ACTIVE'}))})
      const start=performance.now()
      const p=await check('care/record/preview',{collectionId:collection.id,plantInstanceIds:ids,taskType:'WATER',performedDate:dateInputValue(new Date(),'America/New_York'),mode:'PROACTIVE',idempotencyKey:randomUUID()})
      const previewMs=Math.round(performance.now()-start)
      await prisma.integrationMutationPreview.update({where:{id:p.previewId},data:{approvedAt:new Date()}})
      const commitStart=performance.now(),result=await check('care/record/commit',{previewId:p.previewId,idempotencyKey:randomUUID()})
      assert.equal(result.completed,size)
      perf.push({size,previewMs,commitMs:Math.round(performance.now()-commitStart)})
    }
    console.log('Synthetic local care timings:',JSON.stringify(perf))
    await prisma.integrationAuthorization.update({where:{id:auth.id},data:{grantsJson:JSON.stringify({...grants,'treatments.record.commit':[{type:'location',ids:['not-allowed'],includeDescendants:false}]})}})
    await check('treatments/record/commit',commit,404)
    await prisma.integrationAuthorization.update({where:{id:auth.id},data:{revokedAt:new Date()}})
    await check('products',{...create,name:'Revoked',idempotencyKey:randomUUID()},401)
    await sdk.close()
    console.log('External workflow DB checks passed: authorization, strict schemas, cross-collection denial, role downgrade, concurrent retries, key conflicts, duplicate candidates, product/recipe creation, exact scaling, REST/MCP parity, human-approval gate, stale/expired preview rejection, snapshots, treatment batches, care recording, revoked grants.')
  } finally {
    await prisma.integrationMutationReceipt.deleteMany({where:{authorizationId:auth.id}})
    await prisma.integrationMutationPreview.deleteMany({where:{authorizationId:auth.id}})
    await prisma.integrationClient.delete({where:{id:client.id}})
    // The isolated database intentionally retains domain fixtures for debugging; no production data is touched.
    await prisma.user.update({where:{id:user.id},data:{disabledAt:new Date()}})
  }
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>prisma.$disconnect())
