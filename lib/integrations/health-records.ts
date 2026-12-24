import { z } from 'zod'
import type { DB, Context } from './record-contracts'
import { day, page, version, zone, type Proposal } from './record-review'
import { fail } from './contracts'
import * as s from './review-health-contracts'
import { dateInputValue, parseDateLocal } from '../time'
import { quarantineChecklistItems } from '../locations'
import {
  conditionTransition,
  quarantineTransition,
  ensureAvailableIsolation,
} from '../health-transitions'
import { eventEngineEnabled } from '../events/emit'

export const attribution = (ctx: Context, userId: string | null) =>
  !userId ? 'unknown' : userId === ctx.user.id ? 'self' : 'other'
const iso = (date: Date | null) => date?.toISOString() ?? null
const checklist = z.array(
  z.strictObject({ label: z.string(), done: z.boolean() })
)
const snapshot = z.object({
  healthTransition: z.object({
    status: z.string(),
    quarantineReason: z.string().nullish(),
    previousQuarantineReason: z.string().nullish(),
    previousRiskLevel: z.string().nullish(),
    previousTargetReleaseDate: z.string().nullish(),
    previousSeverity: z.string().nullish(),
    previousStatus: z.string().nullish(),
    previousFollowUpAt: z.string().nullish(),
    severity: z.string().optional(),
    riskLevel: z.string().optional(),
    targetReleaseDate: z.string().optional(),
    followUpAt: z.string().nullable().optional(),
  }),
})

export async function readHealthRecords(
  db: DB,
  ctx: Context,
  op: string,
  input: unknown
) {
  if (op === 'health.transitions.read') {
    const {
      collectionId,
      plantInstanceId,
      recordId: id,
      kind,
      offset,
      limit,
    } = s.transitions.parse(input)
    const where = {
      collectionId,
      plantInstanceId,
      id,
      plantInstance: { collectionId },
    }
    const condition = kind === 'CONDITION'
    const record = condition
      ? await db.plantCondition.findFirst({ where, select: { id: true } })
      : await db.plantQuarantine.findFirst({ where, select: { id: true } })
    if (!record) return fail(404, 'record_unavailable')
    const rows = await db.domainEvent.findMany({
      where: {
        collectionId,
        aggregateId: id,
        aggregateType: condition ? 'PlantCondition' : 'PlantQuarantine',
        eventType: { startsWith: condition ? 'condition.' : 'quarantine.' },
        redactedAt: null,
        supersededByEventId: null,
        visibility: { in: ['PUBLIC', 'COLLECTION_MEMBER', 'STAFF'] },
      },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      skip: offset,
      take: limit + 1,
      select: {
        id: true,
        eventType: true,
        actorUserId: true,
        occurredAt: true,
        recordedAt: true,
        metadataJson: true,
      },
    })
    return page(
      rows.map((r) => {
        const state = snapshot.safeParse(r.metadataJson).data?.healthTransition
        return {
          id: r.id,
          eventType: r.eventType,
          actor: attribution(ctx, r.actorUserId),
          occurredAt: iso(r.occurredAt),
          recordedAt: iso(r.recordedAt),
          status: state?.status ?? null,
          severity: state?.severity ?? null,
          riskLevel: state?.riskLevel ?? null,
          followUpAt: state?.followUpAt ?? null,
          targetReleaseDate: state?.targetReleaseDate ?? null,
          quarantineReason: state?.quarantineReason ?? null,
          previousQuarantineReason: state?.previousQuarantineReason ?? null,
          previousRiskLevel: state?.previousRiskLevel ?? null,
          previousTargetReleaseDate: state?.previousTargetReleaseDate ?? null,
          previousSeverity: state?.previousSeverity ?? null,
          previousStatus: state?.previousStatus ?? null,
          previousFollowUpAt: state?.previousFollowUpAt ?? null,
          snapshotAvailable: !!state,
        }
      }),
      limit
    )
  }
  const { collectionId, plantInstanceId, offset, limit } =
    s.history.parse(input)
  const query = {
    where: { collectionId, plantInstanceId, plantInstance: { collectionId } },
    skip: offset,
    take: limit + 1,
  }
  if (op === 'health.conditions.read') {
    const rows = await db.plantCondition.findMany({
      ...query,
      orderBy: [{ observedAt: 'desc' }, { id: 'desc' }],
    })
    return page(
      rows.map((r) => ({
        id: r.id,
        actor: attribution(ctx, r.userId),
        status: r.status,
        notes: r.notes,
        category: r.category,
        severity: r.severity,
        observedAt: iso(r.observedAt),
        resolvedAt: iso(r.resolvedAt),
        followUpAt: iso(r.followUpAt),
        createdAt: iso(r.createdAt),
        updatedAt: iso(r.updatedAt),
      })),
      limit
    )
  }
  if (op !== 'health.quarantines.read') return fail(400, 'invalid_operation')
  const rows = await db.plantQuarantine.findMany({
    ...query,
    orderBy: [{ startDate: 'desc' }, { id: 'desc' }],
    include: { quarantineLocation: { select: { collectionId: true } } },
  })
  return page(
    rows.map((r) => {
      if (
        r.quarantineLocationId &&
        r.quarantineLocation?.collectionId !== collectionId
      )
        return fail(404, 'location_unavailable')
      return {
        id: r.id,
        actor: attribution(ctx, r.createdByUserId),
        endActor: attribution(ctx, r.releasedByUserId ?? r.cancelledByUserId),
        status: r.status,
        notes: r.notes,
        reason: r.reason,
        riskLevel: r.riskLevel,
        startDate: iso(r.startDate),
        targetReleaseDate: iso(r.targetReleaseDate),
        releasedAt: iso(r.releasedAt),
        cancelledAt: iso(r.cancelledAt),
        createdAt: iso(r.createdAt),
        updatedAt: iso(r.updatedAt),
        quarantineLocationId: r.quarantineLocationId,
        checklist: checklist.safeParse(r.checklistJson).data ?? null,
      }
    }),
    limit
  )
}

export async function reviewHealthRecord(
  db: DB,
  ctx: Context,
  op: string,
  input: unknown
): Promise<Proposal> {
  return inspectHealthRecord(db, ctx, op, input)
}

// An accession created later in a plan has a reviewed code, but no row yet.
// Never expose a write callback for this projection. At commit the caller must
// resolve the real accession and run reviewHealthRecord on it.
export async function projectHealthRecord(
  db: DB,
  ctx: Context,
  op: string,
  input: unknown,
  plantId: string
): Promise<Omit<Proposal, 'save'>> {
  const { state, summary, warnings } = await inspectHealthRecord(db, ctx, op, input, plantId)
  return { state, summary, warnings }
}

async function inspectHealthRecord(
  db: DB,
  ctx: Context,
  op: string,
  input: unknown,
  projectedCode?: string
): Promise<Proposal> {
  if (op !== 'health.condition' && op !== 'health.quarantine')
    return fail(400, 'invalid_operation')
  if (!eventEngineEnabled()) return fail(409, 'history_disabled')
  const p =
    op === 'health.condition'
      ? s.condition.parse(input)
      : s.quarantine.parse(input)
  const { collectionId, plantInstanceId } = p
  const where = { collectionId, plantInstanceId }
  if (projectedCode !== undefined && !['CREATE', 'START'].includes(p.record.action))
    return fail(400, 'invalid_projected_health_action')
  const plant = projectedCode !== undefined ? { plantId: projectedCode } : await db.plantInstance.findFirst({
    where: { id: plantInstanceId, collectionId, status: 'ACTIVE' },
    select: { plantId: true, updatedAt: true },
  })
  if (!plant) return fail(404, 'plant_unavailable')
  const timezone = await zone(db, ctx.user.id)
  const summary = ['Accession · ' + plant.plantId, 'Calendar · ' + timezone]
  function date(value: string) {
    const result = parseDateLocal(value, timezone)
    if (!result || dateInputValue(result, timezone) !== value)
      return fail(400, 'invalid_date')
    return result
  }
  if ('reported' in p) {
    const r = p.record
    const before =
      r.action === 'CREATE'
        ? null
        : await db.plantCondition.findFirst({ where: { ...where, id: r.id } })
    if (r.action !== 'CREATE') {
      if (!before) return fail(404, 'condition_unavailable')
      version(before, r.expectedUpdatedAt)
      if ((before.status === 'RESOLVED') !== (r.action === 'REOPEN'))
        return fail(409, 'invalid_transition')
      if (
        r.action === 'REVIEW' &&
        r.severity === undefined &&
        r.status === undefined &&
        r.followUpOn === undefined &&
        r.notes === undefined
      )
        return fail(400, 'empty_review')
      summary.push(
        before.category + ' · ' + before.status + ' · ' + before.severity,
        'Previous follow-up · ' + (iso(before.followUpAt) ?? 'None')
      )
    }
    const observedAt =
      r.action === 'CREATE' ? day(r.observedOn, timezone) : before!.observedAt
    const followUpAt =
      r.action === 'RESOLVE'
        ? null
        : r.followUpOn === undefined
        ? before?.followUpAt ?? null
        : r.followUpOn
        ? date(r.followUpOn)
        : null
    if (
      followUpAt &&
      dateInputValue(followUpAt, timezone) <
        dateInputValue(observedAt, timezone)
    )
      return fail(400, 'invalid_follow_up')
    return {
      state: { plant, before, timezone },
      summary,
      warnings: [
        'This records a condition review. Treatment plans and separate issue records remain unchanged.',
      ],
      save: async () => {
        const row =
          r.action === 'CREATE'
            ? await db.plantCondition.create({
                data: {
                  ...where,
                  userId: ctx.user.id,
                  category: r.category,
                  severity: r.severity,
                  status: r.status,
                  notes: r.notes,
                  observedAt,
                  followUpAt,
                },
              })
            : await db.plantCondition.update({
                where: { ...where, id: r.id, updatedAt: before!.updatedAt },
                data: {
                  severity: r.action === 'RESOLVE' ? undefined : r.severity,
                  status: r.action === 'RESOLVE' ? 'RESOLVED' : r.status,
                  resolvedAt: r.action === 'RESOLVE' ? new Date() : null,
                  notes: r.notes,
                  followUpAt,
                },
              })
        await conditionTransition(db, ctx.user, plant.plantId, before, row)
        return { id: row.id }
      },
    }
  }
  const r = p.record
  const active = projectedCode !== undefined ? [] : await db.plantQuarantine.findMany({
    where: { ...where, status: 'ACTIVE' },
    take: 2,
  })
  const before = active[0] ?? null
  if (r.action === 'START') {
    if (before) return fail(409, 'already_in_quarantine')
  } else {
    if (active.length !== 1 || before?.id !== r.id)
      return fail(409, 'quarantine_unavailable')
    version(before, r.expectedUpdatedAt)
    if (
      r.action === 'UPDATE' &&
      r.targetReleaseOn === undefined &&
      r.quarantineReason === undefined &&
      r.riskLevel === undefined &&
      r.notes === undefined &&
      r.completed === undefined
    )
      return fail(400, 'empty_update')
    summary.push(
      'Previous risk · ' + before.riskLevel,
      'Previous target · ' + before.targetReleaseDate.toISOString(),
      'Quarantine reason · ' + before.reason
    )
  }
  const locationId =
    r.action === 'START' ? r.quarantineLocationId : before!.quarantineLocationId
  const location = locationId
    ? await db.location.findFirst({
        where: {
          collectionId,
          id: locationId,
          ...(r.action === 'START' ? { status: 'ACTIVE' } : {}),
        },
        select: { id: true, name: true, code: true, updatedAt: true },
      })
    : null
  if (locationId && !location) return fail(404, 'location_unavailable')
  if (location)
    summary.push(
      'Quarantine location · ' + location.name + ' · ' + location.code
    )
  const startDate =
    r.action === 'START' ? day(r.startOn, timezone) : before!.startDate
  const targetReleaseDate =
    'targetReleaseOn' in r && r.targetReleaseOn
      ? date(r.targetReleaseOn)
      : before!.targetReleaseDate
  const ended = 'endedOn' in r ? day(r.endedOn, timezone) : null
  if (
    dateInputValue(targetReleaseDate, timezone) <
      dateInputValue(startDate, timezone) ||
    (ended && ended < startDate)
  )
    return fail(400, 'invalid_quarantine_dates')
  const completed = 'completed' in r ? r.completed : undefined
  if (completed && new Set(completed).size !== completed.length)
    return fail(400, 'duplicate_checklist_item')
  const checklistJson =
    completed || r.action === 'START'
      ? quarantineChecklistItems.map((label) => ({
          label,
          done: completed?.includes(label) ?? false,
        }))
      : undefined
  return {
    state: { plant, before, location, timezone },
    summary,
    warnings: [
      'No movement or treatment is recorded. A target date never releases this plant.',
      ...(completed
        ? ['The supplied checklist replaces the previous checklist.']
        : []),
    ],
    save: async () => {
      if (r.action === 'START')
        await ensureAvailableIsolation(db, collectionId, plantInstanceId)
      const row =
        r.action === 'START'
          ? await db.plantQuarantine.create({
              data: {
                ...where,
                createdByUserId: ctx.user.id,
                startDate,
                targetReleaseDate,
                reason: r.quarantineReason,
                riskLevel: r.riskLevel,
                notes: r.notes,
                quarantineLocationId: locationId,
                checklistJson,
              },
            })
          : await db.plantQuarantine.update({
              where: {
                ...where,
                id: r.id,
                status: 'ACTIVE',
                updatedAt: before!.updatedAt,
              },
              data: {
                notes: r.notes,
                checklistJson,
                ...(r.action === 'RELEASE'
                  ? {
                      status: 'RELEASED',
                      releasedAt: ended,
                      releasedByUserId: ctx.user.id,
                    }
                  : r.action === 'CANCEL'
                  ? {
                      status: 'CANCELLED',
                      cancelledAt: ended,
                      cancelledByUserId: ctx.user.id,
                    }
                  : {
                      targetReleaseDate,
                      riskLevel: r.riskLevel,
                      reason: r.quarantineReason,
                    }),
              },
            })
      await quarantineTransition(
        db,
        ctx.user,
        before,
        row,
        plant.plantId,
        location
      )
      return { id: row.id }
    },
  }
}
