import { openStatuses } from '@/lib/plant-issues'
import type { Prisma, PrismaClient } from '@prisma/client'
import { createHash } from 'node:crypto'
import { dateInputValue, timeZoneForPreference, addCalendarDays } from './time'
import { z } from 'zod'
type DB = Prisma.TransactionClient
export const frequency = z.enum(['OFF', 'DAILY', 'WEEKLY', 'MONTHLY', 'EVENT'])
const state = z.object({
  frequency,
  timezone: z.string(),
  next: z.string().nullable(),
  digest: z.string(),
  last: z.string().nullable(),
  count: z.number(),
  revision: z.number(),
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
export async function savedWatch(db: DB, c: string, userId: string) {
  const row = await db.aiCuratorSuggestion.findFirst({
    where: scope(c, userId),
  })
  return row ? state.parse(row.suggestedValue) : null
}
export async function configureWatch(
  db: DB,
  c: string,
  userId: string,
  value: string
) {
  const where = scope(c, userId)
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
    'schedule:' + c + ':' + userId
  },0))`
  const existing = await db.aiCuratorSuggestion.findFirst({ where })
  const timezone = timeZoneForPreference(
    await db.emailPreference.findUnique({ where: { userId } })
  )
  const freq = frequency.parse(value)
  const suggestedValue = {
    frequency: freq,
    timezone,
    next: null,
    digest: '',
    last: null,
    count: 0,
    revision: 0,
    message: '',
  }
  const data = {
    status: freq === 'OFF' ? 'PAUSED' : 'WATCHING',
    suggestedValue,
  }
  if (existing)
    await db.aiCuratorSuggestion.update({ where: { id: existing.id }, data })
  else
    await db.aiCuratorSuggestion.create({
      data: {
        ...where,
        ...data,
        title: 'Collection watch',
        reasoning: 'Missing placements and open issues',
      },
    })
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
    await db.aiCuratorSuggestion.update({
      where: { id: row.id },
      data: { status: 'PAUSED' },
    })
    return true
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
  const suggestedValue = overflow
    ? { ...w, message: 'Watch paused because the review limit was exceeded.' }
    : {
        ...w,
        count,
        digest,
        last: now.toISOString(),
        next: next.toISOString(),
        revision: w.revision + Number(changed),
        message: changed ? message : w.message,
      }
  await db.aiCuratorSuggestion.update({
    where: { id: row.id },
    data: { suggestedValue, status: overflow ? 'PAUSED' : 'WATCHING' },
  })
  if (!overflow && changed)
    await db.auditLog.create({
      data: {
        collectionId: c,
        userId,
        action: 'WATCH_CHANGE',
        entityType: 'COLLECTION',
        entityId: c,
        summary: message,
        metadata: JSON.stringify({ digest, revision: suggestedValue.revision }),
      },
    })
  return true
}
export async function processWatches(db: PrismaClient) {
  for (let i = 0; i < 5; i++)
    if (!(await db.$transaction((tx) => watchCycle(tx), { timeout: 8000 })))
      break
}
