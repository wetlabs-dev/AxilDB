import type { DB, Context } from './record-contracts'
import type { Proposal } from './record-review'
import { fail } from './contracts'
import { scope } from './care-review-spec'
import * as s from './review-reports-contracts'
import { memberPage, missingSources } from '../collection-audit'
import {
  summary,
  patterns,
  acquisitions,
  history,
  simulationAssessment,
  workloadAssessment,
} from '../collection-intelligence'
import { openStatuses } from '../plant-issues'
import { reportApplications } from '../treatment-report-scope'
import { workflowMembership } from '../protocols/plan-scope'

const bounded = { orderBy: { id: 'asc' }, take: 5001 } as const
function checked<T>(rows: T[]) {
  if (rows.length > 5000) return fail(422, 'audit_scope_too_large')
  return rows
}
async function historical(db: DB, userId: string, p: ReturnType<typeof s.history.parse>) {
  const { collectionId, group } = p
  const report = await history(db, collectionId, userId)
  const distinctApplications = null
  if (group.kind === 'blooms') {
    const events = checked(
      await db.bloomEvent.findMany({
        ...bounded,
        where: { collectionId, plantInstance: { collectionId } },
        select: { id: true, plantInstanceId: true, bloomStartDate: true, bloomEndDate: true },
      })
    )
    return {
      ...memberPage(
        p,
        report,
        events.map((r) => ({
          id: r.id,
          plantInstanceId: r.plantInstanceId,
          date: r.bloomStartDate.toISOString(),
          included: !r.bloomEndDate,
        })),
        'All recorded blooms, including inactive plants. Open blooms count once per event.'
      ),
      distinctApplications,
    }
  }
  if (group.kind === 'issues') {
    const events = checked(
      await db.plantIssue.findMany({
        ...bounded,
        where: { plant: { collectionId } },
        select: { id: true, plantInstanceId: true, createdAt: true, category: true, status: true },
      })
    )
    return {
      ...memberPage(
        p,
        report,
        events.map((r) => ({
          id: r.id,
          plantInstanceId: r.plantInstanceId,
          date: r.createdAt.toISOString(),
          included: r.category === group.category && r.status === group.status,
        })),
        'All recorded issues, including inactive plants. Each issue counts once by current category and status.'
      ),
      distinctApplications,
    }
  }
  if (group.kind === 'propagation') {
    const events = checked(
      await db.propagationEvent.findMany({
        ...bounded,
        where: { collectionId },
        select: { id: true, date: true, method: true, successStatus: true },
      })
    )
    return {
      ...memberPage(
        p,
        report,
        events.map((r) => ({
          id: r.id,
          plantInstanceId: null,
          date: r.date.toISOString(),
          included: r.method === group.method && r.successStatus === group.status,
        })),
        'All propagation events. An event can involve multiple parents and children.',
        events.length,
        null
      ),
      distinctApplications,
    }
  }
  const { observedFrom, observedBefore, planStatus, finalOutcome, treatmentId, outcome, effectiveness } =
    group
  const gte = observedFrom ? new Date(observedFrom) : undefined,
    lt = observedBefore ? new Date(observedBefore) : undefined
  if (gte && lt && gte >= lt) return fail(400, 'invalid_date_range')
  const events = checked(
    await db.treatmentApplicationOutcome.findMany({
      ...bounded,
      where: {
        collectionId,
        observedAt: { gte, lt },
        outcome,
        application: {
          ...reportApplications(collectionId, userId),
          treatmentDefinitionId: treatmentId,
          ...(planStatus || finalOutcome ? { plan: { collectionId, status: planStatus, finalOutcome } } : {}),
        },
      },
      select: {
        id: true,
        observedAt: true,
        effectiveness: true,
        outcome: true,
        correctedAt: true,
        application: {
          select: {
            id: true,
            appliedAt: true,
            plantInstanceId: true,
            treatmentDefinitionId: true,
            treatmentPlanId: true,
            plan: {
              select: {
                plantInstanceId: true,
                status: true,
                finalOutcome: true,
                protocolEnrollment: { select: { id: true } },
              },
            },
          },
        },
      },
    })
  )
  const rows = events.map(
    ({ id, observedAt, effectiveness: rating, outcome, correctedAt, application: a }) => {
      if (a.plan && a.plan.plantInstanceId !== a.plantInstanceId) return fail(409, 'scope_changed')
      return {
        id,
        plantInstanceId: a.plantInstanceId,
        date: observedAt.toISOString(),
        effectiveness: rating,
        outcome,
        correctedAt: correctedAt?.toISOString() ?? null,
        applicationId: a.id,
        appliedAt: a.appliedAt.toISOString(),
        treatmentId: a.treatmentDefinitionId,
        planId: a.treatmentPlanId,
        planStatus: a.plan?.status ?? null,
        finalOutcome: a.plan?.finalOutcome ?? null,
        enrollmentId: a.plan?.protocolEnrollment?.id ?? null,
        included: effectiveness === undefined || rating === effectiveness,
      }
    }
  )
  return {
    ...memberPage(
      p,
      report,
      rows,
      'Outcome observations on visible, nonvoid applications, including inactive plants and repeats. Observation dates include the lower bound and exclude the upper bound. Plan filters exclude standalone applications. Effectiveness selects the numerator.'
    ),
    distinctApplications: new Set(rows.map((r) => r.applicationId)).size,
  }
}

export async function read(db: DB, ctx: Context, op: string, input: unknown) {
  const { collectionId } = scope.parse({ collectionId: (input as { collectionId: string }).collectionId })
  const userId = ctx.user.id
  const member = await db.collectionMembership.findFirst({
    where: { collectionId, ...workflowMembership(userId, true) },
    select: { role: true },
  })
  if (!member || !['ADMIN', 'OWNER', 'GARDENER', 'MANAGER'].includes(member.role))
    return fail(403, 'collection_role_required')
  if (op === 'intelligence.summary.members') {
    const p = s.summary.parse(input),
      report = await summary(db, collectionId)
    if (p.group.kind === 'active') {
      const data = checked(
        await db.plantInstance.findMany({
          ...bounded,
          where: { collectionId },
          select: { id: true, status: true },
        })
      )
      return memberPage(
        p,
        report,
        data.map((r) => ({ id: r.id, included: r.status === 'ACTIVE' })),
        'All recorded accessions. Active plants count once.',
        data.length,
        data.length
      )
    }
    const data = checked(
      await db.plantDefinition.findMany({
        ...bounded,
        where: { collectionId },
        select: {
          id: true,
          instances: { where: { collectionId, status: 'ACTIVE' }, take: 1, select: { id: true } },
        },
      })
    )
    return memberPage(
      p,
      report,
      data.map((r) => ({ id: r.id, included: r.instances.length > 0 })),
      'All local definitions. Each definition represented by an active accession counts once.',
      data.length,
      null
    )
  }
  if (op === 'intelligence.patterns.members') {
    const p = s.patterns.parse(input),
      report = await patterns(db, collectionId)
    const { locationId } = p.group
    if (!report.metrics.some((m) => m.group?.kind === 'location' && m.group.locationId === locationId))
      return fail(404, 'group_unavailable')
    const data = checked(
      await db.plantInstance.findMany({
        ...bounded,
        where: { collectionId, status: 'ACTIVE', currentLocationId: locationId },
        select: {
          id: true,
          issues: { where: { status: { in: openStatuses } }, take: 1, select: { id: true } },
        },
      })
    )
    return memberPage(
      p,
      report,
      data.map((r) => ({ id: r.id, plantInstanceId: r.id, included: r.issues.length > 0 })),
      'Active accessions currently at this location. Multiple open or recurring issues count once per plant.'
    )
  }
  if (op === 'intelligence.acquisitions.members') {
    const p = s.acquisitions.parse(input),
      report = await acquisitions(db, collectionId)
    if (p.group.kind === 'wishlist') {
      const data = checked(
        await db.plantDefinition.findMany({
          ...bounded,
          where: { collectionId, acquisitionStatus: 'WISHLIST' },
          select: {
            id: true,
            instances: { where: { collectionId, status: 'ACTIVE' }, take: 1, select: { id: true } },
          },
        })
      )
      return memberPage(
        p,
        report,
        data.map((r) => ({ id: r.id, included: r.instances.length > 0 })),
        'Local wishlist definitions. Each exact match to an active accession counts once.',
        data.length,
        null
      )
    }
    const gaps = new Set((await missingSources(db, collectionId)).items.map((r) => r.id))
    const data = checked(
      await db.plantAcquisitionRecord.findMany({ ...bounded, where: { collectionId }, select: { id: true } })
    )
    return memberPage(
      p,
      report,
      data.map((r) => ({ id: r.id, included: gaps.has(r.id) })),
      'All acquisition records. Records without any source count once.',
      data.length,
      null
    )
  }
  if (op === 'intelligence.inspections.members') {
    const p = s.inspections.parse(input)
    const { report, context, total, scenarios } = await simulationAssessment(
      db,
      collectionId,
      userId,
      p.profileId
    )
    const scenario = scenarios.find((r) => r.scenario === p.group.scenario)
    if (!scenario) return fail(400, 'profile_required')
    const checks = ['watches', 'unscheduled'].includes(p.group.kind)
    return {
      ...memberPage(
        p,
        report,
        scenario.members(p.group.kind),
        checks
          ? 'Two inspection intervals for each of the first 500 active local plants.'
          : 'First 500 active local plants by ID. Dates indicate checks within 30 days.',
        checks ? total * 2 : total
      ),
      ...context,
    }
  }
  if (op === 'intelligence.workload.members') {
    const p = s.workload.parse(input)
    const { report, context, members } = await workloadAssessment(
      db,
      collectionId,
      userId,
      p.capacity,
      new Date(),
      p.includeWorkflows
    )
    const rows = members(p.group.kind)
    if (rows.some((r) => r.enrollmentIds.length > 50)) return fail(422, 'audit_scope_too_large')
    const plants = [...new Set(rows.flatMap((r) => (r.plantInstanceId ? [r.plantInstanceId] : [])))]
    if (
      plants.length > 5000 ||
      (await db.plantInstance.count({ where: { collectionId, id: { in: plants } } })) !== plants.length
    )
      return fail(409, 'scope_changed')
    const definition =
      p.group.kind === 'sessions'
        ? 'Due routine checks. Only the first check of each coordinated session counts.'
        : p.group.kind === 'withoutRecipe'
        ? 'Open fertilizer tasks.'
        : 'Open tasks in priority order, then by due date and task key.'
    return { ...memberPage(p, report, rows, definition), ...context }
  }
  if (op === 'intelligence.history.members') return historical(db, userId, s.history.parse(input))
  return fail(400, 'invalid_operation')
}
export async function review(_db: DB, _ctx: Context, _op: string, _input: unknown): Promise<Proposal> {
  return fail(400, 'invalid_operation')
}
