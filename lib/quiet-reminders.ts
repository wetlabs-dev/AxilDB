import type { Prisma, Reminder } from '@prisma/client'
import { calendarSchedule, type CalendarConfig } from './care-calendar'
import { locationParents } from './quiet-day-visibility'
import { addCalendarDays, calendarDayIndexInTimeZone } from './time'
import { nextOccurrence } from './reminders'
import { scheduleDigest } from './care-calendar-store'

type DB = Prisma.TransactionClient
type Adjustment = { updatedAt: Date; disabled: boolean; snoozedUntil: Date | null; nextDueAt: Date | null }

// A reminder has a clock time as well as a local calendar day. Preserve its
// wall time when moving it. The recurrence anchor is always the original send.
export function reminderWindow(requested: Date, adjustment?: Adjustment | null, lastSentAt?: Date | null) {
  // A one-off schedule adjustment is consumed by a successful send. Do not
  // shift the next recurrence back to the same already delivered date.
  if (adjustment && lastSentAt && adjustment.updatedAt <= lastSentAt)
    return { dueAt: requested, snoozedUntil: null }
  const due = adjustment?.nextDueAt || requested
  const snoozedUntil =
    adjustment?.snoozedUntil && adjustment.snoozedUntil >= due ? adjustment.snoozedUntil : null
  return { dueAt: snoozedUntil || due, snoozedUntil }
}

export function nextReminderAfter(anchor: Date, rule: string | null, timezone: string, now: Date) {
  let next = nextOccurrence(anchor, rule, timezone)
  while (next && next <= now) next = nextOccurrence(next, rule, timezone)
  return next
}

export function reminderEligible(
  requested: Date,
  locationId: string | null,
  config: CalendarConfig,
  now: Date
) {
  if (requested > now) return false
  const [task] = calendarSchedule(
    [
      {
        key: 'delivery',
        source: 'reminder',
        taskType: 'REMINDER',
        manualSchedule: true,
        locationId,
        dueAt: requested,
        href: '',
        title: '',
        reason: '',
        priority: 0,
        overdueDays: 0,
      },
    ],
    config,
    now
  )
  if (task.schedulingConflict || task.quietToday) return false
  const distance =
    calendarDayIndexInTimeZone(task.dueAt, config.timezone) -
    calendarDayIndexInTimeZone(requested, config.timezone)
  return addCalendarDays(requested, distance, config.timezone) <= now
}

export async function reminderAllowed(db: DB, reminder: Reminder, timezone: string, now: Date) {
  const { collectionId, entityId, entityType, nextSendAt } = reminder
  if (reminder.pausedAt || reminder.completedAt || !nextSendAt || nextSendAt > now) return false
  if (!collectionId) return true
  const plant =
    entityId && entityType === 'PLANT_INSTANCE'
      ? await db.plantInstance.findFirst({
          where: { collectionId, id: entityId, status: 'ACTIVE' },
          select: { currentLocationId: true },
        })
      : entityId && entityType === 'BLOOM_EVENT'
      ? (
          await db.bloomEvent.findFirst({
            where: { collectionId, id: entityId, plantInstance: { collectionId } },
            select: { plantInstance: { select: { currentLocationId: true } } },
          })
        )?.plantInstance
      : null
  if (entityId && ['PLANT_INSTANCE', 'BLOOM_EVENT'].includes(entityType || '') && !plant) return false
  const adjustment =
    entityId && entityType === 'PLANT_INSTANCE'
      ? await db.plantCareAdjustment.findUnique({
          where: {
            collectionId_plantInstanceId_taskType: {
              collectionId,
              plantInstanceId: entityId,
              taskType: 'REMINDER',
            },
          },
        })
      : null
  if (adjustment?.disabled) return false
  const [locations, quietDays, rules] = await Promise.all([
    db.location.findMany({ where: { collectionId }, select: { id: true, parentLocationId: true } }),
    db.collectionQuietDay.findMany({ where: { collectionId, active: true } }),
    db.collectionQuietDayShiftRule.findMany({ where: { collectionId, active: true, careType: 'REMINDER' } }),
  ])
  return reminderEligible(
    reminderWindow(nextSendAt, adjustment, reminder.lastSentAt).dueAt,
    plant?.currentLocationId ?? null,
    { parents: locationParents(locations), quietDays, rules, timezone },
    now
  )
}

// Defer without mutating nextSendAt. A cursor over (time, id) remains valid
// when the worker completes or advances other rows in the same batch.
export async function* pendingReminders(db: DB, now: Date) {
  let cursor: { id: string; date: Date } | undefined
  for (;;) {
    const batch: { id: string; nextSendAt: Date | null }[] = await db.reminder.findMany({
      where: {
        completedAt: null,
        pausedAt: null,
        nextSendAt: { lte: now },
        ...(cursor
          ? {
              OR: [{ nextSendAt: { gt: cursor.date } }, { nextSendAt: cursor.date, id: { gt: cursor.id } }],
            }
          : {}),
      },
      select: { id: true, nextSendAt: true },
      orderBy: [{ nextSendAt: 'asc' }, { id: 'asc' }],
      take: 50,
    })
    if (!batch.length) return
    for (const row of batch) {
      cursor = { id: row.id, date: row.nextSendAt! }
      yield row
    }
    if (batch.length < 50) return
  }
}

export async function claimReminder(
  db: DB,
  reminder: Reminder,
  channel: 'push' | 'email',
  recipient: string,
  snapshot?: { emailVerifiedAt: Date | null; emailPreference: { updatedAt: Date } | null }
) {
  const id = scheduleDigest(['reminder', reminder.id, reminder.nextSendAt, channel])
  const current = await db.reminder.findFirst({
    where: {
      id: reminder.id,
      updatedAt: reminder.updatedAt,
      pausedAt: null,
      completedAt: null,
      user: {
        disabledAt: null,
        ...(snapshot
          ? {
              emailVerifiedAt: snapshot.emailVerifiedAt,
              emailPreference: snapshot.emailPreference
                ? { updatedAt: snapshot.emailPreference.updatedAt }
                : null,
            }
          : {}),
        ...(channel === 'email' ? { email: recipient } : {}),
        ...(reminder.collectionId
          ? {
              OR: [
                { memberships: { some: { collectionId: reminder.collectionId, status: 'ACTIVE' } } },
                { reminders: { some: { id: reminder.id, collection: { visibility: 'PUBLIC' } } } },
              ],
            }
          : {}),
      },
    },
    select: { id: true },
  })
  if (!current) return null
  if (reminder.collectionId && reminder.entityType === 'PLANT_INSTANCE' && reminder.entityId &&
    !(await db.plantInstance.findFirst({where:{collectionId:reminder.collectionId,id:reminder.entityId,status:'ACTIVE'},select:{id:true}})))return null
  const count = await db.reminderDelivery.createMany({
    skipDuplicates: true,
    data: [
      {
        id,
        reminderId: reminder.id,
        collectionId: reminder.collectionId,
        userId: reminder.userId,
        recipient,
        subject: reminder.title,
        status: 'PENDING',
        provider: channel,
      },
    ],
  })
  return count.count ? id : null
}
