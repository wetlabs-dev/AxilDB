import type { Prisma } from '@prisma/client'
import type { CatalogContext } from './catalog-service'
import { randomUUID } from 'node:crypto'
import { addCalendarDays } from './time'
import { isQuarantineLocation, normalizeQuarantineRiskLevel, quarantineChecklistItems } from './locations'
import { evaluatePlantLocationCompatibility, getEffectiveLocationEnvironment, getEffectivePlantEnvironmentRequirements } from './location-compatibility'
import { emitDomainEvent } from './events/emit'

export type PlantMovementInput = {
  collectionSlug: string
  plantInstanceIds: string[]
  destinationLocationId?: string | null
  note?: string | null
  startQuarantine?: boolean
  quarantineReason?: string | null
  quarantineRiskLevel?: string | null
  quarantineTargetReleaseDate?: string | null
  compatibilityAcknowledged?: boolean
  compatibilityNote?: string | null
}
export async function movePlantsService(db: Prisma.TransactionClient, {user, collection}: CatalogContext, input: PlantMovementInput, quarantineStartedAt?: Date) {
  const plantIds = Array.from(new Set(input.plantInstanceIds.filter(Boolean)))
  if (!plantIds.length) throw new Error('Select at least one plant to move.')
  const target = input.destinationLocationId
    ? await db.location.findFirstOrThrow({
        where: { id: input.destinationLocationId, collectionId: collection.id, status: 'ACTIVE' },
        include: { locationType: true },
      })
    : null
  if (input.startQuarantine && !isQuarantineLocation(target)) {
    throw new Error('Quarantine records can only be started from a quarantine-type destination.')
  }
  // Serialize movement and scheduling decisions for this collection, including web writes.
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'care-calendar:' + collection.id}, 0))`
  for (const id of [...plantIds].sort()) await db.$queryRaw`SELECT "id" FROM "PlantInstance" WHERE "id" = ${id} FOR UPDATE`
  const plants = await db.plantInstance.findMany({
    where: {
      collectionId: collection.id,
      status: 'ACTIVE',
      id: { in: plantIds },
      ...(target ? { OR: [{ currentLocationId: null }, { currentLocationId: { not: target.id } }] } : { currentLocationId: { not: null } }),
    },
    select: { id: true, plantId: true, currentLocationId: true },
    orderBy: { plantId: 'asc' },
  })
  if (!plants.length) throw new Error('No eligible active plants remain for this move.')
  const targetEnvironment = target && !input.startQuarantine ? await getEffectiveLocationEnvironment(db, collection.id, target.id) : null
  const compatibilityResults = targetEnvironment
    ? await Promise.all(plants.map(async (plant) => {
        const requirements = await getEffectivePlantEnvironmentRequirements(db, collection.id, { plantInstanceId: plant.id })
        return { plant, result: evaluatePlantLocationCompatibility({ plantRequirements: requirements, locationEnvironment: targetEnvironment }) }
      }))
    : []
  const warningResults = compatibilityResults.filter(({ result }) => result.overallStatus === 'CAUTION' || result.overallStatus === 'POOR_MATCH')
  if (warningResults.length && !input.compatibilityAcknowledged) {
    throw new Error(`${warningResults.length} plant${warningResults.length === 1 ? '' : 's'} need a location compatibility review before this move.`)
  }
  const compatibilityByPlantId = new Map(compatibilityResults.map(({ plant, result }) => [plant.id, result]))
  const existingQuarantines = input.startQuarantine
    ? await db.plantQuarantine.findMany({
        where: { collectionId: collection.id, plantInstanceId: { in: plants.map((plant) => plant.id) }, status: 'ACTIVE' },
        select: { plantInstanceId: true },
      })
    : []
  const alreadyQuarantined = new Set(existingQuarantines.map((entry) => entry.plantInstanceId))
  const targetReleaseDate = (input.quarantineTargetReleaseDate ? new Date(input.quarantineTargetReleaseDate) : null) || addCalendarDays(new Date(), 14)
  const correlationId = randomUUID()
  const tx = db
  {
    for (const plant of plants) {
      await tx.plantInstance.update({ where: { id: plant.id }, data: { currentLocationId: target?.id || null } })
      const move = await tx.plantLocationMove.create({ data: {
        collectionId: collection.id,
        plantInstanceId: plant.id,
        fromLocationId: plant.currentLocationId,
        toLocationId: target?.id || null,
        movedByUserId: user.id,
        notes: input.note || null,
        compatibilityStatus: compatibilityByPlantId.get(plant.id)?.overallStatus || (input.startQuarantine ? 'TEMPORARY_QUARANTINE' : null),
        compatibilityAcknowledgedAt: warningResults.some((entry) => entry.plant.id === plant.id) ? new Date() : null,
        compatibilityNote: warningResults.some((entry) => entry.plant.id === plant.id) ? input.compatibilityNote || input.note || null : null,
      } })
      if (warningResults.some((entry) => entry.plant.id === plant.id)) {
        await emitDomainEvent(tx, {
          eventType: 'plant.location_compatibility_warning_acknowledged', collectionId: collection.id, aggregateId: plant.id,
          actor: { id: user.id, role: user.role }, correlationId, causationId: move.id,
          idempotencyKey: `location-compatibility:${move.id}`,
          payload: { subjectId: move.id, recordId: move.id, recordType: 'PlantLocationMove', plantInstanceId: plant.id, plantId: plant.plantId, displayName: plant.plantId, compatibilityStatus: compatibilityByPlantId.get(plant.id)?.overallStatus, toLocationId: target?.id, summary: input.compatibilityNote || input.note || undefined },
        })
      }
      const from = plant.currentLocationId ? await tx.location.findUnique({ where: { id: plant.currentLocationId } }) : null
      await emitDomainEvent(tx, {
        eventType: 'plant.location_moved', collectionId: collection.id, aggregateId: plant.id, actor: { id: user.id, role: user.role }, correlationId,
        idempotencyKey: `location-move:${move.id}`, payload: { subjectId: move.id, recordId: move.id, recordType: 'PlantLocationMove', plantInstanceId: plant.id, plantId: plant.plantId, displayName: plant.plantId, fromLocation: from ? { id: from.id, name: from.name, code: from.code } : null, toLocation: target ? { id: target.id, name: target.name, code: target.code } : null, summary: input.note || undefined },
      })
      if (input.startQuarantine && target && !alreadyQuarantined.has(plant.id)) {
        const quarantine = await tx.plantQuarantine.create({ data: {
          collectionId: collection.id, plantInstanceId: plant.id, quarantineLocationId: target.id,
          reason: input.quarantineReason || 'Quarantine after location move', riskLevel: normalizeQuarantineRiskLevel(input.quarantineRiskLevel),
          startDate: quarantineStartedAt ?? new Date(), targetReleaseDate, notes: input.note || null,
          checklistJson: quarantineChecklistItems.map((label) => ({ label, done: false })) as any, createdByUserId: user.id,
        } })
        await emitDomainEvent(tx, {
          eventType: 'quarantine.started', collectionId: collection.id, aggregateId: quarantine.id, occurredAt: quarantine.startDate,
          actor: { id: user.id, role: user.role }, correlationId, causationId: move.id, idempotencyKey: `quarantine:${quarantine.id}:started`,
          payload: { subjectId: quarantine.id, recordId: quarantine.id, recordType: 'PlantQuarantine', plantInstanceId: plant.id, plantId: plant.plantId, displayName: plant.plantId, riskLevel: quarantine.riskLevel, location: { id: target.id, name: target.name, code: target.code }, summary: quarantine.reason },
        })
      }
    }
    if (plants.length > 1) await emitDomainEvent(tx, {
      eventType: 'location.batch_move_completed', collectionId: collection.id, aggregateId: target?.id || collection.id, actor: { id: user.id, role: user.role }, correlationId,
      idempotencyKey: `location-batch:${correlationId}`, payload: { subjectId: correlationId, displayName: target?.name || 'No location', plantInstanceIds: plants.map((plant) => plant.id), count: plants.length, toLocationId: target?.id || null },
    })
  }
  await db.auditLog.create({ data: { userId: user.id, userRole: user.role, collectionId: collection.id, action: 'MOVE', entityType: 'PLANT_INSTANCE_LOCATION', entityId: target?.id || collection.id, summary: `Moved ${plants.length} plants`, metadata: JSON.stringify({ plantInstanceIds: plants.map(p => p.id), toLocationId: target?.id || null }) } })
  return { ok: true, movedCount: plants.length, quarantineStartedCount: input.startQuarantine ? plants.filter(p => !alreadyQuarantined.has(p.id)).length : 0 }
}
