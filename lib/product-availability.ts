import type { Prisma } from '@prisma/client'
import { emitDomainEvent } from './events/emit'

export async function setProductAvailability(
  db: Prisma.TransactionClient,
  actor: { id: string; role: string },
  collectionId: string,
  id: string,
  kind: 'FERTILIZER' | 'TREATMENT' | 'DEFINITION',
  active: boolean
) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${collectionId + ':catalog'},0))`
  const where = { id, collectionId }
  const data = { active, archivedAt: active ? null : new Date() }
  if (kind === 'FERTILIZER') return db.fertilizerProduct.update({ where, data: { active } })
  if (kind === 'TREATMENT') return db.treatmentProduct.update({ where, data })
  const saved = await db.treatmentDefinition.update({ where, data })
  await emitDomainEvent(db, {
    eventType: active ? 'treatment.definition_updated' : 'treatment.definition_archived',
    collectionId,
    aggregateId: id,
    actor: { id: actor.id, role: actor.role },
    idempotencyKey:
      'treatment-definition:' +
      id +
      ':' +
      (active ? 'restored' : 'archived') +
      ':' +
      saved.updatedAt.toISOString(),
    payload: { subjectId: id, displayName: saved.name },
  })
  return saved
}
