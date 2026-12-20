import { emitDomainEvent } from '../events/emit'
import { sportEvidence } from '../cultivar-service'
import type { DB, Context } from './record-contracts'
import { type Proposal, version, zone } from './record-review'
import { fail } from './contracts'
import * as s from './review-lifecycle-contracts'
import { correctPropagation, revertSport } from '../botanical-lifecycle'
import { applyCareQueueMutation } from '../care-queue-mutations'
import { collectionContext } from './mutations'
import { calendarDayIndexInTimeZone } from '../time'
import { propagationState, commitPropagation, promotionState, commitPromotion } from './botanical'

function local(collectionId: string) {
  return {
    collectionId,
    plantDefinition: { collectionId },
    OR: [{ currentLocationId: null }, { currentLocation: { collectionId } }],
  }
}
function links(collectionId: string) {
  return {
    collectionId,
    parents: { every: { parentPlantInstance: local(collectionId) } },
    children: { every: { childPlantInstance: local(collectionId) } },
  }
}
function related(plantInstanceId: string, direction = 'both') {
  const parent = {
    parents: { some: { parentPlantInstanceId: plantInstanceId } },
  }
  const child = {
    children: { some: { childPlantInstanceId: plantInstanceId } },
  }
  return direction === 'ancestors' ? child : direction === 'descendants' ? parent : { OR: [parent, child] }
}
const eventFields = {
  id: true,
  method: true,
  date: true,
  successStatus: true,
  notes: true,
  updatedAt: true,
} as const
const parentFields = {
  id: true,
  parentPlantInstanceId: true,
  parentRole: true,
} as const
const orderBy = { id: 'asc' } as const
const iso = (value: unknown) => JSON.parse(JSON.stringify(value))
function page<T extends { id: string }>(rows: T[], limit: number) {
  return {
    items: iso(rows.slice(0, limit)),
    nextAfter: rows.length > limit ? rows[limit - 1].id : null,
  }
}
const milestoneAction = 'CORRECT_DEVELOPMENT_DATES'
const correctionAction = 'CORRECT_PROPAGATION'
export async function read(db: DB, _ctx: Context, op: string, input: unknown): Promise<unknown> {
  const p =
    op === 'lifecycle.lineage.read'
      ? s.lineage.parse(input)
      : op === 'lifecycle.corrections.read'
      ? s.corrections.parse(input)
      : s.history.parse(input)
  const { collectionId, plantInstanceId, after, limit } = p
  const plant = await db.plantInstance.findFirst({
    where: { id: plantInstanceId, ...local(collectionId) },
    select: {
      sportStatus: true,
      isSportCandidate: true,
      sportDescription: true,
      updatedAt: true,
    },
  })
  if (!plant) return fail(404, 'plant_unavailable')
  const id = after ? { gt: after } : undefined,
    paging = { take: limit + 1, orderBy }
  if (op === 'lifecycle.milestones.history') {
    const rows = await db.auditLog.findMany({
      where: {
        id,
        collectionId,
        action: milestoneAction,
        entityType: 'PLANT_INSTANCE',
        entityId: plantInstanceId,
      },
      ...paging,
      select: { id: true, createdAt: true, metadata: true },
    })
    return page(
      rows.map(({ metadata, ...row }) => ({ ...row, ...s.milestoneData.parse(JSON.parse(metadata || '{}')) })),
      limit
    )
  }
  if (op === 'lifecycle.blooms.read')
    return page(
      await db.bloomEvent.findMany({
        where: { id, collectionId, plantInstanceId },
        ...paging,
        select: {
          id: true,
          plantInstanceId: true,
          bloomStartDate: true,
          peakBloomDate: true,
          bloomEndDate: true,
          firstBloom: true,
          flowerCount: true,
          notes: true,
          updatedAt: true,
        },
      }),
      limit
    )
  if (op === 'lifecycle.sports.read')
    return {
      ...iso(plant),
      ...page(
        await db.sportStabilityRecord.findMany({
          where: { id, plantInstanceId, propagationEvent: links(collectionId) },
          ...paging,
          select: {
            id: true,
            propagationEventId: true,
            propagatedTrue: true,
            generationNumber: true,
            createdAt: true,
            notes: true,
          },
        }),
        limit
      ),
    }
  if ('eventId' in p && typeof p.eventId === 'string') {
    const event = await db.propagationEvent.findFirst({
      where: {
        id: p.eventId,
        ...links(collectionId),
        AND: [related(plantInstanceId)],
      },
      select: { id: true },
    })
    if (!event) return fail(404, 'event_unavailable')
    const rows = await db.auditLog.findMany({
      where: {
        id,
        collectionId,
        action: correctionAction,
        entityType: 'PROPAGATION_EVENT',
        entityId: event.id,
      },
      ...paging,
      select: { id: true, createdAt: true, metadata: true },
    })
    return page(
      rows.map(({ metadata, ...row }) => ({
        ...row,
        ...s.correctionData.parse(JSON.parse(metadata || '{}')),
      })),
      limit
    )
  }
  if (!('direction' in p) || typeof p.direction !== 'string') return fail(400, 'invalid_operation')
  // Keyset continuation is local to one frontier node. No invented pollen links or recursive expansion.
  const events = await db.propagationEvent.findMany({
    where: {
      id,
      ...links(collectionId),
      AND: [related(plantInstanceId, p.direction)],
    },
    ...paging,
    select: {
      ...eventFields,
      parents: { orderBy, take: 3, select: parentFields },
      children: { orderBy, take: 51, select: { childPlantInstanceId: true } },
    },
  })
  if (events.some((e) => e.parents.length > 2 || e.children.length > 50))
    return fail(409, 'oversized_propagation')
  return page(events, limit)
}

const reference = {
  id: true,
  plantId: true,
  updatedAt: true,
  status: true,
  plantDefinitionId: true,
  currentLocationId: true,
  plantDefinition: { select: { updatedAt: true } },
  currentLocation: { select: { updatedAt: true } },
} as const
const milestones = {
  propagationDate: true,
  germinatedAt: true,
  establishedAt: true,
  sownAt: true,
  cormStartedAt: true,
  deflaskedAt: true,
  propagationEstablishedAt: true,
} as const
function snapshot(row: {
  date: Date
  method: string
  successStatus: string
  notes: string | null
  updatedAt: Date
}) {
  const { date, method, successStatus, notes, updatedAt } = row
  return s.revision.parse(iso({ date, method, successStatus, notes, updatedAt }))
}
async function correction(db: DB, ctx: Context, input: unknown): Promise<Proposal> {
  const p = s.correct.parse(input)
  const { id, collectionId, plantInstanceId } = p
  const before = await db.propagationEvent.findFirst({
    where: { id, ...links(collectionId), AND: [related(plantInstanceId)] },
    select: {
      ...eventFields,
      parents: {
        orderBy,
        take: 3,
        select: { ...parentFields, parentPlantInstance: { select: reference } },
      },
      children: {
        orderBy,
        take: 51,
        select: {
          childPlantInstance: { select: { ...reference, ...milestones } },
        },
      },
      sportRecords: {
        orderBy,
        take: 101,
        select: {
          id: true,
          plantInstance: { select: { collectionId: true } },
          propagatedTrue: true,
        },
      },
    },
  })
  if (!before) return fail(404, 'event_unavailable')
  version(before, p.expectedUpdatedAt)
  const { parents, children, sportRecords } = before
  if (
    !parents.length ||
    parents.length > 2 ||
    children.length > 50 ||
    sportRecords.length > 100 ||
    sportRecords.some((r) => r.plantInstance.collectionId !== collectionId) ||
    parents.some((x) => children.some((child) => child.childPlantInstance.id === x.parentPlantInstanceId)) ||
    parents.some((x) => x.parentPlantInstance.status !== 'ACTIVE') ||
    children.some((x) => x.childPlantInstance.status !== 'ACTIVE')
  )
    return fail(409, 'review_lineage')
  const method = p.method ?? before.method,
    date = p.occurredAt ? new Date(p.occurredAt) : before.date,
    successStatus = p.successStatus ?? before.successStatus,
    notes = p.notes ?? before.notes
  if ((method === 'SEED') !== (before.method === 'SEED'))
    return fail(409, 'mode_change_requires_lineage_review')
  if (
    method === before.method &&
    +date === +before.date &&
    successStatus === before.successStatus &&
    notes === before.notes
  )
    return fail(409, 'no_change')
  if (
    date > new Date() ||
    (+date !== +before.date &&
      children.some(({ childPlantInstance: child }) =>
        Object.keys(milestones).some((key) => {
          const at = child[key as keyof typeof milestones]
          return at && at < date
        })
      ))
  )
    return fail(409, 'inconsistent_propagation_date')
  if (sportRecords.length && successStatus === 'FAILED') return fail(409, 'conflicting_sport_evidence')
  const state = { before }
  return {
    state,
    summary: [
      'Previous event · ' + JSON.stringify(snapshot(before)),
      ...parents.map(
        (x) => x.parentRole + ' · ' + x.parentPlantInstance.plantId + ' (' + x.parentPlantInstanceId + ')'
      ),
      ...children.map(
        (x) => 'Retained child · ' + x.childPlantInstance.plantId + ' (' + x.childPlantInstance.id + ')'
      ),
    ],
    warnings: [
      'Only the event changes. Existing child records, individual milestone dates, parentage and stability observations remain intact.',
    ],
    save: async (previewId) => {
      const updated = await correctPropagation(db, ctx.user, collectionId, before, {
        method,
        date,
        successStatus,
        notes,
      })
      await db.auditLog.create({
        data: {
          collectionId,
          userId: ctx.user.id,
          action: correctionAction,
          entityType: 'PROPAGATION_EVENT',
          entityId: id,
          summary: 'Corrected a propagation event',
          metadata: JSON.stringify({
            previewId,
            before: snapshot(before),
            after: snapshot(updated),
            reason: p.reason,
          }),
        },
      })
      return { id }
    },
  }
}

async function milestoneCorrection(db: DB, ctx: Context, input: unknown): Promise<Proposal> {
  const { id, collectionId, expectedUpdatedAt, fields, reason } = s.milestoneCorrection.parse(input)
  const plant = await db.plantInstance.findFirst({
    where: { ...local(collectionId), id, status: 'ACTIVE' },
    select: {
      ...reference,
      ...milestones,
      instanceType: true,
      createdAt: true,
      acquisitionDate: true,
      childLinks: { take: 2, select: { propagationEventId: true } },
    },
  })
  if (!plant) return fail(404, 'plant_unavailable')
  version(plant, expectedUpdatedAt)
  if (plant.childLinks.length > 1) return fail(409, 'review_lineage')
  const origin = plant.childLinks[0]
  const event = origin
    ? await db.propagationEvent.findFirst({
        where: { id: origin.propagationEventId, ...links(collectionId) },
        select: {
          id: true,
          date: true,
          updatedAt: true,
          successStatus: true,
          parents: { orderBy, take: 3, select: parentFields },
        },
      })
    : null
  if (origin && (!event || event.parents.length > 2 || event.successStatus === 'FAILED'))
    return fail(409, 'review_lineage')
  const timezone = await zone(db, ctx.user.id)
  const data: Partial<Record<keyof typeof milestones, Date>> = {}
  const before: Partial<Record<keyof typeof milestones, string>> = {}
  const summary = [plant.plantId + ' · ' + plant.instanceType + ' · ' + timezone]
  const keys = Object.keys(fields) as (keyof typeof milestones)[]
  if (!keys.length) return fail(400, 'empty_change')
  for (const key of keys) {
    const previous = plant[key],
      replacement = new Date(fields[key]!)
    if (!previous || +previous === +replacement || replacement > new Date())
      return fail(409, 'existing_milestone_required')
    before[key] = previous.toISOString()
    data[key] = replacement
    summary.push(key + ' · ' + previous.toISOString() + ' → ' + replacement.toISOString())
  }
  const next = { ...plant, ...data }
  const start = next.propagationDate ?? event?.date
  const established = next.establishedAt ?? next.propagationEstablishedAt
  if (
    (event && start && start < event.date) ||
    (next.germinatedAt && (!next.sownAt || next.germinatedAt < next.sownAt)) ||
    (next.establishedAt &&
      next.propagationEstablishedAt &&
      +next.establishedAt !== +next.propagationEstablishedAt) ||
    [next.sownAt, next.germinatedAt, next.cormStartedAt, next.deflaskedAt, established].some(
      (d) => d && ((start && d < start) || (established && d > established))
    )
  )
    return fail(409, 'invalid_lifecycle_order')
  if (next.propagationEstablishedAt && !next.establishedAt) {
    const days =
      calendarDayIndexInTimeZone(next.propagationEstablishedAt, timezone) -
      calendarDayIndexInTimeZone(next.propagationDate || next.acquisitionDate || next.createdAt, timezone)
    if (days < 14) return fail(409, 'propagation_too_young')
  }
  return {
    state: { plant, event, timezone },
    summary,
    warnings: [
      'Only the selected existing dates change. Accession identity, lineage, care history and establishment status stay intact.',
    ],
    save: async (previewId) => {
      const updated = await db.plantInstance.update({
        where: { id, collectionId, status: 'ACTIVE', updatedAt: plant.updatedAt },
        data,
      })
      await db.auditLog.create({
        data: {
          collectionId,
          userId: ctx.user.id,
          entityType: 'PLANT_INSTANCE',
          entityId: id,
          action: milestoneAction,
          summary: 'Corrected historical development dates',
          metadata: JSON.stringify({ previewId, before, after: data, reason }),
        },
      })
      await emitDomainEvent(db, {
        collectionId,
        aggregateId: id,
        eventType: 'plant.updated',
        actor: { id: ctx.user.id, role: ctx.user.role },
        idempotencyKey: 'plant:' + id + ':updated:' + updated.updatedAt.toISOString(),
        payload: {
          subjectId: id,
          plantInstanceId: id,
          plantId: plant.plantId,
          displayName: plant.plantId,
          status: plant.status,
        },
      })
      return { id }
    },
  }
}

async function queueEstablishment(db: DB, ctx: Context, input: unknown): Promise<Proposal> {
  const p = s.establish.parse(input)
  const { collectionId, id } = p
  const plant = await db.plantInstance.findFirst({
    where: {
      id,
      ...local(collectionId),
      status: 'ACTIVE',
      instanceType: { in: ['PROPAGATION', 'ACQUIRED_PROPAGATION'] },
    },
    select: {
      ...reference,
      ...milestones,
      createdAt: true,
      acquisitionDate: true,
      childLinks: {
        take: 2,
        select: {
          propagationEvent: {
            select: {
              collectionId: true,
              id: true,
              updatedAt: true,
              successStatus: true,
              parents: {
                take: 3,
                orderBy,
                select: {
                  ...parentFields,
                  parentPlantInstance: { select: { collectionId: true } },
                },
              },
            },
          },
        },
      },
    },
  })
  if (!plant) return fail(404, 'plant_unavailable')
  version(plant, p.expectedUpdatedAt)
  const event = plant.childLinks[0]?.propagationEvent
  if (
    plant.childLinks.length > 1 ||
    plant.establishedAt ||
    plant.propagationEstablishedAt ||
    (event &&
      (event.collectionId !== collectionId ||
        event.successStatus === 'FAILED' ||
        event.parents.length > 2 ||
        event.parents.some((r) => r.parentPlantInstance.collectionId !== collectionId)))
  )
    return fail(409, 'review_establishment')
  const timezone = await zone(db, ctx.user.id)
  const age =
    calendarDayIndexInTimeZone(new Date(), timezone) -
    calendarDayIndexInTimeZone(plant.propagationDate || plant.acquisitionDate || plant.createdAt, timezone)
  if (age < 14) return fail(409, 'propagation_too_young')
  const checks = await db.plantCareAdjustment.findMany({
    where: { collectionId, plantInstanceId: id, taskType: 'PROPAGATION_CHECK' },
    orderBy,
    take: 101,
    select: { id: true, updatedAt: true },
  })
  if (checks.length > 100) return fail(409, 'oversized_adjustments')
  return {
    state: { plant, timezone, age, checks },
    summary: [plant.plantId + ' · day ' + age + ' · ' + timezone],
    warnings: [
      'Confirm establishment now. Propagation checks stop and any snooze is cleared. The accession type stays unchanged.',
    ],
    save: async () => {
      const fd = new FormData()
      fd.set('plantInstanceId', id)
      await applyCareQueueMutation(
        db,
        await collectionContext(db, ctx, collectionId, 'GARDENER'),
        'establish',
        fd
      )
      return { id }
    },
  }
}

async function sports(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const p = op === 'lifecycle.promote' ? s.promote.parse(input) : s.revert.parse(input)
  const collectionId = p.collectionId,
    id = 'id' in p ? p.id : p.plantInstanceId
  const plant = await db.plantInstance.findFirst({
    where: { id, ...local(collectionId), status: 'ACTIVE' },
    select: {
      ...reference,
      sportStatus: true,
      sportDescription: true,
      isSportCandidate: true,
      sportRecords: { ...sportEvidence, select: { ...sportEvidence.select, notes: true } },
    },
  })
  if (!plant) return fail(404, 'plant_unavailable')
  version(plant, p.expectedUpdatedAt)
  if (
    plant.sportRecords.length > 100 ||
    plant.sportRecords.some(
      ({ propagationEvent: e }) =>
        e.collectionId !== collectionId ||
        e.parents.length > 2 ||
        e.children.length > 50 ||
        e.parents.some((r) => r.parentPlantInstance.collectionId !== collectionId) ||
        e.children.some((r) => r.childPlantInstance.collectionId !== collectionId)
    )
  )
    return fail(409, 'review_sport_evidence')
  if ('observation' in p) {
    if (!plant.isSportCandidate || ['NONE', 'REGISTERED', 'REVERTED'].includes(plant.sportStatus))
      return fail(409, 'not_a_candidate')
    return {
      state: plant,
      summary: [plant.plantId + ' · ' + plant.sportStatus, plant.sportDescription || 'No prior description'],
      warnings: [
        'This replaces the candidate description with the reported reversion. Existing stability observations remain intact.',
      ],
      save: async (previewId) => {
        await revertSport(db, collectionId, id, p.observation, plant.updatedAt)
        await db.auditLog.create({
          data: {
            collectionId,
            userId: ctx.user.id,
            action: 'REVERT_SPORT',
            entityType: 'PLANT_INSTANCE',
            entityId: id,
            summary: 'Recorded sport reversion',
            metadata: JSON.stringify({
              previewId,
              reason: p.reason,
              sportStatus: plant.sportStatus,
              sportDescription: plant.sportDescription,
              observation: p.observation,
            }),
          },
        })
        return { id }
      },
    }
  }
  const authority = p.taxonomicAuthorityId
    ? await db.taxonomicAuthority.findFirst({
        where: { collectionId, id: p.taxonomicAuthorityId },
        select: { id: true, name: true, updatedAt: true },
      })
    : null
  if (p.taxonomicAuthorityId && !authority) return fail(404, 'local_authority_required')
  const proposal = await promotionState(db, ctx, p)
  return {
    state: { plant, authority, hash: proposal.hash },
    summary: [...proposal.summary, ...(authority ? ['Local authority · ' + authority.name] : [])],
    warnings: [
      ...proposal.warnings,
      'Any supplied registration number is recorded locally. No external verification or registration is performed.',
    ],
    save: async (previewId) => {
      const result = await commitPromotion(db, ctx, p, previewId, proposal.hash)
      return { id: result.ids[1] }
    },
  }
}

export async function review(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  if (op === 'lifecycle.propagation.correct') return correction(db, ctx, input)
  if (op === 'lifecycle.milestones.correct') return milestoneCorrection(db, ctx, input)
  if (op === 'lifecycle.establish') return queueEstablishment(db, ctx, input)
  if (op === 'lifecycle.revert' || op === 'lifecycle.promote') return sports(db, ctx, op, input)
  if (op !== 'lifecycle.propagate') return fail(400, 'invalid_operation')
  const p = s.create.parse(input)
  if (!['PROPAGATION', 'MOTHER', p.method].includes(p.childInstanceType))
    return fail(400, 'incompatible_child_type')
  const ids = [...new Set(p.pollenParentId ? [p.plantInstanceId, p.pollenParentId] : [p.plantInstanceId])]
  const parents = await db.plantInstance.findMany({
    where: { id: { in: ids }, ...local(p.collectionId) },
    select: reference,
    orderBy,
  })
  if (parents.length !== ids.length) return fail(404, 'parent_unavailable')
  const proposal = await propagationState(db, ctx, p)
  return {
    state: { hash: proposal.hash, parents },
    summary: proposal.summary,
    warnings: [
      ...proposal.warnings,
      'The outcome describes the event. Every listed offspring will receive an active accession.',
    ],
    save: async (previewId) => {
      const result = await commitPropagation(db, ctx, p, previewId, proposal.hash)
      return { id: result.eventId, accessions: result.children }
    },
  }
}
