import { prepareStarterTreatments, writeTreatmentDefinition } from '../catalog-service'
import { collectionRoleAtLeast } from '../roles'
import { treatmentSlug } from '../treatments'
import { temperatureToCanonical } from '../units/temperature'
import { visiblePlans } from '../protocols/plan-scope'
import { collectionContext } from './mutations'
import { fail } from './contracts'
import type { Context, DB } from './record-contracts'
import { type Proposal, version } from './record-review'
import * as s from './treatment-formula-contracts'

const byId = { id: 'asc' } as const
const reference = {
  id: true,
  collectionId: true,
  name: true,
  active: true,
  archivedAt: true,
  updatedAt: true,
} as const
async function formula(db: DB, collectionId: string, id: string) {
  const row = await db.treatmentDefinition.findFirstOrThrow({
    where: { collectionId, id },
    include: {
      conditionTypes: { take: 51, orderBy: byId },
      products: {
        take: 51,
        orderBy: [{ sortOrder: 'asc' }, byId],
        include: { product: { select: reference } },
      },
      cautionTags: { take: 101, orderBy: byId, include: { plantTag: { select: reference } } },
    },
  })
  if (
    row.products.length > 50 ||
    row.conditionTypes.length > 50 ||
    row.cautionTags.length > 100 ||
    row.products.some((p) => p.collectionId !== collectionId || p.product.collectionId !== collectionId) ||
    row.conditionTypes.some((c) => c.collectionId !== collectionId) ||
    row.cautionTags.some((c) => c.collectionId !== collectionId || c.plantTag.collectionId !== collectionId)
  )
    return fail(409, 'review_treatment_references')
  return row
}

type Formula = Awaited<ReturnType<typeof formula>>
function project(row: Formula) {
  const {
    slug: _slug,
    createdAt: _date,
    createdByUserId: _creator,
    sourceUrlsJson,
    ppeRequirementsJson,
    products,
    cautionTags,
    conditionTypes,
    ...values
  } = row
  return s.safetyResult.parse({
    ...values,
    labelVerified: false,
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
    sourceUrls: sourceUrlsJson ?? [],
    ppeRequirements: ppeRequirementsJson ?? [],
    conditions: conditionTypes.map(({ conditionType, suitability, notes }) => ({
      conditionType,
      suitability,
      notes,
    })),
    cautions: cautionTags.map(({ plantTagId, plantTag, severity, warningText }) => ({
      plantTagId,
      name: plantTag.name,
      active: plantTag.active,
      severity,
      warningText,
    })),
    ingredients: products.map(({ treatmentProductId, product, amount, unit, role, notes }) => ({
      productId: treatmentProductId,
      name: product.name,
      active: product.active,
      amount,
      unit,
      role,
      notes,
    })),
  })
}
export async function readTreatmentFormula(db: DB, _ctx: Context, op: string, input: unknown) {
  if (op !== 'recipes.safety.read') return fail(400, 'invalid_operation')
  const { collectionId, id } = s.safetyLookup.parse(input)
  return project(await formula(db, collectionId, id))
}

// Match the complete set before applying visibility filters. A hidden or malformed
// relationship blocks the review instead of silently narrowing the impact.
async function planState(db: DB, ctx: Context, collectionId: string, treatmentDefinitionId: string) {
  const linked = { steps: { some: { treatmentDefinitionId } } }
  const count = await db.treatmentPlan.count({ where: linked })
  if (count > 100) return fail(409, 'review_plan_links')
  const plans = await db.treatmentPlan.findMany({
    where: { ...linked, ...visiblePlans(ctx.user.id), collectionId, plantInstance: { collectionId } },
    orderBy: byId,
    take: 101,
    select: {
      id: true,
      updatedAt: true,
      status: true,
      plantInstanceId: true,
      condition: { select: { collectionId: true, plantInstanceId: true, id: true, updatedAt: true } },
      protocolEnrollment: { select: { id: true, updatedAt: true, version: true } },
    },
  })
  if (
    plans.length !== count ||
    plans.some(
      (p) =>
        p.condition &&
        (p.condition.collectionId !== collectionId || p.condition.plantInstanceId !== p.plantInstanceId)
    )
  )
    return fail(409, 'review_plan_links')
  const steps = await db.treatmentPlanStep.findMany({
    where: { treatmentPlanId: { in: plans.map((p) => p.id) } },
    take: 251,
    orderBy: byId,
    select: {
      id: true,
      collectionId: true,
      updatedAt: true,
      status: true,
      treatmentDefinitionId: true,
      treatmentPlanId: true,
    },
  })
  if (steps.length > 250 || steps.some((t) => t.collectionId !== collectionId))
    return fail(409, 'review_plan_links')
  return { plans, steps }
}

function unique(ids: string[]) {
  if (new Set(ids).size !== ids.length) return fail(400, 'duplicate_treatment_reference')
  return ids
}

const warnings = [
  'Review the product label and restrictions before use. AxilDB has not verified this formulation.',
  'No application, plan, saved snapshot or plant condition will change.',
]
export async function reviewTreatmentFormula(
  db: DB,
  ctx: Context,
  op: string,
  input: unknown
): Promise<Proposal> {
  if (op === 'recipes.safety.starters') {
    const { collectionId, reason } = s.safetyStarters.parse(input)
    const actor = await collectionContext(db, ctx, collectionId, 'GARDENER')
    const { existing, missing, save } = await prepareStarterTreatments(db, actor)
    return {
      state: { existing, missing },
      warnings,
      summary: [
        'Create only missing templates. Doses remain blank.',
        ...missing.map((t) => 'Add · ' + JSON.stringify(t)),
        ...existing.map((e) => 'Keep unchanged · ' + e.name + ' · ' + e.id),
      ],
      save: async (previewId) => {
        const created = await save()
        await db.auditLog.create({
          data: {
            collectionId,
            userId: ctx.user.id,
            userRole: ctx.user.role,
            action: 'CREATE',
            entityType: 'TREATMENT_STARTERS',
            entityId: collectionId,
            summary: op,
            metadata: JSON.stringify({
              previewId,
              reason,
              before: existing,
              added: created.map((t) => t.id),
              templates: missing,
            }),
          },
        })
        return { id: collectionId }
      },
    }
  }
  if (op !== 'recipes.safety.edit' && op !== 'recipes.safety.create') return fail(400, 'invalid_operation')
  const edit = op === 'recipes.safety.edit' ? s.safetyEdit.parse(input) : null
  const { collectionId, fields, reason } = edit ?? s.safetyCreate.parse(input)
  if (!Object.keys(fields).length) return fail(400, 'empty_change')
  const actor = await collectionContext(db, ctx, collectionId, 'GARDENER')
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${collectionId + ':catalog'}, 0))`
  const current = edit ? await formula(db, collectionId, edit.id) : null
  if (current && edit) {
    version(current, edit.expectedUpdatedAt)
    if (!current.active || current.archivedAt) return fail(409, 'treatment_inactive')
  }
  const before = current ? project(current) : null
  const {
    conditions,
    cautions,
    ingredients,
    sourceUrls,
    ppeRequirements,
    temperatureMin,
    temperatureMax,
    ...patch
  } = fields
  if (edit?.confirmClearSources && sourceUrls?.length !== 0) return fail(400, 'invalid_source_confirmation')
  if (before?.sourceUrls.length && sourceUrls?.length === 0) {
    if (!edit?.confirmClearSources) return fail(409, 'confirm_source_removal')
    if (!collectionRoleAtLeast(actor.membership?.role, 'MANAGER')) return fail(403, 'manager_required')
  }
  const name = patch.name ?? current?.name,
    category = patch.category ?? current?.category
  const slug = patch.name ? treatmentSlug(patch.name) : current?.slug
  if (!name || !category || !slug) return fail(400, 'invalid_treatment_name')
  if (
    await db.treatmentDefinition.findFirst({
      where: { collectionId, slug, ...(current ? { id: { not: current.id } } : {}) },
    })
  )
    return fail(409, 'duplicate_candidate')
  const temperature = (v: typeof temperatureMin) => (v ? temperatureToCanonical(v.value, v.unit) : v)
  const temperatureMinC = temperature(temperatureMin),
    temperatureMaxC = temperature(temperatureMax)
  const min = temperatureMinC === undefined ? current?.temperatureMinC : temperatureMinC
  const max = temperatureMaxC === undefined ? current?.temperatureMaxC : temperatureMaxC
  if (
    [min, max].some((v) => v != null && (!Number.isFinite(v) || v < -273.15)) ||
    (min != null && max != null && min > max)
  )
    return fail(400, 'invalid_temperature_range')
  const effective = { ...current, ...patch }
  if (
    (('defaultDoseAmount' in patch || 'defaultDoseUnit' in patch) &&
      (effective.defaultDoseAmount == null) !== (effective.defaultDoseUnit == null)) ||
    ingredients?.some((i) => (i.amount === null) !== (i.unit === null))
  )
    return fail(400, 'dose_unit_required')
  if (
    (effective.defaultRepeatCount ?? 0) > 0 &&
    (effective.defaultRepeatIntervalDays == null ||
      effective.defaultRepeatIntervalDays < (effective.minimumIntervalDays ?? 0) ||
      (effective.maximumApplications != null &&
        effective.defaultRepeatCount! + 1 > effective.maximumApplications))
  )
    return fail(400, 'invalid_repeat_limits')

  unique(conditions?.map((c) => c.conditionType) ?? [])
  unique(ppeRequirements ?? [])
  const tagIds = unique(cautions?.map((c) => c.plantTagId) ?? [])
  const productIds = unique(ingredients?.map((p) => p.productId) ?? [])
  const available = { collectionId, active: true, archivedAt: null }
  const tags = await db.plantTag.findMany({
    where: { ...available, id: { in: tagIds } },
    select: reference,
    orderBy: byId,
  })
  const products = await db.treatmentProduct.findMany({
    where: { ...available, id: { in: productIds } },
    select: reference,
    orderBy: byId,
  })
  if (tags.length !== tagIds.length || products.length !== productIds.length)
    return fail(409, 'review_treatment_references')
  const usage = current ? await planState(db, ctx, collectionId, current.id) : null
  return {
    state: { current, usage, tags, products },
    warnings,
    summary: [
      (current ? 'Edit ' : 'Create ') + name,
      ...(before ? ['Current formulation · ' + JSON.stringify(before)] : []),
      ...tags.map((t) => 'Tag · ' + t.name + ' · ' + t.id),
      ...products.map((p) => 'Product · ' + p.name + ' · ' + p.id),
      ...(usage?.plans.map((p) => 'Linked plan · ' + p.id + ' · ' + p.status) ?? []),
    ],
    save: async (previewId) => {
      const saved = await writeTreatmentDefinition(
        db,
        actor,
        current ? { id: current.id, updatedAt: current.updatedAt } : null,
        {
          ...patch,
          name,
          slug,
          category,
          sourceUrlsJson: sourceUrls,
          ppeRequirementsJson: ppeRequirements,
          temperatureMinC,
          temperatureMaxC,
        },
        { ingredients, conditions, cautions }
      )
      const after = project(await formula(db, collectionId, saved.id))
      await db.auditLog.create({
        data: {
          collectionId,
          userId: ctx.user.id,
          userRole: ctx.user.role,
          action: current ? 'UPDATE' : 'CREATE',
          entityType: 'TREATMENT_DEFINITION',
          entityId: saved.id,
          summary: op,
          metadata: JSON.stringify({ previewId, reason, before, after }),
        },
      })
      return { id: saved.id }
    },
  }
}
