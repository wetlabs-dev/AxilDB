import { auditIntent } from '../acquisition-audit'
import type { Prisma } from '@prisma/client'
import type { IntegrationContext } from './authorization'
import { generatePlantId } from '../plant-id'
import { setPlantSubstrate } from '../substrates'
import { nextLocationCode } from '../locations'
import { emitDomainEvent } from '../events/emit'
import { plantName } from '../utils'
import { normalizePlantDefinitionIdentity } from '../plant-identity'
import { reconcileTaxonomicAuthorityMatches } from '../taxonomic-authorities'
import { dateInputValue, parseDateLocal, timeZoneForPreference } from '../time'
import type * as s from './audit-contracts'
import { fail } from './contracts'
type DB = Prisma.TransactionClient
type Input = ReturnType<
  (
    | typeof s.provisional
    | typeof s.newLocation
    | typeof s.wishlist
    | typeof s.acquisition
  )['parse']
>
export async function directory(
  db: DB,
  locations: boolean,
  { collectionId, limit, offset }: ReturnType<typeof s.directoryQuery.parse>
) {
  const page = {
    skip: offset,
    take: limit + 1,
    orderBy: { id: 'asc' as const },
  }
  const rows = locations
    ? await db.locationType.findMany({
        ...page,
        where: { collectionId, status: 'ACTIVE' },
        select: { id: true, name: true, status: true },
      })
    : (
        await db.plantDefinition.findMany({
          ...page,
          where: { collectionId, acquisitionStatus: { not: null } },
          select: {
            id: true,
            genus: true,
            species: true,
            cultivarName: true,
            acquisitionStatus: true,
          },
        })
      ).map((d) => ({
        id: d.id,
        name: plantName(d),
        status: d.acquisitionStatus!,
      }))
  return { hasMore: rows.length > limit, items: rows.slice(0, limit) }
}
async function acquisitionDate(db: DB, userId: string, value: string) {
  const timezone = timeZoneForPreference(
    await db.emailPreference.findUnique({ where: { userId } })
  )
  const date = parseDateLocal(value, timezone)
  if (!date || dateInputValue(date, timezone) !== value || date > new Date())
    return fail(400, 'invalid_acquisition_date')
  return date
}
export async function inspectAdmin(db: DB, userId: string, p: Input) {
  const { collectionId } = p
  if ('provisionalTaxon' in p) {
    const identity = normalizePlantDefinitionIdentity({
      provisionalTaxon: p.provisionalTaxon,
    })
    if (
      await db.plantDefinition.count({
        where: {
          collectionId,
          provisionalTaxon: { equals: p.provisionalTaxon, mode: 'insensitive' },
        },
      })
    )
      return fail(409, 'duplicate_provisional_taxon')
    return {
      state: [identity],
      summary: [
        'Provisional only · ' + identity.genus + ' ' + identity.species,
      ],
    }
  }
  if ('locationTypeId' in p) {
    const type = await db.locationType.findFirstOrThrow({
      where: { id: p.locationTypeId, collectionId, status: 'ACTIVE' },
    })
    const parent = p.parentLocationId
      ? await db.location.findFirstOrThrow({
          where: { id: p.parentLocationId, collectionId, status: 'ACTIVE' },
        })
      : null
    if (
      await db.location.count({
        where: {
          collectionId,
          parentLocationId: parent?.id ?? null,
          name: { equals: p.name, mode: 'insensitive' },
        },
      })
    )
      return fail(409, 'duplicate_location')
    const code = await nextLocationCode(db, collectionId, type.abbreviation)
    return {
      state: [type, parent, code],
      summary: [code + ' · ' + type.name + ' · ' + (parent?.name ?? 'Root')],
    }
  }
  const definition = await db.plantDefinition.findFirstOrThrow({
    where: { id: p.definitionId, collectionId },
    select: {
      id: true,
      updatedAt: true,
      genus: true,
      species: true,
      cultivarName: true,
      acquisitionStatus: true,
    },
  })
  if ('wishlistStatus' in p)
    return {
      state: [definition],
      summary: [
        plantName(definition) +
          ' · ' +
          (definition.acquisitionStatus ?? 'No previous intent') +
          ' → ' +
          p.wishlistStatus,
      ],
    }
  const date = await acquisitionDate(db, userId, p.acquiredDate)
  const location = await db.location.findFirstOrThrow({
    where: { id: p.locationId, collectionId, status: 'ACTIVE' },
  })
  const first = await generatePlantId(db, {
    collectionId,
    plantDefinitionId: p.definitionId,
    date,
    instanceType: p.instanceType,
  })
  return {
    state: [definition, location, date, first],
    summary: [
      plantName(definition) +
        ' · ' +
        location.name +
        ' · first accession ' +
        first,
      'Initial substrate unknown. Wishlist status stays unchanged.',
    ],
  }
}

export async function applyAdmin(db: DB, ctx: IntegrationContext, p: Input) {
  const { collectionId } = p
  const actor = { id: ctx.user.id, role: ctx.user.role }
  if ('provisionalTaxon' in p) {
    const identity = normalizePlantDefinitionIdentity({
      provisionalTaxon: p.provisionalTaxon,
    })
    const d = await db.plantDefinition.create({
      data: { collectionId, ...identity },
    })
    await reconcileTaxonomicAuthorityMatches(db, d.id, collectionId)
    await emitDomainEvent(db, {
      collectionId,
      actor,
      eventType: 'definition.created',
      aggregateId: d.id,
      idempotencyKey: 'definition:' + d.id + ':created',
      payload: {
        subjectId: d.id,
        recordId: d.id,
        recordType: 'PlantDefinition',
        displayName: plantName(d),
        genus: d.genus,
        species: d.species,
        cultivarName: d.cultivarName,
        confidence: d.confidence,
      },
    })
    return { id: d.id }
  }
  if ('locationTypeId' in p) {
    const type = await db.locationType.findFirstOrThrow({
      where: { id: p.locationTypeId, collectionId, status: 'ACTIVE' },
    })
    const row = await db.location.create({
      data: {
        collectionId,
        locationTypeId: type.id,
        name: p.name,
        parentLocationId: p.parentLocationId,
        code: await nextLocationCode(db, collectionId, type.abbreviation),
      },
    })
    await emitDomainEvent(db, {
      collectionId,
      actor,
      eventType: 'location.created',
      aggregateId: row.id,
      idempotencyKey: 'location:' + row.id + ':created',
      payload: {
        subjectId: row.id,
        displayName: row.name,
        code: row.code,
        parentLocationId: row.parentLocationId,
      },
    })
    return { id: row.id }
  }
  const plantDefinitionId = p.definitionId
  const definition = await db.plantDefinition.findFirstOrThrow({
    where: { collectionId, id: plantDefinitionId },
  })
  const displayName = plantName(definition)
  if ('wishlistStatus' in p) {
    const status = p.wishlistStatus
    const d = await db.plantDefinition.update({
      where: { id: plantDefinitionId, collectionId },
      data: { acquisitionStatus: status },
    })
    await auditIntent(db, ctx.user, collectionId, definition, d, 'botany.wishlist')
    const previousStatus = definition.acquisitionStatus
    const eventType = !previousStatus
      ? 'wishlist.added'
      : previousStatus === 'FULFILLED'
      ? 'wishlist.reactivated'
      : 'wishlist.status_changed'
    if (status !== previousStatus)
      await emitDomainEvent(db, {
        collectionId,
        actor,
        eventType,
        aggregateId: d.id,
        idempotencyKey:
          'wishlist:' + d.id + ':status:' + d.updatedAt.toISOString(),
        payload: { subjectId: d.id, displayName, previousStatus, status },
      })
    return { id: d.id }
  }
  const { quantity, instanceType, vendor } = p
  const acquiredAt = await acquisitionDate(db, actor.id, p.acquiredDate)
  const record = await db.plantAcquisitionRecord.create({
    data: {
      collectionId,
      plantDefinitionId,
      quantity,
      acquiredAt,
      createdByUserId: actor.id,
      vendor,
      initialLocationId: p.locationId,
    },
  })
  const accessions = []
  for (let n = 0; n < quantity; n++) {
    const plantId = await generatePlantId(db, {
      collectionId,
      plantDefinitionId,
      date: acquiredAt,
      instanceType,
    })
    const { id } = await db.plantInstance.create({
      data: {
        collectionId,
        plantDefinitionId,
        plantId,
        instanceType,
        acquisitionDate: acquiredAt,
        currentLocationId: p.locationId,
        source: vendor,
        distributor: vendor,
        acquisitionLabel: p.label,
      },
    })
    await db.plantAcquisitionRecordInstance.create({
      data: { plantInstanceId: id, acquisitionRecordId: record.id },
    })
    await emitDomainEvent(db, {
      collectionId,
      actor,
      occurredAt: acquiredAt,
      eventType: 'plant.created',
      aggregateId: id,
      idempotencyKey: 'plant:' + id + ':created',
      payload: {
        subjectId: id,
        plantInstanceId: id,
        plantId,
        displayName,
        instanceType,
        source: vendor,
      },
    })
    const sub = await setPlantSubstrate(db, {
      collectionId,
      plantInstanceId: id,
      mode: 'UNKNOWN',
      startedAt: acquiredAt,
      changedByUserId: actor.id,
    })
    await emitDomainEvent(db, {
      collectionId,
      actor,
      occurredAt: acquiredAt,
      eventType: 'plant.substrate_assigned',
      aggregateId: id,
      idempotencyKey: 'plant:' + id + ':substrate:' + sub.history.id,
      payload: {
        subjectId: id,
        plantInstanceId: id,
        plantId,
        recordId: sub.history.id,
        recordType: 'PlantSubstrateHistory',
        newMode: 'UNKNOWN',
        displayName: 'Unknown',
      },
    })
    accessions.push({ id, plantId })
  }
  await emitDomainEvent(db, {
    collectionId,
    actor,
    occurredAt: acquiredAt,
    eventType: 'acquisition.recorded',
    aggregateId: plantDefinitionId,
    idempotencyKey: 'acquisition:' + plantDefinitionId + ':record:' + record.id,
    payload: {
      subjectId: plantDefinitionId,
      recordId: record.id,
      recordType: 'PlantAcquisitionRecord',
      displayName,
      title: 'Acquisition recorded',
      quantity,
    },
  })
  return { id: record.id, accessions }
}
