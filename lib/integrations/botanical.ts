import { cultivarEvidence, promoteCultivar } from '../cultivar-service'
import { suspectSport, recordStability } from '../botanical-lifecycle'
import type { Prisma } from '@prisma/client'
import {
  establishPlant,
  activeParent,
  startBloom,
  createPropagation,
} from '../botanical-lifecycle'
import { emitDomainEvent } from '../events/emit'
import { childTypeForPropagationMethod } from '../plant-instance-types'
import type { IntegrationContext } from './authorization'
import { fail } from './contracts'
import * as s from './botanical-contracts'
import { requestHash } from './mutations'
type DB = Prisma.TransactionClient
type Propagation = ReturnType<typeof s.propagate.parse> & {
  childInstanceType?: import('../plant-instance-types').PlantInstanceType
  notes?: string
  successStatus?: string
}
const node = { id: true, plantId: true, status: true } as const
const bloomSelect = {
  id: true,
  plantInstanceId: true,
  bloomStartDate: true,
  peakBloomDate: true,
  bloomEndDate: true,
  flowerCount: true,
  firstBloom: true,
  updatedAt: true,
} as const
const project = (value: unknown) => JSON.parse(JSON.stringify(value))
function links(collectionId: string) {
  return {
    collectionId,
    parents: { every: { parentPlantInstance: { collectionId } } },
    children: { every: { childPlantInstance: { collectionId } } },
  }
}
export async function graph(db: DB, input: ReturnType<typeof s.lineage.parse>) {
  const { plantInstanceId: rootId, collectionId, direction, depth } = input
  const root = await db.plantInstance.findFirst({
    where: { id: rootId, collectionId },
    select: node,
  })
  if (!root) return fail(404, 'resource_not_found')
  const nodes = new Map([[rootId, { ...root, distance: 0 }]])
  const edges = new Map<string, Record<string, unknown>>()
  let truncated = false
  for (const up of direction === 'both'
    ? [true, false]
    : [direction === 'ancestors']) {
    let frontier = [rootId]
    const seen = new Set(frontier)
    for (let distance = 1; distance <= depth && frontier.length; distance++) {
      const events = await db.propagationEvent.findMany({
        where: {
          AND: [
            links(collectionId),
            up
              ? {
                  children: {
                    some: { childPlantInstanceId: { in: frontier } },
                  },
                }
              : {
                  parents: {
                    some: { parentPlantInstanceId: { in: frontier } },
                  },
                },
          ],
        },
        orderBy: { id: 'asc' },
        take: 101,
        select: {
          id: true,
          method: true,
          date: true,
          parents: {
            take: 3,
            orderBy: { id: 'asc' },
            select: { parentRole: true, parentPlantInstance: { select: node } },
          },
          children: {
            take: 51,
            orderBy: { id: 'asc' },
            select: { childPlantInstance: { select: node } },
          },
        },
      })
      if (events.length > 100) truncated = true
      const next = new Set<string>()
      for (const e of events.slice(0, 100)) {
        if (e.parents.length > 2 || e.children.length > 50) truncated = true
        for (const p of e.parents.slice(0, 2))
          for (const c of e.children.slice(0, 50)) {
            const parent = p.parentPlantInstance,
              child = c.childPlantInstance
            if (!frontier.includes(up ? child.id : parent.id)) continue
            const n = up ? parent : child
            const key = JSON.stringify([
              e.id,
              parent.id,
              child.id,
              p.parentRole,
            ])
            if (
              (!nodes.has(n.id) && nodes.size >= 100) ||
              (!edges.has(key) && edges.size >= 200)
            ) {
              truncated = true
              continue
            }
            if ((nodes.get(n.id)?.distance ?? Infinity) > distance)
              nodes.set(n.id, { ...n, distance })
            edges.set(key, {
              parentId: parent.id,
              childId: child.id,
              role: p.parentRole,
              eventId: e.id,
              method: e.method,
              date: e.date,
            })
            if (!seen.has(n.id)) {
              next.add(n.id)
              seen.add(n.id)
            }
          }
      }
      frontier = [...next]
    }
  }
  return project({
    rootId,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    truncated,
  })
}
export async function botanical(
  db: DB,
  ctx: IntegrationContext,
  handler: string,
  input: Record<string, unknown>
) {
  if (handler === 'registrationRead') {
    const { collectionId, definitionId } = s.registration.parse(input)
    const definition = await db.plantDefinition.findFirst({
      where: { collectionId, id: definitionId },
      select: {
        id: true,
        cultivarName: true,
        cultivarRegistrationNumber: true,
        registrationRequired: true,
        registrationStatus: true,
        registrationDate: true,
        registrationApplicationDate: true,
        taxonomicAuthority: {
          select: {
            collectionId: true,
            id: true,
            name: true,
            abbreviation: true,
            authorityType: true,
          },
        },
      },
    })
    if (!definition) return fail(404, 'resource_not_found')
    const authority = definition.taxonomicAuthority
    return project({
      ...definition,
      taxonomicAuthority:
        authority && authority.collectionId === collectionId
          ? { ...authority, collectionId: undefined }
          : null,
    })
  }
  const { plantInstanceId, collectionId } = s.accession.parse({
    plantInstanceId: input.plantInstanceId,
    collectionId: input.collectionId,
  })
  const scope = { collectionId, id: plantInstanceId }
  if (handler === 'lineageGraph') return graph(db, s.lineage.parse(input))
  if (handler === 'provenanceRead') {
    const plant = await db.plantInstance.findFirst({
      where: scope,
      select: {
        id: true,
        source: true,
        stockNumber: true,
        acquisitionLabel: true,
        acquisitionDate: true,
      },
    })
    if (!plant) return fail(404, 'resource_not_found')
    const acquisitions = await db.plantAcquisitionRecord.findMany({
      where: {
        collectionId,
        plantDefinition: { collectionId },
        plantInstances: { some: { plantInstanceId } },
      },
      orderBy: [{ acquiredAt: 'desc' }, { id: 'asc' }],
      take: 51,
      select: { id: true, acquiredAt: true, plantDefinitionId: true },
    })
    if (acquisitions.length > 50)
      return fail(409, 'acquisition_history_too_large')
    return project({ ...plant, acquisitions })
  }
  if (handler === 'accessionLife') {
    const plant = await db.plantInstance.findFirst({
      where: { ...scope, plantDefinition: { collectionId } },
      select: {
        ...node,
        instanceType: true,
        plantDefinitionId: true,
        acquisitionDate: true,
        propagationDate: true,
        propagationEstablishedAt: true,
        sownAt: true,
        germinatedAt: true,
        cormStartedAt: true,
        deflaskedAt: true,
        establishedAt: true,
        archiveDate: true,

        updatedAt: true,
      },
    })
    return plant ? project(plant) : fail(404, 'resource_not_found')
  }
  if (handler === 'milestone') {
    const d = s.milestone.parse(input),
      at = new Date(d.occurredAt)
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
      'care-calendar:' + collectionId
    },0))`
    if (d.stage === 'ESTABLISHED') {
      if (!d.newType) return fail(400, 'missing_lifecycle_type')
      await establishPlant(
        db,
        ctx.user,
        collectionId,
        plantInstanceId,
        d.newType,
        at,
        d.notes,
        d.expectedUpdatedAt
      )
    } else {
      const p = await activeParent(db, collectionId, plantInstanceId)
      if (
        d.newType ||
        p.instanceType !== 'SEED' ||
        p.germinatedAt ||
        !p.sownAt ||
        at < p.sownAt ||
        at.getTime() > Date.now() ||
        p.updatedAt.toISOString() !== d.expectedUpdatedAt
      )
        return fail(409, 'invalid_germination')
      await db.plantInstance.update({
        where: scope,
        data: { germinatedAt: at },
      })
      if (d.notes)
        await db.note.create({
          data: {
            collectionId,
            entityType: 'PLANT_INSTANCE',
            entityId: plantInstanceId,
            note: d.notes,
          },
        })
    }
    return project(
      await db.plantInstance.findUniqueOrThrow({
        where: scope,
        select: {
          id: true,
          instanceType: true,
          germinatedAt: true,
          establishedAt: true,
          updatedAt: true,
        },
      })
    )
  }
  if (handler === 'suspectSport') {
    const record = await suspectSport(
      db,
      collectionId,
      plantInstanceId,
      s.suspect.parse(input).observation
    )
    return { id: record.id, sportStatus: record.sportStatus }
  }
  if (handler === 'stabilityRecord') {
    const d = s.stability.parse(input)
    return project(
      await recordStability(
        db,
        collectionId,
        plantInstanceId,
        d.propagationEventId,
        d.generationNumber,
        d.propagatedTrue,
        d.notes
      )
    )
  }
  if (handler === 'startBloom') {
    const data = s.start.parse(input)
    const { bloom } = await startBloom(
      db,
      ctx.user,
      collectionId,
      plantInstanceId,
      new Date(data.occurredAt),
      data.firstBloom,
      data.flowerCount,
      data.notes
    )
    return project(
      await db.bloomEvent.findUniqueOrThrow({
        where: { id: bloom.id },
        select: bloomSelect,
      })
    )
  }
  if (handler === 'changeBloom') {
    const d = s.update.parse(input),
      at = new Date(d.occurredAt)
    const plant = await activeParent(db, collectionId, plantInstanceId)
    const where = {
      id: d.bloomId,
      plantInstanceId,
      collectionId,
      updatedAt: new Date(d.expectedUpdatedAt),
      bloomEndDate: null,
    }
    const previous = await db.bloomEvent.findFirst({ where })
    if (
      !previous ||
      at.getTime() > Date.now() ||
      at < (previous.peakBloomDate ?? previous.bloomStartDate) ||
      (d.stage === 'PEAK' && previous.peakBloomDate)
    )
      return fail(409, 'invalid_bloom_transition')
    const updated = await db.bloomEvent.update({
      where,
      data: {
        flowerCount: d.flowerCount,
        notes: d.notes
          ? [previous.notes, d.notes].filter(Boolean).join('\n')
          : undefined,
        ...(d.stage === 'PEAK' ? { peakBloomDate: at } : { bloomEndDate: at }),
      },
      select: bloomSelect,
    })
    const eventType = d.stage === 'PEAK' ? 'bloom.peaked' : 'bloom.closed'
    await emitDomainEvent(db, {
      eventType,
      actor: { id: ctx.user.id, role: ctx.user.role },
      aggregateId: updated.id,
      collectionId,
      occurredAt: at,
      idempotencyKey: eventType + ':' + updated.id + ':' + at.toISOString(),
      payload: {
        subjectId: updated.id,
        recordId: updated.id,
        recordType: 'BloomEvent',
        plantInstanceId,
        plantId: plant.plantId,
        displayName: plant.plantId,
        flowerCount: updated.flowerCount,
      },
    })
    return project(updated)
  }
  if (handler === 'propagationOutcome') {
    const d = s.outcome.parse(input)
    const where = {
      id: d.eventId,
      collectionId,
      successStatus: 'PENDING',
      updatedAt: new Date(d.expectedUpdatedAt),
    }
    const event = await db.propagationEvent.findFirst({
      where: {
        ...where,
        AND: [links(collectionId)],
        parents: { some: { parentPlantInstanceId: plantInstanceId } },
      },
    })
    if (!event) return fail(409, 'invalid_propagation_transition')
    const updated = await db.propagationEvent.update({
      where,
      data: { successStatus: d.outcome },
      select: { id: true, successStatus: true, updatedAt: true },
    })
    await emitDomainEvent(db, {
      eventType:
        d.outcome === 'SUCCESS'
          ? 'propagation.succeeded'
          : d.outcome === 'PARTIAL'
          ? 'propagation.updated'
          : 'propagation.failed',
      actor: { id: ctx.user.id, role: ctx.user.role },
      aggregateId: event.id,
      collectionId,
      idempotencyKey: 'propagation:' + event.id + ':' + d.outcome,
      payload: {
        subjectId: event.id,
        recordId: event.id,
        recordType: 'PropagationEvent',
        displayName: event.method,
        method: event.method,
        status: d.outcome,
      },
    })
    return project(updated)
  }
  const { limit, offset } = s.bloomQuery.parse(input)
  const page = (rows: unknown[]) =>
    project({
      items: rows.slice(0, limit),
      limit,
      offset,
      hasMore: rows.length > limit,
    })
  const paging = { take: limit + 1, skip: offset }
  const plant = await db.plantInstance.findFirst({
    where: scope,
    select: { sportStatus: true, isSportCandidate: true },
  })
  if (!plant) return fail(404, 'resource_not_found')
  if (handler === 'sportHistory')
    return {
      ...plant,
      observations: page(
        await db.sportStabilityRecord.findMany({
          where: { plantInstanceId, propagationEvent: links(collectionId) },
          select: {
            id: true,
            propagationEventId: true,
            propagatedTrue: true,
            generationNumber: true,
            createdAt: true,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          ...paging,
        })
      ),
    }
  if (handler === 'bloomHistory') {
    const { bloomId, state, from, through } = s.bloomQuery.parse(input)
    if (from && through && new Date(from) > new Date(through))
      return fail(400, 'invalid_date_range')
    return page(
      await db.bloomEvent.findMany({
        where: {
          collectionId,
          plantInstanceId,
          id: bloomId,
          bloomStartDate: { gte: from, lte: through },
          bloomEndDate:
            state === 'OPEN'
              ? null
              : state === 'CLOSED'
              ? { not: null }
              : undefined,
        },
        select: bloomSelect,
        orderBy: [{ bloomStartDate: 'desc' }, { id: 'asc' }],
        ...paging,
      })
    )
  }
  if (handler !== 'propagationHistory') return fail(400, 'invalid_operation')
  const rows = await db.propagationEvent.findMany({
    where: {
      ...links(collectionId),
      OR: [
        { parents: { some: { parentPlantInstanceId: plantInstanceId } } },
        { children: { some: { childPlantInstanceId: plantInstanceId } } },
      ],
    },
    select: {
      id: true,
      method: true,
      date: true,
      successStatus: true,
      updatedAt: true,
      parents: {
        take: 3,
        orderBy: { id: 'asc' },
        select: { id: true, parentPlantInstanceId: true, parentRole: true },
      },
      children: {
        take: 51,
        orderBy: { id: 'asc' },
        select: { childPlantInstanceId: true },
      },
    },
    orderBy: [{ date: 'desc' }, { id: 'asc' }],
    ...paging,
  })
  if (rows.some((e) => e.children.length > 50 || e.parents.length > 2))
    return fail(409, 'oversized_propagation')
  return page(rows)
}
export async function propagationState(
  db: DB,
  ctx: IntegrationContext,
  data: Propagation
) {
  const {
    collectionId,
    plantInstanceId,
    pollenParentId,
    method,
    childDefinitionId,
    childCount,
    locationId,
  } = data
  if (
    (method === 'SEED') !== (!!pollenParentId || !!data.unknownPollen) ||
    (!!pollenParentId && !!data.unknownPollen) ||
    !!data.selfPollination !== (plantInstanceId === pollenParentId) ||
    new Date(data.occurredAt).getTime() > Date.now()
  )
    return fail(400, 'invalid_propagation')
  const parents = await db.plantInstance.findMany({
    where: {
      collectionId,
      status: 'ACTIVE',
      id: {
        in: pollenParentId
          ? [plantInstanceId, pollenParentId]
          : [plantInstanceId],
      },
    },
    select: {
      ...node,
      plantDefinitionId: true,
      updatedAt: true,
      sportStatus: true,
    },
    orderBy: { id: 'asc' },
  })
  const source = parents.find((p) => p.id === plantInstanceId),
    pollen = parents.find((p) => p.id === pollenParentId)
  const definition = await db.plantDefinition.findFirst({
    where: { collectionId, id: childDefinitionId },
    select: {
      id: true,
      genus: true,
      species: true,
      cultivarName: true,
      updatedAt: true,
    },
  })
  const location = locationId
    ? await db.location.findFirst({
        where: { collectionId, id: locationId, status: 'ACTIVE' },
        select: { id: true, name: true, updatedAt: true },
      })
    : null
  if (
    !source ||
    (pollenParentId && !pollen) ||
    !definition ||
    (locationId && !location)
  )
    return fail(404, 'target_unavailable')
  if (method !== 'SEED' && childDefinitionId !== source.plantDefinitionId)
    return fail(409, 'source_definition_required')
  const summary = [
    method + ' · ' + data.occurredAt + ' · ' + childCount + ' new accession(s)',
    (method === 'SEED' ? 'Seed parent ' : 'Source ') +
      source.plantId +
      ' (' +
      source.id +
      ')',
    ...(pollen
      ? [
          'Pollen parent ' +
            pollen.plantId +
            ' (' +
            pollen.id +
            ')' +
            (data.selfPollination ? ' · self-pollination' : ''),
        ]
      : []),
    ...(data.unknownPollen ? ['Pollen parent unknown'] : []),
    'Child definition ' + definition.id,
    'Location ' +
      (location ? location.name + ' (' + location.id + ')' : 'unassigned'),
  ]
  const warnings = [
    'Approve record creation only for propagation already reported by the user. Each child starts active with independent history and inherited definition settings. No care is logged.',
  ]
  if (method === 'SEED')
    warnings.push(
      'The specified definition is a user selection. Parentage does not establish hybrid or cultivar identity.'
    )
  if ((data.childInstanceType ?? method) === 'TISSUE_CULTURE')
    warnings.push('The reported date is recorded as the deflasking date.')
  if (
    method !== 'SEED' &&
    !['NONE', 'UNSTABLE', 'REVERTED'].includes(source.sportStatus)
  )
    warnings.push('Each child is flagged as a sport candidate for review.')
  return {
    summary,
    warnings,
    hash: requestHash({
      data,
      parents,
      definition,
      location,
      grants: ctx.grants,
      max: ctx.maxPermissions,
      disabled: ctx.disabledOperations,
    }),
  }
}
export async function commitPropagation(
  db: DB,
  ctx: IntegrationContext,
  data: Propagation,
  previewId: string,
  hash: string
) {
  const {
    collectionId,
    plantInstanceId,
    pollenParentId,
    childDefinitionId,
    locationId,
  } = data
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
    'propagation:' + collectionId
  },0))`
  for (const id of [
    ...new Set(
      pollenParentId ? [plantInstanceId, pollenParentId] : [plantInstanceId]
    ),
  ].sort())
    await db.$queryRaw`SELECT id FROM "PlantInstance" WHERE id=${id} AND "collectionId"=${collectionId} FOR UPDATE`
  await db.$queryRaw`SELECT id FROM "PlantDefinition" WHERE id=${childDefinitionId} AND "collectionId"=${collectionId} FOR SHARE`
  if (locationId)
    await db.$queryRaw`SELECT id FROM "Location" WHERE id=${locationId} AND "collectionId"=${collectionId} FOR SHARE`
  if ((await propagationState(db, ctx, data)).hash !== hash)
    return fail(409, 'preview_stale')
  const { event, childIds, childCodes } = await createPropagation(
    db,
    ctx.user,
    {
      collectionId,
      parent1: plantInstanceId,
      parent2: pollenParentId,
      method: data.method,
      eventDate: new Date(data.occurredAt),
      childCount: data.childCount,
      childDefinitionId,
      childLocationId: locationId,
      childInstanceType:
        data.childInstanceType ?? childTypeForPropagationMethod(data.method),
      selfPollination: data.selfPollination,
      unknownPollen: data.unknownPollen,
      successStatus: data.successStatus ?? 'PENDING',
      notes: data.notes,
    }
  )
  await db.integrationMutationPreview.update({
    where: { id: previewId },
    data: { consumedAt: new Date() },
  })
  return {
    status: 'completed',
    previewId,
    eventId: event.id,
    children: childIds.map((id, i) => ({ id, plantId: childCodes[i] })),
  }
}

type Promotion = ReturnType<typeof s.promote.parse> & {
  authority?: string
  description?: string
  taxonomicAuthorityId?: string
  cultivarRegistrationNumber?: string
}
export async function promotionState(
  db: DB,
  ctx: IntegrationContext,
  data: Promotion
) {
  const plant = await cultivarEvidence(db, data).catch(() =>
    fail(409, 'review_candidate_evidence_or_duplicate')
  )
  const summary = [
    'Accession ' + plant.plantId + ' (' + plant.id + ')',
    'Previous definition ' + plant.plantDefinition.id,
    'New cultivar epithet · ' + data.cultivarName,
    ...plant.sportRecords.map(
      (r) =>
        'Generation ' +
        r.generationNumber +
        ' · ' +
        r.propagationEventId +
        ' · ' +
        (r.propagatedTrue ? 'true to type' : 'not true to type')
    ),
  ]
  return {
    summary,
    warnings: [
      'Approval confirms your own stability assessment and reassigns this accession only. The new definition has no inherited care schedules. Review care and inspection settings after the change. Registration remains unconfirmed.',
    ],
    hash: requestHash({
      data,
      plant,
      grants: ctx.grants,
      max: ctx.maxPermissions,
      disabled: ctx.disabledOperations,
    }),
  }
}
export async function commitPromotion(
  db: DB,
  ctx: IntegrationContext,
  data: Promotion,
  previewId: string,
  hash: string
) {
  const { collectionId, plantInstanceId } = data
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
    'care-calendar:' + collectionId
  },0))`
  const plant = await activeParent(db, collectionId, plantInstanceId)
  await db.$queryRaw`SELECT id FROM "PlantDefinition" WHERE id=${plant.plantDefinitionId} AND "collectionId"=${collectionId} FOR SHARE`
  if ((await promotionState(db, ctx, data)).hash !== hash)
    return fail(409, 'preview_stale')
  const definition = await promoteCultivar(db, ctx.user.id, data, {
    previewId,
    authority: data.authority,
    description: data.description,
    taxonomicAuthorityId: data.taxonomicAuthorityId,
    cultivarRegistrationNumber: data.cultivarRegistrationNumber,
  })
  await db.integrationMutationPreview.update({
    where: { id: previewId },
    data: { consumedAt: new Date() },
  })
  return {
    status: 'completed',
    ids: [plantInstanceId, definition],
    changed: 1,
    previewId,
  }
}
