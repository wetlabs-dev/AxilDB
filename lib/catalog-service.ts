import { visiblePlans } from './protocols/plan-scope'
import { checkBatchMeasurements } from './protocols/volumes'
import { createHash } from 'node:crypto'
import { recordRegimenApplication } from './protocols/applications'
import { Prisma } from '@prisma/client'
import type { AuthUser } from '@/lib/auth'
import { emitDomainEvent } from '@/lib/events/emit'
const val = (fd: FormData, key: string) => String(fd.get(key) || '').trim() || undefined
const clearableDec = (fd: FormData, key: string) => fd.has(key) ? val(fd, key) || null : undefined
export type CatalogContext = { user: AuthUser; collection: { id: string; slug: string } }
const withinTransaction = <T>(db: Prisma.TransactionClient, work: (tx: Prisma.TransactionClient) => Promise<T>) => work(db)
import { postponedTime } from './protocols/treatment-timing'
import { timeZoneForPreference } from '@/lib/time'
import { treatmentSlug, treatmentCategories, treatmentConditionTypes, treatmentTargetAreas, treatmentDoseUnits, treatmentApplicationMethods, treatmentPetSafety, treatmentSuitability, treatmentSafetyWarnings, treatmentSnapshot } from '@/lib/treatments'
const checkedValue = (fd: FormData, k: string, defaultValue = false) => {
  const values = fd.getAll(k)
  if (values.length === 0) return defaultValue
  return values.some((value) => ['on', '1', 'true'].includes(String(value)))
}
const clearableInt = (fd: FormData, k: string, min = 1, max = 365) => {
  if (!fd.has(k)) return undefined
  const value = val(fd, k)
  if (!value) return null
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return null
  return Math.max(min, Math.min(max, Math.floor(parsed)))
}
function recipeProductRows(fd: FormData) {
  const productIds = fd.getAll('recipeProductId').map((value) => String(value || '').trim())
  const amounts = fd.getAll('recipeProductAmount').map((value) => String(value || '').trim())
  const units = fd.getAll('recipeProductUnit').map((value) => String(value || '').trim())
  const notes = fd.getAll('recipeProductNotes').map((value) => String(value || '').trim())
  return productIds
    .map((productId, index) => ({
      productId,
      amount: amounts[index] || null,
      unit: units[index] || null,
      notes: notes[index] || null,
      sortOrder: index,
    }))
    .filter((row) => row.productId)
}

export const fertilizerNutrientFields = [
  'nitrogen',
  'phosphorus',
  'potassium',
  'calcium',
  'magnesium',
  'sulfur',
  'iron',
  'manganese',
  'zinc',
  'copper',
  'boron',
  'molybdenum',
  'chlorine',
  'nickel',
  'silicon',
] as const

function fertilizerProductMutationData(fd: FormData, fallbackName?: string) {
  const nutrientData = Object.fromEntries(fertilizerNutrientFields.map((field) => [field, clearableDec(fd, field) as any]))
  return {
    name: val(fd, 'name') || fallbackName,
    brand: val(fd, 'brand') || null,
    productType: val(fd, 'productType') || 'OTHER',
    ...nutrientData,
    guaranteedAnalysisNotes: val(fd, 'guaranteedAnalysisNotes') || null,
    concentrationNotes: val(fd, 'usageNotes') || val(fd, 'concentrationNotes') || null,
    defaultDilution: val(fd, 'manufacturerRecommendedDilution') || val(fd, 'defaultDilution') || null,
    manufacturerFeedAmount: val(fd, 'manufacturerFeedAmount') || null,
    manufacturerFeedUnit: val(fd, 'manufacturerFeedUnit') || null,
    manufacturerFeedWaterVolume: val(fd, 'manufacturerFeedWaterVolume') || null,
    manufacturerFeedWaterUnit: val(fd, 'manufacturerFeedWaterUnit') || null,
    manufacturerFeedNotes: val(fd, 'manufacturerFeedNotes') || null,
    sourceUrl: val(fd, 'sourceUrl') || null,
    sourceName: val(fd, 'sourceName') || null,
    dataConfidence: ['USER_ENTERED', 'AI_DRAFT', 'VERIFIED', 'UNCERTAIN'].includes(val(fd, 'dataConfidence') || '')
      ? val(fd, 'dataConfidence')
      : 'USER_ENTERED',
    aiModel: val(fd, 'aiModel') || null,
    aiFilledAt: val(fd, 'aiFilledAt') ? new Date(val(fd, 'aiFilledAt')!) : null,
    notes: val(fd, 'notes') || null,
    active: checkedValue(fd, 'active', true),
  }
}

const value = (fd: FormData, key: string) => String(fd.get(key) || '').trim()
const optional = (fd: FormData, key: string, max = 4000) => value(fd, key).slice(0, max) || null
const checked = (fd: FormData, key: string) => fd.get(key) === 'on' || fd.get(key) === 'true'
const number = (fd: FormData, key: string) => {
  const raw = value(fd, key)
  if (!raw) return null
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : null
}
const integer = (fd: FormData, key: string) => {
  const parsed = number(fd, key)
  return parsed == null ? null : Math.round(parsed)
}
const allowed = <T extends readonly string[]>(raw: string, values: T) => values.includes(raw) ? raw : null
const selected = (fd: FormData, key: string) => fd.getAll(key).map(String).map((item) => item.trim()).filter(Boolean)
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
export async function createFertilizerProductService(db: Prisma.TransactionClient, { user, collection }: CatalogContext, fd: FormData) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${collection.id + ':catalog'}, 0))`
  const name = val(fd, 'name')
  if (!name) throw new Error('Product name is required.')
  const product = await withinTransaction(db, async (tx) => {
    const created = await tx.fertilizerProduct.create({ data: {
      collectionId: collection.id,
      ...fertilizerProductMutationData(fd, name),
    } as any })
    await emitDomainEvent(tx, {
      eventType: 'fertilizer.product_created', collectionId: collection.id, aggregateId: created.id, actor: { id: user.id, role: user.role },
      idempotencyKey: `fertilizer-product:${created.id}:created`, payload: { subjectId: created.id, recordId: created.id, recordType: 'FertilizerProduct', displayName: created.name, brand: created.brand, guaranteedAnalysis: { nitrogen: created.nitrogen?.toString(), phosphorus: created.phosphorus?.toString(), potassium: created.potassium?.toString() } },
    })
    return created
  })
  return product
}

export async function updateFertilizerProductService(db: Prisma.TransactionClient, { user, collection }: CatalogContext, fd: FormData, publicPatch?:ReadonlySet<string>) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${collection.id + ':catalog'}, 0))`
  const id = val(fd, 'fertilizerProductId')!
  const product = await db.fertilizerProduct.findFirstOrThrow({ where: { id, collectionId: collection.id } })
  const updated = await withinTransaction(db, async (tx) => {
    const fields = fertilizerProductMutationData(fd, product.name)
    const data = publicPatch ? Object.fromEntries(Object.entries(fields).filter(([key]) => publicPatch.has(key))) : fields
    const result = await tx.fertilizerProduct.update({ where: { id, collectionId: collection.id }, data })
    await emitDomainEvent(tx, {
      eventType: 'fertilizer.product_updated', collectionId: collection.id, aggregateId: id, actor: { id: user.id, role: user.role },
      idempotencyKey: `fertilizer-product:${id}:updated:${result.updatedAt.toISOString()}`, payload: { subjectId: id, recordId: id, recordType: 'FertilizerProduct', displayName: result.name, brand: result.brand, guaranteedAnalysis: { nitrogen: result.nitrogen?.toString(), phosphorus: result.phosphorus?.toString(), potassium: result.potassium?.toString() } },
    })
    return result
  })
  return updated
}

export async function createFertilizerRecipeService(db: Prisma.TransactionClient, { user, collection }: CatalogContext, fd: FormData) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${collection.id + ':catalog'}, 0))`
  const name = val(fd, 'name')
  if (!name) throw new Error('Recipe name is required.')
  const productRows = recipeProductRows(fd)
  const validProductCount = productRows.length
    ? await db.fertilizerProduct.count({ where: { collectionId: collection.id, id: { in: productRows.map((row) => row.productId) } } })
    : 0
  if (validProductCount !== productRows.length) throw new Error('One or more fertilizer products are not in this collection.')
  const recipe = await withinTransaction(db, async (tx) => {
    const created = await tx.fertilizerRecipe.create({ data: {
      collectionId: collection.id,
      name,
      description: val(fd, 'description') || null,
      declaredNpk: val(fd, 'declaredNpk') || null,
      calculatedNpk: val(fd, 'calculatedNpk') || null,
      applicationMethod: val(fd, 'applicationMethod') || 'ROOT_DRENCH',
      dilutionInstructions: val(fd, 'dilutionInstructions') || null,
      doseAmount: val(fd, 'doseAmount') || null,
      doseUnit: val(fd, 'doseUnit') || null,
      waterVolume: val(fd, 'waterVolume') || null,
      waterVolumeUnit: val(fd, 'waterVolumeUnit') || null,
      strengthLabel: val(fd, 'strengthLabel') || null,
      frequencyDays: clearableInt(fd, 'frequencyDays'),
      frequencyNotes: val(fd, 'frequencyNotes') || null,
      seasonalNotes: val(fd, 'seasonalNotes') || null,
      safetyNotes: val(fd, 'safetyNotes') || null,
      notes: val(fd, 'notes') || null,
      active: checkedValue(fd, 'active', true),
      draft: checkedValue(fd, 'draft', false),
      products: { create: productRows },
    } as any })
    await emitDomainEvent(tx, {
      eventType: 'fertilizer.recipe_created', collectionId: collection.id, aggregateId: created.id, actor: { id: user.id, role: user.role },
      idempotencyKey: `fertilizer-recipe:${created.id}:created`, payload: { subjectId: created.id, recordId: created.id, recordType: 'FertilizerRecipe', displayName: created.name, applicationMethod: created.applicationMethod, strengthLabel: created.strengthLabel },
    })
    return created
  })
  return recipe
}

type FormulaPatch = {
  fields: ReadonlySet<string>
  ingredients?: readonly { productId: string; notes?: string | null }[]
  ingredientNotes?: readonly { productId: string; notes: string | null }[]
}
export async function updateFertilizerRecipeService(db: Prisma.TransactionClient, { user, collection }: CatalogContext, fd: FormData, patch?: FormulaPatch) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${collection.id + ':catalog'}, 0))`
  const id = val(fd, 'fertilizerRecipeId')!
  const recipe = await db.fertilizerRecipe.findFirstOrThrow({ where: { id, collectionId: collection.id } })
  if (recipe.archivedAt) throw new Error('Restore this recipe before editing it.')
  const replaceProducts = !patch || patch.ingredients !== undefined
  const productRows = recipeProductRows(fd)
  const validProductCount = productRows.length
    ? await db.fertilizerProduct.count({ where: { collectionId: collection.id, id: { in: productRows.map((row) => row.productId) } } })
    : 0
  if (validProductCount !== productRows.length) throw new Error('One or more fertilizer products are not in this collection.')
  if (patch?.ingredients) {
    // Link notes follow the retained product, regardless of its new position.
    const prior = await db.fertilizerRecipeProduct.findMany({ where: { recipeId: id }, select: { productId: true, notes: true } })
    for (const item of productRows) {
      if (patch.ingredients.find(p => p.productId === item.productId)?.notes === undefined)
        item.notes = prior.find(p => p.productId === item.productId)?.notes ?? null
    }
  }
  const updated = await withinTransaction(db, async (tx) => {
    if (replaceProducts) await tx.fertilizerRecipeProduct.deleteMany({ where: { recipeId: id } })
    for (const {productId, notes} of patch?.ingredientNotes ?? []) {
      await tx.fertilizerRecipeProduct.update({where:{recipeId_productId:{recipeId:id,productId}},data:{notes}})
    }
    const fields = {
      name: val(fd, 'name') || recipe.name,
      description: val(fd, 'description') || null,
      declaredNpk: val(fd, 'declaredNpk') || null,
      calculatedNpk: val(fd, 'calculatedNpk') || null,
      applicationMethod: val(fd, 'applicationMethod') || 'ROOT_DRENCH',
      dilutionInstructions: val(fd, 'dilutionInstructions') || null,
      doseAmount: val(fd, 'doseAmount') || null,
      doseUnit: val(fd, 'doseUnit') || null,
      waterVolume: val(fd, 'waterVolume') || null,
      waterVolumeUnit: val(fd, 'waterVolumeUnit') || null,
      strengthLabel: val(fd, 'strengthLabel') || null,
      frequencyDays: clearableInt(fd, 'frequencyDays'),
      frequencyNotes: val(fd, 'frequencyNotes') || null,
      seasonalNotes: val(fd, 'seasonalNotes') || null,
      safetyNotes: val(fd, 'safetyNotes') || null,
      notes: val(fd, 'notes') || null,
      active: checkedValue(fd, 'active', true),
      draft: checkedValue(fd, 'draft', false),
    }
    const result = await tx.fertilizerRecipe.update({
      where: { id, collectionId: collection.id, updatedAt: recipe.updatedAt },
      data: {
        ...(patch ? Object.fromEntries(Object.entries(fields).filter(([key]) => patch.fields.has(key))) : fields),
        ...(replaceProducts ? { products: { create: productRows } } : {}),
        // Advance the recipe version even for a change confined to its ingredient links.
        updatedAt: new Date(Math.max(Date.now(), recipe.updatedAt.getTime() + 1)),
      },
    })
    await emitDomainEvent(tx, {
      eventType: 'fertilizer.recipe_updated', collectionId: collection.id, aggregateId: id, actor: { id: user.id, role: user.role },
      idempotencyKey: `fertilizer-recipe:${id}:updated:${result.updatedAt.toISOString()}`, payload: { subjectId: id, recordId: id, recordType: 'FertilizerRecipe', displayName: result.name, applicationMethod: result.applicationMethod, strengthLabel: result.strengthLabel },
    })
    return result
  })
  return updated
}

type TreatmentFields = Omit<Prisma.TreatmentDefinitionUncheckedCreateInput,
  'id' | 'collectionId' | 'createdByUserId' | 'createdAt' | 'updatedAt' | 'active' | 'archivedAt' |
  'products' | 'conditionTypes' | 'cautionTags' | 'planSteps' | 'applications' | 'applicationBatches'>
type TreatmentLinks = {
  retainHiddenCautions?: boolean
  conditions?: { conditionType: string; suitability: string; notes?: string | null }[]
  ingredients?: { productId: string; amount: number | null; unit: string | null; role?: string | null; notes?: string | null }[]
  cautions?: { plantTagId: string; severity?: string; warningText?: string; defaultWarning?: string }[]
}

// All callers validate scoped references first and use a transaction. Omitted lists remain
// untouched. Retained links keep their identity, creation date and any omitted evidence.
export async function writeTreatmentDefinition(db: Prisma.TransactionClient, { user, collection }: CatalogContext,
  target: { id: string; updatedAt?: Date } | null, fields: TreatmentFields, links: TreatmentLinks) {
  const collectionId = collection.id
  const treatment = target
    ? await db.treatmentDefinition.update({
      where: { ...target, collectionId },
      data: { ...fields, updatedAt: new Date(Math.max(Date.now(), (target.updatedAt?.getTime() ?? 0) + 1)) },
    })
    : await db.treatmentDefinition.create({ data: { ...fields, collectionId, createdByUserId: user.id } })
  const treatmentDefinitionId = treatment.id
  const scope = { collectionId, treatmentDefinitionId }
  if (links.conditions) {
    await db.treatmentConditionType.deleteMany({ where: { ...scope, conditionType: { notIn: links.conditions.map(c => c.conditionType) } } })
    for (const {conditionType, ...data} of links.conditions)
      await db.treatmentConditionType.upsert({
        where: { treatmentDefinitionId_conditionType: { treatmentDefinitionId, conditionType }, collectionId },
        create: { ...scope, conditionType, ...data }, update: data,
      })
  }
  if (links.ingredients) {
    await db.treatmentDefinitionProduct.deleteMany({ where: { ...scope, treatmentProductId: { notIn: links.ingredients.map(i => i.productId) } } })
    for (const [sortOrder, {productId: treatmentProductId, ...data}] of links.ingredients.entries())
      await db.treatmentDefinitionProduct.upsert({
        where: { treatmentDefinitionId_treatmentProductId: { treatmentDefinitionId, treatmentProductId }, collectionId },
        create: { ...scope, treatmentProductId, sortOrder, ...data }, update: { sortOrder, ...data },
      })
  }
  if (links.cautions) {
    // The native picker only lists active tags. Do not infer removal of an invisible caution.
    await db.treatmentTagCaution.deleteMany({ where: {
      ...scope, plantTagId: { notIn: links.cautions.map(c => c.plantTagId) },
      ...(links.retainHiddenCautions ? { plantTag: { active: true, collectionId } } : {}),
    } })
    for (const {plantTagId, warningText, severity, defaultWarning} of links.cautions) {
      if (!warningText && !defaultWarning) throw Error('A tag caution requires a warning.')
      await db.treatmentTagCaution.upsert({
        where: { treatmentDefinitionId_plantTagId: { treatmentDefinitionId, plantTagId }, collectionId },
        create: { ...scope, plantTagId, warningText: warningText ?? defaultWarning!, severity },
        update: { warningText, severity },
      })
    }
  }
  await emitDomainEvent(db, { eventType: target ? 'treatment.definition_updated' : 'treatment.definition_created', collectionId: collection.id, aggregateId: treatment.id, actor: { id: user.id, role: user.role }, idempotencyKey: `treatment-definition:${treatment.id}:${treatment.updatedAt.toISOString()}`, payload: { subjectId: treatment.id, displayName: treatment.name, category: treatment.category } })
  return treatment
}

const starters = [
    { name: 'Mosquito Bits tea', category: 'BIOLOGICAL', applicationMethod: 'SOIL_DRENCH', targetArea: 'SOIL_MEDIA', targetSummary: 'Review-required biological treatment template for fungus gnats.', conditionType: 'PESTS' },
    { name: 'Yellow sticky trap', category: 'PHYSICAL_BARRIER', applicationMethod: 'TRAP', targetArea: 'LOCATION_ENVIRONMENT', targetSummary: 'Monitoring and supportive physical trap template.', conditionType: 'PESTS' },
    { name: 'Manual pest removal', category: 'MECHANICAL', applicationMethod: 'MANUAL_REMOVAL', targetArea: 'FOLIAGE', targetSummary: 'Manual removal template; adapt to the plant and pest.', conditionType: 'PESTS' },
    { name: 'Increased airflow', category: 'ENVIRONMENTAL', applicationMethod: 'ENVIRONMENTAL_ADJUSTMENT', targetArea: 'LOCATION_ENVIRONMENT', targetSummary: 'Environmental adjustment template.', conditionType: 'FUNGAL' },
    { name: 'Isolation / quarantine', category: 'ISOLATION', applicationMethod: 'ISOLATION', targetArea: 'WHOLE_PLANT', targetSummary: 'Isolation template with no automatic move.', conditionType: 'OTHER' },
  ]

export async function prepareStarterTreatments(db: Prisma.TransactionClient, actor: CatalogContext) {
  const collectionId = actor.collection.id
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${collectionId + ':catalog'}, 0))`
  const templates = starters.map(({conditionType, ...fields}) => ({
    fields: { ...fields, slug: treatmentSlug(fields.name), safetyNotes: 'Review the actual product label and collection context before use.' },
    conditions: [{ conditionType, suitability: 'POSSIBLE' }],
  }))
  const existing = await db.treatmentDefinition.findMany({
    where: { collectionId, slug: { in: templates.map(t => t.fields.slug) } },
    select: { id: true, slug: true, name: true, updatedAt: true }, orderBy: { id: 'asc' },
  })
  // A matching slug may belong to a custom definition. Never append a condition to it.
  const missing = templates.filter(t => !existing.some(e => e.slug === t.fields.slug))
  return {
    existing, missing,
    async save() {
      const created = []
      for (const {fields, conditions} of missing)
        created.push(await writeTreatmentDefinition(db, actor, null, fields, {conditions}))
      return created
    },
  }
}

export async function saveTreatmentDefinitionService(db: Prisma.TransactionClient, { user, collection }: CatalogContext, fd: FormData, patch?: Record<string, unknown>) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${collection.id + ':catalog'}, 0))`
  const id = value(fd, 'id') || null
  const name = value(fd, 'name').slice(0, 160)
  const slug = treatmentSlug(name)
  const category = allowed(value(fd, 'category'), treatmentCategories)
  if (!name || !slug || !category) throw new Error('Enter a treatment name and category.')
  const expected = typeof patch?.expectedUpdatedAt === 'string' ? patch.expectedUpdatedAt : value(fd, 'expectedUpdatedAt')
  if (id && expected && !await db.treatmentDefinition.findFirst({ where: { id, collectionId: collection.id, updatedAt: new Date(expected) } }))
    throw new Error('The treatment changed. Reload before editing.')
  const conditionTypes = selected(fd, 'conditionTypes').filter((item) => treatmentConditionTypes.includes(item as typeof treatmentConditionTypes[number]))
  const productIds = selected(fd, 'productIds')
  const tagCautionIds = selected(fd, 'cautionTagIds')
  const ppeRequirements = selected(fd, 'ppeRequirements').slice(0, 12)
  const validProducts = await db.treatmentProduct.findMany({
    where: {
      id: { in: productIds }, collectionId: collection.id,
      OR: [
        { active: true, archivedAt: null },
        ...(id && !patch ? [{ treatments: { some: { treatmentDefinitionId: id, collectionId: collection.id } } }] : []),
      ],
    },
    select: { id: true },
  })
  const validTags = await db.plantTag.findMany({ where: { id: { in: tagCautionIds }, collectionId: collection.id, active: true }, select: { id: true, name: true } })
  if (validProducts.length !== productIds.length || validTags.length !== tagCautionIds.length) throw new Error('A selected product or caution tag is not available in this collection.')
  const duplicate = await db.treatmentDefinition.findFirst({ where: { collectionId: collection.id, slug, ...(id ? { NOT: { id } } : {}) } })
  if (duplicate) throw new Error(`A treatment named ${duplicate.name} already exists.`)
  const data = {
    name, slug, category, description: optional(fd, 'description'),
    targetSummary: optional(fd, 'targetSummary'), targetArea: allowed(value(fd, 'targetArea'), treatmentTargetAreas), instructions: optional(fd, 'instructions'),
    manufacturerDoseText: optional(fd, 'manufacturerDoseText'), defaultDoseAmount: number(fd, 'defaultDoseAmount'),
    defaultDoseUnit: allowed(value(fd, 'defaultDoseUnit'), treatmentDoseUnits), defaultWaterVolumeMl: number(fd, 'defaultWaterVolumeMl'),
    defaultStrength: optional(fd, 'defaultStrength', 160), applicationMethod: allowed(value(fd, 'applicationMethod'), treatmentApplicationMethods),
    minimumIntervalDays: integer(fd, 'minimumIntervalDays'), defaultRepeatCount: integer(fd, 'defaultRepeatCount'),
    defaultRepeatIntervalDays: integer(fd, 'defaultRepeatIntervalDays'), defaultFollowUpDays: integer(fd, 'defaultFollowUpDays'),
    maximumApplications: integer(fd, 'maximumApplications'), petSafety: allowed(value(fd, 'petSafety'), treatmentPetSafety),
    requiresQuarantine: checked(fd, 'requiresQuarantine'), reentryIntervalHours: integer(fd, 'reentryIntervalHours'),
    ventilationRequired: checked(fd, 'ventilationRequired'), indoorUseAllowed: value(fd, 'indoorUseAllowed') === '' ? null : value(fd, 'indoorUseAllowed') === 'true',
    outdoorApplicationPreferred: checked(fd, 'outdoorApplicationPreferred'), keepAwayAquaticSystems: checked(fd, 'keepAwayAquaticSystems'),
    temperatureMinC: number(fd, 'temperatureMinC'), temperatureMaxC: number(fd, 'temperatureMaxC'),
    avoidBlooms: checked(fd, 'avoidBlooms'), avoidHeat: checked(fd, 'avoidHeat'), avoidDirectLight: checked(fd, 'avoidDirectLight'),
    ppeRequirementsJson: json(ppeRequirements), safetyNotes: optional(fd, 'safetyNotes'), contraindications: optional(fd, 'contraindications'),
    incompatibilities: optional(fd, 'incompatibilities'), precautions: optional(fd, 'precautions'), disposalNotes: optional(fd, 'disposalNotes'),
    sourceUrlsJson: json(selected(fd, 'sourceUrls').slice(0, 10)),
  }
  const changes = patch ? {
    name, slug, category, defaultWaterVolumeMl: data.defaultWaterVolumeMl,
    ...Object.fromEntries((['description','instructions','applicationMethod'] as const)
      .filter(key => Object.hasOwn(patch,key)).map(key=>[key,data[key]])),
    ...(Object.hasOwn(patch,'sourceUrls') ? {sourceUrlsJson:data.sourceUrlsJson} : {}),
  } : data
  const defaultSuitability = allowed(value(fd, 'conditionSuitability'), treatmentSuitability) || 'POSSIBLE'
  return writeTreatmentDefinition(db, {user, collection}, id ? {id, updatedAt: expected ? new Date(expected) : undefined} : null, changes, {
    retainHiddenCautions: true,
    conditions: patch ? undefined : conditionTypes.map(conditionType => ({
      conditionType,
      suitability: allowed(value(fd, `conditionSuitability:${conditionType}`), treatmentSuitability) || defaultSuitability,
    })),
    ingredients: productIds.map(productId => ({
      productId, amount: number(fd, `productAmount:${productId}`), unit: optional(fd, `productUnit:${productId}`, 40),
      role: fd.has(`productRole:${productId}`) ? optional(fd, `productRole:${productId}`, 120) : undefined,
      notes: fd.has(`productNotes:${productId}`) ? optional(fd, `productNotes:${productId}`) : undefined,
    })),
    cautions: patch ? undefined : validTags.map(tag => ({
      plantTagId: tag.id, defaultWarning: `Use extra caution for plants tagged ${tag.name}.`,
    })),
  })
}

export async function saveTreatmentProductService(db: Prisma.TransactionClient, { user, collection }: CatalogContext, fd: FormData, publicPatch?:ReadonlySet<string>) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${collection.id + ':catalog'}, 0))`
  const id = value(fd, 'id') || null
  const name = value(fd, 'name').slice(0, 160)
  if (!name) throw new Error('Enter a product name.')
  const data = {
    name, manufacturer: optional(fd, 'manufacturer', 160), productType: optional(fd, 'productType', 120),
    activeIngredient: optional(fd, 'activeIngredient', 300), concentration: optional(fd, 'concentration', 120),
    registrationNumber: optional(fd, 'registrationNumber', 120), form: optional(fd, 'form', 80), containerSize: optional(fd, 'containerSize', 80),
    purchaseDate: value(fd, 'purchaseDate') ? new Date(`${value(fd, 'purchaseDate')}T12:00:00Z`) : null,
    expirationDate: value(fd, 'expirationDate') ? new Date(`${value(fd, 'expirationDate')}T12:00:00Z`) : null,
    lotNumber: optional(fd, 'lotNumber', 120), storageLocation: optional(fd, 'storageLocation', 200),
    labelUrl: optional(fd, 'labelUrl', 1000), safetyDataSheetUrl: optional(fd, 'safetyDataSheetUrl', 1000), websiteUrl: optional(fd, 'websiteUrl', 1000),
    petSafety: allowed(value(fd, 'petSafety'), treatmentPetSafety), labelNotes: optional(fd, 'labelNotes'), notes: optional(fd, 'notes'),
  }
  const saved = await withinTransaction(db, async (tx) => {
    const product = id
      ? await tx.treatmentProduct.update({ where: { id, collectionId: collection.id }, data: publicPatch ? Object.fromEntries(Object.entries(data).filter(([key]) => publicPatch.has(key))) : data })
      : await tx.treatmentProduct.create({ data: { collectionId: collection.id, createdByUserId: user.id, ...data } })
    await emitDomainEvent(tx, { eventType: id ? 'treatment.product_updated' : 'treatment.product_created', collectionId: collection.id, aggregateId: product.id, actor: { id: user.id, role: user.role }, idempotencyKey: `treatment-product:${product.id}:${product.updatedAt.toISOString()}`, payload: { subjectId: product.id, displayName: product.name } })
    return product
  })
  return saved
}

export async function recordBatchTreatmentApplicationsService(db: Prisma.TransactionClient, { user, collection }: CatalogContext, fd: FormData, external = false,
  reviewedSteps?:ReadonlyMap<string,string>, approval?:import('./protocols/store').Actor['approval'],
  explicitConditions?: ReadonlyMap<string,string|null>) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${collection.id + ':catalog'}, 0))`
  const plantIds = [...new Set(selected(fd, 'plantInstanceId'))]
  if(reviewedSteps&&(!external||reviewedSteps.size!==plantIds.length||plantIds.some(id=>!reviewedSteps.get(id))))
    throw Error('The approved application list has changed.')
  if(explicitConditions&&(!external||reviewedSteps||explicitConditions.size!==plantIds.length||plantIds.some(id=>!explicitConditions.has(id))))
    throw Error('The reviewed condition list has changed.')
  if(plantIds.length>250) throw Error('Select at most 250 plants.')
  if (!plantIds.length) throw new Error('Select at least one plant.')
  const treatmentDefinitionId = value(fd, 'treatmentDefinitionId')
  const idempotencyKey = value(fd, 'idempotencyKey') || crypto.randomUUID()
  const requestDigest=createHash('sha256').update(JSON.stringify([user.id,external,...(explicitConditions?[[...explicitConditions]]:[]),...(reviewedSteps?[[...reviewedSteps]]:[]),[...fd.entries()].filter(([k])=>!k.startsWith('$ACTION_')).sort(([a],[b])=>a.localeCompare(b))])).digest('hex')
  const prior=await db.treatmentApplicationBatch.findUnique({where:{collectionId_idempotencyKey:{collectionId:collection.id,idempotencyKey}}})
  if(prior){
    if(prior.createdByUserId!==user.id||(prior.sharedValuesJson as {requestDigest?:string})?.requestDigest!==requestDigest)
      throw Error('The batch request key is already in use.')
    return prior
  }
  const treatment = await db.treatmentDefinition.findFirstOrThrow({ where: { id: treatmentDefinitionId, collectionId: collection.id, active: true }, include: { products: { include: { product: true }, orderBy: { sortOrder: 'asc' } }, conditionTypes: true, cautionTags: true } })
  const plants = await db.plantInstance.findMany({
    where: { id: { in: plantIds }, collectionId: collection.id, status: 'ACTIVE' },
    include: {
      plantDefinition: { include: { tags: true } },
      conditions: { where: { status: { in: ['OPEN', 'IMPROVING'] } }, orderBy: { observedAt: 'desc' } },
      blooms: { where: { bloomEndDate: null }, select: { id: true }, take: 1 },
      quarantines: { where: { status: 'ACTIVE' }, select: { id: true }, take: 1 },
      treatmentApplications: { where: { treatmentDefinitionId, voidedAt:null }, orderBy: { appliedAt: 'desc' }, select: { appliedAt: true }, take: 1 },
      _count: { select: { treatmentApplications: { where: { treatmentDefinitionId, voidedAt:null } } } },
    },
  })
  if (plants.length !== plantIds.length) throw new Error('One or more selected plants are unavailable in this collection.')
  const timezone = timeZoneForPreference(await db.emailPreference.findUnique({ where: { userId: user.id }, select: { timezone: true } }))
  const appliedAt = external ? new Date(value(fd, 'appliedAt')) : value(fd,'appliedAt') ? postponedTime(value(fd,'appliedAt'),timezone) : new Date()
  if(!Number.isFinite(+appliedAt)||appliedAt>new Date()) throw Error('Review the actual application date.')
  const productId=value(fd,'treatmentProductId')
  const product=productId?treatment.products.find(item=>item.product.id===productId)?.product:undefined
  if((productId&&!product)||(product&&(!product.active||product.archivedAt||product.collectionId!==collection.id||
    (product.expirationDate&&product.expirationDate<=appliedAt)))) throw Error('Review the selected treatment product.')
  if(value(fd,'strength').length>160) throw Error('Review the strength label.')
  const shared = { doseAmount: number(fd, 'doseAmount'), doseUnit: allowed(value(fd, 'doseUnit'), treatmentDoseUnits), waterVolumeMl: number(fd, 'waterVolumeMl'), strength: optional(fd, 'strength', 160), applicationMethod: allowed(value(fd, 'applicationMethod'), treatmentApplicationMethods), targetArea: allowed(value(fd, 'targetArea'), treatmentTargetAreas), notes: optional(fd, 'notes') }
  const {volumes,doses}=checkBatchMeasurements(fd,plantIds,shared)
  const selectedSteps = new Map(plantIds.map(id => [id, external ? reviewedSteps?.get(id) : value(fd,'planStep:'+id)]))
  const ids = [...selectedSteps.values()].filter((id): id is string => !!id)
  const steps = ids.length ? await db.treatmentPlanStep.findMany({
    where:{id:{in:ids},collectionId:collection.id,treatmentDefinitionId,stepType:'APPLY_TREATMENT',
      status:'PENDING',scheduledAt:{lte:appliedAt},plan:{...visiblePlans(user.id),collectionId:collection.id,plantInstanceId:{in:plantIds},status:'ACTIVE'}},
    select:{id:true,plan:{select:{id:true,plantInstanceId:true,plantConditionId:true}}}
  }) : []
  const byStep = new Map(steps.map(step => [step.id,step]))
  const plantContexts = plants.map((plant) => {
    const chosen = selectedSteps.get(plant.id)
    const pendingStep = chosen ? byStep.get(chosen) : undefined
    if(chosen && pendingStep?.plan.plantInstanceId !== plant.id) throw Error('The selected treatment step is no longer eligible for this accession and time.')
    const linked = explicitConditions ? explicitConditions.get(plant.id) : pendingStep?.plan.plantConditionId
    // Only an explicitly reviewed link can attribute an external treatment to a condition.
    const condition = external || pendingStep || explicitConditions
      ? plant.conditions.find(item => item.collectionId === collection.id && item.id === linked)
      : plant.conditions.find(item => treatment.conditionTypes.some(type => type.conditionType === item.category))
    if(linked && !condition) throw Error('Review the linked plant condition before recording this application.')
    const plantTags = new Set(plant.plantDefinition.tags.map((assignment) => assignment.plantTagId))
    const warnings = treatmentSafetyWarnings({
      treatment,
      conditionCategory: condition?.category,
      applicableConditionTypes: treatment.conditionTypes.map((item) => item.conditionType),
      tagCautions: treatment.cautionTags.filter((item) => plantTags.has(item.plantTagId)),
      activeBloom: plant.blooms.length > 0,
      activeQuarantine: plant.quarantines.length > 0,
      lastAppliedAt: plant.treatmentApplications[0]?.appliedAt, now: appliedAt,
    })
    return { plant, condition, warnings, pendingStep }
  })
  if (treatment.maximumApplications != null && plantContexts.some(({ plant }) => plant._count.treatmentApplications >= treatment.maximumApplications!)) {
    throw new Error('At least one selected plant has reached this treatment\'s maximum application count.')
  }
  const hasWarnings = plantContexts.some((item) => item.warnings.length > 0)
  const hasBlockingWarnings = plantContexts.some((item) => item.warnings.some((warning) => warning.severity === 'BLOCKING'))
  if (hasWarnings && !checked(fd, 'acknowledgeWarnings')) throw new Error('Review and acknowledge the plant-specific safety warnings before recording this batch.')
  const intervalOverrideNote = optional(fd, 'intervalOverrideNote', 1000)
  if (hasBlockingWarnings && !intervalOverrideNote) throw new Error('Explain the early-interval override before recording this batch.')
  const batch = await withinTransaction(db, async (tx) => {
    const created = await tx.treatmentApplicationBatch.create({ data: { collectionId: collection.id, treatmentDefinitionId, createdByUserId: user.id, idempotencyKey, appliedAt, sharedValuesJson: json({...shared,requestDigest}) } })
    for (const { plant, condition, warnings, pendingStep } of plantContexts) {
      if(pendingStep&&!checked(fd,'physicallyApplied')) throw Error('Confirm the selected applications actually occurred.')
      const item = await tx.treatmentApplicationBatchItem.create({ data: { collectionId: collection.id, batchId: created.id, plantInstanceId: plant.id, plantConditionId: condition?.id || null, treatmentPlanStepId: pendingStep?.id || null, status: 'COMPLETED', warningSnapshotJson: json(warnings) } })
      const perPlantDose = doses.get(plant.id)
      const perPlantNotes = optional(fd, `notes:${plant.id}`)
      const application = await tx.treatmentApplication.create({ data: { collectionId: collection.id, plantInstanceId: plant.id, plantConditionId: condition?.id || null, treatmentPlanId: pendingStep?.plan.id || null, treatmentPlanStepId: pendingStep?.id || null, treatmentDefinitionId, treatmentProductId: product?.id || null, treatmentApplicationBatchItemId: item.id, appliedByUserId: user.id, appliedAt, treatmentNameSnapshot: treatment.name, productNameSnapshot: product?.name || null, ...shared, waterVolumeMl: null, doseAmount: perPlantDose ?? null, notes: perPlantNotes || shared.notes, intervalOverrideNote, instructionsSnapshot: treatment.instructions, safetySnapshotJson: json({ individualVolumeMl: volumes.get(plant.id) ?? null, ...treatmentSnapshot(treatment).safety, warnings, formulation: { ...treatmentSnapshot(treatment), updatedAt: treatment.updatedAt, maximumApplications: treatment.maximumApplications, products: treatment.products } }) } })
      if (pendingStep) await tx.treatmentPlanStep.update({ where: { id: pendingStep.id, status:'PENDING' }, data: { status: 'COMPLETED', completedAt: appliedAt, completedByUserId: user.id, completionNotes: perPlantNotes || shared.notes } })
      await recordRegimenApplication(tx,application,new Date(),shared,checked(fd,'timingReviewed'),
        external?{approval}:{performedBy:user.id})
      await emitDomainEvent(tx, { eventType: 'treatment.applied', collectionId: collection.id, aggregateId: application.id, actor: { id: user.id, role: user.role }, correlationId: created.id, occurredAt: appliedAt, idempotencyKey: `treatment-application:${application.id}`, payload: { subjectId: application.id, plantInstanceId: plant.id, plantId: plant.plantId, displayName: treatment.name, treatmentPlanId: pendingStep?.plan.id || null, treatmentApplicationBatchId: created.id } })
    }
    await emitDomainEvent(tx, { eventType: 'treatment.batch_applied', collectionId: collection.id, aggregateId: created.id, actor: { id: user.id, role: user.role }, correlationId: created.id, idempotencyKey: `treatment-batch:${created.id}`, payload: { subjectId: created.id, displayName: treatment.name, itemCount: plants.length } })
    return created
  })
  return batch
}
