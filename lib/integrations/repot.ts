import type { Prisma } from '@prisma/client'
import { dateInputValue, parseDateLocal, timeZoneForPreference } from '../time'
import { applyCareQueueMutation } from '../care-queue-mutations'
import { collectionContext } from './mutations'
import type { IntegrationContext } from './authorization'
import type { repot, substrateHistory } from './audit-contracts'
import { operationalRead } from './operations-care'
import { fail } from './contracts'

type DB = Prisma.TransactionClient
type Change = ReturnType<typeof repot.parse>
async function target(db: DB, collectionId: string, id: string) {
  const plant = await db.plantInstance.findFirst({
    where: {
      id,
      collectionId,
      status: 'ACTIVE',
      plantDefinition: { collectionId },
    },
    select: {
      plantId: true,
      plantDefinitionId: true,
      updatedAt: true,
      acquisitionDate: true,
      currentSubstrate: true,
    },
  })
  if (
    !plant ||
    (plant.currentSubstrate &&
      plant.currentSubstrate.collectionId !== collectionId)
  )
    return fail(404, 'plant_unavailable')
  return plant
}
export async function substrateState(
  db: DB,
  p: ReturnType<typeof substrateHistory.parse>
) {
  const { collectionId, plantInstanceId, offset, limit } = p
  const { currentSubstrate: r, plantDefinitionId } = await target(
    db,
    collectionId,
    plantInstanceId
  )
  const recommendations =
    await db.plantDefinitionSubstrateRecommendation.findMany({
      where: { collectionId, plantDefinitionId },
      orderBy: [{ rank: 'asc' }, { id: 'asc' }],
      take: 51,
    })
  if (recommendations.length > 50) return fail(422, 'too_many_recommendations')
  const history = await db.plantSubstrateHistory.findMany({
    where: { collectionId, plantInstanceId },
    orderBy: [{ changedAt: 'desc' }, { id: 'desc' }],
    skip: offset,
    take: limit + 1,
  })
  return {
    current: r
      ? {
          mode: r.substrateMode,
          versionId: r.substrateRecipeVersionId,
          since: r.startedAt.toISOString(),
        }
      : null,
    recommendations: recommendations.map((x) => ({
      versionId: x.substrateRecipeVersionId,
      rank: x.rank,
      suitability: x.suitability,
    })),
    history: history
      .slice(0, limit)
      .map((x) => ({
        changedAt: x.changedAt.toISOString(),
        previousVersionId: x.previousRecipeVersionId,
        previousMode:x.previousMode,newMode:x.newMode,
        newVersionId: x.newRecipeVersionId,
        eventId: x.repottingCareEventId,
      })),
    hasMore: history.length > limit,
  }
}
export async function reviewRepot(db: DB, userId: string, p: Change) {
  const { collectionId, plantInstanceId, performedDate } = p
  const plant = await target(db, collectionId, plantInstanceId)
  const timezone = timeZoneForPreference(
    await db.emailPreference.findUnique({ where: { userId } })
  )
  const date = parseDateLocal(performedDate, timezone)
  const last = await db.plantCareEvent.findFirst({
    where: { collectionId, plantInstanceId, eventType: 'REPOTTED' },
    orderBy: { performedAt: 'desc' },
  })
  if (
    !date ||
    dateInputValue(date, timezone) !== performedDate ||
    date > new Date() ||
    [plant.acquisitionDate, plant.currentSubstrate?.startedAt].some(
      (d) => d && dateInputValue(d, timezone) > performedDate
    ) ||
    (last && dateInputValue(last.performedAt, timezone) >= performedDate)
  )
    return fail(409, 'invalid_or_duplicate_repotting_date')
  const mix = await operationalRead(db, userId, 'scaleMix', {
    collectionId,
    versionId: p.substrateRecipeVersionId,
    volume: 1,
    unit: 'L',
  })
  const queue = await db.repottingQueueItem.findMany({
    where: { plantInstanceId, status: 'QUEUED' },
  })
  if (queue.length > 1) return fail(409, 'ambiguous_queue')
  const adjustments = await db.plantCareAdjustment.findMany({
    where: { plantInstanceId, collectionId, taskType: 'REPOT' },
    orderBy: { id: 'asc' },
  })
  return {
    state: [plant, timezone, last, mix, queue, adjustments],
    summary: [
      plant.plantId + ' · ' + timezone,
      'Previous substrate · ' +
        (plant.currentSubstrate?.substrateRecipeVersionId ||
          plant.currentSubstrate?.substrateMode ||
          'Unknown'),
      'Queued assessments completed · ' + queue.length,
      'Repotting due dates and snoozes cleared · ' + adjustments.length,
    ],
  }
}
export async function recordRepot(db: DB, ctx: IntegrationContext, p: Change) {
  const actor = await collectionContext(db, ctx, p.collectionId, 'GARDENER')
  const fd = new FormData()
  for (const [key, value] of Object.entries({
    taskType: 'REPOT',
    plantInstanceId: p.plantInstanceId,
    performedAt: p.performedDate,
    substrateMode: 'RECIPE',
    substrateRecipeVersionId: p.substrateRecipeVersionId,
    notes: p.notes ?? '',
    queueCompletion: 'on',
  }))
    fd.set(key, value)
  const result = await applyCareQueueMutation(db, actor, 'complete', fd)
  if (!result.eventId) return fail(409, 'repotting_not_recorded')
  return { id: result.eventId }
}
