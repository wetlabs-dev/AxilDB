import { modelFor } from '@/lib/task-models'
import { fertilizerInstructions, fertilizerPlan } from '@/lib/fertilizer-research'
import { checkInteractiveCredits, providerFetch } from '@/lib/ai-credits'
import { validWindowRecommendation } from '@/lib/repotting'
import { RequestLimiter } from '@/lib/request-limiter'
import { cadenceResearchInstructions, cadenceRecommendationShape } from '@/lib/cadence-recommendations'
import { cadenceResearchContext, persistCadenceRecommendations } from '@/lib/cadence-research'
import { isServerAdminRole } from '@/lib/roles'
import { NextResponse } from 'next/server'
import { audit } from '@/lib/auth'
import { recordAiUsage, requireAiFeatureAccess, tokenUsage } from '@/lib/ai-usage'
import { recipeAiContext } from '@/lib/fertilizers'
import { husbandryFieldNames } from '@/lib/husbandry'
import { prisma } from '@/lib/prisma'
import { normalizeAndRankSubstrateRecommendations, substrateRecipePhysicalProfile } from '@/lib/substrate-recommendations'
import { acceptedPlantName } from '@/lib/utils'

const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses'
const DEFAULT_MODEL = 'gpt-5.4-mini'
const requestLimiter = new RequestLimiter()

function trimmedString(value: unknown, maxLength = 500) {
  return String(value || '').trim().slice(0, maxLength)
}

function outputText(payload: any) {
  if (typeof payload.output_text === 'string') return payload.output_text
  const parts = payload.output
    ?.flatMap((item: any) => item.content || [])
    ?.map((content: any) => content.text)
    ?.filter(Boolean)
  return parts?.join(' ') || ''
}

function extractJson(text: string) {
  const cleaned = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) throw new Error('OpenAI returned non-JSON output.')
  return JSON.parse(cleaned.slice(start, end + 1))
}

function rateLimit(userId: string) {
  return requestLimiter.allow(userId, Number(process.env.OPENAI_HUSBANDRY_FILL_HOURLY_LIMIT || process.env.OPENAI_MAGIC_FILL_HOURLY_LIMIT || 10))
}

function normalizeFields(raw: any, model: string) {
  const fields: Record<string, string | null> = {}
  for (const field of husbandryFieldNames.filter(field => field !== 'repottingInterval')) {
    const value = trimmedString(raw?.[field], 700)
    fields[field] = value || null
  }
  fields.reviewStatus = 'DRAFT'
  fields.reviewNotes = trimmedString(raw?.reviewNotes, 700) || 'AI-generated husbandry draft. Review before relying on this guide.'
  fields.aiModel = model
  return fields
}

function normalizeFertilizerRecommendation(raw: any, recipeIds: Set<string>) {
  const allowedTypes = new Set(['USE_EXISTING_RECIPE', 'CREATE_NEW_RECIPE', 'NO_FERTILIZER_RECOMMENDED', 'UNCERTAIN'])
  const type = allowedTypes.has(raw?.fertilizerRecommendationType) ? raw.fertilizerRecommendationType : 'UNCERTAIN'
  const recommendedRecipeId = recipeIds.has(String(raw?.recommendedRecipeId || '')) ? String(raw.recommendedRecipeId) : null
  return {
    fertilizerRecommendationType: type,
    recommendedRecipeId: type === 'USE_EXISTING_RECIPE' ? recommendedRecipeId : null,
    recommendedRecipeName: trimmedString(raw?.recommendedRecipeName, 160) || null,
    reasoning: trimmedString(raw?.reasoning, 700) || 'Review fertilizer needs before applying.',
    suggestedFrequency: trimmedString(raw?.suggestedFrequency, 200) || null,
    suggestedStrength: trimmedString(raw?.suggestedStrength, 200) || null,
    seasonalNotes: trimmedString(raw?.seasonalNotes, 300) || null,
    newRecipeDraft: raw?.newRecipeDraft && type === 'CREATE_NEW_RECIPE'
      ? {
          name: trimmedString(raw.newRecipeDraft.name, 160),
          targetNpkOrStyle: trimmedString(raw.newRecipeDraft.targetNpkOrStyle, 160),
          applicationMethod: trimmedString(raw.newRecipeDraft.applicationMethod, 80) || 'OTHER',
          dilutionOrStrength: trimmedString(raw.newRecipeDraft.dilutionOrStrength, 220),
          suggestedFrequency: trimmedString(raw.newRecipeDraft.suggestedFrequency, 220),
          productTypeSuggestions: trimmedString(raw.newRecipeDraft.productTypeSuggestions, 300),
          cautionNotes: trimmedString(raw.newRecipeDraft.cautionNotes, 300),
        }
      : null,
  }
}

function normalizeSubstrateRecommendation(raw: any, recipes: Map<string, ReturnType<typeof substrateRecipePhysicalProfile>>, componentIds: Set<string>) {
  const substrateRecommendations = normalizeAndRankSubstrateRecommendations(raw, recipes)
  const suggestedComponents = (Array.isArray(raw?.newRecipeSuggestion?.components) ? raw.newRecipeSuggestion.components : [])
    .map((item: any) => ({ componentId: String(item?.componentId || ''), percentByVolume: Number(item?.percentByVolume) }))
    .filter((item: any) => componentIds.has(item.componentId) && Number.isFinite(item.percentByVolume) && item.percentByVolume > 0 && item.percentByVolume <= 100)
  const total = suggestedComponents.reduce((sum: number, item: any) => sum + item.percentByVolume, 0)
  const newRecipeSuggestion = suggestedComponents.length && Math.abs(total - 100) <= 0.001
    ? { name: trimmedString(raw?.newRecipeSuggestion?.name, 160) || 'Suggested substrate recipe', reason: trimmedString(raw?.newRecipeSuggestion?.reason, 600) || null, components: suggestedComponents }
    : null
  return { substrateRecommendations, newRecipeSuggestion }
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}))
  const access = await requireAiFeatureAccess(trimmedString(body.collectionSlug, 80))
  if (access.error) return access.error
  const { user, collection } = access.context
  const applyMode = body.applyMode === 'REPLACE_ALL' ? 'REPLACE_ALL' : 'FILL_MISSING'
  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) return NextResponse.json({ error: 'OpenAI API key is not configured.' }, { status: 503 })
  if (!rateLimit(user.id)) return NextResponse.json({ error: 'Husbandry fill limit reached. Try again later.' }, { status: 429 })

  const plant = body.plant || {}
  const genus = trimmedString(plant.genus, 80)
  const species = trimmedString(plant.species, 80).toLowerCase()
  const cultivarName = trimmedString(plant.cultivarName, 120)
  const name = acceptedPlantName({ genus, species: species || null, cultivarName })
  if (!genus) return NextResponse.json({ error: 'Genus is required.' }, { status: 400 })
  const [fertilizerRecipes, substrateVersions, substrateComponents] = await Promise.all([
    prisma.fertilizerRecipe.findMany({
      where: { collectionId: collection.id, active: true, draft:false, archivedAt:null, products:{none:{product:{OR:[{active:false},{collectionId:{not:collection.id}}]}}} },
      include: { products: { include: { product: true }, orderBy: { sortOrder: 'asc' } } },
      orderBy: [{ draft: 'asc' }, { name: 'asc' }],
      take: 20,
    }),
    prisma.substrateRecipeVersion.findMany({
      where: { collectionId: collection.id, status: 'ACTIVE', recipe: { archivedAt: null } },
      include: { recipe: true, components: { include: { component: true }, orderBy: { sortOrder: 'asc' } }, _count: { select: { currentAssignments: true, recommendations: true } } },
      orderBy: { recipe: { name: 'asc' } },
      take: 30,
    }),
    prisma.substrateComponent.findMany({ where: { collectionId: collection.id, active: true }, orderBy: { name: 'asc' }, take: 50 }),
  ])
  const cadenceContext = typeof plant.id === 'string' && await prisma.plantDefinition.findFirst({ where: { id: plant.id, collectionId: collection.id }, select: { id: true } })
    ? await cadenceResearchContext(prisma, collection.id, plant.id) : null
  const repottingWindows = await prisma.repottingWindow.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } })
  const windowDefinition = cadenceContext ? await prisma.plantDefinition.findFirst({ where: { id: plant.id, collectionId: collection.id } }) : null
  const availableProducts=await prisma.fertilizerProduct.findMany({where:{collectionId:collection.id,active:true},take:80,
    orderBy:[{brand:'asc'},{name:'asc'}],select:{id:true,name:true,brand:true,productType:true,nitrogen:true,phosphorus:true,potassium:true}})
  const fertilizerRecipeIds = new Set(fertilizerRecipes.map((recipe) => recipe.id))
  const substrateProfiles = new Map(substrateVersions.map((version) => [version.id, substrateRecipePhysicalProfile(version.components.map((row) => ({ percentByVolume: Number(row.percentByVolume), component: row.component })))]))
  const substrateComponentIds = new Set(substrateComponents.map((component) => component.id))

  const model = await modelFor(prisma, 'husbandryFill', process.env.OPENAI_HUSBANDRY_FILL_MODEL || process.env.OPENAI_MAGIC_FILL_MODEL || process.env.OPENAI_DESCRIPTION_MODEL || DEFAULT_MODEL)
  const prompt = {
    task: 'Draft a complete plant husbandry guide for a horticultural accession system.',
    plant: {
      genus,
      species: species || null,
      hybridNotation: trimmedString(plant.hybridNotation, 120) || null,
      cultivarName: cultivarName || null,
      authority: trimmedString(plant.authority, 160) || null,
      provisionalTaxon: trimmedString(plant.provisionalTaxon, 200) || null,
      description: trimmedString(plant.description, 500) || null,
      wikipediaUrl: trimmedString(plant.wikipediaUrl, 500) || null,
      inaturalistUrl: trimmedString(plant.inaturalistUrl, 500) || null,
      powoUrl: trimmedString(plant.powoUrl, 500) || null,
      gbifUrl: trimmedString(plant.gbifUrl, 500) || null,
      aliases: Array.isArray(plant.aliases) ? plant.aliases.slice(0, 8).map((alias: any) => trimmedString(alias.name, 160)).filter(Boolean) : [],
    },
    cadenceContext,
    repottingWindows,
    existingFertilizerProducts:availableProducts,
    activeFertilizerRecipes: fertilizerRecipes.map(recipeAiContext),
    activeSubstrateRecipes: substrateVersions.map((version) => ({
      recipeVersionId: version.id,
      familyName: version.recipe.name,
      version: version.versionNumber,
      intendedUse: version.recipe.intendedUse,
      composition: version.components.map((row) => ({ componentId: row.component.id, name: row.component.name, category: row.component.category, percentByVolume: Number(row.percentByVolume), particleSize: row.component.particleSize, waterRetention: row.component.waterRetention, aeration: row.component.aeration, drainage: row.component.drainage, organicity: row.component.organicity, phTendency: row.component.phTendency, longevity: row.component.longevity })),
      notes: version.notes,
      currentPlantCount: version._count.currentAssignments,
      recommendationCount: version._count.recommendations,
      physicalProfile: substrateProfiles.get(version.id),
    })),
    activeSubstrateComponents: substrateComponents.map((component) => ({ id: component.id, name: component.name, category: component.category, particleSize: component.particleSize, waterRetention: component.waterRetention, aeration: component.aeration, drainage: component.drainage, phTendency: component.phTendency })),
    rules: [
      cadenceResearchInstructions,
      'Repotting interval is cadence-authoritative; omit repottingInterval. Optionally return repottingWindowRecommendation using only active IDs from repottingWindows. Research actual species seasonal growth, root sensitivity and dormancy. Explain geographical/indoor/artificial-light assumptions, never invent environmental conditions. Defaults are temperate Northern Hemisphere organizational labels, not botanical rules. Return null when unresolved. Human approval is mandatory; no assignments are automatically applied.',
      'Do not generate cadence recommendations if cadenceContext is null. Return only activities in cadenceContext.missingEligibleActivities.',
      'Return only valid JSON, with no markdown.',
      'Attempt to fill every field with concise practical husbandry guidance.',
      'Use short phrases or one short sentence per field; avoid long paragraphs.',
      'If information varies by cultivar, write cautious general guidance and note cultivar variation.',
      'Do not claim certainty for conservation, toxicity, or edibility unless widely established; use cautious wording.',
      'Evaluate fertilizer cautiously. If the plant is sensitive, slow-growing, dormant, or commonly grown without feeding, choose NO_FERTILIZER_RECOMMENDED or UNCERTAIN.',
      'For fertilizerPlan only, use activeFertilizerRecipes as existingFertilizerRecipes. Keep it consistent with fertilizerRecommendationType and recommendedRecipeId. ' + fertilizerInstructions.replaceAll('suggestedValue','fertilizerPlan'),
      'If an active collection fertilizer recipe fits, use USE_EXISTING_RECIPE and return its exact id and name. Do not invent recipe ids.',
      'Only for a material care gap, explain why the closest active recipe cannot fit. Choose CREATE_NEW_RECIPE and prefer reusing existing ingredients. Identify specific branded products still required and their purpose in the draft. Never invent labels or dosing.',
      'Use unknown only when no useful inference can be made.',
      'First infer a target substrate profile for water retention, aeration, and drainage using only VERY_LOW, LOW, MODERATE, HIGH, or VERY_HIGH.',
      'Compare every active substrate recipe against that target and the plant taxonomy, root physiology, growth habit, and rot sensitivity. Recipe names and popularity are weak evidence; composition and physical fit are primary evidence.',
      'Rank up to four existing substrate recipe versions when suitable. Return the best overall fit first, use each exact recipeVersionId, use PREFERRED only once, and assign comparative confidence values.',
      'For semi-succulent, epiphytic, or trailing taxa, favor airy and freely draining mixes over dense moisture-retentive mixes unless reliable species guidance indicates otherwise.',
      'Only propose a new substrate recipe when the existing recipes are unsuitable. Use only listed component IDs, total exactly 100 percent by volume, and explain the gap cautiously.',
      'summaryWater, summaryLight, and summaryToxicity must be short badge-friendly phrases.',
    ],
    jsonShape: {
      repottingWindowRecommendation: { primaryWindowId: 'active catalog id', alternateWindowId: 'active id|null', primaryConfidence: 'number 0-1', alternateConfidence: 'number 0-1|null', primaryReasoning: 'string', alternateReasoning: 'string|null', researchAssumptions: ['string'] },
      careCadenceRecommendations: cadenceRecommendationShape,
      ...Object.fromEntries([...husbandryFieldNames, 'reviewNotes'].map((field) => [field, 'string|null'])),
      fertilizerPlan: 'structured fertilizer plan or null',
      fertilizerRecommendationType: 'USE_EXISTING_RECIPE|CREATE_NEW_RECIPE|NO_FERTILIZER_RECOMMENDED|UNCERTAIN',
      recommendedRecipeId: 'string|null',
      recommendedRecipeName: 'string|null',
      reasoning: 'string',
      suggestedFrequency: 'string|null',
      suggestedStrength: 'string|null',
      seasonalNotes: 'string|null',
      newRecipeDraft: {
        name: 'string|null',
        targetNpkOrStyle: 'string|null',
        applicationMethod: 'string|null',
        dilutionOrStrength: 'string|null',
        suggestedFrequency: 'string|null',
        productTypeSuggestions: 'string|null',
        cautionNotes: 'string|null',
      },
      substrateRecommendations: [{ recipeVersionId: 'exact listed id', rank: 'number', suitability: 'PREFERRED|RECOMMENDED|ACCEPTABLE|SPECIAL_PURPOSE', confidence: 'number 0-1|null', reason: 'string|null' }],
      substrateTargetProfile: { waterRetention: 'VERY_LOW|LOW|MODERATE|HIGH|VERY_HIGH', aeration: 'VERY_LOW|LOW|MODERATE|HIGH|VERY_HIGH', drainage: 'VERY_LOW|LOW|MODERATE|HIGH|VERY_HIGH' },
      newRecipeSuggestion: { name: 'string|null', reason: 'string|null', components: [{ componentId: 'exact listed id', percentByVolume: 'number' }] },
    },
  }

  try {
    const response = await providerFetch(OPENAI_RESPONSES_URL, {
      signal: AbortSignal.timeout(120_000),
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        instructions: 'You are a careful horticultural husbandry assistant. Return only machine-parseable JSON. Prefer concise, practical care guidance.',
        input: JSON.stringify(prompt),
        max_output_tokens: 4500,

        store: false,
      }),
    })

    const payload = await response.json().catch(() => ({}))
    await checkInteractiveCredits(payload)
    if (!response.ok) {
      const message = payload.error?.message || 'OpenAI husbandry fill request failed.'
      await recordAiUsage({ collectionId: collection.id, userId: user.id, feature: 'AI_HUSBANDRY_FILL', model, success: false, error: message })
      await audit(user, 'ERROR', 'AI_HUSBANDRY_FILL', null, `Failed husbandry fill for ${name}`, { model, applyMode, error: message }, collection.id)
      return NextResponse.json({ error: message }, { status: response.status })
    }

    const raw = extractJson(outputText(payload))
    const fertilizerRecommendation = normalizeFertilizerRecommendation(raw, fertilizerRecipeIds)
    const plan=fertilizerPlan(fertilizerRecommendation.recommendedRecipeId ?
      {fertilizerRecipeId:fertilizerRecommendation.recommendedRecipeId} :
      fertilizerRecommendation.fertilizerRecommendationType==='CREATE_NEW_RECIPE' ? raw.fertilizerPlan : null)
    const reviewFertilizer = !!(windowDefinition && isServerAdminRole(user.role) && plan &&
      (fertilizerRecommendation.recommendedRecipeId || plan.newRecipe?.products.every(p=>!p.productId||availableProducts.some(x=>x.id===p.productId))) &&
      await prisma.$transaction(async tx=>{
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(186104, 1)`
        const scope={collectionId:collection.id,plantDefinitionId:windowDefinition.id,targetField:'fertilizer'}
        if(await tx.plantHusbandryGuide.findFirst({where:{plantDefinitionId:windowDefinition.id,OR:[{sourcePlantDefinitionId:{not:null}},{fertilizerRecipeId:{not:null}}]}}))return false
        if(await tx.aiCuratorSuggestion.findFirst({where:{...scope,status:'PENDING',OR:[{expiresAt:null},{expiresAt:{gt:new Date()}}]}}))return true
        if(await tx.aiCuratorJob.findFirst({where:{...scope,status:{in:['QUEUED','RUNNING','DEFERRED','WAITING_FOR_HUMAN']}}}))return false
        await tx.aiCuratorSuggestion.create({data:{...scope,phase:'ENRICHMENT',suggestionType:'ENRICH_FERTILIZER',
          title:'Fertilizer care for '+name,reasoning:fertilizerRecommendation.reasoning,model,
          suggestedValue:JSON.parse(JSON.stringify(plan)),currentValue:{focus:{currentValue:{fertilizerRecipeId:null}}}}})
        return true
      }))
    const cadenceProposals = cadenceContext && Array.isArray(raw.careCadenceRecommendations)
      ? await persistCadenceRecommendations(prisma, { definitionId: plant.id, collectionId: collection.id, source: 'MAGIC_FILL', model, recommendations: raw.careCadenceRecommendations }) : []
    let repottingWindowProposal = null
    if (windowDefinition && validWindowRecommendation(raw.repottingWindowRecommendation, repottingWindows)) {
      const existing = await prisma.aiCuratorSuggestion.findFirst({ where: { plantDefinitionId: plant.id, targetField: 'repottingWindows', status: 'PENDING' } })
      repottingWindowProposal = existing || await prisma.aiCuratorSuggestion.create({ data: {
        collectionId: collection.id, plantDefinitionId: plant.id, phase: 'ENRICHMENT', suggestionType: 'REPOTTING_WINDOWS', targetField: 'repottingWindows',
        title: `Seasonal repotting windows for ${name}`, reasoning: raw.repottingWindowRecommendation.primaryReasoning,
        confidence: raw.repottingWindowRecommendation.primaryConfidence, suggestedValue: raw.repottingWindowRecommendation,
        currentValue: { focus: { currentValue: { primaryWindowId: windowDefinition.primaryRepottingWindowId, alternateWindowId: windowDefinition.alternateRepottingWindowId } }, repottingWindows: JSON.parse(JSON.stringify(repottingWindows)) }, model,
      } })
    }
    const fields = normalizeFields(raw, model)
    const substrateRecommendation = normalizeSubstrateRecommendation(raw, substrateProfiles, substrateComponentIds)
    const substrateById = new Map(substrateVersions.map((version) => [version.id, version]))
    const componentById = new Map(substrateComponents.map((component) => [component.id, component]))
    const displaySubstrateRecommendation = {
      substrateRecommendations: substrateRecommendation.substrateRecommendations.map((item: any) => {
        const version = substrateById.get(item.recipeVersionId)
        return { ...item, displayName: version ? `${version.recipe.name} v${version.versionNumber}` : 'Substrate recipe', components: version?.components.map((row) => ({ id: row.id, percentByVolume: Number(row.percentByVolume), component: row.component })) || [] }
      }),
      newRecipeSuggestion: substrateRecommendation.newRecipeSuggestion ? { ...substrateRecommendation.newRecipeSuggestion, components: substrateRecommendation.newRecipeSuggestion.components.map((item: any) => ({ ...item, componentName: componentById.get(item.componentId)?.name || 'Component', component: componentById.get(item.componentId) || { id: item.componentId, name: 'Component' } })) } : null,
    }
    await recordAiUsage({ collectionId: collection.id, userId: user.id, feature: 'AI_HUSBANDRY_FILL', model, usage: tokenUsage(payload) })
    await audit(user, 'GENERATE', 'AI_HUSBANDRY_FILL', null, `Generated husbandry fill for ${name}`, { model, applyMode }, collection.id)
    return NextResponse.json({ repottingWindowProposal, fields, fertilizerRecommendation: {...fertilizerRecommendation,reviewFertilizer}, substrateRecommendation: displaySubstrateRecommendation, cadenceProposals, canApproveCadences: isServerAdminRole(user.role) })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'OpenAI husbandry fill request failed.'
    await recordAiUsage({ collectionId: collection.id, userId: user.id, feature: 'AI_HUSBANDRY_FILL', model, success: false, error: message })
    await audit(user, 'ERROR', 'AI_HUSBANDRY_FILL', null, `Failed husbandry fill for ${name}`, { model, applyMode, error: message }, collection.id)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
