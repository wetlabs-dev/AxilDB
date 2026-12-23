import { compatible, resolveModel } from '@/lib/task-models'
import { Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { estimateAiCostDollars } from './ai-pricing'
import { activateRecipeService, lockRecipeGraph } from './recipe-lifecycle-service'
import { ingredientUnits, waterUnits } from './recipe-scaling'
import { recipeAvailability } from './recipe-availability'

type Tx = Prisma.TransactionClient
const active = ['QUEUED','RUNNING','DEFERRED','WAITING_FOR_HUMAN']
const fertilizer = 'FERTILIZING'
export const followUp = 'Fertilizer recipe approved'
export const fertilizerInstructions = `Prefer assigning a compatible active existingFertilizerRecipes entry by fertilizerRecipeId. Compare nutrition, application, plant sensitivity, substrate and strength. Explain the closest match. Only propose a new recipe for a material care gap and reuse active existingFertilizerProducts first. Only if those cannot meet the need give exact branded new products with genuine manufacturer label URLs and explain each gap. Never guess products, URLs, concentrations, mixing compatibility or amounts. Return null if evidence is insufficient. Never include a schedule or purchase instructions. suggestedValue is either {"fertilizerRecipeId":"existing ID"} or {"gap":"why the closest recipes do not fit","newRecipe":{"name":"unique name","description":"purpose","applicationMethod":"ROOT_DRENCH|FOLIAR|TOP_DRESS|OTHER","waterVolume":1,"waterVolumeUnit":"ML|L|US_GAL|IMP_GAL","dilutionInstructions":"label-based directions","safetyNotes":"precautions","products":[{"amount":1,"unit":"ML|L|MG|G|TSP|TBSP|US_FL_OZ|OZ_MASS|DROPS","productId":"existing ID"}]}}. For a missing ingredient replace productId with newProduct: {"brand":"manufacturer","name":"exact formulation","sourceUrl":"https://…","gap":"specific unmet need"}. Use only one product source per ingredient.`

const text = z.string().trim().min(1).max(2000)
const name = text.max(160)
const amount = z.union([z.number(),z.string().regex(/^\d+(\.\d+)?$/)]).transform(Number).pipe(z.number().positive().max(1000000))
const product = z.object({brand:name,name,sourceUrl:text.url().regex(/^https:\/\//i),gap:text})
const ingredient = z.object({amount,unit:z.enum(ingredientUnits),notes:text.nullish(),
  productId:name.nullish(),newProduct:product.nullish()}).refine(p=>!!p.productId !== !!p.newProduct)
const plan = z.object({fertilizerRecipeId:name.nullish(),recipeId:name.nullish(),gap:text.nullish(),
  newRecipe:z.object({
    name,description:text.nullish(),applicationMethod:z.enum(['ROOT_DRENCH','FOLIAR','TOP_DRESS','OTHER']),
    waterVolume:amount,waterVolumeUnit:z.enum(waterUnits),dilutionInstructions:text,safetyNotes:text.nullish(),
    strengthLabel:text.nullish(),seasonalNotes:text.nullish(),declaredNpk:text.nullish(),
    products:z.array(ingredient).min(1).max(12)
  }).nullish()
}).refine(v=>[v.fertilizerRecipeId,v.recipeId,v.newRecipe].filter(Boolean).length===1 && (!v.newRecipe||!!v.gap))
export function fertilizerPlan(value:unknown) {
  const parsed=plan.safeParse(value)
  return parsed.success ? parsed.data : null
}

const enabled={status:'ACTIVE',aiFeaturesEnabled:true,aiCuratorEnabled:true} as const
export async function queueFertilizerWork(tx:Tx,definitionId:string,collectionId:string,proposalId?:string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(186104, 1)`
  const settings=await tx.aiCuratorSettings.findUnique({where:{id:'global'}})
  if(!settings?.enabled || !settings.deferredCurator || !compatible('service').includes(settings.model)) return false
  const scope={plantDefinitionId:definitionId,collectionId}
  const d=await tx.plantDefinition.findFirst({where:{id:definitionId,collectionId,collection:enabled,
    careCadences:{none:{activity:fertilizer}}},select:{husbandryGuide:{select:{fertilizerRecipe:true}}}})
  if(!d) return false
  const recipe=d.husbandryGuide?.fertilizerRecipe
  const assigned=!!recipe && recipe.collectionId===collectionId && recipeAvailability(recipe).active
  if(proposalId && !await tx.careCadenceProposal.findFirst({where:{id:proposalId,plantDefinitionId:definitionId,
    status:'PENDING',activity:fertilizer,applicability:{in:assigned?['BLOCKED_BY_DEPENDENCY']:['BLOCKED_BY_DEPENDENCY','RECOMMENDED']}}}))return false
  if(!assigned&&!proposalId)return false
  const targetField=assigned?'careCadences':'fertilizer'
  const key='dependency:'+targetField+':'+(proposalId||recipe!.id)
  if(await tx.aiCuratorJob.findFirst({where:{...scope,targetField,OR:[
    {status:{in:active}},{dataHash:key,status:{notIn:['COMPLETED','EXPIRED']}}
  ]}}))return false
  if(!assigned && await tx.aiCuratorSuggestion.findFirst({where:{...scope,targetField,OR:[
    {status:'PENDING',OR:[{expiresAt:null},{expiresAt:{gt:new Date()}}]},
    {status:'REJECTED',reviewedAt:{gte:new Date(Date.now()-settings.rejectedSuggestionCooldownDays*86400000)}}
  ]}}))return false
  if(assigned && await tx.careCadenceProposal.findFirst({where:{plantDefinitionId:definitionId,activity:fertilizer,
    status:'PENDING',applicability:{in:['RECOMMENDED','NOT_APPLICABLE']}}}))return false
  const result=await tx.aiCuratorJob.createMany({skipDuplicates:true,data:[{
    ...scope,targetField,phase:'ENRICHMENT',jobType:assigned?'CADENCE_RESEARCH':'ENRICH_FERTILIZER',
    priority:1000,targetEntityType:'PLANT_DEFINITION',targetEntityId:definitionId,dataHash:key,
    reason:assigned?followUp:'Fertilizing cadence requires a compatible recipe.',
    estimatedCostDollars:estimateAiCostDollars(1800,800,resolveModel(settings, assigned ? 'cadence' : 'fertilizer')).toFixed(6),
    maxAttempts:settings.maxAttempts,model:resolveModel(settings, assigned ? 'cadence' : 'fertilizer'),promptVersion:settings.promptVersion
  }]})
  return result.count===1
}

// Cover historical blocks and results written outside the research worker.
export async function reconcileFertilizers(db:PrismaClient) {
  const rows=await db.careCadenceProposal.findMany({where:{
    activity:fertilizer,status:'PENDING',applicability:{in:['BLOCKED_BY_DEPENDENCY','RECOMMENDED']},
    AND:[
      {OR:[{jobId:null},{job:{status:'COMPLETED'}}]},
      {OR:[{applicability:'BLOCKED_BY_DEPENDENCY'},
        {plantDefinition:{NOT:{husbandryGuide:{fertilizerRecipe:{active:true,draft:false,archivedAt:null}}}}}]}
    ],
    plantDefinition:{collection:enabled,careCadences:{none:{activity:fertilizer}},
      aiCuratorJobs:{none:{targetField:{in:['fertilizer','careCadences']},status:{in:active}}},
      aiCuratorSuggestions:{none:{targetField:'fertilizer',status:'PENDING',OR:[{expiresAt:null},{expiresAt:{gt:new Date()}}]}}}
  },select:{id:true,plantDefinitionId:true,plantDefinition:{select:{collectionId:true}}}})
  let queued=0
  for(const r of rows){
    if(queued>=20)break
    if(r.plantDefinition.collectionId && await db.$transaction(tx=>queueFertilizerWork(tx,r.plantDefinitionId,r.plantDefinition.collectionId!,r.id)))queued++
  }
  return queued
}

export async function reviewFertilizer(db:PrismaClient,id:string,user:{id:string,email:string,role:string},
  accept:boolean,note:string|null,proposalId?:string) {
  return db.$transaction(async tx=>{
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(186104, 1)`
    const s=await tx.aiCuratorSuggestion.findFirstOrThrow({where:{id,targetField:'fertilizer',status:'PENDING',
      OR:[{expiresAt:null},{expiresAt:{gt:new Date()}}],collection:{status:'ACTIVE'}}})
    const {collectionId,plantDefinitionId}=s
    if(!plantDefinitionId)throw Error('Missing plant definition.')
    const scope={collectionId,plantDefinitionId}
    if(accept)await lockRecipeGraph(tx,collectionId)
    const d=await tx.plantDefinition.findFirstOrThrow({where:{id:plantDefinitionId,collectionId},include:{husbandryGuide:{include:{fertilizerRecipe:true}}}})
    if(proposalId && await tx.plantDefinitionCareCadence.findFirst({where:{plantDefinitionId,activity:fertilizer}}))
      throw Error('A fertilizing schedule decision already exists. Reload the queue.')
    if(proposalId)await tx.careCadenceProposal.findFirstOrThrow({where:{id:proposalId,plantDefinitionId,activity:fertilizer,status:'PENDING',
      applicability:{in:['BLOCKED_BY_DEPENDENCY','RECOMMENDED']},OR:[{jobId:null},{job:{status:'COMPLETED'}}]}})
    await tx.aiCuratorSuggestion.update({where:{id,status:'PENDING',updatedAt:s.updatedAt},
      data:{status:accept?'ACCEPTED':'REJECTED',reviewedAt:new Date(),reviewedByUserId:user.id,reviewNote:note}})
    let recipeId:string|undefined
    const created:string[]=[]
    if(accept){
      if(d.husbandryGuide?.sourcePlantDefinitionId)throw Error('Review linked care and make a local copy before assigning a different fertilizer.')
      const v=fertilizerPlan(s.suggestedValue)
      if(!v)throw Error('Request a complete, measured recipe before approval.')
      const prior=d.husbandryGuide?.fertilizerRecipe
      const baseline=(s.currentValue as {focus?:{currentValue?:{fertilizerRecipeId?:string}}}|null)?.focus?.currentValue
      if((prior && recipeAvailability(prior).active && (proposalId||prior.id!==baseline?.fertilizerRecipeId)) ||
        (baseline?.fertilizerRecipeId && baseline.fertilizerRecipeId!==prior?.id))throw Error('Assignment changed. Review again.')
      if(v.newRecipe){
        const {products,waterVolume,...details}=v.newRecipe
        if(await tx.fertilizerRecipe.findFirst({where:{collectionId,name:{equals:details.name,mode:'insensitive'}}}))throw Error('Recipe name already exists.')
        const rows=[]
        for(const item of products){
          let productId=item.productId
          const n=item.newProduct
          if(n){
            if(await tx.fertilizerProduct.findFirst({where:{collectionId,name:{equals:n.name,mode:'insensitive'},brand:{equals:n.brand,mode:'insensitive'}}}))throw Error('Product already exists. Request a refreshed match.')
            const p=await tx.fertilizerProduct.create({data:{collectionId,name:n.name,brand:n.brand,sourceUrl:n.sourceUrl,
              notes:n.gap,dataConfidence:'AI_SUGGESTED',aiModel:s.model,aiFilledAt:new Date()}})
            created.push(p.id)
            productId=p.id
          }
          if(!productId)throw Error('Missing ingredient.')
          await tx.fertilizerProduct.findFirstOrThrow({where:{id:productId,collectionId,active:true}})
          rows.push({productId,amount:String(item.amount),unit:item.unit,notes:item.notes,sortOrder:rows.length})
        }
        const recipe=await tx.fertilizerRecipe.create({data:{...details,collectionId,waterVolume:String(waterVolume),
          notes:v.gap,draft:true,active:false,products:{create:rows}}})
        recipeId=(await activateRecipeService(tx,collectionId,recipe.id)).id
      }else{
        recipeId=(await tx.fertilizerRecipe.findFirstOrThrow({where:{collectionId,id:v.fertilizerRecipeId||v.recipeId!,
          active:true,draft:false,archivedAt:null,products:{none:{product:{OR:[{active:false},{collectionId:{not:collectionId}}]}}}}})).id
      }
      const assignment={fertilizerRecipeId:recipeId,aiModel:s.model,aiGeneratedAt:new Date()}
      await tx.plantHusbandryGuide.upsert({where:{plantDefinitionId},create:{...scope,...assignment},update:assignment})
      if(!prior || !recipeAvailability(prior).active)await tx.careCadenceProposal.updateMany({where:{plantDefinitionId,activity:fertilizer,status:'PENDING',applicability:'RECOMMENDED',source:{not:'CADENCE_CALIBRATION'}},
        data:{status:'SUPERSEDED',reviewNote:'Research again with the assigned fertilizer.'}})
      await queueFertilizerWork(tx,plantDefinitionId,collectionId)
    }
    await tx.auditLog.create({data:{collectionId,action:accept?'ACCEPT':'REJECT',entityType:'AI_CURATOR_SUGGESTION',entityId:id,
      summary:accept?'Assigned reviewed fertilizer recipe':'Rejected fertilizer suggestion',
      metadata:JSON.stringify({plantDefinitionId,recipeId,created,proposalId}),userId:user.id,userEmail:user.email,userRole:user.role}})
    return recipeId
  },{timeout:15000})
}
