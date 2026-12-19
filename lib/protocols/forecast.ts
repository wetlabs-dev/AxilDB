import { compareSetting } from './care-conflict'
import { parameters,validateDefinition } from './definition'
import { regimenReview } from './regimen'
import { authorize,validateReferences,type Actor,type DB } from './store'

// No enrollment preview, receipt, worker job or domain event is created here.
export async function forecast(db:DB,actor:Actor,protocolId:string,accession:string,raw:unknown,supplied:unknown,now:Date){
  await authorize(db,actor,'MANAGER')
  const {collectionId}=actor
  const protocol=await db.protocol.findFirstOrThrow({where:{collectionId,id:protocolId,archivedAt:null},select:{kind:true}})
  const def=validateDefinition(raw)
  if(def.kind!==protocol.kind) throw Error('Review the protocol type.')
  const values=parameters(def,supplied)
  const references=await validateReferences(db,collectionId,def,values)
  const plant=accession?await db.plantInstance.findFirstOrThrow({
    where:{collectionId,plantId:accession,status:'ACTIVE',plantDefinition:{collectionId}},
    select:{id:true,plantId:true,plantDefinitionId:true,protocolEnrollments:{
      where:{collectionId,protocolId,endedAt:null},select:{id:true},take:1}}}):null
  const warnings:string[]=[]
  const resolved:string[]=[]
  if(plant?.protocolEnrollments.length) warnings.push('This accession is already enrolled in this protocol.')
  const existing=plant?await db.protocolContribution.findMany({
    where:{collectionId,endsAt:null,visit:{enrollment:{plantInstanceId:plant.id}}},
    select:{dimension:true,value:true},take:101}):[]
  if(existing.length>100) throw Error('Review concurrent enrollments first.')
  for(const stage of def.stages){
    for(const setting of stage.care){
      if(compareSetting(setting,values,references,existing).conflict)
        warnings.push(stage.title+' · conflicting '+setting.dimension.toLowerCase().replaceAll('_',' '))
    }
  }
  for(const p of def.parameters){
    const ref=references[p.key] as {name?:string;id:string;versionNumber?:number}|undefined
    if(!ref) continue
    if(p.type==='SUBSTRATE'){
      const version=await db.substrateRecipeVersion.findFirstOrThrow({where:{collectionId,id:ref.id,recipe:{collectionId}},
        select:{recipe:{select:{name:true}}}})
      resolved.push(p.label+' · '+version.recipe.name+' v'+ref.versionNumber)
    }else if(ref.name) resolved.push(p.label+' · '+ref.name)
  }
  if(def.stages.some(s=>s.actions.some(a=>a.kind==='REPOT'&&a.recommendedSubstrate))){
    const options=plant?await db.plantDefinitionSubstrateRecommendation.findMany({
      where:{collectionId,plantDefinitionId:plant.plantDefinitionId,suitability:'RECOMMENDED',
        recipeVersion:{collectionId,status:'ACTIVE',activeForRecipe:{collectionId,archivedAt:null},recipe:{collectionId}}},
      orderBy:{rank:'asc'},take:2,select:{rank:true,recipeVersion:{select:{versionNumber:true,recipe:{select:{name:true}}}}}}):[]
    if(!plant) warnings.push('Select an accession to check the recommended substrate.')
    else if(!options.length||options[0].rank===options[1]?.rank) warnings.push('Review the primary substrate recommendation before repotting.')
    else resolved.push('Recommended substrate · '+options[0].recipeVersion.recipe.name+' v'+options[0].recipeVersion.versionNumber)
  }
  const regimen=await regimenReview(db,collectionId,def,values,plant?[plant.id]:[],now)
  if(regimen){
    resolved.push(regimen.recipe.name+' · '+regimen.count+' projected applications')
    resolved.push('Application method · '+regimen.recipe.defaults.applicationMethod?.toLowerCase().replaceAll('_',' '))
    if(regimen.recipe.instructions) resolved.push(regimen.recipe.instructions)
    if(!plant) warnings.push('Select an accession to check treatment history and plant-specific warnings.')
    for(const review of regimen.reviews) warnings.push(...review.warnings.map(w=>w.message))
  }
  return {minimumDays:regimen?.recipe.safety.minimumIntervalDays,subject:plant?.plantId??'Hypothetical accession',resolved,warnings}
}
