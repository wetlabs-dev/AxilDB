import { reviewCorrection } from '../protocols/corrections'
import type { Prisma } from '@prisma/client'
import { dateInputValue, parseDateLocal, addCalendarDays } from '../time'
import type { IntegrationContext } from './authorization'
import type { wateringCorrection } from './audit-contracts'
import { fail } from './contracts'
import { inspectSchedule } from './schedules'
type DB = Prisma.TransactionClient
type Input = ReturnType<typeof wateringCorrection.parse>

export async function reviewWatering(db: DB, ctx: IntegrationContext, p: Input) {
  const { collectionId, plantInstanceId, wateringEventId, correctedDate } = p
  const event = await db.plantCareEvent.findFirst({
    where: { id: wateringEventId, collectionId, plantInstanceId, eventType: 'WATERED',
      fertilizerRecipeId: null, substrateRecipeVersionId: null, plantInstance: { collectionId, status: 'ACTIVE' } },
  })
  if (!event) return fail(404, 'watering_unavailable')
  const metadata = event.metadata ?? {}
  if (typeof metadata !== 'object' || Array.isArray(metadata) || metadata.conditionId || metadata.bloomEventId)
    return fail(409, 'linked_event')
  const target = { collectionId, target: 'ACCESSION' as const, targetId: plantInstanceId, activity: 'WATERING' as const }
  const current = await inspectSchedule(db, ctx.user.id, target)
  const { timezone, items } = current.result
  const start = parseDateLocal(correctedDate, timezone)
  if (!start || dateInputValue(start, timezone) !== correctedDate || correctedDate > dateInputValue(new Date(), timezone)
      || correctedDate === dateInputValue(event.performedAt, timezone))
    return fail(400, 'invalid_correction_date')
  const others = { collectionId, plantInstanceId, eventType: 'WATERED', id: { not: event.id } }
  const collision = await db.plantCareEvent.count({
    where: { ...others, performedAt: { gte: start, lt: addCalendarDays(start, 1, timezone) } },
  })
  if (collision) return fail(409, 'watering_date_occupied')
  const latest = await db.plantCareEvent.findFirst({
    where: others, orderBy: [{ performedAt: 'desc' }, { id: 'asc' }], select: { id: true, performedAt: true },
  })
  const next = latest && latest.performedAt > start ? latest.performedAt : start
  const proposed = await inspectSchedule(db, ctx.user.id, target, next)
  const before = items[0].effective.dueDate
  const after = proposed.result.items[0].effective.dueDate
  return {
    event, start, target, next,
    state: [event, latest, current.state, proposed.state, before, after],
    summary: [
      items[0].plantId + ' · ' + timezone,
      'Watering · ' + event.performedAt.toISOString() + ' → ' + start.toISOString(),
      'Base due date · ' + (before ?? 'Unscheduled') + ' → ' + (after ?? 'Unscheduled'),
    ],
  }
}

export async function correctWatering(db: DB, ctx: IntegrationContext, p: Input, previewId: string) {
  const { event, start, target, next } = await reviewWatering(db, ctx, p)
  const saved = await db.plantCareEvent.update({
    where: { id: event.id, collectionId: p.collectionId, performedAt: event.performedAt },
    data: { performedAt: start },
  })
  await reviewCorrection(db,p.collectionId,ctx.user.id,'PlantCareEvent',event.id,p.reason,new Date())
  const check = await inspectSchedule(db, ctx.user.id, target)
  if (check.lastCompleted?.getTime() !== next.getTime()) return fail(409, 'watering_history_changed')
  await db.auditLog.create({ data: {
    collectionId: p.collectionId, entityId: event.id, entityType: 'PLANT_CARE_EVENT',
    userId: ctx.user.id, userRole: ctx.user.role, action: 'CORRECT_WATERING_DATE',
    summary: 'Corrected watering date',
    metadata: JSON.stringify({ previewId, authorizationId: ctx.authorizationId,
      plantInstanceId: event.plantInstanceId, reason: p.reason, original: event.performedAt,
      corrected: saved.performedAt, timezone: check.result.timezone }),
  } })
  return saved
}
