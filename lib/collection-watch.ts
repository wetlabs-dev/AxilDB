import { openStatuses } from '@/lib/plant-issues'
import type { Prisma, PrismaClient } from '@prisma/client'
import { createHash } from 'node:crypto'
import { dateInputValue, timeZoneForPreference, addCalendarDays } from './time'
import { z } from 'zod'
import { frequency, pause } from './collection-watch-contracts'
export { frequency }
type DB = Prisma.TransactionClient

const state = z.object({
  frequency,
  timezone: z.string(),
  next: z.string().nullable(),
  digest: z.string(),
  last: z.string().nullable(),
  count: z.number(),
  revision: z.number().int().nonnegative(),
  configurationRevision: z.number().int().nonnegative().default(0),
  pausedBecause: pause.nullable().default(null),
  message: z.string(),
})
const phase = 'COLLECTION_INTELLIGENCE'
const suggestionType = 'SCHEDULE'
const scope = (collectionId: string, userId: string) => ({
  collectionId,
  phase,
  suggestionType,
  targetEntityId: userId,
})
export async function personalSchedule(db: DB, c: string, userId: string) {
  const rows = await db.aiCuratorSuggestion.findMany({
    where: scope(c, userId),
    select: { id: true, status: true, updatedAt: true, suggestedValue: true },
    take: 2,
  })
  if (rows.length > 1) throw Error('Review duplicate schedules.')
  const row = rows[0]
  if (!row) return null
  const value = state.parse(row.suggestedValue)
  // Older rows only persisted the limit message. Never infer an access loss.
  const pausedBecause =
    value.frequency === 'OFF'
      ? ('OFF' as const)
      : row.status !== 'PAUSED'
      ? null
      : value.pausedBecause ??
        (value.message === 'Watch paused because the review limit was exceeded.'
          ? ('LIMIT' as const)
          : ('UNKNOWN' as const))
  return {
    id: row.id,
    status: row.status,
    updatedAt: row.updatedAt,
    value: { ...value, pausedBecause },
  }
}
export async function savedWatch(db: DB, c: string, userId: string) {
  return (await personalSchedule(db, c, userId))?.value ?? null
}

export async function configureWatch(
  db: DB,
  c: string,
  userId: string,
  value: string,
  previewId?: string
) {
  const where = scope(c, userId)
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
    'schedule:' + c + ':' + userId
  },0))`
  const previous = await personalSchedule(db, c, userId)
  const prior = previous?.value
  const timezone = timeZoneForPreference(
    await db.emailPreference.findUnique({
      where: { userId },
      select: { timezone: true },
    })
  )
  const freq = frequency.parse(value)
  // Keep the last observed sample and change sequence across frequency edits.
  const suggestedValue = {
    frequency: freq,
    timezone,
    next: null,
    digest: prior?.digest ?? '',
    last: prior?.last ?? null,
    count: prior?.count ?? 0,
    revision: prior?.revision ?? 0,
    configurationRevision: (prior?.configurationRevision ?? 0) + 1,
    pausedBecause: freq === 'OFF' ? 'OFF' : null,
    message: freq === 'OFF' ? 'Schedule off.' : 'Waiting for the next check.',
  }
  const data = {
    status: freq === 'OFF' ? 'PAUSED' : 'WATCHING',
    suggestedValue,
  }
  const row = previous
    ? await db.aiCuratorSuggestion.update({
        where: { id: previous.id, updatedAt: previous.updatedAt },
        data,
      })
    : await db.aiCuratorSuggestion.create({
        data: {
          ...where,
          ...data,
          title: 'Collection watch',
          reasoning: 'Missing placements and open issues',
        },
      })
  await db.auditLog.create({
    data: {
      collectionId: c,
      userId,
      action: 'WATCH_SCHEDULE',
      entityType: 'COLLECTION',
      entityId: c,
      metadata: JSON.stringify({
        previewId,
        previousFrequency: prior?.frequency ?? 'OFF',
        ...suggestedValue,
      }),
    },
  })
  return row.id
}

export async function triggerEventWatches(db: DB, collectionIds: string[]) {
  return db.aiCuratorSuggestion.updateMany({
    where: {
      phase,
      suggestionType,
      status: 'WATCHING',
      collectionId: { in: collectionIds },
      suggestedValue: { path: ['frequency'], equals: 'EVENT' },
    },
    data: { status: 'TRIGGERED' },
  })
}
async function pauseWatch(
  db: DB,
  id: string,
  c: string,
  userId: string,
  w: z.infer<typeof state>,
  pausedBecause: 'ACCESS' | 'LIMIT' | 'OFF'
) {
  const message =
    pausedBecause === 'LIMIT'
      ? 'Watch paused because the review limit was exceeded.'
      : pausedBecause === 'ACCESS'
      ? 'Watch paused because access changed.'
      : 'Schedule off.'
  const suggestedValue = { ...w, next: null, pausedBecause, message }
  await db.aiCuratorSuggestion.update({
    where: { id },
    data: { status: 'PAUSED', suggestedValue },
  })
  if (await db.user.findUnique({ where: { id: userId }, select: { id: true } }))
    await db.auditLog.create({
      data: {
        collectionId: c,
        userId,
        action: 'WATCH_PAUSE',
        entityType: 'COLLECTION',
        entityId: c,
        metadata: JSON.stringify(suggestedValue),
      },
    })
  return true
}
export async function watchCycle(db: DB, now = new Date()) {
  const rows = await db.$queryRaw<
    { id: string }[]
  >`SELECT id FROM "AiCuratorSuggestion" WHERE phase='COLLECTION_INTELLIGENCE' AND "suggestionType"='SCHEDULE' AND (status='TRIGGERED' OR status='WATCHING' AND ("suggestedValue"->>'next' IS NULL OR "suggestedValue"->>'next'<=${now.toISOString()})) ORDER BY "updatedAt",id LIMIT 1 FOR UPDATE SKIP LOCKED`
  if (!rows.length) return false
  const row = await db.aiCuratorSuggestion.findUniqueOrThrow({
    where: { id: rows[0].id },
  })
  const c = row.collectionId,
    userId = row.targetEntityId!
  const w = state.parse(row.suggestedValue)
  const admin = await db.user.findFirst({
    where: { id: userId, disabledAt: null, role: 'SERVER_ADMIN' },
    select: { id: true },
  })
  const active = await db.collection.findFirst({
    where: { id: c, status: 'ACTIVE' },
    select: { id: true },
  })
  const member = await db.collectionMembership.findFirst({
    where: {
      collectionId: c,
      userId,
      status: 'ACTIVE',
      role: { in: ['GARDENER', 'MANAGER', 'OWNER', 'ADMIN'] },
      collection: { status: 'ACTIVE' },
      user: { disabledAt: null },
    },
    select: { id: true },
  })
  if (!active || (!member && !admin) || w.frequency === 'OFF') {
    return pauseWatch(
      db,
      row.id,
      c,
      userId,
      w,
      w.frequency === 'OFF' ? 'OFF' : 'ACCESS'
    )
  }
  const plants = await db.plantInstance.findMany({
    where: { collectionId: c, status: 'ACTIVE' },
    take: 5001,
    orderBy: { id: 'asc' },
    select: {
      id: true,
      currentLocationId: true,
      issues: {
        where: { status: { in: openStatuses } },
        select: { id: true, status: true, updatedAt: true },
        orderBy: { id: 'asc' },
        take: 51,
      },
    },
  })
  const overflow =
    plants.length > 5000 || plants.some((p) => p.issues.length > 50)
  if (overflow) return pauseWatch(db, row.id, c, userId, w, 'LIMIT')
  const affected = plants.filter((p) => !p.currentLocationId || p.issues.length)
  const digest = createHash('sha256')
    .update(JSON.stringify(affected))
    .digest('hex')
  const count = affected.length
  const changed = digest !== w.digest && (count > 0 || w.count > 0)
  let next = addCalendarDays(now, w.frequency === 'WEEKLY' ? 7 : 1, w.timezone)
  if (w.frequency === 'MONTHLY') {
    const [year, month, day] = dateInputValue(now, w.timezone)
      .split('-')
      .map(Number)
    next = addCalendarDays(
      now,
      new Date(Date.UTC(year, month, 0)).getUTCDate() -
        day +
        Math.min(day, new Date(Date.UTC(year, month + 1, 0)).getUTCDate()),
      w.timezone
    )
  }
  if (w.frequency === 'EVENT') next = new Date(now.getTime() + 3600000)
  const message = count
    ? count + ' active accessions need placement or issue review.'
    : 'All watched findings resolved.'
  const suggestedValue = {
    ...w,
    pausedBecause: null,
    count,
    digest,
    last: now.toISOString(),
    next: next.toISOString(),
    revision: w.revision + Number(changed),
    message: count
      ? message
      : changed
      ? message
      : 'No open issues or missing placements.',
  }
  await db.aiCuratorSuggestion.update({
    where: { id: row.id },
    data: { suggestedValue, status: 'WATCHING' },
  })
  if (changed)
    await db.auditLog.create({
      data: {
        collectionId: c,
        userId,
        action: 'WATCH_CHANGE',
        entityType: 'COLLECTION',
        entityId: c,
        summary: message,
        metadata: JSON.stringify(suggestedValue),
      },
    })
  return true
}
export async function processWatches(db: PrismaClient) {
  for (let i = 0; i < 5; i++)
    if (!(await db.$transaction((tx) => watchCycle(tx), { timeout: 8000 })))
      break
}
