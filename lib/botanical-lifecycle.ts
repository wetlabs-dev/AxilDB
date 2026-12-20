import { guardAccessions } from '@/lib/protocols/retention'
import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { generatePlantId } from './plant-id'
import { emitDomainEvent } from './events/emit'
import type { PlantInstanceType } from './plant-instance-types'
type DB = Prisma.TransactionClient
type Actor = { id: string; role: string }
const isSportLine = (status: string) =>
  !!status && !['NONE', 'UNSTABLE', 'REVERTED'].includes(status)
export async function activeParent(tx: DB, collectionId: string, id: string) {
  await tx.$queryRaw`SELECT id FROM "PlantInstance" WHERE id=${id} AND "collectionId"=${collectionId} FOR UPDATE`
  return tx.plantInstance.findFirstOrThrow({
    where: { id, collectionId, status: 'ACTIVE' },
  })
}
export async function startBloom(
  tx: DB,
  user: Actor,
  collectionId: string,
  plantInstanceId: string,
  started: Date,
  firstBloom: boolean,
  flowerCount?: number,
  notes?: string | null
) {
  const collection = { id: collectionId }
  const plant = await activeParent(tx, collectionId, plantInstanceId)
  if (
    !(started.getTime() <= Date.now()) ||
    (firstBloom &&
      (await tx.bloomEvent.findFirst({
        where: { collectionId, plantInstanceId, firstBloom: true },
      })))
  )
    throw new Error('Invalid bloom date or duplicate first bloom')
  const created = await tx.bloomEvent.create({
    data: {
      collectionId: collection.id,
      plantInstanceId,
      bloomStartDate: started,
      firstBloom: firstBloom,
      flowerCount,
      notes: notes,
    },
  })
  await emitDomainEvent(tx, {
    eventType: 'bloom.started',
    collectionId: collection.id,
    aggregateId: created.id,
    occurredAt: created.bloomStartDate,
    actor: { id: user.id, role: user.role },
    visibility: 'PUBLIC',
    idempotencyKey: `bloom:${created.id}:started`,
    payload: {
      subjectId: created.id,
      recordId: created.id,
      recordType: 'BloomEvent',
      plantInstanceId,
      plantId: plant.plantId,
      displayName: plant.plantId,
      firstBloom: created.firstBloom,
      flowerCount: created.flowerCount,
      summary: created.notes || undefined,
    },
  })
  return { bloom: created, plant }
}
export async function createPropagation(
  tx: DB,
  user: Actor,
  params: {
    collectionId: string
    method: string
    parent1: string
    parent2?: string | null
    eventDate: Date
    childCount: number
    childLocationId?: string | null
    childInstanceType: PlantInstanceType
    successStatus: string
    notes?: string | null
    unknownPollen?: boolean
    selfPollination?: boolean
    childDefinitionId?: string
  }
) {
  const {
    collectionId,
    method,
    parent1,
    parent2,
    eventDate,
    childCount,
    childLocationId,
    childInstanceType,
    successStatus,
    notes,
  } = params
  const collection = { id: collectionId }
  if (
    !(eventDate.getTime() <= Date.now()) ||
    !Number.isInteger(childCount) ||
    childCount < 1 ||
    childCount > 50 ||
    (method === 'SEED') !== (!!parent2 || !!params.unknownPollen) ||
    (!!parent2 && !!params.unknownPollen) ||
    (parent1 === parent2) !== !!params.selfPollination
  )
    throw new Error('Invalid propagation or parent roles')
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
    'propagation:' + collectionId
  },0))`
  for (const id of [
    ...new Set(parent2 ? [parent1, parent2] : [parent1]),
  ].sort())
    await activeParent(tx, collectionId, id)
  const parentPlant = await tx.plantInstance.findFirstOrThrow({
    where: { id: parent1, collectionId, status: 'ACTIVE' },
  })
  const definitionId = params.childDefinitionId ?? parentPlant.plantDefinitionId
  if (params.childDefinitionId)
    await tx.plantDefinition.findFirstOrThrow({
      where: { id: definitionId, collectionId },
    })
  if (childLocationId)
    await tx.location.findFirstOrThrow({
      where: { id: childLocationId, collectionId, status: 'ACTIVE' },
    })
  const clonalSport = method !== 'SEED' && isSportLine(parentPlant.sportStatus)
  const childSportStatus = clonalSport ? 'CANDIDATE' : 'NONE'
  const childSportDescription = clonalSport
    ? `Derived from sport line ${parentPlant.plantId}. Confirm whether the trait propagates true.`
    : undefined

  const childCodes: string[] = []
  const childIds: string[] = []
  const correlationId = randomUUID()

  const createdEvent = await tx.propagationEvent.create({
    data: {
      collectionId: collection.id,
      method,
      date: eventDate,
      notes: notes,
      successStatus: successStatus,
      parents: {
        create: [
          {
            parentPlantInstanceId: parent1,
            parentRole: method === 'SEED' ? 'SEED_PARENT' : 'SOURCE_PARENT',
          },
          ...(parent2
            ? [{ parentPlantInstanceId: parent2, parentRole: 'POLLEN_PARENT' }]
            : []),
        ],
      },
    },
  })
  await emitDomainEvent(tx, {
    eventType: 'propagation.started',
    collectionId: collection.id,
    aggregateId: createdEvent.id,
    occurredAt: eventDate,
    actor: { id: user.id, role: user.role },
    correlationId,
    idempotencyKey: `propagation:${createdEvent.id}:started`,
    payload: {
      subjectId: createdEvent.id,
      recordId: createdEvent.id,
      recordType: 'PropagationEvent',
      plantInstanceId: parent1,
      plantId: parentPlant.plantId,
      displayName: parentPlant.plantId,
      method,
      status: createdEvent.successStatus,
      summary: createdEvent.notes || undefined,
    },
  })
  for (let index = 0; index < childCount; index += 1) {
    const plantId = await generatePlantId(tx, {
      collectionId: collection.id,
      plantDefinitionId: definitionId,
      date: eventDate,
      instanceType: childInstanceType,
      method,
    })
    childCodes.push(plantId)

    const child = await tx.plantInstance.create({
      data: {
        collectionId: collection.id,
        plantDefinitionId: definitionId,
        plantId,
        instanceType: childInstanceType,
        propagationDate: eventDate,
        sownAt: childInstanceType === 'SEED' ? eventDate : null,
        cormStartedAt: childInstanceType === 'CORM' ? eventDate : null,
        deflaskedAt: childInstanceType === 'TISSUE_CULTURE' ? eventDate : null,
        currentLocationId: childLocationId,
        isSportCandidate: clonalSport,
        sportStatus: childSportStatus,
        sportDescription: childSportDescription,
      },
    })
    childIds.push(child.id)

    await tx.propagationChild.create({
      data: {
        propagationEventId: createdEvent.id,
        childPlantInstanceId: child.id,
      },
    })
    await emitDomainEvent(tx, {
      eventType: 'propagation.child_created',
      collectionId: collection.id,
      aggregateId: createdEvent.id,
      occurredAt: child.createdAt,
      actor: { id: user.id, role: user.role },
      correlationId,
      causationId: createdEvent.id,
      idempotencyKey: `propagation:${createdEvent.id}:child:${child.id}`,
      payload: {
        subjectId: child.id,
        recordId: createdEvent.id,
        recordType: 'PropagationEvent',
        plantInstanceId: child.id,
        plantId: child.plantId,
        displayName: child.plantId,
        parentPlantInstanceId: parent1,
        parentPlantId: parentPlant.plantId,
        method,
      },
    })
    await emitDomainEvent(tx, {
      eventType: 'plant.created',
      collectionId: collection.id,
      aggregateId: child.id,
      occurredAt: child.createdAt,
      actor: { id: user.id, role: user.role },
      correlationId,
      causationId: createdEvent.id,
      idempotencyKey: `plant:${child.id}:created`,
      payload: {
        subjectId: child.id,
        plantInstanceId: child.id,
        plantId: child.plantId,
        displayName: child.plantId,
        instanceType: child.instanceType,
        propagationEventId: createdEvent.id,
      },
    })
  }
  return { event: createdEvent, childIds, childCodes, parentPlant }
}

export async function establishPlant(
  tx: DB,
  user: Actor,
  collectionId: string,
  plantInstanceId: string,
  newType: string,
  establishedAt: Date,
  notes?: string | null,
  expected?: string
) {
  const collection = { id: collectionId }
  const plant = await activeParent(tx, collectionId, plantInstanceId)
  if (
    !['MOTHER', 'PROPAGATION'].includes(newType) ||
    !['SEED', 'CORM', 'TISSUE_CULTURE'].includes(plant.instanceType) ||
    plant.establishedAt ||
    plant.propagationEstablishedAt ||
    (expected && plant.updatedAt.toISOString() !== expected) ||
    !(establishedAt.getTime() <= Date.now()) ||
    [
      plant.germinatedAt,
      plant.sownAt,
      plant.cormStartedAt,
      plant.deflaskedAt,
      plant.propagationDate,
    ].some((d) => d && d > establishedAt)
  )
    throw new Error('Invalid establishment')
  const previousType = plant.instanceType
  const correlationId = randomUUID()

  await tx.plantInstance.update({
    where: { id: plantInstanceId },
    data: {
      instanceType: newType,
      establishedAt,
      propagationEstablishedAt: establishedAt,
    },
  })
  if (notes) {
    await tx.note.create({
      data: {
        collectionId: collection.id,
        entityType: 'PLANT_INSTANCE',
        entityId: plantInstanceId,
        note: notes,
      },
    })
  }
  await tx.plantCareAdjustment.updateMany({
    where: {
      collectionId: collection.id,
      plantInstanceId,
      taskType: 'PROPAGATION_CHECK',
    },
    data: { snoozedUntil: null, disabled: true },
  })
  await emitDomainEvent(tx, {
    eventType: 'plant.established',
    collectionId: collection.id,
    aggregateId: plantInstanceId,
    actor: { id: user.id, role: user.role },
    occurredAt: establishedAt,
    correlationId,
    idempotencyKey: `plant:${plantInstanceId}:established:${establishedAt.toISOString()}`,
    payload: {
      subjectId: plantInstanceId,
      plantInstanceId,
      plantId: plant.plantId,
      displayName: plant.plantId,
      previousType,
      newType,
      notes,
    },
  })
  await emitDomainEvent(tx, {
    eventType: 'plant.lifecycle_type_changed',
    collectionId: collection.id,
    aggregateId: plantInstanceId,
    actor: { id: user.id, role: user.role },
    occurredAt: establishedAt,
    correlationId,
    idempotencyKey: `plant:${plantInstanceId}:lifecycle-established:${establishedAt.toISOString()}`,
    payload: {
      subjectId: plantInstanceId,
      plantInstanceId,
      plantId: plant.plantId,
      displayName: plant.plantId,
      previousType,
      newType,
      notes,
    },
  })
  return { plant, previousType }
}

export async function recordStability(
  db: DB,
  collectionId: string,
  plantInstanceId: string,
  propagationEventId: string,
  generationNumber: number,
  propagatedTrue: boolean,
  notes?: string
) {
  const plant = await activeParent(db, collectionId, plantInstanceId)
  if (
    !plant.isSportCandidate ||
    ['REVERTED', 'REGISTERED'].includes(plant.sportStatus) ||
    !Number.isInteger(generationNumber) ||
    generationNumber < 1 ||
    generationNumber > 1000
  )
    throw new Error('Invalid stability observation')
  await db.propagationEvent.findFirstOrThrow({
    where: {
      id: propagationEventId,
      collectionId,
      method: { not: 'SEED' },
      parents: {
        some: {
          parentPlantInstanceId: plantInstanceId,
          parentRole: 'SOURCE_PARENT',
        },
        every: { parentPlantInstance: { collectionId } },
      },
      children: { some: {}, every: { childPlantInstance: { collectionId } } },
    },
    select: { id: true },
  })
  return db.sportStabilityRecord.create({
    data: {
      plantInstanceId,
      propagationEventId,
      generationNumber,
      propagatedTrue,
      notes,
    },
    select: {
      id: true,
      plantInstanceId: true,
      propagationEventId: true,
      generationNumber: true,
      propagatedTrue: true,
      createdAt: true,
    },
  })
}

export async function archiveAccession(
  tx: DB,
  user: Actor,
  collectionId: string,
  id: string,
  archivedAt: Date,
  archiveReason?: string | null,
  archiveNotes?: string | null
) {
  const collection = { id: collectionId }
  await activeParent(tx, collectionId, id)
  await guardAccessions(tx, collectionId, [id])
  const updated = await tx.plantInstance.update({
    where: { id },
    data: {
      status: 'ARCHIVED',
      archiveDate: archivedAt,
      archiveReason: archiveReason,
      archiveNotes: archiveNotes,
    },
  })
  await emitDomainEvent(tx, {
    eventType: 'plant.archived',
    collectionId: collection.id,
    aggregateId: id,
    actor: { id: user.id, role: user.role },
    occurredAt: archivedAt,
    idempotencyKey: `plant:${id}:archived:${archivedAt.toISOString()}`,
    payload: {
      subjectId: id,
      plantInstanceId: id,
      plantId: updated.plantId,
      displayName: updated.plantId,
      summary: updated.archiveReason || updated.archiveNotes || undefined,
    },
  })
  return updated
}
export async function suspectSport(
  tx: DB,
  collectionId: string,
  id: string,
  observation?: string
) {
  const plant = await activeParent(tx, collectionId, id)
  if (plant.sportStatus !== 'NONE' || plant.isSportCandidate)
    throw new Error('Review existing sport history')
  const instance = await tx.plantInstance.update({
    where: { id, collectionId },
    data: {
      isSportCandidate: true,
      sportStatus: 'SUSPECTED',
      sportDescription: observation || null,
    },
  })
  if (observation)
    await tx.note.create({
      data: {
        collectionId,
        entityType: 'PLANT_INSTANCE',
        entityId: id,
        note: 'Sport suspected: ' + observation,
      },
    })
  return instance
}

export async function revertSport(
  tx: DB,
  collectionId: string,
  id: string,
  observation?: string,
  expected?: Date
) {
  const instance = await tx.plantInstance.update({
    where: { id, collectionId, status: 'ACTIVE', updatedAt: expected },
    data: {
      isSportCandidate: false,
      sportStatus: 'REVERTED',
      sportDescription: observation || null,
    },
  })
  await tx.note.create({
    data: {
      collectionId,
      entityType: 'PLANT_INSTANCE',
      entityId: id,
      note: observation
        ? `Sport reverted: ${observation}`
        : 'Sport reverted: plant appears to match the original cultivar or parent phenotype.',
    },
  })
  return instance
}

export async function correctPropagation(
  tx: DB,
  user: Actor,
  collectionId: string,
  before: {
    id: string
    method: string
    successStatus: string
    updatedAt: Date
  },
  data: {
    method: string
    date: Date
    successStatus: string
    notes?: string | null
  }
) {
  if ((before.method === 'SEED') !== (data.method === 'SEED'))
    throw new Error(
      'Changing the reproductive mode requires a parentage review.'
    )
  const id = before.id
  const updated = await tx.propagationEvent.update({
    where: { id, collectionId, updatedAt: before.updatedAt },
    data,
  })
  const eventType =
    updated.successStatus === 'FAILED' && before.successStatus !== 'FAILED'
      ? 'propagation.failed'
      : ['SUCCESS', 'SUCCEEDED'].includes(updated.successStatus) &&
        !['SUCCESS', 'SUCCEEDED'].includes(before.successStatus)
      ? 'propagation.succeeded'
      : 'propagation.updated'
  await emitDomainEvent(tx, {
    eventType,
    collectionId,
    aggregateId: id,
    actor: { id: user.id, role: user.role },
    idempotencyKey: `propagation:${id}:${eventType}:${updated.updatedAt.toISOString()}`,
    payload: {
      subjectId: id,
      recordId: id,
      recordType: 'PropagationEvent',
      displayName: updated.method,
      method: updated.method,
      status: updated.successStatus,
      summary: updated.notes || undefined,
    },
  })
  return updated
}
