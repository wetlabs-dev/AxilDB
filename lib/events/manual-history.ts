import { randomUUID } from 'node:crypto'
import { emitDomainEvent, type EventTransaction } from './emit'
import { allowedEventVisibilities, canChooseManualVisibility } from './visibility'
import { collectionRoleAtLeast } from '../roles'

type Access = {
  collection: { id: string; visibility: string }
  user: { id: string; role: string }
  role: string
}
type Entry = {
  plantInstanceId: string
  visibility: string
  occurredAt: Date
  dateOnly: boolean
  localDate?: string
  timezone?: string
  title: string
  description: string
  category: string
  context?: string
}

export async function appendObservation(tx: EventTransaction, access: Access, p: Entry) {
  const { collection, user, role } = access
  const collectionId = collection.id
  if (
    !collectionRoleAtLeast(role, 'GARDENER') ||
    !canChooseManualVisibility(role, p.visibility) ||
    (p.visibility === 'PUBLIC' && collection.visibility !== 'PUBLIC')
  )
    throw Error('This audience is unavailable.')
  const plant = await tx.plantInstance.findFirstOrThrow({
    where: { id: p.plantInstanceId, collectionId },
    select: { id: true, plantId: true },
  })
  const id = randomUUID()
  const event = await emitDomainEvent(tx, {
    eventType: 'plant.historical_observation_added',
    collectionId,
    aggregateId: plant.id,
    actor: user,
    source: 'MANUAL',
    visibility: p.visibility,
    occurredAt: p.occurredAt,
    idempotencyKey: 'manual-history:' + id,
    metadata: { manualEntry: true, dateOnly: p.dateOnly, localDate: p.localDate, timezone: p.timezone },
    payload: {
      subjectId: id,
      plantInstanceId: plant.id,
      plantId: plant.plantId,
      displayName: plant.plantId,
      title: p.title,
      summary: p.description,
      category: p.category,
      context: p.context,
    },
  })
  if (!event) throw Error('Event engine is disabled.')
  return event
}

export async function appendCorrection(
  tx: EventTransaction,
  access: Access,
  p: { eventId: string; title: string; reason: string; correctedSummary: string }
) {
  const { collection, user, role } = access,
    collectionId = collection.id
  if (!collectionRoleAtLeast(role, 'MANAGER') || !p.reason || !p.correctedSummary)
    throw Error('A manager and a reasoned correction are required.')
  const allowed = allowedEventVisibilities({
    collectionRole: role,
    publicCollection: collection.visibility === 'PUBLIC',
  })
  const original = await tx.domainEvent.findFirstOrThrow({
    where: {
      id: p.eventId,
      collectionId,
      redactedAt: null,
      supersededByEventId: null,
      visibility: { in: allowed },
    },
  })
  if (!canChooseManualVisibility(role, original.visibility)) throw Error('This audience is unavailable.')
  const id = randomUUID()
  const created = await emitDomainEvent(tx, {
    eventType: 'event.corrected',
    collectionId,
    aggregateId: original.id,
    actor: user,
    visibility: original.visibility,
    causationId: original.id,
    idempotencyKey: 'event-correction:' + id,
    payload: {
      subjectId: id,
      targetEventId: original.id,
      displayName: original.eventType,
      title: p.title,
      summary: p.reason,
      correctedSummary: p.correctedSummary,
    },
  })
  if (!created) throw Error('Event engine is disabled.')
  const linked = await tx.domainEvent.updateMany({
    where: {
      id: original.id,
      collectionId,
      redactedAt: null,
      supersededByEventId: null,
      updatedAt: original.updatedAt,
    },
    data: { supersededByEventId: created.id },
  })
  if (linked.count !== 1) throw Error('This event changed. Review the latest version.')
  return created
}
