import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { prisma } from '../lib/prisma'
import { hashToken } from '../lib/auth'
import { operations } from '../lib/integrations/registry'
import { restRequest } from '../lib/integrations/rest'
import { mcpRequest } from '../lib/integrations/mcp'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { scaleIngredients } from '../lib/recipe-scaling'
import { consolidateRecipesService, lockRecipeGraph } from '../lib/recipe-lifecycle-service'
import { pruneMutationRecords } from '../lib/integrations/retention'
import { requestHash } from '../lib/integrations/mutations'

const url=new URL(process.env.DATABASE_URL||'')
assert(['localhost','127.0.0.1'].includes(url.hostname)&&url.port==='55445'&&url.pathname==='/axildb_integrations','Disposable test database required')
process.env.NEXT_PUBLIC_APP_URL='https://axildb.example.test'
for(const key of ['AXILDB_INTEGRATION_RATE_LIMIT','AXILDB_INTEGRATION_USER_RATE_LIMIT','AXILDB_INTEGRATION_CLIENT_RATE_LIMIT','AXILDB_INTEGRATION_INCOMING_RATE_LIMIT'])process.env[key]='100000'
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
  const approve=async(id:string)=>prisma.integrationMutationPreview.update({where:{id},data:{approvedAt:new Date()}})
  const setGrants=async(value:unknown)=>prisma.integrationAuthorization.update({where:{id:auth.id},data:{grantsJson:JSON.stringify(value)}})
  try {
    await prisma.integrationPolicy.upsert({where:{id:'default'},create:{enabled:true},update:{enabled:true,disabledOperations:'[]'}})
    const type=await prisma.locationType.create({data:{collectionId:collection.id,name:'Room',abbreviation:'RM'}})
    const source=await prisma.location.create({data:{collectionId:collection.id,locationTypeId:type.id,name:'Source',code:'SOURCE'}})
    const destination=await prisma.location.create({data:{collectionId:collection.id,locationTypeId:type.id,name:'Destination',code:'DEST'}})
    const definition=await prisma.plantDefinition.create({data:{collectionId:collection.id,genus:'Hoya',species:'test'}})
    const plants=[]
    for(let i=0;i<3;i++)plants.push(await prisma.plantInstance.create({data:{collectionId:collection.id,plantId:`REL-${i}`,plantDefinitionId:definition.id,currentLocationId:source.id,instanceType:'ACQUIRED',status:'ACTIVE'}}))
    const move={collectionId:collection.id,plants:[{id:plants[0].id,expectedCurrentLocationId:source.id}],destinationLocationId:destination.id,idempotencyKey:randomUUID()}
    assert.equal((await call('plant-instances/move',move,null)).status,401)
    await setGrants({...grants,'plants.instances.move':[{type:'resource',ids:[plants[0].id]}]})
    await check('plant-instances/move',move,404) // a selected accession grants no destination authority
    await setGrants({...grants,'plants.instances.move':[{type:'location',ids:[destination.id]}]})
    await check('plant-instances/move',move,404) // destination alone grants no source authority
    await setGrants(grants)
    await check('plant-instances/move',{...move,collectionId:other.id},403)
    const concurrent=await Promise.all([check('plant-instances/move',move),check('plant-instances/move',move)])
    assert.deepEqual(concurrent[0],concurrent[1])
    assert.equal(await prisma.plantLocationMove.count({where:{plantInstanceId:plants[0].id,collectionId:collection.id}}),1)
    const moved=await prisma.plantInstance.findUniqueOrThrow({where:{id:plants[0].id,collectionId:collection.id}})
    assert.equal(moved.plantId,plants[0].plantId);assert.equal(moved.currentLocationId,destination.id)
    await check('plant-instances/move',{...move,idempotencyKey:randomUUID()},409)
    const profile=await prisma.inspectionProfile.create({data:{collectionId:collection.id,name:'Test',health:14,pest:28}})
    const assignment={collectionId:collection.id,plantInstanceIds:plants.slice(1).map(p=>p.id),profileId:profile.id,idempotencyKey:randomUUID()}
    assert.equal((await call('care/profiles?collectionId='+collection.id)).data.items[0].id,profile.id)
    await check('care/inspections/assign/preview',{...assignment,plantInstanceIds:[plants[1].id,plants[1].id]},404)
    const staleAssignment=await check('care/inspections/assign/preview',{...assignment,idempotencyKey:randomUUID()})
    await approve(staleAssignment.previewId)
    await prisma.inspectionProfile.update({where:{id:profile.id},data:{health:7,version:{increment:1}}})
    await check('care/inspections/assign/commit',{previewId:staleAssignment.previewId,idempotencyKey:randomUUID()},409)
    assert.equal(await prisma.plantInstance.count({where:{collectionId:collection.id,inspectionProfileId:profile.id}}),0)
    const assignmentPreview=await check('care/inspections/assign/preview',assignment)
    const applyProfile={previewId:assignmentPreview.previewId,idempotencyKey:randomUUID()}
    await check('care/inspections/assign/commit',applyProfile,409)
    await approve(assignmentPreview.previewId)
    assert.equal((await check('care/inspections/assign/commit',applyProfile)).changed,2)
    assert.equal(await prisma.plantInstance.count({where:{collectionId:collection.id,inspectionProfileId:profile.id}}),2)
    const bulk={...move,plants:plants.slice(1).map(p=>({id:p.id,expectedCurrentLocationId:source.id})),idempotencyKey:randomUUID()}
    const preview=await check('plant-instances/move/preview',bulk)
    const commit={previewId:preview.previewId,idempotencyKey:randomUUID()}
    await check('plant-instances/move/commit',commit,409)
    assert.equal((await call(`mutations/previews/${preview.previewId}`)).data.status,'pending')
    await approve(preview.previewId)
    await check('plant-instances/move/commit',commit)
    await check('plant-instances/move/commit',commit)
    assert.equal((await call(`mutations/previews/${preview.previewId}`)).data.status,'committed')
    assert.equal(await prisma.plantLocationMove.count({where:{collectionId:collection.id}}),3)
    const product=await check('products',{collectionId:collection.id,kind:'FERTILIZER',name:'Explicit product',fields:{},idempotencyKey:randomUUID()})
    const createRecipe=async(name:string,amount=2)=>check('recipes',{collectionId:collection.id,kind:'FERTILIZER',name,ingredients:[{productId:product.id,amount,unit:'G'}],referenceWater:{amount:1,unit:'L'},idempotencyKey:randomUUID()})
    const old=await createRecipe('Source recipe'),keep=await createRecipe('Destination recipe'),overrideRecipe=await createRecipe('Unrelated override',1)
    // Production regression: normalization must preserve draft status until explicit activation.
    await prisma.fertilizerRecipe.update({where:{id:keep.id},data:{active:true,draft:true}})
    const publishDefinition=await prisma.plantDefinition.create({data:{collectionId:collection.id,genus:'Fixture',species:'draft'}})
    const publishGuide=await prisma.plantHusbandryGuide.create({data:{collectionId:collection.id,plantDefinitionId:publishDefinition.id,fertilizerRecipeId:keep.id,fertilizationMicronutrientNotes:'Retain this guidance'}})
    const recipeReadPath=`recipes/${keep.id}?collectionId=${collection.id}&kind=FERTILIZER`
    const draftBefore=(await call(recipeReadPath)).data
    await check(`recipes/${keep.id}/update`,{collectionId:collection.id,kind:'FERTILIZER',name:'Normalized dilute draft',expectedUpdatedAt:draftBefore.updatedAt,ingredients:[{productId:product.id,amount:1.23,unit:'ML'}],referenceWater:{amount:1,unit:'US_GAL'},idempotencyKey:randomUUID()})
    const draft=(await call(recipeReadPath)).data
    assert.equal(draft.active,false);assert.equal(draft.draft,true);assert.equal(draft.lifecycleStatus,'DRAFT')
    const draftUsage=(await call(`recipes/${keep.id}/usage?collectionId=${collection.id}`)).data
    const draftSearch=(await call(`recipes?collectionId=${collection.id}&kind=FERTILIZER&limit=100`)).data.items.find((r:{id:string})=>r.id===keep.id)
    for(const projection of [draftUsage,draftSearch])for(const field of ['active','draft','lifecycleStatus'])assert.equal(projection[field],draft[field])
    assert.deepEqual((await call(`recipes/${keep.id}/validate?collectionId=${collection.id}&kind=FERTILIZER`)).data.issues,['recipe_draft'])
    const activationPreview={collectionId:collection.id,mappings:[{sourceId:old.id,destinationId:keep.id}],guidancePolicy:'RETAIN_SOURCE',idempotencyKey:randomUUID()}
    assert.equal((await check('recipes/consolidate/preview',activationPreview,422)).title,'destination_recipe_draft')
    const activation={collectionId:collection.id,expectedUpdatedAt:draft.updatedAt,idempotencyKey:randomUUID()}
    const grantWithoutActivation={...grants};delete grantWithoutActivation['recipes.activate'];await setGrants(grantWithoutActivation)
    await check(`recipes/${keep.id}/activate`,activation,403)
    await setGrants(grants)
    await prisma.integrationClient.update({where:{id:client.id},data:{maxPermissions:JSON.stringify(operations.filter(o=>o.id!=='recipes.activate').map(o=>o.id))}})
    await check(`recipes/${keep.id}/activate`,activation,403)
    await prisma.integrationClient.update({where:{id:client.id},data:{maxPermissions:JSON.stringify(operations.map(o=>o.id))}})
    for(const permission of ['products.read','recipes.read']){const reduced={...grants};delete reduced[permission];await setGrants(reduced);await check(`recipes/${keep.id}/activate`,activation,403)}
    await setGrants(grants)
    await check(`recipes/${keep.id}/activate`,{...activation,collectionId:other.id},403)
    await prisma.collectionMembership.updateMany({where:{collectionId:collection.id,userId:user.id},data:{role:'VIEWER'}})
    await check(`recipes/${keep.id}/activate`,activation,403)
    await prisma.collectionMembership.updateMany({where:{collectionId:collection.id,userId:user.id},data:{role:'GARDENER'}})
    await check(`recipes/${keep.id}/activate`,{...activation,expectedUpdatedAt:new Date(0).toISOString()},409)
    const rowBefore=await prisma.fertilizerRecipe.findUniqueOrThrow({where:{id:keep.id},include:{products:true}})
    const activated=await Promise.all([check(`recipes/${keep.id}/activate`,activation),check(`recipes/${keep.id}/activate`,activation)])
    assert.deepEqual(activated[0],activated[1])
    await check(`recipes/${keep.id}/activate`,{...activation,expectedUpdatedAt:new Date(0).toISOString()},409)
    const rowAfter=await prisma.fertilizerRecipe.findUniqueOrThrow({where:{id:keep.id},include:{products:true}})
    assert.deepEqual({...rowAfter,active:rowBefore.active,draft:rowBefore.draft,updatedAt:rowBefore.updatedAt},rowBefore)
    assert.deepEqual(await prisma.plantHusbandryGuide.findUniqueOrThrow({where:{id:publishGuide.id}}),publishGuide)
    const published=(await call(recipeReadPath)).data
    assert.equal(published.active,true);assert.equal(published.draft,false);assert.equal(published.lifecycleStatus,'ACTIVE')
    assert.equal((await call(`recipes/${keep.id}/validate?collectionId=${collection.id}&kind=FERTILIZER`)).data.structurallyValid,true)
    await check('recipes/consolidate/preview',activationPreview) // original blocked request now works
    const activationSdk=new Client({name:'activation-regression',version:'1'}),activationTransport=new StreamableHTTPClientTransport(new URL(`${base}/mcp`),{requestInit:{headers:{authorization:`Bearer ${token}`}},fetch:async(input,init)=>mcpRequest(new Request(input,init))})
    await activationSdk.connect(activationTransport)
    assert.deepEqual((await activationSdk.callTool({name:'recipes_activate',arguments:{...activation,id:keep.id}})).structuredContent,activated[0])
    await activationSdk.close()
    const incomplete=await prisma.fertilizerRecipe.create({data:{collectionId:collection.id,name:'Incomplete draft',draft:true,active:false}})
    assert.equal((await check(`recipes/${incomplete.id}/activate`,{collectionId:collection.id,expectedUpdatedAt:incomplete.updatedAt.toISOString(),idempotencyKey:randomUUID()},422)).title,'recipe_incomplete')
    assert.equal((await prisma.fertilizerRecipe.findUniqueOrThrow({where:{id:incomplete.id}})).draft,true)
    const stateRecipe=await createRecipe('State fixture')
    for(const lifecycleStatus of ['INACTIVE','ARCHIVED'] as const) {
      const row=await prisma.fertilizerRecipe.update({where:{id:stateRecipe.id},data:{active:false,draft:false,archivedAt:lifecycleStatus==='ARCHIVED'?new Date():null}})
      const read=(await call(`recipes/${row.id}?collectionId=${collection.id}&kind=FERTILIZER`)).data
      const usage=(await call(`recipes/${row.id}/usage?collectionId=${collection.id}`)).data
      assert.equal(read.lifecycleStatus,lifecycleStatus);assert.equal(usage.lifecycleStatus,lifecycleStatus);assert.equal(usage.active,false)
      assert.equal((await check('recipes/consolidate/preview',{...activationPreview,mappings:[{sourceId:old.id,destinationId:row.id}],idempotencyKey:randomUUID()},422)).title,`destination_recipe_${lifecycleStatus.toLowerCase()}`)
      if(lifecycleStatus==='INACTIVE') {
        await check(`recipes/${row.id}/activate`,{collectionId:collection.id,expectedUpdatedAt:row.updatedAt.toISOString(),idempotencyKey:randomUUID()})
        assert.equal((await call(`recipes/${row.id}?collectionId=${collection.id}&kind=FERTILIZER`)).data.lifecycleStatus,'ACTIVE')
      }
      if(lifecycleStatus==='ARCHIVED')assert.equal((await check(`recipes/${row.id}/activate`,{collectionId:collection.id,expectedUpdatedAt:row.updatedAt.toISOString(),idempotencyKey:randomUUID()},422)).title,'recipe_archived')
    }
    // Isolate the remaining original consolidation regression fixtures.
    await prisma.plantHusbandryGuide.delete({where:{id:publishGuide.id}})
    const guide=await prisma.plantHusbandryGuide.create({data:{collectionId:collection.id,plantDefinitionId:definition.id,fertilizerRecipeId:old.id,fertilizationFrequency:'Every 17 days',fertilizationCadenceDays:17,fertilizationMicronutrientNotes:'Preserve plant guidance'}})
    const override=await prisma.plantHusbandryOverride.create({data:{collectionId:collection.id,plantInstanceId:plants[1].id,fertilizerRecipeId:overrideRecipe.id,fertilizationFrequency:'Every 23 days'}})
    await prisma.plantHusbandryOverride.create({data:{collectionId:collection.id,plantInstanceId:plants[2].id,fertilizerRecipeId:old.id}})
    const history=await prisma.plantCareEvent.create({data:{collectionId:collection.id,plantInstanceId:plants[0].id,eventType:'FERTILIZED',performedAt:new Date(),fertilizerRecipeId:old.id,metadata:{historical:'Actual source formulation'}}})
    await prisma.plantDefinitionCareCadence.deleteMany({where:{plantDefinitionId:definition.id,activity:'FERTILIZING'}})
    await prisma.fertilizerRecipe.update({where:{id:old.id},data:{active:false,notes:'Source-specific guidance retained'}})
    const usagePath=`recipes/${old.id}/usage?collectionId=${collection.id}`
    const usage=(await call(usagePath)).data
    assert.equal(usage.active,false);assert.equal(usage.definitionIds.length,1);assert.equal(usage.directPlantIds.length,1);assert.equal(usage.effectivePlantIds.length,2);assert.equal(usage.inheritedPlantIds.length,1);assert.equal(usage.potentialPlantIds.length,3);assert.equal(usage.historicalCount,1)
    await setGrants({...grants,'plants.instances.read':[{type:'resource',ids:[plants[0].id]}]})
    assert.equal((await call(usagePath)).status,404)
    await setGrants(grants)
    await prisma.fertilizerRecipe.update({where:{id:old.id},data:{active:true}})
    await prisma.plantDefinitionCareCadence.create({data:{plantDefinitionId:definition.id,activity:'FERTILIZING',interval:17,unit:'DAY',status:'SCHEDULED'}})
    const sourceVersion=(await prisma.fertilizerRecipe.findUniqueOrThrow({where:{id:old.id}})).updatedAt.toISOString()
    await check(`recipes/${old.id}/archive`,{collectionId:collection.id,expectedUpdatedAt:sourceVersion,idempotencyKey:randomUUID()},409)
    const comparison=await check('recipes/compare',{collectionId:collection.id,sourceId:old.id,destinationId:keep.id})
    assert.equal(comparison.classification,'DIFFERENT') // source-specific guidance differs
    const sdk=new Client({name:'relational-tests',version:'1'}),transport=new StreamableHTTPClientTransport(new URL(`${base}/mcp`),{requestInit:{headers:{authorization:`Bearer ${token}`}},fetch:async(input,init)=>mcpRequest(new Request(input,init))})
    await sdk.connect(transport)
    const sdkUsage=await sdk.callTool({name:'recipes_usage_read',arguments:{id:old.id,collectionId:collection.id}})
    assert.deepEqual(sdkUsage.structuredContent,(await call(usagePath)).data)
    const merge={collectionId:collection.id,mappings:[{sourceId:old.id,destinationId:keep.id}],guidancePolicy:'RETAIN_SOURCE',idempotencyKey:randomUUID()}
    await check('recipes/consolidate/preview',{...merge,mappings:[{sourceId:old.id,destinationId:keep.id},{sourceId:keep.id,destinationId:old.id}]},400)
    for(const permission of ['recipes.archive','care.configuration.recipe.assign','recipes.usage.read','recipes.consolidate.commit']) {
      const reduced={...grants};delete reduced[permission];await setGrants(reduced)
      await check('recipes/consolidate/preview',merge,403)
    }
    await setGrants(grants)
    const pendingCare=await check('care/record/preview',{collectionId:collection.id,plantInstanceIds:[plants[0].id],taskType:'FERTILIZE',fertilizerRecipeId:old.id,performedDate:new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}).format(new Date()),mode:'PROACTIVE',idempotencyKey:randomUUID()})
    assert.equal((await call(usagePath)).data.pending.carePreviewCount,1)
    await check('recipes/consolidate/preview',merge,409)
    await prisma.integrationMutationPreview.update({where:{id:pendingCare.previewId},data:{deniedAt:new Date()}})
    const stale=await check('recipes/consolidate/preview',merge);await approve(stale.previewId)
    const extra=await prisma.plantInstance.create({data:{collectionId:collection.id,plantDefinitionId:definition.id,plantId:'NEW-INHERITOR',instanceType:'ACQUIRED',status:'ACTIVE'}})
    assert.equal((await call(`mutations/previews/${stale.previewId}`)).data.status,'invalidated')
    await check('recipes/consolidate/commit',{previewId:stale.previewId,idempotencyKey:randomUUID()},409)
    assert.equal((await prisma.plantHusbandryGuide.findUniqueOrThrow({where:{id:guide.id}})).fertilizerRecipeId,old.id)
    // A real SQL transaction fault after all internal writes proves rollback, including source archival.
    await assert.rejects(prisma.$transaction(async db=>{await lockRecipeGraph(db,collection.id);await consolidateRecipesService(db,collection.id,merge.mappings);throw new Error('simulated transaction failure')}))
    assert.equal((await prisma.fertilizerRecipe.findUniqueOrThrow({where:{id:old.id}})).archivedAt,null)
    assert.equal((await prisma.plantHusbandryGuide.findUniqueOrThrow({where:{id:guide.id}})).fertilizerRecipeId,old.id)
    const fresh=await check('recipes/consolidate/preview',{...merge,idempotencyKey:randomUUID()})
    await prisma.integrationMutationPreview.update({where:{id:fresh.previewId},data:{deniedAt:new Date()}})
    await check('recipes/consolidate/commit',{previewId:fresh.previewId,idempotencyKey:randomUUID()},409)
    assert.equal((await call(`mutations/previews/${fresh.previewId}`)).data.status,'denied')
    const expired=await check('recipes/consolidate/preview',{...merge,idempotencyKey:randomUUID()})
    await prisma.integrationMutationPreview.update({where:{id:expired.previewId},data:{expiresAt:new Date(0),approvedAt:new Date()}})
    await check('recipes/consolidate/commit',{previewId:expired.previewId,idempotencyKey:randomUUID()},409)
    const final=await check('recipes/consolidate/preview',{...merge,idempotencyKey:randomUUID()});await approve(final.previewId)
    const finalCommit={previewId:final.previewId,idempotencyKey:randomUUID()}
    const merged=await check('recipes/consolidate/commit',finalCommit)
    assert.deepEqual(await check('recipes/consolidate/commit',finalCommit),merged)
    assert.equal((await prisma.plantHusbandryGuide.findUniqueOrThrow({where:{id:guide.id}})).fertilizerRecipeId,keep.id)
    assert.equal((await prisma.plantHusbandryOverride.findUniqueOrThrow({where:{id:override.id}})).fertilizerRecipeId,overrideRecipe.id)
    assert.deepEqual((await prisma.plantCareEvent.findUniqueOrThrow({where:{id:history.id}})).metadata,history.metadata)
    assert.equal((await prisma.plantCareEvent.findUniqueOrThrow({where:{id:history.id}})).fertilizerRecipeId,old.id)
    const archived=await prisma.fertilizerRecipe.findUniqueOrThrow({where:{id:old.id}})
    assert.ok(archived.archivedAt);assert.equal(archived.supersededById,keep.id);assert.equal(archived.notes,'Source-specific guidance retained')
    const currentGuide=await prisma.plantHusbandryGuide.findUniqueOrThrow({where:{id:guide.id}})
    assert.equal(currentGuide.fertilizationCadenceDays,17);assert.equal(currentGuide.fertilizationFrequency,guide.fertilizationFrequency);assert.equal(currentGuide.fertilizationMicronutrientNotes,guide.fertilizationMicronutrientNotes)
    await assert.rejects(prisma.plantHusbandryOverride.create({data:{collectionId:collection.id,plantInstanceId:extra.id,fertilizerRecipeId:old.id}}))
    await check(`recipes/${old.id}/restore`,{collectionId:collection.id,expectedUpdatedAt:archived.updatedAt.toISOString(),idempotencyKey:randomUUID()})
    assert.equal((await prisma.plantHusbandryGuide.findUniqueOrThrow({where:{id:guide.id}})).fertilizerRecipeId,keep.id)
    const assignmentPath=`care/configuration/recipe?collectionId=${collection.id}&plantInstanceId=${plants[1].id}`
    const before=(await call(assignmentPath)).data
    assert.equal(before.source,'override');assert.equal(before.cadence.interval,17)
    await check('care/configuration/recipe/assign',{collectionId:collection.id,plantInstanceId:plants[1].id,mode:'INHERIT',expectedUpdatedAt:before.updatedAt,idempotencyKey:randomUUID()})
    const after=(await call(assignmentPath)).data
    assert.equal(after.source,'definition');assert.equal(after.recipeId,keep.id);assert.deepEqual(before.cadence,after.cadence)
    const independentSources=[]
    for(let i=0;i<3;i++) {
      const r=await createRecipe(`Independent source ${i}`)
      const d=await prisma.plantDefinition.create({data:{collectionId:collection.id,genus:'Fixture',species:`source${i}`}})
      await prisma.plantHusbandryGuide.create({data:{collectionId:collection.id,plantDefinitionId:d.id,fertilizerRecipeId:r.id}})
      independentSources.push({sourceId:r.id,destinationId:i===2?overrideRecipe.id:keep.id})
    }
    const multi=await check('recipes/consolidate/preview',{...merge,mappings:independentSources,idempotencyKey:randomUUID()});await approve(multi.previewId)
    assert.equal((await check('recipes/consolidate/commit',{previewId:multi.previewId,idempotencyKey:randomUUID()})).changed,3)
    assert.equal(await prisma.fertilizerRecipe.count({where:{id:{in:independentSources.map(m=>m.sourceId)},archivedAt:{not:null}}}),3)
    const timings=[]
    for(const size of [100,250]) {
      const count=await prisma.plantInstance.count({where:{collectionId:collection.id}})
      await prisma.plantInstance.createMany({data:Array.from({length:size-count},(_,i)=>({collectionId:collection.id,plantDefinitionId:definition.id,plantId:`PERF-${size}-${i}`,instanceType:'ACQUIRED',status:'ACTIVE'}))})
      const start=performance.now(),large=await call(`recipes/${keep.id}/usage?collectionId=${collection.id}`)
      assert.equal(large.status,200,JSON.stringify(large));assert.equal(large.data.potentialPlantIds.length,size)
      timings.push({size,usageMs:Math.round(performance.now()-start)})
      if(size===100)for(const batchSize of [10,50]) {
        const targets=await prisma.plantInstance.findMany({where:{collectionId:collection.id,currentLocationId:null},select:{id:true},take:batchSize})
        const moveStart=performance.now()
        const p=await check('plant-instances/move/preview',{collectionId:collection.id,plants:targets.map(t=>({...t,expectedCurrentLocationId:null})),destinationLocationId:source.id,idempotencyKey:randomUUID()})
        const previewMs=Math.round(performance.now()-moveStart);await approve(p.previewId)
        const commitStart=performance.now()
        assert.equal((await check('plant-instances/move/commit',{previewId:p.previewId,idempotencyKey:randomUUID()})).changed,batchSize)
        console.log('Synthetic movement timings:',JSON.stringify({size:batchSize,previewMs,commitMs:Math.round(performance.now()-commitStart)}))
      }
    }
    await prisma.plantInstance.create({data:{collectionId:collection.id,plantDefinitionId:definition.id,plantId:'TOO-MANY',instanceType:'ACQUIRED',status:'ACTIVE'}})
    assert.equal((await call(`recipes/${keep.id}/usage?collectionId=${collection.id}`)).status,422)
    console.log('Synthetic relational timings:',JSON.stringify(timings))
    // Compacting response bodies keeps durable keys, preventing delayed duplicate movement.
    await prisma.integrationMutationReceipt.updateMany({where:{authorizationId:auth.id,operation:'plants.instances.move'},data:{createdAt:new Date(0)}})
    await pruneMutationRecords()
    await check('plant-instances/move',move,410)
    assert.equal(await prisma.plantLocationMove.count({where:{collectionId:collection.id}}),63)
    await prisma.integrationAuthorization.update({where:{id:auth.id},data:{revokedAt:new Date()}})
    assert.equal((await call(assignmentPath)).status,401)
    await sdk.close()
    console.log('Relational DB checks passed: scopes, replay, movement history, complete dependencies, inherited assignments, comparison, REST/MCP parity, stale/denied/expired approvals, rollback, archival/restoration, history/cadence/guidance preservation, retention and bounds.')
  } finally {
    await prisma.integrationMutationReceipt.deleteMany({where:{authorizationId:auth.id}})
    await prisma.integrationMutationPreview.deleteMany({where:{authorizationId:auth.id}})
    await prisma.integrationClient.delete({where:{id:client.id}})
    await prisma.user.update({where:{id:user.id},data:{disabledAt:new Date()}})
  }
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>prisma.$disconnect())
