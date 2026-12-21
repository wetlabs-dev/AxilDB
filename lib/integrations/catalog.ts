import { recipeAvailability } from '@/lib/recipe-availability'
import type { Prisma } from '@prisma/client'
import { fertilizerNutrientFields, createFertilizerProductService, updateFertilizerProductService, createFertilizerRecipeService, updateFertilizerRecipeService, saveTreatmentProductService, saveTreatmentDefinitionService } from '@/lib/catalog-service'
import { scaleIngredients, waterMl } from '@/lib/recipe-scaling'
import { collectionRoleAtLeast } from '../roles'
import { treatmentApplicationMethods, treatmentSlug } from '@/lib/treatments'
import { operations, type Operation } from './registry'
import { fail } from './contracts'
import type { IntegrationContext } from './authorization'
import { collectionContext, requireCollectionScope } from './mutations'
import * as schemas from './workflow-contracts'

const opFor = (id: string) => operations.find(op => op.id === id)!
export async function productAccess(db: Prisma.TransactionClient, context: IntegrationContext, collectionId: string) {
  await requireCollectionScope(db,context,opFor('products.read'),collectionId)
}
export async function readRecipe(db: Prisma.TransactionClient, collectionId: string, kind: 'FERTILIZER'|'TREATMENT', id: string) {
  if (kind === 'FERTILIZER') {
    const row = await db.fertilizerRecipe.findFirst({ where: { id,collectionId }, include: { products: { include: { product:true }, orderBy:{ sortOrder:'asc' } } } })
    if (!row || row.products.some(p=>p.product.collectionId!==collectionId)) return fail(404,'resource_not_found')
    const reference = schemas.water.safeParse({ amount: Number(row.waterVolume), unit: row.waterVolumeUnit?.toUpperCase() })
    return { id:row.id,collectionId,kind,name:row.name,description:row.description,...recipeAvailability(row),archivedAt:row.archivedAt?.toISOString()??null,supersededById:row.supersededById,updatedAt:row.updatedAt.toISOString(),referenceWater:reference.success?reference.data:null, ingredients:row.products.map(p=>({productId:p.productId,name:p.product.name,amount:p.amount&&Number.isFinite(Number(p.amount))?Number(p.amount):null,unit:p.unit,active:p.product.active})),instructions:row.dilutionInstructions,safetyNotes:row.safetyNotes,labelVerified:false as const }
  }
  const row = await db.treatmentDefinition.findFirst({ where: { id,collectionId }, include: { products: { include:{product:true},orderBy:{sortOrder:'asc'} } } })
  if (!row || row.products.some(p=>p.collectionId!==collectionId || p.product.collectionId!==collectionId)) return fail(404,'resource_not_found')
  return {id:row.id,collectionId,kind,name:row.name,description:row.description,...recipeAvailability(row),archivedAt:row.archivedAt?.toISOString()??null,supersededById:null,updatedAt:row.updatedAt.toISOString(),referenceWater:row.defaultWaterVolumeMl&&row.defaultWaterVolumeMl>0?{amount:row.defaultWaterVolumeMl,unit:'ML' as const}:null,ingredients:row.products.map(p=>({productId:p.treatmentProductId,name:p.product.name,amount:p.amount,unit:p.unit,active:p.product.active,role:p.role,notes:p.notes})),category:row.category,sourceUrls:Array.isArray(row.sourceUrlsJson)?row.sourceUrlsJson.filter((v):v is string=>typeof v==='string'):[],instructions:row.instructions,safetyNotes:row.safetyNotes,labelVerified:false as const}
}
export function validateRecipe(recipe: Awaited<ReturnType<typeof readRecipe>>, options: { ignoreLifecycle?: boolean } = {}) {
  const issues: string[] = []
  if (!options.ignoreLifecycle && recipe.lifecycleStatus !== 'ACTIVE') issues.push(`recipe_${recipe.lifecycleStatus.toLowerCase()}`)
  if (!recipe.referenceWater) issues.push('reference_water_missing_or_ambiguous')
  if (!recipe.ingredients.length) issues.push('ingredients_missing')
  for (const item of recipe.ingredients) {
    if (!item.active) issues.push(`inactive_product:${item.productId}`)
    if (!schemas.ingredient.safeParse({productId:item.productId,amount:item.amount,unit:item.unit}).success) issues.push(`ingredient_quantity_missing_or_ambiguous:${item.productId}`)
  }
  return {structurallyValid:!issues.length,labelVerified:false as const,issues,warnings:['Structural validation does not verify label directions, compatibility, or application safety.']}
}
function productForm(fields:Record<string,unknown>,previous:Record<string,unknown>={}){
  const {manufacturerRate,...rest}=fields
  const fd=form({...previous,...rest})
  for(const [key,value] of Object.entries(rest))if(value===null)fd.set(key,'')
  if(manufacturerRate!==undefined){
    const rate=manufacturerRate as {amount:string;unit:string;waterVolume:string;waterUnit:string}|null
    fd.set('manufacturerFeedAmount',rate?.amount??'')
    fd.set('manufacturerFeedUnit',rate?.unit??'')
    fd.set('manufacturerFeedWaterVolume',rate?.waterVolume??'')
    fd.set('manufacturerFeedWaterUnit',rate?.waterUnit??'')
  }
  return fd
}
function form(fields: Record<string, unknown>) { const fd = new FormData(); for (const [key,value] of Object.entries(fields)) if (value != null) fd.set(key,value instanceof Date ? (['purchaseDate','expirationDate'].includes(key)?value.toISOString().slice(0,10):value.toISOString()) : String(value)); return fd }
export async function executeCatalog(db: Prisma.TransactionClient, context: IntegrationContext, op: Operation, input: unknown) {
  const base = input as {collectionId:string;kind:'FERTILIZER'|'TREATMENT';id:string;q?:string;offset:number;limit:number}
  await requireCollectionScope(db,context,op,base.collectionId)
  if (['recipe','recipes','recipeCreate','recipeUpdate','recipeValidate','recipeScale'].includes(op.handler)) await productAccess(db,context,base.collectionId)
  if (op.handler === 'productUpdate') {
    const data=schemas.productUpdate.parse(input),actor=await collectionContext(db,context,data.collectionId,'GARDENER')
    await productAccess(db,context,data.collectionId)
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${data.collectionId + ':catalog'}, 0))`
    const row=data.kind==='FERTILIZER'?await db.fertilizerProduct.findFirst({where:{id:data.id,collectionId:data.collectionId}}):await db.treatmentProduct.findFirst({where:{id:data.id,collectionId:data.collectionId}})
    if(!row)return fail(404,'resource_not_found')
    if(row.updatedAt.toISOString()!==data.expectedUpdatedAt)return fail(409,'version_conflict')
    const name=data.name??row.name
    const duplicate=data.kind==='FERTILIZER'?await db.fertilizerProduct.findFirst({where:{collectionId:data.collectionId,id:{not:data.id},name:{equals:name,mode:'insensitive'}}}):await db.treatmentProduct.findFirst({where:{collectionId:data.collectionId,id:{not:data.id},name:{equals:name,mode:'insensitive'}}})
    if(duplicate)return fail(409,'duplicate_candidate')
    const fd=productForm(data.fields,{...row,name,id:row.id,fertilizerProductId:row.id,dataConfidence:'USER_ENTERED'})
    if(data.kind==='FERTILIZER') {
      await updateFertilizerProductService(db,actor,fd,new Set([...Object.keys(data.fields),'dataConfidence',...(data.name?['name']:[]),
        ...('manufacturerRate' in data.fields?['manufacturerFeedAmount','manufacturerFeedUnit','manufacturerFeedWaterVolume','manufacturerFeedWaterUnit']:[])]))
      await db.fertilizerProduct.update({where:{id:row.id},data:{dataReviewedAt:null,dataReviewedByUserId:null}})
    } else await saveTreatmentProductService(db,actor,fd,new Set([...Object.keys(data.fields??{}),...(data.name?['name']:[])]))
    return {status:'completed',id:row.id,collectionId:data.collectionId,kind:data.kind}
  }
  if (op.handler === 'productCreate') {
    const data = schemas.productCreate.parse(input), actor = await collectionContext(db,context,data.collectionId,'GARDENER')
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${data.collectionId + ':catalog'}, 0))`
    const duplicate = data.kind==='FERTILIZER' ? await db.fertilizerProduct.findFirst({where:{collectionId:data.collectionId,name:{equals:data.name,mode:'insensitive'}}}) : await db.treatmentProduct.findFirst({where:{collectionId:data.collectionId,name:{equals:data.name,mode:'insensitive'}}})
    if (duplicate) return fail(409,'duplicate_candidate')
    const fd = productForm(data.fields,{name:data.name,dataConfidence:'USER_ENTERED'})
    const row = data.kind==='FERTILIZER' ? await createFertilizerProductService(db,actor,fd) : await saveTreatmentProductService(db,actor,fd)
    return {status:'completed',id:row.id,collectionId:data.collectionId,kind:data.kind}
  }
  if (op.handler === 'recipeCreate' || op.handler === 'recipeUpdate') {
    const update=op.handler==='recipeUpdate'?schemas.recipeUpdate.parse(input):null
    const data=update??schemas.recipeCreate.parse(input),actor=await collectionContext(db,context,data.collectionId,'GARDENER')
    if(new Set(data.ingredients.map(p=>p.productId)).size!==data.ingredients.length)return fail(400,'duplicate_ingredient')
    if(data.kind==='FERTILIZER'&&data.ingredients.some(item=>'productRole' in item))return fail(400,'invalid_product_role')
    if(data.kind==='FERTILIZER'&&data.sourceUrls?.length)return fail(422,'recipe_source_urls_unsupported_use_product_provenance')
    const method=data.applicationMethod||(data.kind==='FERTILIZER'?'ROOT_DRENCH':'OTHER')
    if (!(data.kind==='FERTILIZER'?['ROOT_DRENCH','FOLIAR','TOP_DRESS','SLOW_RELEASE','RESERVOIR','OTHER']:treatmentApplicationMethods as readonly string[]).includes(method))return fail(400,'invalid_application_method')
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${data.collectionId + ':catalog'}, 0))`
    const existing=update?(data.kind==='FERTILIZER'?await db.fertilizerRecipe.findFirst({where:{id:update.id,collectionId:data.collectionId}}):await db.treatmentDefinition.findFirst({where:{id:update.id,collectionId:data.collectionId},include:{products:{take:51,include:{product:{select:{collectionId:true}}}}}})):null
    if(update&&(!existing||existing.updatedAt.toISOString()!==update.expectedUpdatedAt))return fail(409,'version_conflict')
    if(existing&&data.kind==='FERTILIZER'){
      if(existing.archivedAt)return fail(409,'recipe_archived')
      if(await db.fertilizerRecipeProduct.findFirst({where:{recipeId:existing.id,product:{collectionId:{not:data.collectionId}}},select:{id:true}}))
        return fail(404,'ingredient_unavailable')
    }
    const ids=data.ingredients.map(p=>p.productId)
    const count=data.kind==='FERTILIZER'?await db.fertilizerProduct.count({where:{id:{in:ids},collectionId:data.collectionId,active:true}}):await db.treatmentProduct.count({where:{id:{in:ids},collectionId:data.collectionId,active:true,archivedAt:null}})
    if(count!==ids.length)return fail(404,'ingredient_unavailable')
    const duplicate=data.kind==='FERTILIZER'?await db.fertilizerRecipe.findFirst({where:{collectionId:data.collectionId,name:{equals:data.name,mode:'insensitive'}}}):await db.treatmentDefinition.findFirst({where:{collectionId:data.collectionId,slug:treatmentSlug(data.name)}})
    if(duplicate&&duplicate.id!==update?.id)return fail(409,'duplicate_candidate')
    const treatment=existing && 'sourceUrlsJson' in existing ? existing : null
    // The unreviewed replacement endpoint cannot alter safety restrictions or
    // product roles. Clients may still echo existing values without changing them.
    if(treatment) {
      if(!treatment.active || treatment.archivedAt)return fail(409,'treatment_inactive')
      if(treatment.products.length>50 || treatment.products.some(p=>p.collectionId!==data.collectionId || p.product.collectionId!==data.collectionId))return fail(409,'review_treatment_references')
      if((['minimumIntervalDays','maximumApplications','safetyNotes'] as const)
        .some(key=>Object.hasOwn(data,key) && data[key]!==treatment[key]))
        return fail(409,'treatment_safety_review_required')
      if(await db.treatmentPlanStep.count({where:{treatmentDefinitionId:treatment.id,plan:{status:{in:['ACTIVE','PAUSED']}}}}))
        return fail(409,'treatment_safety_review_required')
    }
    const clear=treatment && data.sourceUrls?.length===0
    if(update?.confirmClearSources && !clear)return fail(400,'invalid_source_confirmation')
    if(clear && Array.isArray(treatment.sourceUrlsJson) && treatment.sourceUrlsJson.length){
      if(!update?.confirmClearSources)return fail(409,'confirm_source_removal')
      if(!collectionRoleAtLeast(actor.membership?.role,'MANAGER'))return fail(403,'manager_required')
    }
    const fd=form({...existing,...(update?{id:update.id,fertilizerRecipeId:update.id}:{}),name:data.name,description:data.description,category:data.category,applicationMethod:method,instructions:data.instructions,dilutionInstructions:data.instructions,safetyNotes:data.safetyNotes,waterVolume:data.referenceWater.amount,waterVolumeUnit:data.referenceWater.unit,defaultWaterVolumeMl:waterMl(data.referenceWater).toString(),minimumIntervalDays:data.minimumIntervalDays,maximumApplications:data.maximumApplications})
    if(existing) {
      // Formulation edits must not erase existing label directions or interval limits by omission.
      for(const key of ['description','instructions','safetyNotes','minimumIntervalDays','maximumApplications','applicationMethod','category'] as const) {
        if(!Object.hasOwn(input as object,key) && key in existing) {
          const value=(existing as Record<string,unknown>)[key]
          if(value!=null)fd.set(key,String(value))
        }
      }
      if(!Object.hasOwn(input as object,'instructions') && 'dilutionInstructions' in existing && existing.dilutionInstructions)fd.set('dilutionInstructions',existing.dilutionInstructions)
    }
    for(const url of data.sourceUrls??[])fd.append('sourceUrls',url)
    for(const item of data.ingredients) {
      fd.append('recipeProductId',item.productId);fd.append('recipeProductAmount',String(item.amount));fd.append('recipeProductUnit',item.unit);fd.append('recipeProductNotes',item.notes||'')
      fd.append('productIds',item.productId);fd.set(`productAmount:${item.productId}`,String(item.amount));fd.set(`productUnit:${item.productId}`,item.unit);const prior=treatment?.products.find(p=>p.treatmentProductId===item.productId)
      if(item.notes!==undefined)fd.set(`productNotes:${item.productId}`,item.notes??'')
      if(item.productRole!==undefined && item.productRole!==(prior?.role??null))
        return fail(409,'treatment_safety_review_required')
    }
    const row=data.kind==='FERTILIZER'?(update?await updateFertilizerRecipeService(db,actor,fd,{
      fields:new Set(['name','waterVolume','waterVolumeUnit',
        ...['description','applicationMethod','safetyNotes'].filter(key=>Object.hasOwn(data,key)),
        ...(data.instructions!==undefined?['dilutionInstructions']:[])]),
      ingredients:data.ingredients,
    }):await createFertilizerRecipeService(db,actor,fd)):await saveTreatmentDefinitionService(db,actor,fd,update??undefined)
    return {status:'completed',id:row.id,collectionId:data.collectionId,kind:data.kind}
  }
  if (['recipe','recipeScale','recipeValidate'].includes(op.handler)) {
    const row=await readRecipe(db,base.collectionId,base.kind,base.id)
    if(op.handler==='recipe')return row
    const validation=validateRecipe(row)
    if(op.handler==='recipeValidate')return validation
    if(!validation.structurallyValid||!row.referenceWater)return fail(422,'recipe_not_scalable')
    const data=schemas.recipeScale.parse(input)
    let ingredients
    try { ingredients=scaleIngredients(row.referenceWater,data.targetWater,row.ingredients.map(p=>({productId:p.productId,amount:p.amount!,unit:p.unit!}))) } catch { return fail(422,'recipe_scale_out_of_range') }
    return {recipeId:row.id,targetWater:data.targetWater,ingredients,labelVerified:false,warnings:validation.warnings}
  }
  const where={collectionId:base.collectionId,...(op.handler==='product'?{id:base.id}:{}),...(base.q?{name:{contains:base.q,mode:'insensitive' as const}}:{})}
  const paging: {skip?:number;take:number}=op.handler==='product'?{take:1}:{skip:base.offset,take:base.limit+1}
  let items
  if(op.handler==='recipes') {
    const rows=base.kind==='FERTILIZER'?await db.fertilizerRecipe.findMany({where,select:{id:true},orderBy:{id:'asc'},...paging}):await db.treatmentDefinition.findMany({where,select:{id:true},orderBy:{id:'asc'},...paging})
    items=[];for(const row of rows)items.push(await readRecipe(db,base.collectionId,base.kind,row.id))
  } else if(base.kind==='FERTILIZER') {
    const rows=await db.fertilizerProduct.findMany({where,orderBy:{id:'asc'},...paging})
    items=rows.map(r=>({id:r.id,collectionId:r.collectionId,kind:base.kind,name:r.name,manufacturer:r.brand,active:r.active,updatedAt:r.updatedAt.toISOString(),fields:{productType:r.productType,...Object.fromEntries(fertilizerNutrientFields.map(k=>[k,r[k]?.toFixed()??null])),
      manufacturerFeedAmount:r.manufacturerFeedAmount,manufacturerFeedUnit:r.manufacturerFeedUnit,
      manufacturerFeedWaterVolume:r.manufacturerFeedWaterVolume,manufacturerFeedWaterUnit:r.manufacturerFeedWaterUnit,
      manufacturerFeedNotes:r.manufacturerFeedNotes,guaranteedAnalysisNotes:r.guaranteedAnalysisNotes,concentrationNotes:r.concentrationNotes,defaultDilution:r.defaultDilution,sourceUrl:r.sourceUrl,sourceName:r.sourceName,dataConfidence:r.dataConfidence,notes:r.notes}}))
  } else {
    const rows=await db.treatmentProduct.findMany({where,orderBy:{id:'asc'},...paging})
    items=rows.map(r=>({id:r.id,collectionId:r.collectionId,kind:base.kind,name:r.name,manufacturer:r.manufacturer,active:r.active,updatedAt:r.updatedAt.toISOString(),fields:{productType:r.productType,form:r.form,petSafety:r.petSafety,activeIngredient:r.activeIngredient,concentration:r.concentration,registrationNumber:r.registrationNumber,labelUrl:r.labelUrl,safetyDataSheetUrl:r.safetyDataSheetUrl,websiteUrl:r.websiteUrl,labelNotes:r.labelNotes,notes:r.notes}}))
  }
  if(op.handler==='product')return items[0]??fail(404,'resource_not_found')
  return {items:items.slice(0,base.limit),offset:base.offset,limit:base.limit,hasMore:items.length>base.limit}
}
