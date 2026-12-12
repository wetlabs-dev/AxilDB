import { recipeAvailability } from './recipe-availability'
import type { Prisma } from '@prisma/client'
import { effectiveFertilizerAssignment } from './fertilizers'
import { resolveCadence } from './care-cadences'

/** Serialize complete dependency graphs, including writers that predate these services.
 * Bounded synchronous operations deliberately reject oversize graphs; never split a merge.
 */
export async function lockRecipeGraph(db:Prisma.TransactionClient,collectionId:string) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${collectionId + ':catalog'}, 0))`
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'care-calendar:' + collectionId}, 0))`
  await db.$executeRaw`LOCK TABLE "FertilizerRecipe", "FertilizerRecipeProduct", "FertilizerProduct", "PlantHusbandryGuide", "PlantHusbandryOverride", "PlantInstance", "PlantDefinitionCareCadence", "PlantInstanceCareCadenceOverride", "PlantCareAdjustment" IN SHARE ROW EXCLUSIVE MODE`
}
export async function recipeGraph(db:Prisma.TransactionClient,collectionId:string,recipeIds:string[]) {
  const recipes=await db.fertilizerRecipe.findMany({where:{id:{in:recipeIds},collectionId},include:{products:{include:{product:true},orderBy:{productId:'asc'}}},orderBy:{id:'asc'}})
  if(recipes.some(r=>r.products.some(p=>p.product.collectionId!==collectionId)))throw new Error('dependency_unavailable')
  if(recipes.length!==new Set(recipeIds).size)throw new Error('recipe_unavailable')
  // Intentionally inspect all references before returning anything: malformed cross-collection edges block the entire operation.
  const guides=await db.plantHusbandryGuide.findMany({where:{fertilizerRecipeId:{in:recipeIds}},include:{plantDefinition:{include:{careCadences:true}}},orderBy:{id:'asc'},take:251})
  const overrides=await db.plantHusbandryOverride.findMany({where:{fertilizerRecipeId:{in:recipeIds}},include:{plantInstance:true},orderBy:{id:'asc'},take:251})
  if(guides.length>250||overrides.length>250)throw new Error('dependency_limit_exceeded')
  if(guides.some(g=>g.collectionId!==collectionId||g.plantDefinition.collectionId!==collectionId)||overrides.some(o=>o.collectionId!==collectionId||o.plantInstance.collectionId!==collectionId))throw new Error('dependency_unavailable')
  const pending=await db.integrationMutationPreview.findMany({where:{operation:'care.record.commit',consumedAt:null,deniedAt:null,expiresAt:{gt:new Date()},OR:recipeIds.map(id=>({parameters:{path:['fertilizerRecipeId'],equals:id}}))},orderBy:{id:'asc'},take:251})
  if(pending.length>250||pending.some(p=>p.collectionId!==collectionId))throw new Error('dependency_unavailable')
  const plants=await db.plantInstance.findMany({where:{OR:[{plantDefinitionId:{in:guides.map(g=>g.plantDefinitionId)}},{id:{in:overrides.map(o=>o.plantInstanceId)}}]},include:{plantDefinition:{include:{husbandryGuide:{include:{fertilizerRecipe:true}},careCadences:true}},husbandryOverride:{include:{fertilizerRecipe:true}},careCadenceOverrides:true},orderBy:{id:'asc'},take:251})
  if(plants.length>250)throw new Error('dependency_limit_exceeded')
  if(plants.some(p=>p.collectionId!==collectionId))throw new Error('dependency_unavailable')
  const history=await db.plantCareEvent.groupBy({by:['fertilizerRecipeId','collectionId'],where:{fertilizerRecipeId:{in:recipeIds}},_count:true,orderBy:{fertilizerRecipeId:'asc'}})
  if(history.some(h=>h.collectionId!==collectionId))throw new Error('dependency_unavailable')
  const adjustments=await db.plantCareAdjustment.findMany({where:{collectionId,plantInstanceId:{in:plants.map(p=>p.id)}},orderBy:{id:'asc'}})
  return {recipes,guides,overrides,plants,history,adjustments,pending}
}
export type RecipeGraph=Awaited<ReturnType<typeof recipeGraph>>
export function assignmentFor(plant:RecipeGraph['plants'][number]) {
  const guide=plant.plantDefinition.husbandryGuide,override=plant.husbandryOverride
  const resolved=effectiveFertilizerAssignment(guide,override)
  const cadence=resolveCadence('FERTILIZING',plant.plantDefinition.careCadences,plant.careCadenceOverrides)
  return {id:plant.id,recipeId:resolved.paused?null:resolved.recipe?.id??null,source:resolved.paused?'disabled' as const:override?.fertilizerRecipeId?'override' as const:guide?.fertilizerRecipeId?'definition' as const:'none' as const,inheritedRecipeId:guide?.fertilizerRecipeId??null,directRecipeId:override?.fertilizerRecipeId??null,cadenceStatus:cadence.status,cadence:cadence.cadence?{interval:cadence.cadence.interval,unit:cadence.cadence.unit}:null,updatedAt:(override?.updatedAt??plant.updatedAt).toISOString()}
}
export function usageFor(graph:RecipeGraph,id:string) {
  const recipe=graph.recipes.find(r=>r.id===id)!
  const effective=graph.plants.map(assignmentFor).filter(p=>p.recipeId===id)
  return {recipeId:id,...recipeAvailability(recipe),archivedAt:recipe.archivedAt?.toISOString()??null,supersededById:recipe.supersededById,definitionIds:graph.guides.filter(g=>g.fertilizerRecipeId===id).map(g=>g.plantDefinitionId),directPlantIds:graph.overrides.filter(o=>o.fertilizerRecipeId===id).map(o=>o.plantInstanceId),effectivePlantIds:effective.map(p=>p.id),inheritedPlantIds:effective.filter(p=>p.source==='definition').map(p=>p.id),potentialPlantIds:graph.plants.filter(p=>p.plantDefinition.husbandryGuide?.fertilizerRecipeId===id||p.husbandryOverride?.fertilizerRecipeId===id).map(p=>p.id),historicalCount:graph.history.filter(h=>h.fertilizerRecipeId===id).reduce((n,h)=>n+h._count,0),pending:{kind:'DERIVED_QUEUE' as const,carePreviewCount:graph.pending.filter(p=>(p.parameters as {fertilizerRecipeId?:string}).fertilizerRecipeId===id).length,scheduledPlantIds:effective.filter(p=>p.cadenceStatus==='SCHEDULED'&&graph.plants.find(x=>x.id===p.id)?.status==='ACTIVE').map(p=>p.id)},guidance:{instructions:recipe.dilutionInstructions,frequencyNotes:recipe.frequencyNotes,seasonalNotes:recipe.seasonalNotes,safetyNotes:recipe.safetyNotes,notes:recipe.notes}}
}
export async function archiveRecipeService(db:Prisma.TransactionClient,collectionId:string,id:string,supersededById?:string) {
  await lockRecipeGraph(db,collectionId)
  const graph=await recipeGraph(db,collectionId,[id])
  if(graph.guides.length||graph.overrides.length||graph.pending.length)throw new Error('recipe_has_dependencies')
  return db.fertilizerRecipe.update({where:{id},data:{active:false,archivedAt:new Date(),supersededById:supersededById??null}})
}
/** Only assignment pointers change. Cadences, quiet-day decisions, and historical events are deliberately untouched. */
export async function consolidateRecipesService(db:Prisma.TransactionClient,collectionId:string,mappings:{sourceId:string;destinationId:string}[]) {
  for(const mapping of mappings) {
    await db.plantHusbandryGuide.updateMany({where:{collectionId,fertilizerRecipeId:mapping.sourceId},data:{fertilizerRecipeId:mapping.destinationId}})
    await db.plantHusbandryOverride.updateMany({where:{collectionId,fertilizerRecipeId:mapping.sourceId},data:{fertilizerRecipeId:mapping.destinationId}})
    await archiveRecipeService(db,collectionId,mapping.sourceId,mapping.destinationId)
  }
}

export class RecipeLifecycleError extends Error {
  constructor(public code: 'recipe_archived' | 'recipe_incomplete') { super(code) }
}
export async function activateRecipeService(db:Prisma.TransactionClient,collectionId:string,id:string) {
  return enableRecipeService(db,collectionId,id,false)
}
export async function restoreRecipeService(db:Prisma.TransactionClient,collectionId:string,id:string) {
  return enableRecipeService(db,collectionId,id,true)
}
async function enableRecipeService(db:Prisma.TransactionClient,collectionId:string,id:string,restore:boolean) {
  await lockRecipeGraph(db,collectionId)
  const row=await db.fertilizerRecipe.findFirstOrThrow({where:{id,collectionId},include:{products:{include:{product:true}}}})
  if(row.archivedAt&&!restore)throw new RecipeLifecycleError('recipe_archived')
  const {scaleIngredients,waterUnits}=await import('./recipe-scaling')
  if(!row.products.length||row.products.some(p=>!p.product.active||p.product.collectionId!==collectionId))throw new RecipeLifecycleError('recipe_incomplete')
  if(!(waterUnits as readonly string[]).includes(row.waterVolumeUnit||''))throw new RecipeLifecycleError('recipe_incomplete')
  const water={amount:Number(row.waterVolume),unit:row.waterVolumeUnit as typeof waterUnits[number]}
  try { scaleIngredients(water,water,row.products.map(p=>({productId:p.productId,amount:Number(p.amount),unit:p.unit||''}))) } catch { throw new RecipeLifecycleError('recipe_incomplete') }
  return db.fertilizerRecipe.update({where:{id},data:{archivedAt:null,active:true,draft:false}})
}
