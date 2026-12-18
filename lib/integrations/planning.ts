import type { Prisma } from '@prisma/client'
import { buildTreatmentPlanSteps, treatmentSafetyWarnings } from '../treatments'
import { dateInputValue, parseDateLocal, timeZoneForPreference } from '../time'
import { emitDomainEvent } from '../events/emit'
import { queue } from './workflows'
import type { IntegrationContext } from './authorization'
import { skippedStep } from "../treatment-step"
import type { planControl, planDraft, taskPage } from './audit-contracts'
import { fail } from './contracts'

type DB = Prisma.TransactionClient
type Plan = ReturnType<typeof planDraft.parse>
export async function tasks(
  db: DB,
  ctx: IntegrationContext,
  p: ReturnType<typeof taskPage.parse>
) {
  const { items, timezone } = await queue(db, ctx, p.collectionId)
  const ids = Array.from(
    new Set(
      items.flatMap((i) => (i.plantInstanceId ? [i.plantInstanceId] : []))
    )
  )
  if (
    ids.length > 5000 ||
    (ids.length &&
      (await db.plantInstance.count({
        where: { collectionId: p.collectionId, id: { in: ids } },
      })) !== ids.length)
  )
    return fail(409, 'inconsistent_task_scope')
  const now = new Date()
  const rows = items
    .filter((r) => r.source !== 'reminder' || r.reminderId)
    .sort(
      (a, b) =>
        a.dueAt.getTime() - b.dueAt.getTime() || a.key.localeCompare(b.key)
    )
  return {
    total: rows.length,
    timezone,
    hasMore: rows.length > p.offset + p.limit,
    items: rows.slice(p.offset, p.offset + p.limit).map((r) => ({
      key: r.key,
      type: r.taskType,
      source: r.source,
      dueAt: r.dueAt.toISOString(),
      overdue:
        dateInputValue(r.dueAt, timezone) < dateInputValue(now, timezone),
      plantInstanceId: r.plantInstanceId ?? null,
      planId: r.treatmentPlanId ?? null,
      stepId: r.treatmentPlanStepId ?? null,
      reminderId: r.reminderId ?? null,
      title: r.title,
    })),
  }
}
export async function readPlan(db: DB, collectionId: string, id: string) {
  const plan = await db.treatmentPlan.findFirst({
    where: { collectionId, id, plantInstance: { collectionId } },
    include: {
      steps: {
        where: { collectionId },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        take: 61,
        include: {
          application: {
            select: { id: true, collectionId: true, plantInstanceId: true, voidedAt: true },
          },
        },
      },
    },
  })
  if (!plan) return fail(404, 'plan_unavailable')
  if (plan.steps.length > 60) return fail(422, 'plan_too_large')
  return {
    id,
    plantInstanceId: plan.plantInstanceId,
    title: plan.title,
    status: plan.status,
    steps: plan.steps.map((s) => ({
      id: s.id,
      type: s.stepType,
      title: s.title,
      status: s.status,
      scheduledAt: s.scheduledAt.toISOString(),
      completedAt: s.completedAt?.toISOString() ?? null,
      applicationId:
        s.application?.collectionId === collectionId && !s.application.voidedAt &&
        s.application.plantInstanceId === plan.plantInstanceId
          ? s.application.id
          : null,
    })),
  }
}
export async function preparePlan(db: DB, ctx: IntegrationContext, p: Plan) {
  const {
    collectionId,
    plantInstanceId,
    treatmentDefinitionId,
    startDate,
    repeatCount,
    repeatIntervalDays,
    followUpDays,
  } = p
  const timezone = timeZoneForPreference(
    await db.emailPreference.findUnique({ where: { userId: ctx.user.id } })
  )
  const startAt = parseDateLocal(startDate, timezone)
  if (
    !startAt ||
    dateInputValue(startAt, timezone) !== startDate ||
    startDate < dateInputValue(new Date(), timezone)
  )
    return fail(400, 'invalid_plan_date')
  const plant = await db.plantInstance.findFirstOrThrow({
    where: {
      id: plantInstanceId,
      collectionId,
      status: 'ACTIVE',
      plantDefinition: { collectionId },
    },
    select: {
      plantId: true,
      plantDefinition: { select: { tags: { select: { plantTagId: true } } } },
    },
  })
  const treatment = await db.treatmentDefinition.findFirstOrThrow({
    where: {
      id: treatmentDefinitionId,
      collectionId,
      active: true,
      archivedAt: null,
    },
    include: { cautionTags: true },
  })
  if (
    (repeatCount &&
      repeatIntervalDays < (treatment.minimumIntervalDays ?? 1)) ||
    (treatment.maximumApplications != null &&
      repeatCount + 1 > treatment.maximumApplications)
  )
    return fail(400, 'outside_treatment_limits')
  const active = await db.treatmentPlan.findFirst({
    where: {
      collectionId,
      plantInstanceId,
      status: 'ACTIVE',
      steps: { some: { collectionId, treatmentDefinitionId } },
    },
  })
  if (active) return fail(409, 'active_plan_exists')
  const last = await db.treatmentApplication.findFirst({
    where: { voidedAt: null, collectionId, plantInstanceId, treatmentDefinitionId },
    orderBy: { appliedAt: 'desc' },
    select: { appliedAt: true },
  })
  const warnings = treatmentSafetyWarnings({
    treatment,
    now: startAt,
    lastAppliedAt: last?.appliedAt,
    activeBloom: !!(await db.bloomEvent.count({
      where: { collectionId, plantInstanceId, bloomEndDate: null },
    })),
    activeQuarantine: !!(await db.plantQuarantine.count({
      where: { collectionId, plantInstanceId, status: 'ACTIVE' },
    })),
    tagCautions: treatment.cautionTags.filter((t) =>
      plant.plantDefinition.tags.some((row) => row.plantTagId === t.plantTagId)
    ),
  })
  if (warnings.some((w) => w.severity === 'BLOCKING'))
    return fail(409, 'blocked_treatment')
  const steps = buildTreatmentPlanSteps({
    treatment,
    startAt,
    timezone,
    repeatCount,
    repeatIntervalDays,
    followUpDays,
  })
  const title = treatment.name + ' for ' + plant.plantId
  return {
    steps,
    title,
    plantId: plant.plantId,
    state: [treatment.updatedAt, steps, warnings, timezone, last, title],
    summary: [
      title,
      ...steps.map(
        (step) =>
          dateInputValue(step.scheduledAt, timezone) + ' · ' + step.title
      ),
    ],
    warnings: [
      'Planned tasks only. Check the product label before use. No infestation or application is recorded.',
      ...warnings.map((w) => w.message),
    ],
  }
}
export async function startPlan(db: DB, ctx: IntegrationContext, p: Plan) {
  const { steps, title, plantId } = await preparePlan(db, ctx, p)
  const { collectionId, plantInstanceId, treatmentDefinitionId } = p
  const user = ctx.user
  const created = await db.treatmentPlan.create({
    data: {
      collectionId,
      plantInstanceId,
      title,
      createdByUserId: user.id,
      updatedByUserId: user.id,
      targetCompletionAt: steps.at(-1)?.scheduledAt,
      steps: {
        create: steps.map((s) => ({
          ...s,
          collectionId,
          treatmentSnapshotJson: JSON.parse(
            JSON.stringify(s.treatmentSnapshotJson)
          ),
        })),
      },
    },
  })
  await emitDomainEvent(db, {
    eventType: 'treatment.plan_started',
    collectionId,
    aggregateId: created.id,
    actor: { id: user.id, role: user.role },
    idempotencyKey: 'treatment-plan-started:' + created.id,
    payload: {
      subjectId: created.id,
      plantInstanceId,
      plantId,
      displayName: title,
      treatmentDefinitionId,
    },
  })
  return created
}

type PlanControl = ReturnType<typeof planControl.parse>

export async function reviewPlanControl(db: DB, p: PlanControl) {
  const { collectionId, planId, planAction, stepId, outcome, effectiveness } = p
  if ((planAction === 'SKIP') !== !!stepId ||
      (planAction === 'FINISH') !== !!outcome ||
      (planAction === 'FINISH') !== !!effectiveness)
    return fail(400, 'invalid_plan_change')
  const plan = await db.treatmentPlan.findFirst({
    where: {
      id: planId, collectionId, status: 'ACTIVE', plantConditionId: null, protocolEnrollment:null,
      plantInstance: { collectionId, status: 'ACTIVE' },
    },
    include: {
      plantInstance: { select: { plantId: true } },
      steps: {
        take: 61, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        include: { application: { select: { id: true } } },
      },
    },
  })
  if (!plan || plan.steps.some(step => step.collectionId !== collectionId))
    return fail(404, 'plan_unavailable')
  if (plan.steps.length > 60) return fail(422, 'plan_too_large')
  if (stepId && !plan.steps.some(step => step.id === stepId &&
      step.status === 'PENDING' && !step.application && !step.completedAt))
    return fail(409, 'step_unavailable')
  if (planAction === 'FINISH' && plan.steps.some(step => step.required && step.status !== 'COMPLETED'))
    return fail(409, 'required_steps_pending')
  return plan
}

export async function applyPlanControl(db: DB, ctx: IntegrationContext, p: PlanControl) {
  const plan = await reviewPlanControl(db, p)
  const { collectionId, planId, stepId, reason } = p
  if (stepId) {
    return db.treatmentPlanStep.update({
      where: { id: stepId, collectionId, treatmentPlanId: planId, status: 'PENDING' },
      data: skippedStep(reason),
    })
  }
  const cancel = p.planAction === 'CANCEL'
  const finalOutcome = p.outcome ?? null
  const finalEffectiveness = p.effectiveness ?? null
  const updated = await db.treatmentPlan.update({
    where: { id: planId, collectionId, status: 'ACTIVE', updatedAt: plan.updatedAt },
    data: {
      status: cancel ? 'CANCELLED' : 'COMPLETED',
      cancelledAt: cancel ? new Date() : null, completedAt: cancel ? null : new Date(),
      finalOutcome, finalEffectiveness, finalNotes: reason, updatedByUserId: ctx.user.id,
    },
  })
  await emitDomainEvent(db, {
    eventType: cancel ? 'treatment.plan_cancelled' : 'treatment.plan_completed',
    collectionId, aggregateId: planId,
    actor: { id: ctx.user.id, role: ctx.user.role },
    idempotencyKey: 'treatment-plan-' + (cancel ? 'cancelled' : 'completed') + ':' + planId + ':' + updated.updatedAt.toISOString(),
    payload: { subjectId: planId, plantInstanceId: plan.plantInstanceId,
      plantId: plan.plantInstance.plantId, displayName: plan.title, finalOutcome, finalEffectiveness },
  })
  return updated
}
