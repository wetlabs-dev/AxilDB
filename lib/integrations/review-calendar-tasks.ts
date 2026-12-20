import { measuredFields } from './fertilizer-measurements'
import type { DB, Context } from './record-contracts'
import type { Proposal } from './record-review'
import type { Schedule } from './review-calendar'
import * as s from './review-calendar-contracts'
import { fail } from './contracts'
import { collectionContext } from './mutations'
import { scheduleRevision } from '../care-calendar-store'
import { getCareQueue, type CareQueueItem } from '../care-queue'
import { careOccurrence } from '../visible-care-service'
import { visibleCareUnavailable } from '../visible-care'
import { forecastConfiguration } from '../care-forecast-service'
import { syncDestination } from '../care-sync-review'
import { saveScheduleSync } from '../care-sync-store'
import { parseTargetDueAt } from '../care-scheduling'
import {
  addCalendarDays,
  calendarDayIndexInTimeZone,
  dateInputValue,
  endOfDayInTimeZone,
} from '../time'
import { descendantLocationIds } from '../locations'
import { applyCareQueueMutation } from '../care-queue-mutations'
import { lockCarePlants } from '../bulk-care'
import { operationalRead } from './operations-care'

type Visible = ReturnType<typeof s.visible.parse>
type Entry = Visible['entries'][number]
type Ref = Pick<Entry, 'key' | 'occurrence' | 'plantInstanceId'>
function routine(i: CareQueueItem) {
  return (
    i.source === 'derived' &&
    !!i.plantInstanceId &&
    !i.conditionId &&
    !i.projected &&
    !i.completedAt &&
    [
      'WATER',
      'PRUNE',
      'FERTILIZE',
      'REPOT',
      'BLOOM_CHECK',
      'PROPAGATION_CHECK',
      'HEALTH_CHECK',
      'PEST_CHECK',
    ].includes(i.taskType)
  )
}
export function canRecord(i: CareQueueItem, q: Schedule) {
  return (
    routine(i) &&
    !visibleCareUnavailable(i, endOfDayInTimeZone(q.now, q.timezone)) &&
    (!i.notBeforeDate || i.notBeforeDate <= dateInputValue(q.now, q.timezone))
  )
}
async function selection(
  db: DB,
  q: Schedule,
  entries: Ref[],
  location?: { locationId?: string; includeNested: boolean }
) {
  const { collectionId } = q
  if (new Set(entries.map((e) => e.key)).size !== entries.length)
    return fail(400, 'duplicate_occurrence')
  const all = await getCareQueue(db, q)
  const byKey = new Map(all.map((i) => [i.key, i]))
  const items = entries.map((e) => {
    const i = byKey.get(e.key)
    if (
      !i ||
      careOccurrence(i) !== e.occurrence ||
      (i.plantInstanceId ?? null) !== e.plantInstanceId ||
      i.missingLocationLink
    )
      return fail(409, 'occurrence_changed')
    return i
  })
  const pairs = new Set(items.map((i) => i.plantInstanceId + ':' + i.taskType))
  if (
    pairs.size !== items.length ||
    all.some(
      (i) =>
        !i.conditionId &&
        i.source === 'derived' &&
        pairs.has(i.plantInstanceId + ':' + i.taskType) &&
        !items.includes(i)
    )
  )
    return fail(409, 'ambiguous_task')
  const ids = [
    ...new Set(
      items.flatMap((i) => (i.plantInstanceId ? [i.plantInstanceId] : []))
    ),
  ]
  const plants = await db.plantInstance.findMany({
    where: {
      id: { in: ids },
      collectionId,
      status: 'ACTIVE',
      plantDefinition: { collectionId },
    },
    select: {
      id: true,
      plantId: true,
      currentLocationId: true,
      updatedAt: true,
    },
    orderBy: { id: 'asc' },
  })
  if (plants.length !== ids.length) return fail(409, 'plant_unavailable')
  if (location?.includeNested && !location.locationId)
    return fail(400, 'location_required')
  if (location?.locationId) {
    const locations = await db.location.findMany({
      where: { collectionId },
      select: { id: true, parentLocationId: true },
    })
    const allowed = location.includeNested
      ? descendantLocationIds(location.locationId, locations)
      : new Set<string>()
    allowed.add(location.locationId)
    if (
      !locations.some((l) => l.id === location.locationId) ||
      plants.some(
        (p) => !p.currentLocationId || !allowed.has(p.currentLocationId)
      )
    )
      return fail(409, 'location_changed')
  }
  const adjustments = (
    await db.plantCareAdjustment.findMany({
      where: { collectionId, plantInstanceId: { in: ids } },
      orderBy: { id: 'asc' },
    })
  ).filter((a) => pairs.has(a.plantInstanceId + ':' + a.taskType))
  const calendar = await forecastConfiguration(db, q)
  const today = dateInputValue(q.now, q.timezone)
  const state: unknown[] = [
    today,
    q.timezone,
    scheduleRevision(calendar),
    plants,
    adjustments,
    items.map((i) => [careOccurrence(i), i.notBeforeDate, i.title]),
  ]
  return { items, state, calendar, adjustments, today, ids }
}

export async function reviewOccurrences(
  db: DB,
  ctx: Context,
  q: Schedule,
  op: string,
  input: unknown
): Promise<Proposal> {
  const { collectionId, timezone, userId, now } = q
  const actor = await collectionContext(
    db,
    ctx,
    collectionId,
    op === 'care.visible.record' ? 'GARDENER' : 'LOGGER'
  )
  const date = (d: Date) => dateInputValue(d, timezone)
  if (op === 'care.forecast.snooze') {
    const p = s.snooze.parse(input)
    const {
      items: [i],
      state,
      calendar,
      adjustments,
    } = await selection(db, q, [p])
    const target = addCalendarDays(now, p.days, timezone)
    if ((!routine(i) && !i.reminderId) || date(target) <= date(i.dueAt))
      return fail(409, 'invalid_snooze')
    const destination = syncDestination(
      i.locationId ?? null,
      i.taskType,
      target,
      calendar,
      i
    )
    const summary = [
      i.key +
        ' · ' +
        date(i.dueAt) +
        ' → ' +
        date(destination.dueAt) +
        ' · ' +
        timezone,
    ]
    if (destination.schedulingConflict) return fail(409, 'scheduling_conflict')
    if (i.reminderId) {
      // A plant-wide REMINDER adjustment would affect other members. Defer only this owner's one-time send.
      const reminder = await db.reminder.findFirst({
        where: {
          collectionId,
          id: i.reminderId,
          userId,
          pausedAt: null,
          completedAt: null,
          rrule: null,
        },
      })
      if (
        !reminder ||
        adjustments.some((a) => a.nextDueAt || a.snoozedUntil) ||
        (reminder.entityType &&
          !['PLANT_INSTANCE', 'BLOOM_EVENT'].includes(reminder.entityType))
      )
        return fail(409, 'reminder_not_adjustable')
      const requested = reminder.nextSendAt ?? reminder.dueAt
      const days =
        calendarDayIndexInTimeZone(target, timezone) -
        calendarDayIndexInTimeZone(requested, timezone)
      const dueAt = addCalendarDays(requested, days, timezone)
      if (date(dueAt) !== date(target))
        return fail(409, 'invalid_reminder_date')
      state.push(reminder, dueAt)
      return {
        state,
        summary,
        save: async () =>
          db.reminder.update({
            where: {
              id: reminder.id,
              userId,
              collectionId,
              updatedAt: reminder.updatedAt,
            },
            data: { dueAt, nextSendAt: dueAt },
            select: { id: true },
          }),
      }
    }
    return {
      state,
      summary,
      save: async () => {
        const fd = new FormData()
        fd.set('plantInstanceId', i.plantInstanceId!)
        fd.set('taskType', i.taskType)
        fd.set('days', String(p.days))
        await applyCareQueueMutation(db, actor, 'snooze', fd)
        return { id: i.plantInstanceId! }
      },
    }
  }
  if (op === 'care.forecast.sync') {
    const p = s.sync.parse(input)
    const { items, state, calendar, adjustments, today } = await selection(
      db,
      q,
      p.entries,
      p
    )
    const targetDueAt = parseTargetDueAt(p.targetDate, p.targetTime, timezone)
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(targetDueAt)
    if (
      date(targetDueAt) !== p.targetDate ||
      time !== p.targetTime ||
      p.targetDate < today
    )
      return fail(400, 'invalid_target_date')
    const adjustmentByKey = new Map(
      adjustments.map((a) => [a.plantInstanceId + ':' + a.taskType, a])
    )
    const summary = [
      timezone +
        ' · Next occurrence only. Cadence changes require separate review.',
    ]
    const targets = items.map((i) => {
      if (
        !routine(i) ||
        ['REPOT', 'PRUNE'].includes(i.taskType) ||
        (i.notBeforeDate && i.notBeforeDate > p.targetDate)
      )
        return fail(409, 'schedule_unavailable')
      const destination = syncDestination(
        i.locationId ?? null,
        i.taskType,
        targetDueAt,
        calendar,
        i
      )
      if (destination.schedulingConflict)
        return fail(409, 'scheduling_conflict')
      const skipped =
        !p.createMissing &&
        !adjustmentByKey.has(i.plantInstanceId + ':' + i.taskType)
      summary.push(
        i.key +
          ' · ' +
          (skipped
            ? 'Skipped because no adjustment exists'
            : date(i.dueAt) + ' → ' + date(destination.dueAt))
      )
      return { plant: { id: i.plantInstanceId! }, careType: i.taskType }
    })
    return {
      state,
      summary,
      save: async () =>
        saveScheduleSync(db, {
          collectionId,
          userId,
          email: ctx.user.email,
          locationId: p.locationId ?? null,
          includeNested: p.includeNested,
          targetDueAt,
          timezone,
          careTypes: [...new Set(targets.map((t) => t.careType))],
          syncCadence: false,
          createMissing: p.createMissing,
          cadenceDays: 0,
          notes: p.reason,
          targets,
          adjustmentByKey,
        }),
    }
  }
  if (op !== 'care.visible.record') return fail(400, 'invalid_operation')
  const p = s.visible.parse(input)
  const { items, state, today, ids } = await selection(db, q, p.entries, p)
  if (p.entries.every((e) => e.skipReason)) return fail(400, 'empty_care_batch')
  const summary = [today + ' · ' + timezone]
  const recipes = new Set<string>()
  const forms: FormData[] = []
  for (const [index, i] of items.entries()) {
    const e = p.entries[index]
    if (!routine(i)) return fail(409, 'unsupported_task')
    const form = new FormData()
    forms.push(form)
    if (e.skipReason) {
      if (e.fertilizer || e.substrate || e.notes)
        return fail(400, 'unexpected_skip_fields')
      summary.push(e.key + ' · Skipped · ' + e.skipReason)
      continue
    }
    if (!canRecord(i, q)) return fail(409, 'occurrence_unavailable')
    if (
      (e.fertilizer && i.taskType !== 'FERTILIZE') ||
      Boolean(e.substrate) !== (i.taskType === 'REPOT')
    )
      return fail(400, 'invalid_task_details')
    form.set('taskType', i.taskType)
    form.set('plantInstanceId', i.plantInstanceId!)
    form.set('queueCompletion', 'on')
    form.set('notes', [p.sharedNote, e.notes].filter(Boolean).join('\n\n'))
    if (i.bloomEventId) form.set('bloomEventId', i.bloomEventId)
    if (i.taskType === 'FERTILIZE') {
      const recipeId = i.fertilizerRecipeId
      if (!recipeId) return fail(409, 'recipe_unavailable')
      recipes.add(recipeId)
      form.set('fertilizerRecipeId', recipeId)
      measuredFields(form, e.fertilizer)
    }
    if (e.substrate)
      state.push(
        await repotDetails(db, q, i.plantInstanceId!, e.substrate, form)
      )
    summary.push(
      [i.key, i.title, i.fertilizerRecipeName, i.quietDayReason]
        .filter(Boolean)
        .join(' · ')
    )
  }
  if (recipes.size) {
    const rows = await db.fertilizerRecipe.findMany({
      where: {
        collectionId,
        id: { in: [...recipes] },
        active: true,
        archivedAt: null,
        supersededById: null,
        draft: false,
      },
      include: {
        products: { include: { product: true }, orderBy: { id: 'asc' } },
      },
      orderBy: { id: 'asc' },
    })
    if (
      rows.length !== recipes.size ||
      rows.some((r) =>
        r.products.some(
          (p) => p.product.collectionId !== collectionId || !p.product.active
        )
      )
    )
      return fail(409, 'recipe_unavailable')
    state.push(rows)
  }
  state.push(
    await db.plantCareEvent.groupBy({
      by: ['plantInstanceId'],
      where: { collectionId, plantInstanceId: { in: ids } },
      _count: true,
      _max: { performedAt: true },
      orderBy: { plantInstanceId: 'asc' },
    })
  )
  return {
    state,
    summary,
    warnings: [
      'Confirm only work completed today. A skip leaves the task outstanding.',
    ],
    save: async (previewId) => {
      await lockCarePlants(db, collectionId, ids)
      const results: {
        key: string
        status: 'completed' | 'skipped'
        eventId: string | null
      }[] = []
      for (const [index, e] of p.entries.entries()) {
        if (e.skipReason) {
          results.push({ key: e.key, status: 'skipped', eventId: null })
          continue
        }
        const row = await applyCareQueueMutation(
          db,
          actor,
          'complete',
          forms[index]
        )
        if (
          !row.eventId ||
          row.skipped ||
          !row.performedAt ||
          date(new Date(row.performedAt)) !== today
        )
          return fail(409, 'occurrence_changed')
        results.push({ key: e.key, status: 'completed', eventId: row.eventId })
      }
      await db.auditLog.create({
        data: {
          collectionId,
          userId,
          action: 'CREATE',
          entityType: 'PLANT_CARE_BATCH',
          entityId: previewId,
          metadata: JSON.stringify({
            results,
            skips: p.entries
              .filter((e) => e.skipReason)
              .map((e) => ({ key: e.key, reason: e.skipReason })),
          }),
        },
      })
      return { id: previewId, results }
    },
  }
}

async function repotDetails(
  db: DB,
  q: Schedule,
  plantInstanceId: string,
  substrate: NonNullable<Entry['substrate']>,
  form: FormData
) {
  const { collectionId } = q
  const { mode, versionId, description, notes } = substrate
  if (
    (mode === 'RECIPE') !== !!versionId ||
    (description && !['RECEIVED_SUBSTRATE', 'CUSTOM_UNKNOWN'].includes(mode))
  )
    return fail(400, 'invalid_substrate')
  const mix = versionId
    ? await operationalRead(db, q.userId, 'scaleMix', {
        collectionId,
        versionId,
        volume: 1,
        unit: 'L',
      })
    : null
  const plant = await db.plantInstance.findUniqueOrThrow({
    where: { id: plantInstanceId, collectionId },
    select: { currentSubstrate: true, acquisitionDate: true },
  })
  const queue = await db.repottingQueueItem.findMany({
    where: { plantInstanceId, status: 'QUEUED' },
  })
  const last = await db.plantCareEvent.findFirst({
    where: { plantInstanceId, collectionId, eventType: 'REPOTTED' },
    orderBy: { performedAt: 'desc' },
  })
  if (
    queue.length > 1 ||
    (plant.currentSubstrate &&
      plant.currentSubstrate.collectionId !== collectionId) ||
    [plant.acquisitionDate, plant.currentSubstrate?.startedAt].some(
      (d) => d && d > q.now
    ) ||
    (last &&
      dateInputValue(last.performedAt, q.timezone) >=
        dateInputValue(q.now, q.timezone))
  )
    return fail(409, 'invalid_repotting_state')
  form.set('substrateMode', mode)
  if (versionId) form.set('substrateRecipeVersionId', versionId)
  if (description) form.set('receivedSubstrateDescription', description)
  if (notes) form.set('substrateNotes', notes)
  return [plant, queue, last, mix]
}
