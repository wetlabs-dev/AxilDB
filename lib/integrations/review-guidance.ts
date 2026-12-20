import type { DB, Context } from './record-contracts'
import { type Proposal, version } from './record-review'
import { patch } from './care-review-spec'
import { fail } from './contracts'
import * as s from './review-husbandry-contracts'
import { husbandryEnvironmentData } from '../husbandry-environment'
import {
  environmentalHusbandryFields,
  husbandrySummaryChoices,
  isHusbandrySummaryChoiceField,
  type HusbandryFieldName,
} from '../husbandry'
import { effectiveFertilizerAssignment } from '../fertilizers'
import {
  lockHusbandryGraph,
  validateHusbandryLinkProposal,
  applyHusbandryLink,
  restoreIndependentHusbandry,
  husbandryGraphIssues,
} from '../husbandry-consolidation'
import type { PlantHusbandryGuide, PlantHusbandryOverride } from '@prisma/client'
type Guide = PlantHusbandryGuide | PlantHusbandryOverride
function layer(g: Guide | null | undefined) {
  return g
    ? {
        id: g.id,
        updatedAt: g.updatedAt.toISOString(),
        values: s.fields.map((field) => ({ field, value: g[field] })),
        recipeId: g.fertilizerRecipeId,
        paused: g.fertilizationPaused,
        cadenceDays: g.fertilizationCadenceDays,
      }
    : null
}
const include = { fertilizerRecipe: true } as const
async function context(db: DB, collectionId: string, definitionId: string, plantInstanceId?: string) {
  const definition = await db.plantDefinition.findFirst({
    where: { collectionId, id: definitionId },
    include: { husbandryGuide: { include } },
  })
  const plant = plantInstanceId
    ? await db.plantInstance.findFirst({
        where: { collectionId, id: plantInstanceId, status: 'ACTIVE', plantDefinitionId: definitionId },
        include: { husbandryOverride: { include } },
      })
    : null
  if (!definition || (plantInstanceId && !plant)) return fail(404, 'target_unavailable')
  const local = definition.husbandryGuide,
    override = plant?.husbandryOverride
  const sourceId = local?.sourcePlantDefinitionId ?? null
  const linked = sourceId
    ? await db.plantHusbandryGuide.findFirst({
        where: { collectionId, plantDefinitionId: sourceId, plantDefinition: { collectionId } },
        include,
      })
    : null
  if (
    (sourceId && (!linked || linked.sourcePlantDefinitionId)) ||
    [local, override, linked].some(
      (g) =>
        g &&
        (g.collectionId !== collectionId ||
          (g.fertilizerRecipe && g.fertilizerRecipe.collectionId !== collectionId))
    )
  )
    return fail(409, 'invalid_guide_scope')
  return { definition, plant, sourceId, local, linked, override }
}
export async function guideRead(db: DB, input: unknown) {
  const { collectionId, definitionId, plantInstanceId } = s.guideQuery.parse(input)
  const { local, linked, override, sourceId } = await context(db, collectionId, definitionId, plantInstanceId)
  const a = effectiveFertilizerAssignment(local, override)
  return {
    definitionId,
    sourceId,
    local: layer(local),
    linked: layer(linked),
    override: layer(override),
    assignment: {
      recipeId: a.recipe?.id ?? null,
      paused: a.paused,
      source: a.source,
      cadenceDays: a.cadenceDays,
    },
  }
}
function changes(old: Guide | null | undefined, input: unknown) {
  const { edits } = s.guidePatch.parse(input)
  const fields = Object.fromEntries(edits.map((e) => [e.field, e.value]))
  if (Object.keys(fields).length !== edits.length) return fail(400, 'duplicate_field')
  const fd = new FormData()
  for (const k of environmentalHusbandryFields) {
    const value = k in fields ? fields[k] : old?.[k]
    if (value != null) fd.set(k, String(value))
  }
  let env
  try {
    env = husbandryEnvironmentData(fd, { temperatureUnit: 'CELSIUS', lightUnit: 'LUX' })
  } catch {
    return fail(400, 'invalid_environment')
  }
  for (const { field, value } of edits) {
    if (field in env) {
      if (env[field as keyof typeof env] !== value) return fail(400, 'invalid_environment')
    } else if (
      value !== null &&
      (typeof value !== 'string' ||
        (isHusbandrySummaryChoiceField(field as HusbandryFieldName) &&
          !husbandrySummaryChoices[field as keyof typeof husbandrySummaryChoices].some(
            (x) => x.value === value
          )))
    )
      return fail(400, 'invalid_guidance')
  }
  return fields
}
export async function guideReview(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const { collectionId, id, expectedUpdatedAt } = patch.strip().parse(input)
  await lockHusbandryGraph(db, collectionId)
  const individual = ['care.guidance.override', 'care.guidance.retire', 'care.fertilizer.pause'].includes(op)
  const defId = individual
    ? (
        await db.plantInstance.findFirst({
          where: { id, collectionId, status: 'ACTIVE' },
          select: { plantDefinitionId: true },
        })
      )?.plantDefinitionId
    : id
  if (!defId) return fail(404, 'definition_unavailable')
  const graph = await context(db, collectionId, defId, individual ? id : undefined)
  const { plant, definition, local, linked, override } = graph
  version(plant ?? definition, expectedUpdatedAt)
  if (
    !individual &&
    (definition.isValidated ||
      definition.validatedPlantDefinitionId ||
      definition.validatedSourceDefinitionId ||
      definition.registrationStatus)
  )
    return fail(409, 'shared_guide_read_only')
  const consumers = individual
    ? []
    : await db.plantHusbandryGuide.findMany({
        where: { sourcePlantDefinitionId: id },
        take: 501,
        orderBy: { id: 'asc' },
        include: { plantDefinition: { select: { collectionId: true } } },
      })
  if (
    consumers.length > 500 ||
    consumers.some((c) => c.collectionId !== collectionId || c.plantDefinition.collectionId !== collectionId)
  )
    return fail(409, 'guide_consumer_scope')
  const targets = await db.plantInstance.findMany({
    where: {
      plantDefinitionId: { in: [defId, ...consumers.map((c) => c.plantDefinitionId)] },
      ...(individual ? { id } : {}),
    },
    select: { collectionId: true, id: true, plantId: true, updatedAt: true, husbandryOverride: true },
    take: 501,
    orderBy: { id: 'asc' },
  })
  if (
    targets.length > 500 ||
    targets.some(
      (t) =>
        t.collectionId !== collectionId ||
        (t.husbandryOverride && t.husbandryOverride.collectionId !== collectionId)
    )
  )
    return fail(409, 'impact_unavailable')
  const state: unknown[] = [graph, consumers, targets]
  const summary = [
    op,
    ...consumers.map((c) => 'Linked definition · ' + c.plantDefinitionId),
    ...targets.map((t) => t.plantId + ' · ' + t.id),
  ]
  const userId = ctx.user.id
  const args = { userId, collectionId, targetId: defId }
  let data: Record<string, unknown> = {}
  let save: Proposal['save'] | undefined
  if (op === 'care.guidance.link') {
    const { sourceId } = s.link.parse(input)
    const source = await context(db, collectionId, sourceId)
    if (
      linked ||
      !source.local ||
      consumers.length ||
      !(await validateHusbandryLinkProposal(db, { ...args, sourceId })).valid
    )
      return fail(409, 'invalid_link')
    state.push(source)
    summary.push('Use guidance from ' + sourceId + ' and retain local schedule ownership.')
    save = async () => {
      await applyHusbandryLink(db, { ...args, sourceId })
      return { id }
    }
  } else if (op === 'care.guidance.restore') {
    if (!linked || !local) return fail(409, 'not_linked')
    const audit = await db.auditLog.findFirst({
      where: { collectionId, entityId: local.id, entityType: 'PLANT_HUSBANDRY_GUIDE', action: 'LINK' },
      orderBy: { createdAt: 'desc' },
    })
    const old = JSON.parse(audit?.metadata ?? 'null')?.previousGuide
    if (
      !old ||
      old.collectionId !== collectionId ||
      old.plantDefinitionId !== id ||
      old.sourcePlantDefinitionId
    )
      return fail(409, 'no_preserved_guide')
    state.push(audit)
    data = { fertilizerRecipeId: old.fertilizerRecipeId }
    summary.push(
      'Restore saved guidance from ' +
        audit!.createdAt.toISOString() +
        ' · recipe ' +
        (old.fertilizerRecipeId ?? 'none')
    )
    save = () => restoreIndependentHusbandry(db, args)
  } else if (op === 'care.guidance.fork') {
    if (!linked) return fail(409, 'not_linked')
    data = { ...Object.fromEntries(s.fields.map((k) => [k, linked[k]])), sourcePlantDefinitionId: null }
    summary.push('Copy linked guidance and preserve local fertilizer settings.')
  } else if (op === 'care.guidance.retire') {
    if (!override) return fail(409, 'no_accession_override')
    summary.push('Remove the entire accession override and return to definition defaults.')
    save = async () => {
      await db.auditLog.create({
        data: {
          userId,
          collectionId,
          entityType: 'PLANT_HUSBANDRY_OVERRIDE',
          entityId: override.id,
          action: 'RETIRE',
          summary: 'Retired accession guidance',
          metadata: JSON.stringify({ previous: override }),
        },
      })
      return db.plantHusbandryOverride.delete({ where: { id: override.id } })
    }
  } else if (op === 'care.fertilizer.default') {
    data = { fertilizerRecipeId: s.recipe.parse(input).recipeId }
    summary.push('Keep current pause flags and cadence settings.')
  } else if (op.startsWith('care.fertilizer.')) {
    const { paused, clearLegacyInterval } = s.pause.parse(input)
    if (
      !paused &&
      (individual
        ? local?.fertilizationPaused || !(override?.fertilizerRecipeId || local?.fertilizerRecipeId)
        : !local?.fertilizerRecipeId)
    )
      return fail(409, 'cannot_resume_without_active_assignment')
    data = { fertilizationPaused: paused, ...(clearLegacyInterval ? { fertilizationCadenceDays: null } : {}) }
    summary.push(
      clearLegacyInterval
        ? 'Clear the legacy fertilizer interval. Structured schedules stay unchanged.'
        : 'Keep the existing interval and structured schedules.'
    )
  } else {
    if (!individual && linked) return fail(409, 'linked_guide')
    data = changes(individual ? override : local, input)
    if (
      !individual &&
      Object.keys(data).some((k) => k.startsWith('environment')) &&
      !(await db.collectionMembership.findFirst({
        where: { userId, collectionId, status: 'ACTIVE', role: 'MANAGER' },
      }))
    )
      return fail(403, 'manager_required')
  }
  const ids = new Set(
    [local, linked, override, ...consumers, ...targets.map((t) => t.husbandryOverride)].flatMap((g) =>
      g?.fertilizerRecipeId ? [g.fertilizerRecipeId] : []
    )
  )
  if (typeof data.fertilizerRecipeId === 'string') ids.add(data.fertilizerRecipeId)
  const recipes = await db.fertilizerRecipe.findMany({
    where: { collectionId, id: { in: [...ids] } },
    include: { products: { include: { product: true }, orderBy: { id: 'asc' } } },
    orderBy: { id: 'asc' },
  })
  if (
    recipes.length !== ids.size ||
    recipes.some(
      (r) =>
        r.products.some((p) => p.product.collectionId !== collectionId) ||
        ((r.id === data.fertilizerRecipeId ||
          data.fertilizationPaused === false ||
          op === 'care.guidance.retire') &&
          (!r.active || r.draft || r.archivedAt || r.products.some((p) => !p.product.active)))
    )
  )
    return fail(409, 'unavailable_recipe')
  state.push(recipes)
  if (!individual && (await husbandryGraphIssues(db, collectionId)).length)
    return fail(409, 'invalid_guide_graph')
  return {
    state,
    summary,
    save:
      save ??
      (async () =>
        individual
          ? db.plantHusbandryOverride.upsert({
              where: { plantInstanceId: id },
              update: data,
              create: { collectionId, plantInstanceId: id, ...data },
            })
          : db.plantHusbandryGuide.upsert({
              where: { plantDefinitionId: id },
              update: data,
              create: { collectionId, plantDefinitionId: id, ...data },
            })),
  }
}
