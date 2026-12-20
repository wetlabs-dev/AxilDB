import type { DB, Context } from './record-contracts'
import type { Proposal } from './record-review'
import { zone } from './record-review'
import { scope } from './care-review-spec'
import * as s from './review-calendar-contracts'
import { history } from './review-calendar-history'
import { reviewOccurrences, canRecord } from './review-calendar-tasks'
import { fail } from './contracts'
import { scheduleDigest, scheduleRevision } from '../care-calendar-store'
import { getCareQueue } from '../care-queue'
import {
  forecastConfiguration,
  previewQuietChange,
  saveQuietChange,
} from '../care-forecast-service'
import {
  deconflictionState,
  previewDeconfliction,
  saveResolutions,
} from '../care-deconfliction'
import { carryDate, projectCareOccurrences } from '../care-calendar'
import { careOccurrence } from '../visible-care-service'
import { addCalendarDays, dateInputValue, startOfDayInTimeZone } from '../time'

async function scheduling(db: DB, ctx: Context, collectionId: string) {
  const userId = ctx.user.id,
    timezone = await zone(db, userId)
  const collection = await db.collection.findUniqueOrThrow({
    where: { id: collectionId },
    select: { slug: true },
  })
  const now = new Date()
  return {
    collectionId,
    userId,
    collectionSlug: collection.slug,
    timezone,
    now,
    workflowSessionVerified: true,
    internalWorkflows: true,
    persistQuietPlan: false,
  }
}
export type Schedule = Awaited<ReturnType<typeof scheduling>>
async function bounded(db: DB, collectionId: string) {
  if (
    (await db.plantInstance.count({
      where: { collectionId, status: 'ACTIVE' },
    })) > 5000
  )
    return fail(422, 'collection_too_large_for_queue')
}
async function settings(db: DB, q: Schedule) {
  const config = await forecastConfiguration(db, q)
  const rules = await db.collectionQuietDayShiftRule.findMany({
    where: { collectionId: q.collectionId },
    orderBy: { careType: 'asc' },
  })
  const calendarVersion = scheduleDigest([
    scheduleRevision(config),
    config.quietDays,
    rules,
    Object.entries(config.parents || {}).sort(),
    [...(config.manualResolutions || [])].sort(),
  ])
  return { config, rules, calendarVersion }
}
function slice<T>(
  items: T[],
  { offset, limit }: { offset: number; limit: number }
) {
  const hasMore = offset + limit < items.length
  return {
    total: items.length,
    hasMore,
    nextOffset: hasMore ? offset + limit : null,
    items: items.slice(offset, offset + limit),
  }
}
export async function read(
  db: DB,
  ctx: Context,
  op: string,
  input: unknown
): Promise<unknown> {
  if (op === 'care.events.read') return history(db, input)
  const collectionId = scope.shape.collectionId.parse(
    (input as { collectionId: string }).collectionId
  )
  const q = await scheduling(db, ctx, collectionId)
  const { config, rules, calendarVersion } = await settings(db, q)
  const { timezone, now } = q
  const date = (d: Date) => dateInputValue(d, timezone)
  const header = { timezone, calendarVersion }
  if (op === 'care.calendar.read') {
    const days = await db.collectionQuietDay.findMany({
      where: { collectionId },
      orderBy: { id: 'asc' },
    })
    return {
      ...header,
      rules: rules.map(
        ({
          careType,
          active,
          maxShiftDaysAfter,
          maxShiftDaysBefore,
          defaultShiftDirection,
        }) => ({
          careType,
          active,
          maxShiftDaysAfter,
          maxShiftDaysBefore,
          defaultShiftDirection,
        })
      ),
      ...slice(
        days.map((d) => ({
          id: d.id,
          name: d.name,
          description: d.description,
          active: d.active,
          locationId: d.locationId,
          timezone: d.timezone,
          quietType: d.quietType,
          dayOfWeek: d.dayOfWeek,
          date: d.date && dateInputValue(d.date, d.timezone),
          startDate: d.startDate && dateInputValue(d.startDate, d.timezone),
          endDate: d.endDate && dateInputValue(d.endDate, d.timezone),
        })),
        s.calendar.parse(input)
      ),
    }
  }
  await bounded(db, collectionId)
  if (op === 'care.calendar.conflicts') {
    const state = await deconflictionState(db, q)
    const rows = state.rows.map(
      ({
        key,
        token,
        taskType,
        originalDate,
        projected,
        supported,
        previous,
        next,
      }) => ({
        key,
        token,
        taskType,
        originalDate,
        projected,
        supported,
        previous,
        next,
      })
    )
    return {
      ...header,
      ...slice(rows, s.calendar.parse(input)),
      total: state.total,
      limited: state.total > rows.length,
    }
  }
  if (op !== 'care.forecast.read') return fail(400, 'invalid_operation')
  const p = s.forecast.parse(input)
  const items = await getCareQueue(db, q)
  const ids = [
    ...new Set(
      items.flatMap((i) => (i.plantInstanceId ? [i.plantInstanceId] : []))
    ),
  ]
  if (
    ids.length > 5000 ||
    (await db.plantInstance.count({
      where: { collectionId, id: { in: ids } },
    })) !== ids.length
  )
    return fail(409, 'inconsistent_task_scope')
  const start = startOfDayInTimeZone(now, timezone),
    end = addCalendarDays(start, 7, timezone)
  const current = new Map(items.map((i) => [i.key, i]))
  // Reuse persisted shifts and the original occurrence digest when projecting subsequent visits.
  const rows = projectCareOccurrences(items, config, now)
    .filter(
      (i) => !p.plantInstanceId || i.plantInstanceId === p.plantInstanceId
    )
    .map((i) => current.get(i.key) ?? i)
    .filter((i) => !i.projected || i.dueAt < end)
    .sort(
      (a, b) =>
        a.dueAt.getTime() - b.dueAt.getTime() || a.key.localeCompare(b.key)
    )
  const page = slice(rows, p)
  return {
    ...header,
    today: date(now),
    ...page,
    items: page.items.map((i) => {
      const visit = carryDate(i, config, start, end)
      return {
        key: i.key,
        occurrence: i.projected ? null : careOccurrence(i),
        plantInstanceId: i.plantInstanceId ?? null,
        locationId: i.locationId ?? null,
        taskType: i.taskType,
        source: i.source,
        title: i.title,
        reminderId: i.reminderId ?? null,
        baseDate: date(i.originalDueAt || i.dueAt),
        dueDate: date(i.dueAt),
        visitDate: i.schedulingConflict || visit >= end ? null : date(visit),
        notBeforeDate: i.notBeforeDate ?? null,
        eligibleAt: i.workflowTiming?.eligibleAt ?? null,
        overdueDays: i.overdueDays,
        conflict: Boolean(i.schedulingConflict),
        quietToday: Boolean(i.quietToday),
        projected: Boolean(i.projected),
        canRecord: canRecord(i, q),
        shiftReason: i.quietDayReason ?? null,
        fertilizerRecipeId: i.fertilizerRecipeId ?? null,
      }
    }),
  }
}

export async function review(
  db: DB,
  ctx: Context,
  op: string,
  input: unknown
): Promise<Proposal> {
  const collectionId = scope.shape.collectionId.parse(
    (input as { collectionId: string }).collectionId
  )
  await bounded(db, collectionId)
  const q = await scheduling(db, ctx, collectionId)
  if (!op.startsWith('care.calendar.'))
    return reviewOccurrences(db, ctx, q, op, input)
  const { calendarVersion } = await settings(db, q)
  const today = dateInputValue(q.now, q.timezone)
  if (op === 'care.calendar.change') {
    const p = s.edit.parse(input)
    if (p.calendarVersion !== calendarVersion)
      return fail(409, 'calendar_changed')
    const impact = await previewQuietChange(db, q, p.draft).catch(() =>
      fail(409, 'invalid_calendar_change')
    )
    const { hash, changes, exceptions, careRisks } = impact
    const earlier = changes.filter(
      (c) => c.taskType === 'WATER' && !c.conflict && c.to < c.from
    ).length
    return {
      state: [calendarVersion, hash, changes, exceptions, careRisks],
      summary: [
        q.timezone + ' · ' + today,
        changes.length +
          ' changed tasks · ' +
          impact.earlier +
          ' earlier · ' +
          impact.later +
          ' later · ' +
          exceptions.length +
          ' conflicts',
        ...changes
          .slice(0, 100)
          .map((c) => [c.key, c.from + ' → ' + c.to, c.reason].join(' · ')),
      ],
      warnings: [
        'No care is recorded. Impact includes only your own personal reminders.',
        ...(earlier ? ['Check moisture before watering early.'] : []),
        ...(careRisks.length
          ? [
              careRisks.length +
                ' tasks face an extended interruption. Arrange necessary care.',
            ]
          : []),
        ...(changes.length > 100
          ? ['Only the first 100 changes are displayed.']
          : []),
      ],
      save: async () => {
        await saveQuietChange(db, q, impact)
        await db.auditLog.create({
          data: {
            collectionId,
            userId: q.userId,
            action: 'UPDATE',
            entityType: 'CARE_CALENDAR',
            metadata: JSON.stringify({ draft: p.draft, hash, changes }),
          },
        })
        return { id: collectionId }
      },
    }
  }
  if (op !== 'care.calendar.resolve') return fail(400, 'invalid_operation')
  const p = s.resolve.parse(input)
  if (
    p.calendarVersion !== calendarVersion ||
    new Set(p.selections.map((x) => x.key)).size !== p.selections.length
  )
    return fail(409, 'calendar_changed')
  const preview = await previewDeconfliction(db, q, p.selections)
  if (preview.changed.length || preview.valid.length !== p.selections.length)
    return fail(409, 'occurrence_changed')
  if (
    (preview.exceptions && !p.confirmExceptions) ||
    (preview.earlyWaterings && !p.confirmEarlyWatering)
  )
    return fail(409, 'manual_exception_confirmation_required')
  return {
    state: [
      calendarVersion,
      today,
      preview.hash,
      preview.impact,
      preview.valid.map((v) => careOccurrence(v.item)),
    ],
    summary: preview.valid.map(
      (v) => v.item.key + ' → ' + dateInputValue(v.date, q.timezone)
    ),
    warnings: [
      'Only the reviewed dates change. No care is recorded.',
      ...(preview.exceptions
        ? [preview.exceptions + ' shifts require an exception.']
        : []),
      ...(preview.earlyWaterings
        ? ['Early watering · Check substrate moisture before watering.']
        : []),
    ],
    save: async () => {
      await saveResolutions(db, q, preview)
      return { id: collectionId }
    },
  }
}
