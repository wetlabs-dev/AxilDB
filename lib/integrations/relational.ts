import {commitRetirement,retirementState} from './retirement'
import {retire} from './botanical-contracts'
import {repairState,commitRepair} from './parentage'
const correction=(op:Operation)=>op.id.startsWith('botany.parentage.')
const promotion=(op:Operation)=>op.id.startsWith('botany.cultivars.')
import {promote,repair,propagate} from './botanical-contracts'
import {promotionState,commitPromotion,propagationState,commitPropagation} from './botanical'
const propagation=(op:Operation)=>op.id.startsWith('botany.propagations.')
import type { Prisma } from '@prisma/client'
import { movePlantsService } from '@/lib/plant-movement-service'
import { evaluatePlantLocationCompatibility, getEffectiveLocationEnvironment, getEffectivePlantEnvironmentRequirements } from '@/lib/location-compatibility'
import { recipeGraph, lockRecipeGraph, usageFor, assignmentFor, consolidateRecipesService, archiveRecipeService, restoreRecipeService, activateRecipeService, RecipeLifecycleError } from '@/lib/recipe-lifecycle-service'
import { compareRecipes } from '@/lib/recipe-comparison'
import { resourceWhere, type IntegrationContext } from './authorization'
import { collectionContext, requestHash, requireCollectionScope } from './mutations'
import { operations, type Operation } from './registry'
import { fail, IntegrationError } from './contracts'
import { publicBaseUrl } from './config'
import { readRecipe, validateRecipe } from './catalog'
import { commitInput } from './workflow-contracts'
import * as s from './relational-contracts'
const operation=(id:string)=>operations.find(o=>o.id===id)!
const profile=(op:Operation)=>op.id.startsWith('care.inspections.assign.')
const movement=(op:Operation)=>op.id.startsWith('plants.instances.move')
export async function relationalAccess(db:Prisma.TransactionClient,context:IntegrationContext,op:Operation,input:Record<string,unknown>) {
  if(op.handler==='previewStatus')return
  if(op.handler==='retireCommit'||op.handler==='promotionCommit'||op.handler==='repairCommit'||op.handler==='propagationCommit'||op.handler==='profileCommit'||op.handler==='moveCommit'||op.handler==='mergeCommit'){await loadRelationalPreview(db,context,op,String(input.previewId));return}
  const collectionId=String(input.collectionId)
  if(op.accessType==='write')await collectionContext(db,context,collectionId,'GARDENER')
  if(movement(op)) {
    const data=s.move.parse(input)
    for(const required of [op,...(op.dependencies??[]).map(operation)]) {
      const scope=await resourceWhere(context,required,db)
      if(await db.plantInstance.count({where:{AND:[scope.instance,{collectionId,id:{in:data.plants.map(p=>p.id)}}]}})!==data.plants.length)return fail(404,'target_unavailable')
      if(!await db.location.findFirst({where:{AND:[scope.location,{id:data.destinationLocationId,collectionId,status:'ACTIVE'}]},select:{id:true}}))return fail(404,'destination_unavailable')
    }
    return
  }
  for(const required of [op,...(op.dependencies??[]).map(operation)]) {
    if(['assignmentRead','assignmentWrite'].includes(op.handler)&&required.supportedScopes.includes('resource')) {
      const scope=await resourceWhere(context,required,db)
      if(!await db.plantInstance.findFirst({where:{AND:[scope.instance,{id:String(input.plantInstanceId),collectionId}]},select:{id:true}}))return fail(404,'target_unavailable')
    } else await requireCollectionScope(db,context,required,collectionId)
  }
}
async function graph(db:Prisma.TransactionClient,context:IntegrationContext,collectionId:string,ids:string[]) {
  try {const result=await recipeGraph(db,collectionId,ids);if(result.pending.some(p=>p.authorizationId!==context.authorizationId))return fail(403,'dependency_unavailable');return result}catch{return fail(422,'dependency_analysis_unavailable')}
}
async function validateDestination(db:Prisma.TransactionClient,collectionId:string,id:string) {
  const row=await readRecipe(db,collectionId,'FERTILIZER',id)
  if(row.lifecycleStatus!=='ACTIVE')return fail(422,`destination_recipe_${row.lifecycleStatus.toLowerCase()}`)
  if(!validateRecipe(row).structurallyValid)return fail(422,'destination_recipe_incomplete')
}
export async function relationalState(db:Prisma.TransactionClient,context:IntegrationContext,op:Operation,input:unknown) {
  const summary:string[]=[],warnings:string[]=[]
  let state:unknown
  if(op.handler==='retirePreview')return retirementState(db,context,retire.parse(input))
  if(promotion(op))return promotionState(db,context,promote.parse(input))
  if(correction(op))return repairState(db,context,repair.parse(input))
  if(propagation(op))return propagationState(db,context,propagate.parse(input))
  if(profile(op)) {
    const data=s.profileAssignment.parse(input)
    await relationalAccess(db,context,op,data)
    const {collectionId,plantInstanceIds,profileId}=data
    const destination=profileId?await db.inspectionProfile.findFirst({where:{id:profileId,collectionId,archived:false}}):null
    if(profileId&&!destination)return fail(404,'profile_unavailable')
    const plants=await db.plantInstance.findMany({where:{collectionId,id:{in:plantInstanceIds},status:'ACTIVE'},orderBy:{id:'asc'},
      select:{id:true,plantId:true,inspectionAssignedAt:true,inspectionProfile:true,
        inspectionWatches:{where:{endedAt:null},orderBy:{id:'asc'},select:{id:true,endsAt:true}},
        careCadenceOverrides:{orderBy:{activity:'asc'}},plantDefinition:{select:{id:true,inspectionProfile:true,careCadences:{orderBy:{activity:'asc'}}}}}})
    if(plants.length!==plantInstanceIds.length)return fail(404,'target_unavailable')
    for(const p of plants)summary.push(p.plantId+' ('+p.id+') · '+(p.inspectionProfile?.name??'Inherited')+' → '+(destination?.name??'Inherited'))
    if(destination)summary.push('Health '+destination.health+' '+destination.healthUnit+' · Pest '+destination.pest+' '+destination.pestUnit)
    for(const p of plants)for(const o of p.careCadenceOverrides.filter(o=>['GENERAL_INSPECTION','PEST_INSPECTION'].includes(o.activity)))summary.push(p.plantId+' · '+o.activity+' · '+o.mode+' · '+data.overridePolicy)
    warnings.push(data.overridePolicy==='CLEAR'?'Remove both individual inspection overrides. Temporary monitoring stays active.':'Individual overrides and temporary monitoring remain in effect. No physical care is recorded.')
    state={plants,destination}
  } else if(movement(op)) {
    const data=s.move.parse(input)
    await relationalAccess(db,context,op,data)
    if(new Set(data.plants.map(p=>p.id)).size!==data.plants.length)return fail(400,'duplicate_target')
    const plants=await db.plantInstance.findMany({where:{collectionId:data.collectionId,id:{in:data.plants.map(p=>p.id)},status:'ACTIVE'},orderBy:{id:'asc'}})
    if(plants.length!==data.plants.length)return fail(404,'target_unavailable')
    const destination=await db.location.findFirstOrThrow({where:{id:data.destinationLocationId,collectionId:data.collectionId,status:'ACTIVE'}})
    const environment=await getEffectiveLocationEnvironment(db,data.collectionId,destination.id),requirements=[]
    for(const plant of plants) {
      if(plant.currentLocationId!==data.plants.find(p=>p.id===plant.id)!.expectedCurrentLocationId)return fail(409,'location_changed')
      if(plant.currentLocationId===destination.id)return fail(409,'already_at_destination')
      const requirement=await getEffectivePlantEnvironmentRequirements(db,data.collectionId,{plantInstanceId:plant.id})
      const result=evaluatePlantLocationCompatibility({plantRequirements:requirement,locationEnvironment:environment})
      requirements.push({id:plant.id,requirement,result})
      if(['CAUTION','POOR_MATCH'].includes(result.overallStatus))warnings.push(`${plant.plantId}: ${result.overallStatus}`)
      summary.push(`${plant.plantId}: ${plant.currentLocationId??'No location'} → ${destination.name} (${destination.id})`)
    }
    state={plants,destination,environment,requirements}
  } else {
    const data=s.merge.parse(input)
    await relationalAccess(db,context,op,data)
    const sources=data.mappings.map(m=>m.sourceId)
    if(new Set(sources).size!==sources.length||data.mappings.some(m=>sources.includes(m.destinationId)))return fail(400,'invalid_or_circular_mapping')
    const dependencies=await graph(db,context,data.collectionId,[...new Set(data.mappings.flatMap(m=>[m.sourceId,m.destinationId]))])
    if(dependencies.pending.length)return fail(409,'pending_care_requires_resolution')
    if(dependencies.plants.length>250)return fail(422,'dependency_limit_exceeded')
    for(const mapping of data.mappings) {
      const source=dependencies.recipes.find(r=>r.id===mapping.sourceId)!,destination=dependencies.recipes.find(r=>r.id===mapping.destinationId)!
      if(source.archivedAt)return fail(409,'source_already_archived')
      await validateDestination(db,data.collectionId,destination.id)
      const comparison=compareRecipes(source,destination)
      const usage=usageFor(dependencies,source.id)
      summary.push(`${source.name} (${source.id}) → ${destination.name} (${destination.id}); ${usage.definitionIds.length} definition defaults, ${usage.directPlantIds.length} direct overrides, ${usage.effectivePlantIds.length} effective plants; archive source. Comparison: ${comparison.classification}.`)
      for(const key of ['instructions','frequencyNotes','seasonalNotes','safetyNotes','notes'] as const)if(usage.guidance[key])warnings.push(`${source.name} — retained source ${key}: ${usage.guidance[key]}`)
      warnings.push(...comparison.differences.map(d=>`${source.name}: ${d}`))
    }
    summary.push(...dependencies.plants.map(p=>`Affected accession: ${p.plantId} (${p.id})`))
    warnings.push('Source guidance remains on the archived source recipe and its supersession link. It is not copied into destination instructions. Existing plant-specific guidance, cadence settings, manual scheduling decisions and historical records remain unchanged.')
    state=dependencies
  }
  return {hash:requestHash({state,grants:context.grants,max:context.maxPermissions,disabled:context.disabledOperations}),summary,warnings}
}
function reviewInput(op:Operation,input:unknown){
 if(op.handler==='retirePreview'||op.handler==='retireCommit')return retire.parse(input)
 if(promotion(op))return promote.parse(input)
 if(correction(op))return repair.parse(input)
 if(propagation(op))return propagate.parse(input)
 if(profile(op))return s.profileAssignment.parse(input)
 if(movement(op))return s.move.parse(input)
 return s.merge.parse(input)
}
export async function loadRelationalPreview(db:Prisma.TransactionClient,context:IntegrationContext,op:Operation,id:string) {
  const preview=await db.integrationMutationPreview.findFirst({where:{id,authorizationId:context.authorizationId,userId:context.user.id,operation:op.id}})
  if(!preview)return fail(404,'preview_not_found')
  const data=reviewInput(op,preview.parameters)
  const previewOp=operation(op.id.replace(/commit$/, 'preview'))
  // Authorization only here; changed state must not prevent a previously committed receipt replay.
  await relationalAccess(db,context,previewOp,data)
  return {preview,data}
}
async function assignment(db:Prisma.TransactionClient,context:IntegrationContext,input:ReturnType<typeof s.assignmentRead.parse>) {
  const plant=await db.plantInstance.findFirst({where:{id:input.plantInstanceId,collectionId:input.collectionId},include:{plantDefinition:{include:{husbandryGuide:{include:{fertilizerRecipe:true}},careCadences:true}},husbandryOverride:{include:{fertilizerRecipe:true}},careCadenceOverrides:true}})
  if(!plant)return fail(404,'resource_not_found')
  for(const recipe of [plant.husbandryOverride?.fertilizerRecipe,plant.plantDefinition.husbandryGuide?.fertilizerRecipe])if(recipe&&recipe.collectionId!==input.collectionId)return fail(404,'dependency_unavailable')
  return assignmentFor(plant)
}
export async function executeRelational(db:Prisma.TransactionClient,context:IntegrationContext,op:Operation,input:Record<string,unknown>):Promise<unknown> {
  if(op.handler==='previewStatus') {
    const row=await db.integrationMutationPreview.findFirst({where:{id:String(input.id),authorizationId:context.authorizationId,userId:context.user.id}})
    if(!row||row.operation.startsWith('media.upload.')||row.operation==='documents.artifacts.queue')return fail(404,'preview_not_found')
    const target=operation(row.operation)
    let invalid=false
    if(target.id==='media.metadata.commit' || target.id==='documents.share.commit'){
      // Recheck access even for terminal previews. Only an open review needs
      // the original snapshot, which may have changed through the commit.
      const open=!row.consumedAt&&!row.deniedAt&&row.expiresAt>new Date()
      let verify:()=>Promise<unknown>
      if(target.id==='media.metadata.commit'){
        const {photoReviewAccess,reviewPhotos}=await import('./photo-review')
        const {collection}=await photoReviewAccess(db,context,row.parameters)
        if(collection.id!==row.collectionId)return fail(404,'preview_not_found')
        verify=()=>reviewPhotos(db,context,row.id)
      }else{
        const {exhibitReviewAccess,checkExhibit}=await import('./exhibit')
        await exhibitReviewAccess(db,context,row.collectionId)
        verify=()=>checkExhibit(db,row.id,context)
      }
      if(open)try{await verify()}catch(error){
        if(!(error instanceof IntegrationError) || error.status!==409)throw error
        invalid=true
      }
    }else if(target.handler==='coordinatedPlan'){
      const {planStatus}=await import('./coordinated-plan')
      invalid=(await planStatus(db,context,row.id,row.collectionId)).status==='invalidated'
    }else if(target.introduced==='v4'){
      const {loadChange}=await import('./configuration')
      await loadChange(db,context,target,row.id,false)
      if(!row.consumedAt&&!row.deniedAt&&row.expiresAt>new Date())try{await loadChange(db,context,target,row.id,true)}catch{invalid=true}
    }else if(target.introduced==='v3') {
      const {data}=await loadRelationalPreview(db,context,target,row.id)
      if(!row.consumedAt&&!row.deniedAt&&row.expiresAt>new Date())try{invalid=(await relationalState(db,context,operation(target.id.replace(/commit$/, 'preview')),data)).hash!==row.stateHash}catch{invalid=true}
    } else {
      const {loadPreview,previewState,matchesRecording}=await import('./workflows')
      const {data}=await loadPreview(db,context,target,row.id)
      if(!row.consumedAt&&!row.deniedAt&&row.expiresAt>new Date())try{invalid=!matchesRecording(row,await previewState(db,context,target,data))}catch{invalid=true}
    }
    return {previewId:row.id,operation:row.operation,status:row.consumedAt?'committed':row.deniedAt?'denied':row.expiresAt<=new Date()?'expired':invalid?'invalidated':row.approvedAt?'approved':'pending',expiresAt:row.expiresAt.toISOString(),approvalUrl:`${publicBaseUrl()}/account/integrations/review/${row.id}`}
  }
  if(op.handler==='recipeUsage')return usageFor(await graph(db,context,String(input.collectionId),[String(input.id)]),String(input.id))
  if(op.handler==='recipeCompare') {
    const data=s.compare.parse(input),recipes=await db.fertilizerRecipe.findMany({where:{collectionId:data.collectionId,id:{in:[data.sourceId,data.destinationId]}},include:{products:{orderBy:{productId:'asc'}}}})
    if(recipes.length!==new Set([data.sourceId,data.destinationId]).size)return fail(404,'recipe_unavailable')
    return compareRecipes(recipes.find(r=>r.id===data.sourceId)!,recipes.find(r=>r.id===data.destinationId)!,data.nearTolerancePercent)
  }
  if(op.handler==='assignmentRead')return assignment(db,context,s.assignmentRead.parse(input))
  if(['assignmentWrite','recipeArchive','recipeRestore','recipeActivate'].includes(op.handler)) {
    const collectionId=String(input.collectionId)
    await lockRecipeGraph(db,collectionId)
    if(op.handler==='assignmentWrite') {
      const data=s.assignmentWrite.parse(input),before=await assignment(db,context,data)
      if(before.updatedAt!==data.expectedUpdatedAt)return fail(409,'version_conflict')
      if(data.mode==='SET'&&!data.recipeId||data.mode==='INHERIT'&&data.recipeId)return fail(400,'assignment_mode_mismatch')
      if(data.recipeId)await validateDestination(db,collectionId,data.recipeId)
      if(data.mode==='INHERIT'&&before.inheritedRecipeId)await validateDestination(db,collectionId,before.inheritedRecipeId)
      if(data.mode==='INHERIT'&&!before.inheritedRecipeId&&before.cadenceStatus==='SCHEDULED')return fail(422,'scheduled_fertilizing_requires_recipe')
      await db.plantHusbandryOverride.upsert({where:{plantInstanceId:data.plantInstanceId},create:{collectionId,plantInstanceId:data.plantInstanceId,fertilizerRecipeId:data.recipeId??null},update:{fertilizerRecipeId:data.recipeId??null}})
      return {status:'completed',ids:[data.plantInstanceId],changed:1}
    }
    const data=s.lifecycle.parse(input),row=await db.fertilizerRecipe.findFirst({where:{id:data.id,collectionId}})
    if(!row)return fail(404,'resource_not_found')
    if(row.updatedAt.toISOString()!==data.expectedUpdatedAt)return fail(409,'version_conflict')
    if(op.handler==='recipeArchive') {
      try{await archiveRecipeService(db,collectionId,data.id)}catch{return fail(409,'recipe_has_dependencies')}
    } else {
      const recipe=await readRecipe(db,collectionId,'FERTILIZER',data.id)
      if(op.handler==='recipeActivate'&&recipe.archivedAt)return fail(422,'recipe_archived')
      if(!validateRecipe(recipe,{ignoreLifecycle:true}).structurallyValid)return fail(422,'recipe_incomplete')
      try {
        if(op.handler==='recipeActivate')await activateRecipeService(db,collectionId,data.id)
        else await restoreRecipeService(db,collectionId,data.id)
      } catch(error) {
        if(error instanceof RecipeLifecycleError)return fail(422,error.code)
        throw error
      }
    }
    return {status:'completed',ids:[data.id],changed:1}
  }
  if(op.handler==='moveSingle') {
    const data=s.singleMove.parse(input)
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'care-calendar:' + data.collectionId}, 0))`
    for(const p of data.plants)await db.$queryRaw`SELECT "id" FROM "PlantInstance" WHERE "id"=${p.id} FOR UPDATE`
    const state=await relationalState(db,context,op,data)
    if(state.warnings.length&&!data.compatibilityAcknowledged)return fail(422,'compatibility_acknowledgment_required')
    const actor=await collectionContext(db,context,data.collectionId,'GARDENER')
    await movePlantsService(db,actor,{...data,collectionSlug:actor.collection.slug,plantInstanceIds:data.plants.map(p=>p.id),note:data.notes})
    return {status:'completed',ids:data.plants.map(p=>p.id),changed:data.plants.length}
  }
  if(op.handler==='retirePreview'||op.handler==='promotionPreview'||op.handler==='repairPreview'||op.handler==='propagationPreview'||op.handler==='profilePreview'||op.handler==='movePreview'||op.handler==='mergePreview') {
    const data=reviewInput(op,input)
    const state=await relationalState(db,context,op,data),expiresAt=new Date(Date.now()+15*60000)
    const purpose=op.handler==='retirePreview'?'RETIREMENT':promotion(op)?'CULTIVAR':correction(op)?'PARENTAGE':propagation(op)?'PROPAGATION':profile(op)?'INSPECTION':movement(op)?'MOVEMENT':'RELATIONAL'
    const preview=await db.integrationMutationPreview.create({data:{authorizationId:context.authorizationId,userId:context.user.id,operation:op.id.replace(/preview$/, 'commit'),collectionId:data.collectionId,parameters:JSON.parse(JSON.stringify(data)),stateHash:state.hash,review:{purpose,summary:state.summary,warnings:state.warnings},expiresAt}})
    return {status:'confirmation_required',previewId:preview.id,approvalUrl:`${publicBaseUrl()}/account/integrations/review/${preview.id}`,expiresAt:expiresAt.toISOString(),purpose,summary:state.summary,warnings:state.warnings}
  }
  const {previewId}=commitInput.parse(input)
  await db.$queryRaw`SELECT "id" FROM "IntegrationMutationPreview" WHERE "id"=${previewId} FOR UPDATE`
  const {preview,data}=await loadRelationalPreview(db,context,op,previewId)
  if(preview.consumedAt||preview.deniedAt||preview.expiresAt<=new Date()||!preview.approvedAt)return fail(409,'preview_not_approved_or_available')
  const actor=await collectionContext(db,context,data.collectionId,'GARDENER')
  if('reason' in data && 'plantInstanceId' in data)return commitRetirement(db,context,data,previewId,preview.stateHash)
  if('cultivarName' in data)return commitPromotion(db,context,data,previewId,preview.stateHash)
  if('linkId' in data)return commitRepair(db,context,data,previewId,preview.stateHash)
  if('childCount' in data)return commitPropagation(db,context,data,previewId,preview.stateHash)
  if('plantInstanceIds' in data) {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'care-calendar:' + data.collectionId}, 0))`
    await db.$executeRaw`SELECT pg_advisory_xact_lock(186104,1)`
    for(const id of [...data.plantInstanceIds].sort())await db.$queryRaw`SELECT id FROM "PlantInstance" WHERE id=${id} AND "collectionId"=${data.collectionId} FOR UPDATE`
  } else if('plants' in data) {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'care-calendar:' + data.collectionId}, 0))`
    for(const id of data.plants.map(p=>p.id).sort())await db.$queryRaw`SELECT "id" FROM "PlantInstance" WHERE "id"=${id} FOR UPDATE`
  } else await lockRecipeGraph(db,data.collectionId)
  const previewOp=operation(op.id.replace(/commit$/, 'preview'))
  const state=await relationalState(db,context,previewOp,data)
  if(state.hash!==preview.stateHash)return fail(409,'preview_stale')
  let ids:string[],changed:number
  if('plantInstanceIds' in data) {
    ids=data.plantInstanceIds
    const before=await db.plantInstance.findMany({where:{collectionId:data.collectionId,id:{in:ids}},select:{id:true,inspectionProfileId:true}})
    const targets=before.filter(p=>p.inspectionProfileId!==data.profileId).map(p=>p.id)
    changed=(await db.plantInstance.updateMany({where:{collectionId:data.collectionId,id:{in:targets},status:'ACTIVE'},
      data:{inspectionProfileId:data.profileId,inspectionAssignedAt:data.profileId?new Date():null}})).count
    if(changed!==targets.length)return fail(409,'preview_stale')
    if(data.overridePolicy==='CLEAR')await db.plantInstanceCareCadenceOverride.deleteMany({where:{plantInstanceId:{in:ids},activity:{in:['GENERAL_INSPECTION','PEST_INSPECTION']}}})
    await db.auditLog.create({data:{collectionId:data.collectionId,userId:context.user.id,action:'ASSIGN',entityType:'INSPECTION',entityId:previewId,metadata:JSON.stringify({before,profileId:data.profileId})}})
  } else if('plants' in data) {
    await movePlantsService(db,actor,{...data,collectionSlug:actor.collection.slug,plantInstanceIds:data.plants.map(p=>p.id),note:data.notes,compatibilityAcknowledged:true})
    ids=data.plants.map(p=>p.id);changed=ids.length
  } else {
    const before=await graph(db,context,data.collectionId,data.mappings.map(m=>m.sourceId))
    changed=before.guides.length+before.overrides.length
    await consolidateRecipesService(db,data.collectionId,data.mappings)
    ids=data.mappings.map(m=>m.sourceId)
  }
  await db.integrationMutationPreview.update({where:{id:previewId},data:{consumedAt:new Date()}})
  return {status:'completed',ids,changed,previewId}
}
