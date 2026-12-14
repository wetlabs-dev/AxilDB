import type { Prisma } from '@prisma/client'
import { profileImpact } from '../inspection-impact'
import { fail } from './contracts'
import { publicBaseUrl } from './config'
import {
  collectionContext,
  requestHash,
  requireCollectionScope,
  withReceipt,
} from './mutations'
import type { IntegrationContext } from './authorization'
import { operations, type Operation } from './registry'
import * as s from './audit-contracts'
type DB = Prisma.TransactionClient
const _contracts = [
  s.profile,
  s.override,
  s.stop,
  s.location,
  s.guide,
  s.researchJob,
] as const
type Change = ReturnType<(typeof _contracts)[number]['parse']>
const opFor = (id: string) => operations.find((o) => o.id === id)!
async function permission(
  db: DB,
  ctx: IntegrationContext,
  op: Operation,
  c: string
) {
  const actor = await collectionContext(db, ctx, c, 'GARDENER')
  if (
    ['intelLocation', 'intelGuide', 'intelExecute'].includes(op.handler) &&
    actor.role !== 'MANAGER'
  )
    return fail(403, 'manager_required')
  const pair = [
    opFor(op.id.replace(/commit$/, 'preview')),
    opFor(op.id.replace(/preview$/, 'commit')),
  ]
  for (const id of new Set(
    pair.flatMap((o) => [o.id, ...(o.dependencies ?? [])])
  ))
    await requireCollectionScope(db, ctx, opFor(id), c)
}
async function inspect(
  db: DB,
  ctx: IntegrationContext,
  op: Operation,
  params: unknown
) {
  const p = opFor(op.id.replace(/commit$/, 'preview')).inputSchema.parse(
    params
  ) as Change
  const { collectionId: c, recommendationId } = p
  await permission(db, ctx, op, c)
  const { idempotencyKey: _key, ...fields } = p
  const summary = Object.entries(fields).map(([k, v]) => k + ' · ' + String(v))
  const warnings = [
    'Only the reviewed records may change. No physical care will be recorded.',
  ]
  const state: unknown[] = [fields]
  if (recommendationId) {
    await requireCollectionScope(
      db,
      ctx,
      opFor('intelligence.recommendations.read'),
      c
    )
    const r = await db.aiCuratorSuggestion.findFirst({
      where: {
        id: recommendationId,
        collectionId: c,
        phase: 'COLLECTION_INTELLIGENCE',
        suggestionType: 'ADVICE',
        status: 'ACCEPTED',
      },
    })
    if (!r || r.targetEntityId || !r.plantDefinitionId)
      return fail(409, 'recommendation_unavailable')
    const plant =
      'plantInstanceId' in p
        ? await db.plantInstance.findFirst({
            where: { collectionId: c, id: p.plantInstanceId },
            select: { plantDefinitionId: true },
          })
        : null
    const target =
      'definitionId' in p ? p.definitionId : plant?.plantDefinitionId
    if (
      target !== r.plantDefinitionId ||
      r.targetField !==
        ('kind' in p ? 'RESEARCH' : 'dimension' in p ? 'ENVIRONMENT' : 'CARE')
    )
      return fail(409, 'recommendation_target_mismatch')
    state.push(r.updatedAt)
    summary.push('Linked advice · ' + r.title)
  }
  if ('health' in p) {
    const old = p.profileId
      ? await db.inspectionProfile.findFirst({
          where: { id: p.profileId, collectionId: c },
        })
      : null
    if (p.profileId && !old) return fail(404, 'profile_unavailable')
    if (!old && p.archived) return fail(400, 'invalid_profile')
    const impact = old ? await profileImpact(db, c, old.id) : null
    if (impact && impact.targets.length > 100)
      return fail(422, 'impact_too_large')
    state.push(old, impact)
    if (old)
      summary.push(
        'Previously ' +
          old.name +
          ' · ' +
          old.health +
          ' ' +
          old.healthUnit +
          ' / ' +
          old.pest +
          ' ' +
          old.pestUnit,
        ...impact!.targets.map((t) => JSON.stringify(t))
      )
  } else if ('plantInstanceId' in p) {
    const plant = await db.plantInstance.findFirst({
      where: { id: p.plantInstanceId, collectionId: c, status: 'ACTIVE' },
      select: {
        plantId: true,
        updatedAt: true,
        inspectionProfileId: true,
        careCadenceOverrides: { orderBy: { activity: 'asc' } },
        inspectionWatches: { where: { endedAt: null }, orderBy: { id: 'asc' } },
      },
    })
    if (!plant) return fail(404, 'plant_unavailable')
    state.push(plant)
    summary.push('Accession · ' + plant.plantId)
    if ('watchId' in p) {
      const watch = plant.inspectionWatches.find((w) => w.id === p.watchId)
      if (!watch) return fail(404, 'watch_unavailable')
      summary.push('End monitoring · ' + watch.activity)
    } else {
      if (p.change === 'SET' ? !p.unit || !p.interval : p.unit || p.interval)
        return fail(400, 'invalid_override')
      const old = plant.careCadenceOverrides.find(
        (o) => o.activity === p.activity
      )
      if (!old && p.change === 'CLEAR') return fail(409, 'override_missing')
      summary.push(
        'Previous interval · ' +
          (old
            ? old.mode + ' ' + (old.interval ?? '') + ' ' + (old.unit ?? '')
            : 'Inherited')
      )
    }
  } else if ('dimension' in p) {
    if (p.min > p.max || (p.dimension === 'humidity' && p.min < 0))
      return fail(400, 'invalid_range')
    const location = 'locationId' in p
    const row = location
      ? await db.location.findFirst({
          where: { collectionId: c, id: p.locationId },
          include: { environmentProfile: true },
        })
      : await db.plantDefinition.findFirst({
          where: { collectionId: c, id: p.definitionId },
          include: { husbandryGuide: true },
        })
    if (!row) return fail(404, 'target_unavailable')
    const old =
      'environmentProfile' in row ? row.environmentProfile : row.husbandryGuide
    if (
      old &&
      (old.collectionId !== c ||
        ('sourcePlantDefinitionId' in old && old.sourcePlantDefinitionId))
    )
      return fail(409, 'shared_guide')
    const prefix = location
      ? p.dimension
      : 'environment' +
        (p.dimension === 'temperature' ? 'Temperature' : 'Humidity')
    const suffix = p.dimension === 'temperature' ? 'C' : 'Percent'
    const values = old as Record<string, unknown> | null
    summary.push(
      'Previous local range · ' +
        String(values?.[prefix + 'Min' + suffix] ?? 'unknown') +
        ' – ' +
        String(values?.[prefix + 'Max' + suffix] ?? 'unknown')
    )
    warnings.push(
      'Inherited comparisons may change. Verify the supplied evidence independently.'
    )
    state.push(row)
  } else {
    const [allowed] = await db.$queryRaw<
      { ok: boolean }[]
    >`SELECT bool_and(has_column_privilege('axil_worker',attrelid,attnum,'SELECT')) AS ok FROM pg_attribute WHERE attrelid='public."PlantDefinitionCareCadence"'::regclass AND attnum>0 AND NOT attisdropped`
    if (!allowed?.ok) return fail(409, 'cadence_worker_read_required')
    const settings = await db.aiCuratorSettings.findUnique({
      where: { id: 'global' },
    })
    const d = await db.plantDefinition.findFirst({
      where: {
        id: p.definitionId,
        collectionId: c,
        collection: {
          aiFeaturesEnabled: true,
          aiCuratorEnabled: true,
          status: 'ACTIVE',
        },
      },
      select: {
        updatedAt: true,
        careCadences: { orderBy: { activity: 'asc' } },
      },
    })
    if (
      !d ||
      !settings?.enabled ||
      Number(settings.dailyBudgetDollars) <= 0 ||
      Number(settings.monthlyBudgetDollars) <= 0
    )
      return fail(409, 'research_disabled')
    state.push(
      d,
      settings.model,
      settings.dailyBudgetDollars,
      settings.monthlyBudgetDollars
    )
    warnings.push(
      'Queues paid missing-cadence research through the configured Curator provider. Suggestions require separate approval.'
    )
  }
  return { hash: requestHash(state), summary, warnings, p }
}
export async function loadChange(
  db: DB,
  ctx: IntegrationContext,
  op: Operation,
  id: string,
  verify: boolean
) {
  const row = await db.integrationMutationPreview.findFirst({
    where: {
      id,
      userId: ctx.user.id,
      authorizationId: ctx.authorizationId,
      operation: op.id,
    },
  })
  if (!row) return fail(404, 'preview_not_found')
  await permission(db, ctx, op, row.collectionId)
  const p = opFor(op.id.replace(/commit$/, 'preview')).inputSchema.parse(
    row.parameters
  ) as Change
  if (p.recommendationId)
    await requireCollectionScope(
      db,
      ctx,
      opFor('intelligence.recommendations.read'),
      row.collectionId
    )
  if (verify && (await inspect(db, ctx, op, p)).hash !== row.stateHash)
    return fail(409, 'preview_stale')
  return { row, p }
}
async function apply(db: DB, p: Change) {
  const collectionId = p.collectionId
  if ('health' in p) {
    const { profileId, recommendationId: _link, idempotencyKey: _key, ...data } = p
    return profileId
      ? db.inspectionProfile.update({
          where: { id: profileId, collectionId },
          data: { ...data, version: { increment: 1 } },
        })
      : db.inspectionProfile.create({ data })
  }
  if ('watchId' in p)
    return db.inspectionWatch.update({
      where: {
        id: p.watchId,
        plantInstanceId: p.plantInstanceId,
        endedAt: null,
      },
      data: { endedAt: new Date() },
    })
  if ('activity' in p) {
    const key = { plantInstanceId: p.plantInstanceId, activity: p.activity }
    const where = { plantInstanceId_activity: key }
    const data = {
      mode: 'OVERRIDE',
      interval: p.interval,
      unit: p.unit,
      activatedAt: new Date(),
    }
    return p.change === 'CLEAR'
      ? db.plantInstanceCareCadenceOverride.delete({ where })
      : db.plantInstanceCareCadenceOverride.upsert({
          where,
          create: { ...key, ...data },
          update: data,
        })
  }
  if ('locationId' in p) {
    const data =
      p.dimension === 'humidity'
        ? { humidityMinPercent: p.min, humidityMaxPercent: p.max }
        : { temperatureMinC: p.min, temperatureMaxC: p.max }
    return db.locationEnvironmentProfile.upsert({
      where: { locationId: p.locationId },
      create: { collectionId, locationId: p.locationId, ...data },
      update: data,
    })
  }
  if ('dimension' in p) {
    const data =
      p.dimension === 'humidity'
        ? {
            environmentHumidityMinPercent: p.min,
            environmentHumidityMaxPercent: p.max,
          }
        : {
            environmentTemperatureMinC: p.min,
            environmentTemperatureMaxC: p.max,
          }
    return db.plantHusbandryGuide.upsert({
      where: { plantDefinitionId: p.definitionId },
      create: { collectionId, plantDefinitionId: p.definitionId, ...data },
      update: data,
    })
  }
  const { queueReviewedResearch } = await import('../ai-curator')
  return queueReviewedResearch(db, collectionId, p.definitionId)
}
export async function configuration(
  db: DB,
  ctx: IntegrationContext,
  op: Operation,
  input: Record<string, unknown>
) {
  const c = String(input.collectionId)
  await permission(db, ctx, op, c)
  if (input.recommendationId)
    await requireCollectionScope(
      db,
      ctx,
      opFor('intelligence.recommendations.read'),
      c
    )
  if (op.id.endsWith('.commit')) {
    const row = await loadChange(db, ctx, op, String(input.previewId), false)
    if (row.row.collectionId !== c) return fail(404, 'preview_not_found')
  }
  return withReceipt(db, ctx, op, input, async () => {
    if (op.id.endsWith('.preview')) {
      const { hash, summary, warnings } = await inspect(db, ctx, op, input)
      const row = await db.integrationMutationPreview.create({
        data: {
          authorizationId: ctx.authorizationId,
          userId: ctx.user.id,
          operation: op.id.replace(/preview$/, 'commit'),
          collectionId: c,
          parameters: JSON.parse(JSON.stringify(input)),
          stateHash: hash,
          review: { purpose: 'CONFIGURATION', summary, warnings },
          expiresAt: new Date(Date.now() + 900000),
        },
      })
      return {
        status: 'confirmation_required',
        previewId: row.id,
        approvalUrl: publicBaseUrl() + '/account/integrations/review/' + row.id,
        expiresAt: row.expiresAt.toISOString(),
        summary,
        warnings,
      }
    }
    const previewId = String(input.previewId)
    await db.$queryRaw`SELECT id FROM "IntegrationMutationPreview" WHERE id=${previewId} FOR UPDATE`
    const { row, p } = await loadChange(db, ctx, op, previewId, true)
    if (
      row.consumedAt ||
      row.deniedAt ||
      !row.approvedAt ||
      row.expiresAt <= new Date()
    )
      return fail(409, 'approval_required')
    const { id } = await apply(db, p)
    await db.integrationMutationPreview.update({
      where: { id: previewId },
      data: { consumedAt: new Date() },
    })
    if (p.recommendationId)
      await db.aiCuratorSuggestion.update({
        where: {
          id: p.recommendationId,
          collectionId: c,
          status: 'ACCEPTED',
          targetEntityId: null,
        },
        data: { targetEntityId: previewId, targetEntityType: 'IMPLEMENTATION' },
      })
    return { previewId, id, status: 'committed' }
  })
}
