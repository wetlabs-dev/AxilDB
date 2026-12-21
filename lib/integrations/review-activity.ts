import { loadCareEvidence, policyFor, metricKey, assessCareEvidence } from '../cadence-calibration'
import type { Prisma } from '@prisma/client'
import type { Context, DB } from './record-contracts'
import { day, zone, type Proposal } from './record-review'
import { collectionContext } from './mutations'
import { allowedEventVisibilities } from '../events/visibility'
import { appendCorrection, appendObservation } from '../events/manual-history'
import * as s from './review-activity-contracts'
import { fail } from './contracts'

const manual = 'plant.historical_observation_added'
const correction = 'event.corrected'
const fields = {
  id: true,
  collectionId: true,
  eventType: true,
  source: true,
  visibility: true,
  occurredAt: true,
  recordedAt: true,
  aggregateId: true,
  aggregateType: true,
  metadataJson: true,
  payloadJson: true,
  supersededByEventId: true,
  reconstructed: true,
  causationId: true,
} as const
type Row = Prisma.DomainEventGetPayload<{ select: typeof fields }>
function stringField(data: Prisma.JsonValue, key: string) {
  const value = data && typeof data === 'object' && !Array.isArray(data) ? data[key] : null
  return typeof value === 'string' ? value : null
}
function timestamp(row: Row) {
  if (row.eventType === manual && (row.metadataJson as Prisma.JsonObject | null)?.dateOnly === true) {
    // Old date-only entries have no stored timezone. Never infer their local date from a viewer’s timezone.
    return { precision: 'DATE', occurredAt: null, localDate: stringField(row.metadataJson, 'localDate') }
  }
  return {
    precision: row.reconstructed ? 'UNKNOWN' : 'INSTANT',
    occurredAt: row.occurredAt.toISOString(),
    localDate: null,
  }
}
async function access(db: DB, ctx: Context, collectionId: string) {
  const actor = await collectionContext(db, ctx, collectionId, 'LOGGER')
  if (!actor.membership) return fail(403, 'membership_required')
  const visible = allowedEventVisibilities({
    collectionRole: actor.membership.role,
    publicCollection: actor.collection.visibility === 'PUBLIC',
  })
  return { actor, visible }
}
function eligible(row: Row) {
  return (
    row.eventType === manual &&
    row.aggregateType === 'PlantInstance' &&
    row.source === 'MANUAL' &&
    !row.reconstructed &&
    stringField(row.payloadJson, 'plantInstanceId') === row.aggregateId
  )
}
export async function observationAccess(db: DB, ctx: Context, op: string, input: unknown) {
  const p = op.startsWith('activity.observations.add.') ? s.add.parse(input) : s.correct.parse(input)
  const { visible } = await access(db, ctx, p.collectionId)
  if (
    !visible.includes(p.visibility) ||
    !(await db.plantInstance.findFirst({
      where: { id: p.plantInstanceId, collectionId: p.collectionId },
      select: { id: true },
    }))
  )
    return fail(404, 'resource_not_found')
  if ('eventId' in p) {
    const row = await db.domainEvent.findFirst({
      where: {
        id: p.eventId,
        collectionId: p.collectionId,
        aggregateId: p.plantInstanceId,
        visibility: p.visibility,
        redactedAt: null,
      },
      select: fields,
    })
    if (!row || !eligible(row)) return fail(404, 'resource_not_found')
  }
}

async function calibration(db: DB, input: unknown) {
  const query = s.calibration.parse(input)
  const { definitionId, collectionId, activity } = query
  if (
    !(await db.plantDefinition.findFirst({ where: { id: definitionId, collectionId }, select: { id: true } }))
  )
    return fail(404, 'resource_not_found')
  const state = await db.metricCalibrationState.findFirst({
    where: { collectionId, plantDefinitionId: definitionId, metricKey: metricKey(activity) },
    select: { observationBoundary: true, lastAssessedAt: true },
  })
  const policy = await policyFor(db)
  const e = await loadCareEvidence(
    db,
    collectionId,
    definitionId,
    activity,
    policy,
    new Date(),
    state?.observationBoundary
  )
  const { intervalCount, contributingInstances, spanDays, mean, median } = e.summary
  const outcome = assessCareEvidence(e, policy).outcome
  const status = e.truncated
    ? 'TRUNCATED'
    : !intervalCount
    ? 'UNAVAILABLE'
    : ['NO_CADENCE', 'NOT_APPLICABLE', 'INELIGIBLE', 'INSUFFICIENT_HISTORY'].includes(outcome)
    ? 'SUPPRESSED'
    : 'AVAILABLE'
  return {
    ...query,
    status,
    lastAssessedAt: state?.lastAssessedAt?.toISOString() ?? null,
    observationBoundary: e.observationBoundary,
    summary:
      status === 'AVAILABLE'
        ? { intervalCount, contributingInstances, spanDays, meanDays: mean, medianDays: median }
        : null,
  }
}
export async function read(db: DB, ctx: Context, _op: string, input: unknown) {
  if (_op === 'activity.calibration.read') return calibration(db, input)
  const { collectionId, after, limit, plantInstanceId, eventId } = s.feed.parse(input)
  const { visible } = await access(db, ctx, collectionId)
  const scope = { collectionId, redactedAt: null, visibility: { in: visible } }
  const subject: Prisma.DomainEventWhereInput = plantInstanceId
    ? {
        OR: [
          { aggregateType: 'PlantInstance', aggregateId: plantInstanceId },
          { payloadJson: { path: ['plantInstanceId'], equals: plantInstanceId } },
        ],
      }
    : {}
  const source = { ...scope, ...subject, eventType: manual, source: 'MANUAL' }
  // Only project activity envelopes for automatic events. Details such as costs,
  // staff identities and medical notes remain behind their domain-specific grants.
  const rows = await db.domainEvent.findMany({
    where: {
      ...scope,
      id: eventId,
      AND: [
        {
          OR: [
            {
              AND: [subject],
              eventType: {
                in: [
                  'plant.created',
                  'plant.updated',
                  'plant.archived',
                  'plant.restored',
                  'plant.location_moved',
                  'plant.established',
                  'plant.lifecycle_date_recorded',
                  'care.watered',
                  'care.fertilized',
                  'care.repotting_completed',
                  'bloom.started',
                  'bloom.closed',
                  'propagation.started',
                  'propagation.succeeded',
                  'definition.created',
                  'definition.updated',
                  'location.created',
                  'location.updated',
                  manual,
                ],
              },
            },
            { eventType: correction, supersedes: { some: source } },
          ],
        },
        after
          ? {
              OR: [
                { recordedAt: { gt: new Date(after.recordedAt) } },
                { recordedAt: new Date(after.recordedAt), id: { gt: after.id } },
              ],
            }
          : {},
      ],
    },
    select: { ...fields, supersedes: { where: source, select: fields, take: 2 } },
    orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }],
    take: limit + 1,
  })
  const page = rows.slice(0, limit)
  const linked = page.map((row) => (row.eventType === correction ? row.supersedes[0] : row))
  const ids = linked.map((row) =>
    row.aggregateType === 'PlantInstance' ? row.aggregateId : stringField(row.payloadJson, 'plantInstanceId')
  )
  const plants = new Set(
    (
      await db.plantInstance.findMany({
        where: { collectionId, id: { in: ids.filter((v): v is string => !!v) } },
        select: { id: true },
      })
    ).map((p) => p.id)
  )
  const items = page.flatMap((row, i) => {
    const original = linked[i],
      amendment = row.eventType === correction,
      plantId = ids[i]
    if ((plantId && !plants.has(plantId)) || (plantInstanceId && plantInstanceId !== plantId)) return []
    if (original.eventType === manual && !eligible(original)) return []
    if (
      amendment &&
      (row.supersedes.length !== 1 ||
        row.aggregateId !== original.id ||
        row.causationId !== original.id ||
        row.visibility !== original.visibility ||
        stringField(row.payloadJson, 'targetEventId') !== original.id)
    )
      return []
    const value = (key: string) => stringField(row.payloadJson, key)
    return [
      {
        id: row.id,
        recordedAt: row.recordedAt.toISOString(),
        eventType: row.eventType,
        visibility: row.visibility,
        source: row.source,
        plantInstanceId: plantId,
        reconstructed: row.reconstructed,
        ...timestamp(original),
        superseded: !!row.supersededByEventId,
        correctionOf: amendment ? original.id : null,
        observation:
          original.eventType === manual
            ? {
                title: value('title'),
                description: value(amendment ? 'correctedSummary' : 'summary'),
                category: stringField(original.payloadJson, 'category'),
                context: stringField(original.payloadJson, 'context'),
                reason: amendment ? value('summary') : null,
              }
            : null,
      },
    ]
  })
  const last = page.at(-1)
  return {
    items,
    hasMore: rows.length > limit,
    next: last ? { id: last.id, recordedAt: last.recordedAt.toISOString() } : null,
  }
}
export async function review(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const p = op === 'activity.observations.add' ? s.add.parse(input) : s.correct.parse(input)
  const { collectionId, plantInstanceId, visibility } = p
  const { actor, visible } = await access(db, ctx, collectionId)
  if (!visible.includes(visibility)) return fail(403, 'audience_unavailable')
  const plant = await db.plantInstance.findFirst({
    where: { collectionId, id: plantInstanceId },
    select: { id: true, plantId: true, updatedAt: true, plantDefinitionId: true, status: true },
  })
  if (!plant) return fail(404, 'resource_not_found')
  const state = { plant, visibility, collection: actor.collection.visibility, role: actor.membership?.role }
  const summary = [plant.plantId + ' · ' + plant.status, 'Audience · ' + visibility]
  const warnings = ['Only the historical record changes. This does not complete care or move a due date.']
  if (visibility === 'PUBLIC') warnings.push('The observation and any correction reason will be public.')
  if ('eventId' in p) {
    const row = await db.domainEvent.findFirst({
      where: {
        id: p.eventId,
        collectionId,
        visibility,
        eventType: manual,
        aggregateId: plant.id,
        redactedAt: null,
        supersededByEventId: null,
      },
      select: fields,
    })
    if (!row || !eligible(row)) return fail(404, 'resource_not_found')
    const timing = timestamp(row)
    return {
      state: { ...state, row },
      summary: [
        ...summary,
        'Original date · ' +
          (timing.localDate ?? timing.occurredAt ?? 'Unknown local date') +
          ' · ' +
          timing.precision,
        'Original title · ' + (stringField(row.payloadJson, 'title') ?? ''),
        'Original observation · ' + (stringField(row.payloadJson, 'summary') ?? ''),
      ],
      warnings,
      save: async () => ({
        id: (await appendCorrection(db, actor, { ...p, title: 'Historical observation correction' })).id,
      }),
    }
  }
  const { date, instant } = p.observed
  if (!!date === !!instant) return fail(400, 'choose_one_date_precision')
  const timezone = await zone(db, ctx.user.id)
  const occurredAt = date ? day(date, timezone) : new Date(instant!)
  if (!Number.isFinite(+occurredAt) || occurredAt > new Date()) return fail(400, 'invalid_record_date')
  return {
    state: { ...state, timezone, occurredAt },
    summary: [
      ...summary,
      date ? 'Date only · ' + date + ' · ' + timezone : 'Exact time · ' + occurredAt.toISOString(),
    ],
    warnings,
    save: async () => ({
      id: (
        await appendObservation(db, actor, { ...p, occurredAt, dateOnly: !!date, localDate: date, timezone })
      ).id,
    }),
  }
}
