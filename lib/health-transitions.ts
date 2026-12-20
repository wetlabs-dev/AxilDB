import type { PlantCondition, PlantQuarantine, Prisma } from '@prisma/client'
import { emitDomainEvent } from './events/emit'

type Actor = { id: string; role: string }
type DB = Prisma.TransactionClient
type Location = { id: string; name: string; code: string }
export async function conditionTransition(
  tx: DB,
  actor: Actor,
  plantId: string,
  previous: PlantCondition | null,
  row: PlantCondition
) {
  const {
    collectionId,
    plantInstanceId,
    id,
    category,
    severity,
    status,
    notes,
    updatedAt,
    observedAt,
    followUpAt,
  } = row
  const eventType = !previous
    ? 'condition.opened'
    : status === 'RESOLVED' && previous.status !== 'RESOLVED'
    ? 'condition.resolved'
    : previous.status === 'RESOLVED' && status !== 'RESOLVED'
    ? 'condition.reopened'
    : 'condition.updated'
  return emitDomainEvent(tx, {
    collectionId,
    aggregateId: id,
    eventType,
    actor: { id: actor.id, role: actor.role },
    occurredAt: previous ? updatedAt : observedAt,
    idempotencyKey: previous
      ? 'condition:' + id + ':' + eventType + ':' + updatedAt.toISOString()
      : 'condition:' + id + ':opened',
    payload: {
      subjectId: id,
      recordId: id,
      recordType: 'PlantCondition',
      plantInstanceId,
      plantId,
      displayName: plantId,
      category,
      severity,
      status,
      summary: notes || undefined,
    },
    metadata: {
      healthTransition: {
        status,
        severity,
        followUpAt,
        previousStatus: previous?.status ?? null,
        previousSeverity: previous?.severity ?? null,
        previousFollowUpAt: previous?.followUpAt ?? null,
      },
    },
  })
}

export async function quarantineTransition(
  tx: DB,
  actor: Actor,
  previous: PlantQuarantine | null,
  row: PlantQuarantine,
  plantId?: string,
  location?: Location | null
) {
  const {
    collectionId,
    plantInstanceId,
    id,
    riskLevel,
    reason,
    targetReleaseDate,
    startDate,
    updatedAt,
    status,
    notes,
    cancelledAt,
    releasedAt,
  } = row
  const eventType = !previous
    ? 'quarantine.started'
    : status === 'RELEASED'
    ? 'quarantine.released'
    : status === 'CANCELLED'
    ? 'quarantine.cancelled'
    : 'quarantine.updated'
  const occurredAt = previous
    ? releasedAt ?? cancelledAt ?? updatedAt
    : startDate
  return emitDomainEvent(tx, {
    collectionId,
    aggregateId: id,
    eventType,
    actor: { id: actor.id, role: actor.role },
    occurredAt,
    idempotencyKey:
      'quarantine:' +
      id +
      ':' +
      eventType.slice('quarantine.'.length) +
      (previous ? ':' + occurredAt.toISOString() : ''),
    payload: {
      subjectId: id,
      recordId: id,
      recordType: 'PlantQuarantine',
      plantInstanceId,
      plantId,
      displayName: plantId ?? plantInstanceId,
      riskLevel,
      targetReleaseDate: targetReleaseDate.toISOString(),
      summary: status === 'ACTIVE' ? reason : notes || undefined,
      ...(!previous
        ? {
            location: location
              ? { id: location.id, name: location.name, code: location.code }
              : null,
          }
        : {}),
    },
    metadata: {
      healthTransition: {
        status,
        riskLevel,
        quarantineReason: reason,
        previousQuarantineReason: previous?.reason ?? null,
        targetReleaseDate,
        previousStatus: previous?.status ?? null,
        previousRiskLevel: previous?.riskLevel ?? null,
        previousTargetReleaseDate: previous?.targetReleaseDate ?? null,
      },
    },
  })
}

// Serialize alongside movement and the other quarantine entry points.
export async function ensureAvailableIsolation(
  tx: DB,
  collectionId: string,
  plantInstanceId: string
) {
  await tx.$queryRaw`SELECT id FROM "PlantInstance" WHERE id=${plantInstanceId} AND "collectionId"=${collectionId} FOR UPDATE`
  await tx.plantInstance.findFirstOrThrow({
    where: { id: plantInstanceId, collectionId, status: 'ACTIVE' },
    select: { id: true },
  })
  if (
    await tx.plantQuarantine.findFirst({
      where: { collectionId, plantInstanceId, status: 'ACTIVE' },
      select: { id: true },
    })
  )
    throw new Error('This plant already has an active quarantine record.')
}
