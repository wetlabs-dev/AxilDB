import type { DB, Context } from './record-contracts'
import { type Proposal, page } from './record-review'
import { collectionContext } from './mutations'
import { fail } from './contracts'
import { settingDescription } from '../protocols/care-conflict'
import { quantityOf, validateDefinition, type Values } from '../protocols/definition'
import { decide, evaluationContext, evaluationEvidence, recurrenceWindow } from '../protocols/engine'
import { legacyOutputIds } from '../protocols/legacy-outputs'
import { openMatches } from '../protocols/evidence-review'
import { recordInspectionSession } from '../protocols/inspection-record'
import { enrollmentAuthorized, hasAuthority } from '../protocols/store'
import * as schema from './review-obligations-contracts'

type Target = { collectionId: string; enrollmentId: string }

async function verify(db: DB, ctx: Context, collectionId: string) {
  if (!(await hasAuthority(db, { collectionId, userId: ctx.user.id }, 'GARDENER')))
    return fail(403, 'collection_role_required')
}

async function current(db: DB, ctx: Context, { collectionId, enrollmentId }: Target) {
  await verify(db, ctx, collectionId)
  const e = await db.protocolEnrollment.findFirst({
    where: { collectionId, id: enrollmentId },
    include: {
      revision: true,
      campaign: { select: { initiatedBy: true } },
      plant: { select: { status: true, plantId: true, currentLocationId: true, updatedAt: true } },
      visits: {
        where: { collectionId, exitedAt: null },
        take: 2,
        include: {
          obligations: {
            where: { collectionId, status: 'PENDING' },
            orderBy: [{ eligibleAt: 'asc' }, { id: 'asc' }],
            take: 22,
          },
          contributions: { where: { collectionId, endsAt: null }, orderBy: { id: 'asc' }, take: 7 },
        },
      },
    },
  })
  if (!e) return fail(404, 'resource_not_found')
  const visit = e.visits[0]
  const definition = validateDefinition(e.revision.definition)
  const stage = definition.stages.find((s) => s.key === visit?.stageKey)
  if (
    e.visits.length > 1 ||
    (visit && (!stage || visit.obligations.length > 21 || visit.contributions.length > 6))
  )
    return fail(409, 'invalid_stage')
  const correction = await db.protocolObligation.findFirst({
    where: { collectionId, status: { in: ['REVIEW', 'DISPUTED'] }, visit: { collectionId, enrollmentId } },
    select: { status: true },
    orderBy: { id: 'asc' },
  })
  const now = new Date(),
    values = e.parameters as Values
  const pending = (visit?.obligations ?? []).map((t) => {
    const action = stage?.actions.find((a) => a.key === t.actionKey)
    const window = recurrenceWindow(e, visit, t, action)
    return { t, action, window }
  })
  const blockedBy =
    correction?.status ??
    (e.status !== 'ACTIVE'
      ? e.status
      : !visit || e.endedAt || e.plant.status !== 'ACTIVE'
      ? 'INACTIVE'
      : !(await enrollmentAuthorized(db, e))
      ? 'AUTHORITY_REVIEW'
      : (await openMatches(db, collectionId, enrollmentId, 0, true)).length
      ? 'AMBIGUOUS_EVIDENCE'
      : e.attention
      ? 'REVIEW_REQUIRED'
      : pending.some(({ t, window }) => t.required && window?.policy === 'REVIEW' && window.deadline <= now)
      ? 'MISSED_WINDOW'
      : null)
  const output = {
    enrollmentId,
    version: e.version,
    revisionId: e.revisionId,
    plantInstanceId: e.plantInstanceId,
    status: e.status,
    blockedBy,
    correctionStatus: correction?.status ?? null,
    timezone: e.timezone,
    nextWakeAt: e.nextWakeAt?.toISOString() ?? null,
    stage: stage
      ? {
          visitId: visit.id,
          key: stage.key,
          title: stage.title,
          instructions: stage.instructions ?? null,
          enteredAt: visit.enteredAt.toISOString(),
          anchorAt: visit.anchorAt?.toISOString() ?? null,
          eligibleAt: visit.eligibleAt?.toISOString() ?? null,
          manual: stage.manual,
          question: stage.evaluation?.question ?? null,
          photoRequirement: stage.evaluation?.photo ?? null,
          reviewEvery: stage.evaluation?.reviewEvery ?? null,
          destinations: (stage.evaluation?.answers ?? [{ label: null, to: stage.next! }]).map((a) => ({
            answer: a.label,
            key: a.to,
            title: definition.stages.find((s) => s.key === a.to)?.title ?? 'Complete',
          })),
        }
      : null,
    tasks: pending.map(({ t, action, window }) => {
      const repeat = action?.repeat
      const target = action?.recommendedSubstrate
        ? (visit.context as { substrate?: string }).substrate
        : action?.reference
        ? values[action.reference]
        : null
      return {
        taskId: t.id,
        actionKey: t.actionKey,
        kind: t.kind,
        title: action?.title ?? stage?.evaluation?.question ?? 'Confirm stage',
        instructions: action?.instructions ?? null,
        phase: action ? action.phase ?? 'ENTRY' : 'TRANSITION',
        required: t.required,
        occurrence: t.occurrence,
        eligibleAt: t.eligibleAt.toISOString(),
        dueAt: t.dueAt.toISOString(),
        eligible: blockedBy === null && t.eligibleAt <= now,
        target: typeof target === 'string' ? target : null,
        recurrence: repeat
          ? {
              amount: quantityOf(repeat.interval.amount, values),
              unit: repeat.interval.unit,
              count: quantityOf(repeat.count, values),
              anchor: repeat.anchor,
              missed: repeat.missed,
              deadline: window?.deadline.toISOString() ?? null,
            }
          : null,
      }
    }),
    careSources: (visit?.contributions ?? []).map((c) => ({
      id: c.id,
      dimension: c.dimension,
      setting: settingDescription(c.value),
      startsAt: c.startsAt.toISOString(),
      policy: c.policy,
    })),
  }
  return { e, output }
}

async function links(db: DB, ctx: Context, input: unknown) {
  const { collectionId, enrollmentId, limit, offset } = schema.evidence.parse(input)
  await verify(db, ctx, collectionId)
  const e = await db.protocolEnrollment.findFirst({
    where: { collectionId, id: enrollmentId },
    select: { plantInstanceId: true },
  })
  if (!e) return fail(404, 'resource_not_found')
  const rows = await db.protocolEvidence.findMany({
    where: { collectionId, obligation: { collectionId, visit: { collectionId, enrollmentId } } },
    orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    skip: offset,
    select: {
      id: true,
      sourceId: true,
      sourceType: true,
      occurredAt: true,
      snapshot: true,
      obligation: {
        select: {
          id: true,
          actionKey: true,
          kind: true,
          status: true,
          visitId: true,
          occurrence: true,
        },
      },
    },
  })
  // Approval keys, personal notes, manager decisions and stored snapshots never leave this service.
  const { items, hasMore } = page(rows, limit)
  const scope = { collectionId, plantInstanceId: e.plantInstanceId }
  const ids = items.filter((r) => r.obligation.status === 'DONE').map((r) => r.sourceId)
  const evaluationPhoto = (value: unknown) => (value as { photoId?: unknown } | null)?.photoId
  const photos = items.flatMap((r) => {
    const id = evaluationPhoto(r.snapshot)
    return r.obligation.status === 'DONE' && r.sourceType === 'EVALUATE' && typeof id === 'string' ? [id] : []
  })
  const currentPhotos = await db.photo.findMany({
    where: {
      collectionId,
      entityType: 'PLANT_INSTANCE',
      entityId: e.plantInstanceId,
      id: { in: [...ids, ...photos] },
      moderationStatus: 'APPROVED',
      nsfwFlagged: false,
    },
    select: { id: true, createdAt: true },
  })
  const care = await db.plantCareEvent.findMany({
    where: { ...scope, id: { in: ids } },
    select: { id: true, performedAt: true },
  })
  const moves = await db.plantLocationMove.findMany({
    where: { ...scope, id: { in: ids } },
    select: { id: true, movedAt: true },
  })
  const applications = await db.treatmentApplication.findMany({
    where: { ...scope, id: { in: ids }, voidedAt: null },
    select: { id: true, appliedAt: true },
  })
  return {
    hasMore,
    items: items.map(({ id, obligation: t, sourceId, sourceType, occurredAt, snapshot }) => {
      const linked =
        sourceType === 'Photo'
          ? currentPhotos.find((p) => p.id === sourceId)?.createdAt
          : sourceType === 'PlantCareEvent'
          ? care.find((p) => p.id === sourceId)?.performedAt
          : sourceType === 'PlantLocationMove'
          ? moves.find((p) => p.id === sourceId)?.movedAt
          : sourceType === 'TreatmentApplication'
          ? applications.find((p) => p.id === sourceId)?.appliedAt
          : null
      const photoId =
        sourceType === 'EVALUATE' && t.status === 'DONE'
          ? currentPhotos.find((p) => p.id === evaluationPhoto(snapshot) && p.createdAt <= occurredAt)?.id ??
            null
          : null
      return {
        evidenceId: id,
        taskId: t.id,
        visitId: t.visitId,
        actionKey: t.actionKey,
        kind: t.kind,
        occurrence: t.occurrence,
        status: t.status,
        sourceType,
        sourceId: t.status === 'DONE' && linked?.getTime() === +occurredAt ? sourceId : null,
        photoId,
        occurredAt: occurredAt.toISOString(),
      }
    }),
  }
}
export async function read(db: DB, ctx: Context, op: string, input: unknown): Promise<unknown> {
  if (op === 'workflows.evidence.read') return links(db, ctx, input)
  if (op === 'workflows.obligations.read')
    return (await current(db, ctx, schema.progress.parse(input))).output
  return fail(404, 'operation_not_found')
}

export async function review(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const p =
    op === 'workflows.advance'
      ? schema.advance.parse(input)
      : op === 'workflows.context'
      ? schema.context.parse(input)
      : op === 'workflows.inspections'
      ? schema.inspections.parse(input)
      : fail(404, 'operation_not_found')
  const { collectionId, version, enrollmentId } = p
  const { e, output } = await current(db, ctx, p)
  const { stage, tasks } = output
  if (version !== e.version || output.blockedBy || !stage || e.treatmentPlanId)
    return fail(409, 'workflow_review_required')
  const state = { output, plant: e.plant, revision: e.revision.digest, updatedAt: e.updatedAt }
  const summary = [e.plant.plantId + ' · ' + stage.title]
  if ('taskId' in p) {
    const task = tasks.find((t) => t.taskId === p.taskId)
    if (!task?.eligible) return fail(409, 'workflow_task_unavailable')
    const base = { enrollmentId, version, taskId: p.taskId }
    let decision: unknown
    let linked: unknown
    const warnings: string[] = []
    if ('answer' in p) {
      const visit = e.visits[0]
      const step = validateDefinition(e.revision.definition).stages.find((s) => s.key === stage.key)
      if (task.kind !== 'EVALUATE' || !step?.evaluation || (!p.noteLink && !p.quarantineLink))
        return fail(409, 'workflow_context_required')
      const { answer, observedAt, notes, measurement, noteLink, quarantineLink, photoId, observationId } = p
      const ids = [noteLink?.id, quarantineLink?.id, photoId, observationId].filter(
        (id): id is string => !!id
      )
      if ((await legacyOutputIds(db, collectionId, ids)).size) return fail(409, 'review_observation')
      const records = await evaluationContext(
        db,
        collectionId,
        e.plantInstanceId,
        visit.enteredAt,
        p,
        new Date(observedAt)
      ).catch(() => fail(409, 'review_observation'))
      const evidence = await evaluationEvidence(
        db,
        collectionId,
        e.plantInstanceId,
        visit.enteredAt,
        step,
        p,
        new Date(task.eligibleAt),
        new Date()
      ).catch(() => fail(409, 'review_observation'))
      linked = { records, evidence }
      decision = {
        ...base,
        command: 'EVALUATE',
        answer,
        observedAt,
        notes,
        measurement,
        noteLink,
        quarantineLink,
        photoId,
        observationId,
      }
      summary.push(
        step.evaluation.question,
        answer + ' → ' + stage.destinations.find((d) => d.answer === answer)!.title
      )
      warnings.push(
        'Records the reported evaluation and links the selected records. No note, quarantine or care record is changed.'
      )
    } else {
      if (!['ADVANCE', 'MANUAL'].includes(task.kind)) return fail(409, 'manual_step_unavailable')
      decision = { ...base, command: 'ADVANCE' }
      summary.push(
        task.title,
        ...stage.destinations.map((d) => [d.answer, d.title].filter(Boolean).join(' → '))
      )
      warnings.push(
        'This confirms one manual checkpoint. The workflow may progress automatically. No physical work will be recorded.'
      )
    }
    return {
      state: { ...state, linked },
      summary,
      warnings,
      save: async (previewId) => {
        const userId = ctx.user.id
        const { approvedAt } = await db.integrationMutationPreview.findFirstOrThrow({
          where: { id: previewId, collectionId, userId, authorizationId: ctx.authorizationId },
          select: { approvedAt: true },
        })
        if (!approvedAt) return fail(409, 'approval_required')
        const approval = { previewId, approvedBy: userId, approvedAt: approvedAt.toISOString() }
        return decide(
          db,
          { collectionId, userId, approval },
          'integration.' + previewId,
          decision,
          new Date()
        )
      },
    }
  }
  const performedAt = new Date(p.performedAt),
    { checks } = p
  if (
    performedAt > new Date() ||
    performedAt < new Date(stage.enteredAt) ||
    new Set(checks.map((c) => c.kind)).size !== checks.length ||
    new Set(checks.map((c) => c.taskId)).size !== checks.length
  )
    return fail(400, 'invalid_inspection')
  const actor = await collectionContext(db, ctx, collectionId, 'GARDENER')
  for (const check of checks) {
    const task = tasks.find((t) => t.taskId === check.taskId)
    if (!task?.eligible || task.kind !== check.kind || new Date(task.eligibleAt) > performedAt)
      return fail(409, 'inspection_unavailable')
    // Never let an external caller assign ambiguous evidence. Recheck before consuming approval.
    const matches = await db.protocolObligation.findMany({
      where: {
        collectionId,
        kind: check.kind,
        status: 'PENDING',
        eligibleAt: { lte: performedAt },
        visit: {
          collectionId,
          exitedAt: null,
          enrollment: {
            collectionId,
            plantInstanceId: e.plantInstanceId,
            status: { in: ['ACTIVE', 'BLOCKED'] },
          },
        },
      },
      select: { id: true },
      take: 2,
    })
    if (matches.length !== 1 || matches[0].id !== task.taskId) return fail(409, 'ambiguous_inspection')
    const existing = await db.plantCareEvent.findFirst({
      where: {
        collectionId,
        plantInstanceId: e.plantInstanceId,
        eventType: check.kind,
        performedAt: { gte: new Date(task.eligibleAt) },
        createdAt: { gte: new Date(stage.enteredAt) },
      },
      select: { id: true },
    })
    if (existing) return fail(409, 'inspection_already_recorded')
    summary.push(task.title + ' · ' + performedAt.toISOString())
  }
  return {
    state,
    summary,
    warnings: [
      'Only explicitly performed checks are recorded. The workflow worker will match evidence. No flowers, offspring or outcomes are inferred.',
    ],
    save: (previewId) =>
      recordInspectionSession(db, actor, 'integration.' + previewId, {
        enrollmentId,
        version,
        performedAt,
        checks: checks.map(({ taskId, kind }) => ({ taskId, kind })),
      }),
  }
}
