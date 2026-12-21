import { emitDomainEvent } from '../events/emit'
import { rankedSubstrate } from '../substrate-recommendations'
import type { DB, Context } from './record-contracts'
import { fail } from './contracts'
import { version, type Proposal } from './record-review'
import * as s from './preference-contracts'
import { readMix } from './mix-records'

type Scope = ReturnType<typeof s.preferences.parse>
async function load(db: DB, scope: Scope) {
  const { collectionId, plantDefinitionId } = scope
  const definition = await db.plantDefinition.findFirst({
    where: { id: plantDefinitionId, OR: [{ collectionId }, { collectionId: null, isValidated: true }] },
    select: { id: true, updatedAt: true, collectionId: true, genus: true, species: true, cultivarName: true },
  })
  if (!definition) return fail(404, 'resource_not_found')
  const rows = await db.plantDefinitionSubstrateRecommendation.findMany({
    where: scope,
    orderBy: [{ rank: 'asc' }, { id: 'asc' }],
    take: 101,
    include: { recipeVersion: { include: { recipe: true, activeForRecipe: { select: { id: true } } } } },
  })
  if (rows.length > 100) return fail(409, 'preference_limit')
  const items = rows.map((row) => {
    const v = row.recipeVersion,
      family = v.recipe
    if (
      v.collectionId !== collectionId ||
      family.collectionId !== collectionId ||
      (v.activeForRecipe && v.activeForRecipe.id !== family.id)
    )
      return fail(409, 'review_mix_dependencies')
    return {
      id: row.id,
      rank: row.rank,
      suitability: row.suitability,
      notes: row.notes,
      source: row.source,
      confidence: row.confidence,
      updatedAt: row.updatedAt.toISOString(),
      versionId: v.id,
      versionNumber: v.versionNumber,
      familyId: family.id,
      name: family.name,
      status: v.status,
      current: v.status === 'ACTIVE' && !family.archivedAt && family.activeVersionId === v.id,
    }
  })
  return { definition, items }
}
type Choice = { rank: number; current: boolean; suitability: string; versionId: string }
function choice(items: Choice[]) {
  return rankedSubstrate(
    items
      .filter((i) => i.current && i.suitability === 'RECOMMENDED')
      .sort((a, b) => a.rank - b.rank)
      .map((i) => ({ rank: i.rank, substrateRecipeVersionId: i.versionId }))
  )
}
export async function readPreferences(db: DB, input: unknown) {
  const scope = s.preferences.parse(input)
  const { items } = await load(db, scope)
  return { plantDefinitionId: scope.plantDefinitionId, items, ...choice(items) }
}

export async function reviewPreferences(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const request =
    op === 'recipes.preferences.accept'
      ? s.acceptSuggestions.parse(input)
      : op === 'recipes.preferences.add'
      ? s.addPreference.parse(input)
      : op === 'recipes.preferences.edit'
      ? s.editPreference.parse(input)
      : op === 'recipes.preferences.remove'
      ? s.removePreference.parse(input)
      : fail(400, 'invalid_operation')
  const { collectionId, plantDefinitionId } = request,
    scope = { collectionId, plantDefinitionId }
  const { definition, items } = await load(db, scope)
  const enrollments = await db.protocolEnrollment.findMany({
    where: { collectionId, plant: { collectionId, plantDefinitionId }, endedAt: null },
    select: {
      id: true,
      version: true,
      status: true,
      plantInstanceId: true,
      visits: {
        where: { exitedAt: null },
        take: 2,
        orderBy: { id: 'asc' },
        select: { id: true, context: true },
      },
    },
    orderBy: { id: 'asc' },
    take: 101,
  })
  if (enrollments.length > 100 || enrollments.some((e) => e.visits.length > 1))
    return fail(409, 'review_protocol_targets')
  const target = 'id' in request ? items.find((row) => row.id === request.id) : undefined
  if ('id' in request) {
    if (!target) return fail(404, 'resource_not_found')
    version({ updatedAt: new Date(target.updatedAt) }, request.expectedUpdatedAt)
  }
  const patch = 'fields' in request ? request.fields : null
  if (patch && (!Object.keys(patch).length || !target?.current)) return fail(409, 'review_preference')
  const additions =
    'suggestions' in request
      ? request.suggestions
      : 'versionId' in request
      ? [
          {
            versionId: request.versionId,
            rank: request.rank,
            suitability: request.suitability,
            notes: request.notes,
            confidence: null,
          },
        ]
      : []
  const ids = additions.map((a) => a.versionId)
  if (
    items.length + ids.length > 100 ||
    new Set(ids).size !== ids.length ||
    items.some((i) => ids.includes(i.versionId))
  )
    return fail(409, 'review_preference')
  const mixes = []
  for (const versionId of target && patch ? [target.versionId] : ids) {
    const mix = await readMix(db, ctx, 'recipes.mix.read', { collectionId, versionId })
    if (
      !('components' in mix) ||
      mix.status !== 'ACTIVE' ||
      mix.family.archivedAt ||
      mix.family.activeVersionId !== versionId ||
      !mix.components.length ||
      mix.components.some((c) => !c.active)
    )
      return fail(409, 'review_mix_dependencies')
    mixes.push(mix)
  }
  const projected: Choice[] = items.filter((row) => row !== target)
  if (target && patch) projected.push({ ...target, ...patch })
  projected.push(...additions.map((a) => ({ ...a, current: true })))
  const before = choice(items),
    after = choice(projected)
  const source = 'suggestions' in request ? 'EXTERNAL_SUGGESTION' : 'MANUAL'
  const summary = [
    [definition.genus, definition.species, definition.cultivarName].filter(Boolean).join(' '),
    ...mixes.map((m) => m.family.name + ' v' + m.versionNumber + ' · ' + m.id),
    ...(target ? ['Current preference · ' + JSON.stringify(target)] : ['Source · ' + source]),
    'Workflow choice · ' +
      (before.workflowVersionId ?? 'none') +
      ' → ' +
      (after.workflowVersionId ?? 'review required'),
    'Open enrollments · ' + enrollments.length,
  ]
  return {
    state: { definition, items, enrollments, mixes },
    summary,
    warnings: [
      'This changes recommendations only. Existing assignments and pinned Workflow choices stay in place.',
      ...(after.topRankTied
        ? ['Top recommended versions are tied. Resolve the tie before automatic selection.']
        : []),
    ],
    save: async (previewId) => {
      const saved: string[] = []
      if (target) {
        const where = { id: target.id, ...scope, updatedAt: new Date(target.updatedAt) }
        if (patch) await db.plantDefinitionSubstrateRecommendation.update({ where, data: patch })
        else await db.plantDefinitionSubstrateRecommendation.delete({ where })
        saved.push(target.id)
      } else {
        for (const a of additions) {
          const row = await db.plantDefinitionSubstrateRecommendation.create({
            data: {
              ...scope,
              substrateRecipeVersionId: a.versionId,
              rank: a.rank,
              suitability: a.suitability,
              notes: a.notes,
              confidence: a.confidence,
              source,
            },
          })
          saved.push(row.id)
        }
      }
      await emitDomainEvent(db, {
        collectionId,
        actor: { id: ctx.user.id, role: ctx.user.role },
        aggregateId: plantDefinitionId,
        eventType: patch
          ? 'definition.updated'
          : target
          ? 'plant_definition.substrate_recommendation_removed'
          : 'plant_definition.substrate_recommendation_added',
        idempotencyKey: 'substrate-preferences:' + previewId,
        payload: {
          subjectId: plantDefinitionId,
          recordType: 'PlantDefinitionSubstrateRecommendation',
          recordId: saved[0],
          recipeVersionIds: target ? [target.versionId] : ids,
        },
      })
      await db.auditLog.create({
        data: {
          collectionId,
          userId: ctx.user.id,
          action: target ? (patch ? 'UPDATE' : 'DELETE') : 'CREATE',
          entityType: 'PLANT_DEFINITION_SUBSTRATE_RECOMMENDATION',
          entityId: plantDefinitionId,
          summary: op,
          metadata: JSON.stringify({
            previewId,
            saved,
            before: target ?? null,
            patch,
            additions,
            source: target?.source ?? source,
          }),
        },
      })
      return { id: saved.length === 1 ? saved[0] : plantDefinitionId }
    },
  }
}
