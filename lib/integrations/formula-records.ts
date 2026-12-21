import type { z } from 'zod'
import { createFertilizerRecipeService, updateFertilizerRecipeService } from '../catalog-service'
import { recipeAvailability } from '../recipe-availability'
import { lockRecipeGraph, recipeGraph, usageFor } from '../recipe-lifecycle-service'
import { fail } from './contracts'
import * as s from './formula-contracts'
import { collectionContext } from './mutations'
import type { Context, DB } from './record-contracts'
import { type Proposal, version } from './record-review'

const productSelection = { id: true, collectionId: true, name: true, active: true, updatedAt: true }

async function loadFormula(db: DB, collectionId: string, id: string) {
  const row = await db.fertilizerRecipe.findFirst({
    where: { id, collectionId },
    include: {
      products: {
        include: { product: { select: productSelection } },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        take: 101,
      },
    },
  })
  if (!row || row.products.some((link) => link.product.collectionId !== collectionId))
    return fail(404, 'resource_not_found')
  if (row.products.length > 100) return fail(409, 'ingredient_limit')
  return row
}

function projection(row: Awaited<ReturnType<typeof loadFormula>>) {
  const { products, id, collectionId, name, updatedAt, archivedAt } = row
  return {
    id,
    collectionId,
    name,
    updatedAt: updatedAt.toISOString(),
    ...recipeAvailability(row),
    archivedAt: archivedAt?.toISOString() ?? null,
    labelVerified: false as const,
    description: row.description,
    declaredNpk: row.declaredNpk,
    calculatedNpk: row.calculatedNpk,
    applicationMethod: row.applicationMethod,
    dilutionInstructions: row.dilutionInstructions,
    doseAmount: row.doseAmount,
    doseUnit: row.doseUnit,
    waterVolume: row.waterVolume,
    waterVolumeUnit: row.waterVolumeUnit,
    strengthLabel: row.strengthLabel,
    frequencyDays: row.frequencyDays,
    frequencyNotes: row.frequencyNotes,
    seasonalNotes: row.seasonalNotes,
    safetyNotes: row.safetyNotes,
    notes: row.notes,
    ingredients: products.map(({ product, productId, amount, unit, notes }) => ({
      productId,
      name: product.name,
      active: product.active,
      amount,
      unit,
      notes,
    })),
  }
}

export async function readFormula(db: DB, _ctx: Context, op: string, input: unknown) {
  if (op !== 'recipes.formula.read') return fail(404, 'operation_unavailable')
  const { id, collectionId } = s.formulaRead.parse(input)
  return projection(await loadFormula(db, collectionId, id))
}

type Fields = z.infer<typeof s.formulaPatch>['fields']
function formulaForm(fields: Fields) {
  const { referenceWater, dose, ingredients, ingredientNotes, ...values } = fields
  const form = new FormData()
  for (const [key, value] of Object.entries(values)) form.set(key, String(value ?? ''))
  if (dose !== undefined) {
    form.set('doseAmount', dose?.amount ?? '')
    form.set('doseUnit', dose?.unit ?? '')
  }
  if (referenceWater !== undefined) {
    form.set('waterVolume', String(referenceWater?.amount ?? ''))
    form.set('waterVolumeUnit', referenceWater?.unit ?? '')
  }
  const patch = { fields: new Set(form.keys()), ingredients, ingredientNotes }
  for (const item of ingredients ?? []) {
    form.append('recipeProductId', item.productId)
    form.append('recipeProductAmount', String(item.amount))
    form.append('recipeProductUnit', item.unit)
    form.append('recipeProductNotes', item.notes ?? '')
  }
  return { form, patch }
}

async function dependencies(db: DB, collectionId: string, id: string, deactivate: boolean) {
  const graph = await recipeGraph(db, collectionId, [id])
  if (graph.pending.length) return fail(409, 'review_pending_care')
  const usage = usageFor(graph, id)
  // A scheduled definition needs an active default even when every plant overrides it.
  if (
    deactivate &&
    (usage.pending.scheduledPlantIds.length ||
      graph.guides.some((g) =>
        g.plantDefinition.careCadences.some((c) => c.activity === 'FERTILIZING' && c.status === 'SCHEDULED')
      ) ||
      graph.plants.some((p) =>
        p.careCadenceOverrides.some((c) => c.activity === 'FERTILIZING' && c.mode === 'OVERRIDE')
      ))
  )
    return fail(409, 'review_fertilizing_schedule')
  return {
    usage,
    guides: graph.guides.map((g) => [g.id, g.updatedAt]),
    overrides: graph.overrides.map((o) => [o.id, o.updatedAt]),
    plants: graph.plants.map((p) => [
      p.id,
      p.updatedAt,
      p.plantDefinition.careCadences,
      p.careCadenceOverrides,
    ]),
  }
}

export async function reviewFormula(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const create = op === 'recipes.formula.create'
  const deactivate = op === 'recipes.formula.deactivate'
  if (!create && !deactivate && op !== 'recipes.formula.patch') return fail(404, 'operation_unavailable')
  const p = create
    ? s.formulaCreate.parse(input)
    : deactivate
    ? s.formulaDeactivate.parse(input)
    : s.formulaPatch.parse(input)
  const { collectionId } = p
  const actor = await collectionContext(db, ctx, collectionId, 'GARDENER')
  const fields: Fields = 'fields' in p ? p.fields : {}
  if (!deactivate && !Object.keys(fields).length) return fail(400, 'empty_change')
  if (fields.ingredients && fields.ingredientNotes) return fail(400, 'conflicting_ingredients')
  const ids = (fields.ingredients ?? fields.ingredientNotes ?? []).map((i) => i.productId)
  if (ids.length !== new Set(ids).size) return fail(400, 'duplicate_ingredient')

  if (create)
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${collectionId + ':catalog'}, 0))`
  else await lockRecipeGraph(db, collectionId)
  const row = 'id' in p ? await loadFormula(db, collectionId, p.id) : null
  if (row && 'expectedUpdatedAt' in p) {
    version(row, p.expectedUpdatedAt)
    if (row.archivedAt) return fail(409, 'recipe_archived')
    if (deactivate && (!row.active || row.draft)) return fail(409, 'recipe_not_active')
    if (!row.draft && (fields.ingredients?.length === 0 || fields.referenceWater === null))
      return fail(409, 'recipe_incomplete')
    if (fields.ingredientNotes?.some((note) => !row.products.some((i) => i.productId === note.productId)))
      return fail(404, 'ingredient_unavailable')
  }
  if (
    fields.name &&
    (await db.fertilizerRecipe.findFirst({
      where: { collectionId, id: { not: row?.id }, name: { equals: fields.name, mode: 'insensitive' } },
      select: { id: true },
    }))
  )
    return fail(409, 'duplicate_candidate')
  const next = fields.ingredients
    ? await db.fertilizerProduct.findMany({
        where: { collectionId, active: true, id: { in: ids } },
        select: productSelection,
        orderBy: { id: 'asc' },
      })
    : row?.products.map((i) => i.product) ?? []
  if (
    !deactivate &&
    (next.some((product) => !product.active) || (fields.ingredients && next.length !== ids.length))
  )
    return fail(404, 'ingredient_unavailable')

  const graph = row ? await dependencies(db, collectionId, row.id, deactivate) : null
  const before = row ? projection(row) : null
  const { form, patch } = formulaForm(fields)
  if (row) form.set('fertilizerRecipeId', row.id)
  else {
    form.set('draft', 'true')
    form.set('active', 'false')
  }
  if (deactivate) {
    form.set('active', 'false')
    patch.fields.add('active')
  }

  return {
    state: { row, graph, next },
    summary: [
      row
        ? (deactivate ? 'Deactivate ' : 'Edit ') + row.name + ' · ' + row.id
        : 'Create an unpublished fertilizer draft',
      ...(before ? ['Current recipe · ' + JSON.stringify(before)] : []),
      'Products · ' + (next.map((i) => i.name + ' (' + i.id + ')').join(', ') || 'None'),
      ...(graph
        ? [
            'Assigned definitions · ' + (graph.usage.definitionIds.join(', ') || 'None'),
            'Potentially affected plants · ' + (graph.usage.potentialPlantIds.join(', ') || 'None'),
          ]
        : []),
    ],
    warnings: [
      'Review label directions and retained guidance. This change does not verify fertilizer safety or record an application.',
      'Existing assignments, cadence settings and application history stay unchanged.',
    ],
    save: async (previewId) => {
      const saved = row
        ? await updateFertilizerRecipeService(db, actor, form, patch)
        : await createFertilizerRecipeService(db, actor, form)
      const after = projection(await loadFormula(db, collectionId, saved.id))
      await db.auditLog.create({
        data: {
          userId: ctx.user.id,
          collectionId,
          entityType: 'FERTILIZER_RECIPE',
          entityId: saved.id,
          action: row ? 'UPDATE' : 'CREATE',
          summary: op,
          metadata: JSON.stringify({ previewId, reason: p.reason, before, after }),
        },
      })
      return { id: saved.id }
    },
  }
}
