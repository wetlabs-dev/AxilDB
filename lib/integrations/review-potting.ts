import type { DB, Context } from './record-contracts'
import { type Proposal, day, zone, version } from './record-review'
import { lookup } from './care-review-spec'
import { fail } from './contracts'
import * as s from './review-husbandry-contracts'
import { dateInputValue } from '../time'
import { queueRepotting, validateWindowAssignments } from '../repotting'
import { windowOccurrence } from '../repotting-windows'
import { applyCareQueueMutation } from '../care-queue-mutations'
import { collectionContext } from './mutations'
import { operationalRead } from './operations-care'
import { setPlantSubstrate } from '../substrates'
import { emitDomainEvent } from '../events/emit'
async function target(db: DB, collectionId: string, id: string) {
  const plant = await db.plantInstance.findFirst({
    where: { id, collectionId, status: 'ACTIVE', plantDefinition: { collectionId } },
    select: {
      id: true,
      plantId: true,
      updatedAt: true,
      currentSubstrate: true,
      acquisitionDate: true,
      plantDefinition: {
        select: { updatedAt: true, primaryRepottingWindowId: true, alternateRepottingWindowId: true },
      },
    },
  })
  if (!plant || (plant.currentSubstrate && plant.currentSubstrate.collectionId !== collectionId))
    return fail(404, 'plant_unavailable')
  const queue = await db.repottingQueueItem.findMany({
    where: { plantInstanceId: id, status: 'QUEUED' },
    take: 2,
  })
  if (queue.length > 1) return fail(409, 'ambiguous_queue')
  const { primaryRepottingWindowId: primary, alternateRepottingWindowId: alternate } = plant.plantDefinition
  return { plant, queue, primary, alternate }
}
export async function windowRead(db: DB, input: unknown) {
  const { collectionId, id } = lookup.parse(input)
  const { primary, alternate, queue } = await target(db, collectionId, id)
  const rows = await db.repottingWindow.findMany({
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    take: 501,
  })
  if (rows.length > 500) return fail(422, 'catalog_too_large')
  return {
    primary,
    alternate,
    windows: rows.map(({ id, name, startMonth, startDay, endMonth, endDay, isActive, updatedAt }) => ({
      id,
      name,
      startMonth,
      startDay,
      endMonth,
      endDay,
      isActive,
      updatedAt: updatedAt.toISOString(),
    })),
    queue: queue.map((r) => ({
      id: r.id,
      windowId: r.repottingWindowId,
      year: r.scheduledYear,
      updatedAt: r.updatedAt.toISOString(),
    })),
  }
}
export async function repotReview(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const userId = ctx.user.id,
    timezone = await zone(db, userId)
  if (op === 'care.repot.defaults') {
    const { collectionId, id, expectedUpdatedAt, primary, alternate } = s.windows.parse(input)
    const def = await db.plantDefinition.findFirst({
      where: { collectionId, id },
      select: {
        updatedAt: true,
        isValidated: true,
        primaryRepottingWindowId: true,
        alternateRepottingWindowId: true,
      },
    })
    if (!def || def.isValidated) return fail(409, 'definition_unavailable')
    version(def, expectedUpdatedAt)
    try {
      await validateWindowAssignments(db, primary, alternate)
    } catch {
      return fail(400, 'invalid_windows')
    }
    const windows = await db.repottingWindow.findMany({
      where: { id: { in: [primary, alternate].flatMap((k) => (k ? [k] : [])) } },
      orderBy: { id: 'asc' },
    })
    const plants = await db.plantInstance.findMany({
      where: { plantDefinitionId: id },
      take: 501,
      orderBy: { id: 'asc' },
      select: { id: true, collectionId: true, updatedAt: true },
    })
    if (plants.length > 500 || plants.some((p) => p.collectionId !== collectionId))
      return fail(409, 'unavailable_impact')
    return {
      state: [def, windows, plants],
      summary: [
        'Change future defaults only. Existing queued assessments stay scheduled.',
        ...windows.map((w) => w.id + ' · ' + w.name),
        ...plants.map((p) => p.id),
      ],
      save: () =>
        db.plantDefinition.update({
          where: { id },
          data: { primaryRepottingWindowId: primary, alternateRepottingWindowId: alternate },
        }),
    }
  }
  if (op === 'care.repot.queue') {
    const p = s.plan.parse(input)
    const { id, collectionId, windowId, year, action, queueItem, notes } = p
    const row = await target(db, collectionId, id)
    version(row.plant, p.expectedUpdatedAt)
    const old = row.queue[0]
    if (action === 'QUEUE' ? old || queueItem : !old || !queueItem || old.id !== queueItem.id)
      return fail(409, 'queue_changed')
    if (queueItem) version(old, queueItem.expectedUpdatedAt)
    const window = windowId
      ? await db.repottingWindow.findFirst({ where: { id: windowId, isActive: true } })
      : null
    if (
      action === 'CANCEL'
        ? windowId || year || notes
        : !window || !year || windowOccurrence(window, year, timezone).endDate < new Date()
    )
      return fail(400, 'invalid_window')
    return {
      state: [row, timezone, window],
      summary: [row.plant.plantId, window?.name ?? 'Cancel pending assessment'],
      save: async () => {
        if (action === 'QUEUE')
          return queueRepotting(db, { collectionId, instanceId: id, windowId, year, timezone, notes })
        return db.repottingQueueItem.update({
          where: { id: old.id, status: 'QUEUED' },
          data:
            action === 'CANCEL'
              ? { status: 'CANCELED', canceledAt: new Date() }
              : {
                  repottingWindowId: windowId,
                  scheduledYear: year,
                  assignmentSnapshot: { primary: row.primary, alternate: row.alternate },
                  notes,
                },
        })
      },
    }
  }
  const p = op === 'care.repot.report' ? s.repots.parse(input) : s.assign.parse(input)
  const { collectionId, mode, recipeVersionId, description, notes } = p
  const when = 'plants' in p ? p.performedDate : p.effectiveDate
  const date = day(when, timezone)
  const plants = 'plants' in p ? p.plants : [p]
  if (
    new Set(plants.map((x) => x.id)).size !== plants.length ||
    !!recipeVersionId !== (mode === 'RECIPE') ||
    (description && !['RECEIVED_SUBSTRATE', 'CUSTOM_UNKNOWN'].includes(mode))
  )
    return fail(400, 'invalid_substrate_request')
  const mix = recipeVersionId
    ? await operationalRead(db, userId, 'scaleMix', {
        collectionId,
        versionId: recipeVersionId,
        volume: 1,
        unit: 'L',
      })
    : null
  const state: unknown[] = [timezone, mix],
    summary: string[] = [when + ' · ' + timezone]
  for (const { id, expectedUpdatedAt } of plants) {
    const row = await target(db, collectionId, id)
    version(row.plant, expectedUpdatedAt)
    const last = await db.plantCareEvent.findFirst({
      where: { collectionId, plantInstanceId: id, eventType: 'REPOTTED' },
      orderBy: [{ performedAt: 'desc' }, { id: 'desc' }],
    })
    const adjustment = await db.plantCareAdjustment.findFirst({
      where: { collectionId, plantInstanceId: id, taskType: 'REPOT' },
    })
    if (
      [row.plant.acquisitionDate, row.plant.currentSubstrate?.startedAt].some(
        (d) => d && dateInputValue(d, timezone) > when
      ) ||
      (last &&
        (dateInputValue(last.performedAt, timezone) > when ||
          ('plants' in p && dateInputValue(last.performedAt, timezone) === when)))
    )
      return fail(409, 'invalid_or_duplicate_date')
    state.push([row, last, adjustment])
    summary.push(
      row.plant.plantId +
        ' · ' +
        (row.plant.currentSubstrate?.substrateMode ?? 'Unknown') +
        ' → ' +
        mode +
        ('plants' in p && row.queue.length ? ' · completes queued assessment' : '')
    )
  }
  if (!('plants' in p)) {
    const plantInstanceId = p.id
    return {
      state,
      summary,
      save: async () => {
        const changed = await setPlantSubstrate(db, {
          collectionId,
          plantInstanceId,
          mode,
          recipeVersionId,
          description,
          notes,
          startedAt: date,
          reason: p.reason,
          changedByUserId: userId,
        })
        const eventType =
          mode === 'RECEIVED_SUBSTRATE'
            ? 'plant.received_substrate_recorded'
            : changed.previous
            ? 'plant.substrate_changed'
            : 'plant.substrate_assigned'
        await emitDomainEvent(db, {
          eventType,
          collectionId,
          aggregateId: plantInstanceId,
          occurredAt: date,
          actor: { id: userId, role: ctx.user.role },
          idempotencyKey: 'plant:' + plantInstanceId + ':substrate:' + changed.history.id,
          payload: {
            subjectId: plantInstanceId,
            recordId: changed.history.id,
            recordType: 'PlantSubstrateHistory',
            previousMode: changed.previous?.substrateMode,
            previousRecipeVersionId: changed.previous?.substrateRecipeVersionId,
            newMode: mode,
            newRecipeVersionId: changed.recipeVersion?.id,
            displayName: mode.replaceAll('_', ' '),
          },
        })
        return { id: changed.history.id }
      },
    }
  }
  return {
    state,
    summary,
    warnings: [
      'Records repotting and substrate history for all listed accessions and clears repotting adjustments.',
    ],
    save: async () => {
      const actor = await collectionContext(db, ctx, collectionId, 'LOGGER')
      const ids: string[] = []
      for (const { id } of plants) {
        const fd = new FormData()
        for (const [k, v] of Object.entries({
          taskType: 'REPOT',
          plantInstanceId: id,
          substrateMode: mode,
          substrateRecipeVersionId: recipeVersionId,
          receivedSubstrateDescription: description,
          notes,
          performedAt: when,
          queueCompletion: 'on',
        }))
          if (v) fd.set(k, v)
        const result = await applyCareQueueMutation(db, actor, 'complete', fd)
        if (!result.eventId) return fail(409, 'repotting_not_recorded')
        ids.push(result.eventId)
      }
      return { id: ids[0] }
    },
  }
}
