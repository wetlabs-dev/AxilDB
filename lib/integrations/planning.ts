import { visiblePlans } from '../protocols/plan-scope'
import type { Prisma } from '@prisma/client'
import { activate, previewEnrollment, resolve, selectionSchema } from '../protocols/enrollment'
import { authorize, digest, reviewDigest } from '../protocols/store'
import { treatmentExample } from '../protocols/starters'
import { simulate } from '../protocols/simulate'
import { dateInputValue, parseDateLocal, timeZoneForPreference } from '../time'
import { emitDomainEvent } from '../events/emit'
import { careAvailability, queue } from './workflows'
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
      ...careAvailability(r,timezone,now),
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
export async function readPlan(db: DB, collectionId: string, id: string, userId: string) {
  const plan = await db.treatmentPlan.findFirst({
    where: { collectionId, id, plantInstance: { collectionId }, ...visiblePlans(userId) },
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
  const actor = { collectionId: p.collectionId, userId: ctx.user.id }
  await authorize(db, actor, 'GARDENER')
  const now = new Date()
  const timezone = timeZoneForPreference(
    await db.emailPreference.findUnique({ where: { userId: ctx.user.id } })
  )
  const start = parseDateLocal(p.startDate, timezone)
  if (!start || dateInputValue(start, timezone) !== p.startDate ||
      p.startDate < dateInputValue(now, timezone)) return fail(400, 'invalid_plan_date')
  const recipe = await db.treatmentDefinition.findFirstOrThrow({
    where: { id: p.treatmentDefinitionId, collectionId: p.collectionId, active: true, archivedAt: null },
    select: { name: true, minimumIntervalDays: true, maximumApplications: true },
  })
  const count = p.repeatCount + 1
  if ((p.repeatCount && p.repeatIntervalDays < (recipe.minimumIntervalDays ?? 1)) ||
      (recipe.maximumApplications != null && count > recipe.maximumApplications))
    return fail(400, 'outside_treatment_limits')
  const plant = await db.plantInstance.findFirstOrThrow({
    where: { id: p.plantInstanceId, collectionId: p.collectionId, status: 'ACTIVE',
      plantDefinition: { collectionId: p.collectionId } },
    select: { plantId: true },
  })
  const title = recipe.name + ' for ' + plant.plantId
  const input = selectionSchema.parse({
    revisionId: p.revisionId, title, singlePlan: {},
    targets: { by: 'ACCESSION', ids: [p.plantInstanceId] },
    values: { recipe: p.treatmentDefinitionId, count, interval: p.repeatIntervalDays, follow_up: p.followUpDays },
  })
  const plan = await resolve(db, actor, input, now).catch(() => fail(409, 'review_treatment_schedule'))
  // This contract approves exactly one series and a follow-up, with no additional effects.
  const standard = treatmentExample()
  // The schedule editor lets a manager customize these two text fields.
  // Compare the full remaining structure, including routing, gates and effects.
  const instructions = plan.def.stages[0].actions[0]?.instructions
  const question = plan.def.stages[1]?.evaluation?.question
  if (instructions) standard.stages[0].actions[0].instructions = instructions
  if (question) standard.stages[1].evaluation!.question = question
  const initial = plan.def.stages[0].actions[0]?.initial
  if (initial?.unit === 'DAY' && typeof initial.amount === 'number')
    standard.stages[0].actions[0].initial = initial
  if (!plan.regimen || plan.count !== 1 || plan.regimen.recipe.id !== p.treatmentDefinitionId ||
      plan.regimen.count !== count || digest(plan.def.stages) !== digest(standard.stages) ||
      plan.def.parameters.length !== standard.parameters.length)
    return fail(409, 'incompatible_treatment_schedule')
  const projection = simulate(plan.def, plan.values, now, plan.timezone, plan.regimen?.recipe.safety.minimumIntervalDays)
  const dates = projection.stages[0].milestones[0].dates.map(d => dateInputValue(new Date(d), plan.timezone))
  if (dates[0] !== p.startDate) return fail(409, 'schedule_start_mismatch')
  const followUp = dateInputValue(new Date(projection.stages[1].entry), plan.timezone)
  const snapshot = plan.regimen.recipe
  return {
    actor, input, now,
    state: [plan, dates, followUp, await reviewDigest(db,input)],
    summary: [
      title, plan.def.name + ' · revision ' + plan.revision, plan.timezone,
      'Projected applications · ' + dates.join(', '), 'Projected assessment · ' + followUp,
      'Interval after each application · ' + p.repeatIntervalDays + ' days',
      'Assessment after final application · ' + p.followUpDays + ' days',
      instructions ? 'Protocol instructions · ' + instructions : '',
      'Follow-up question · ' + question,
      snapshot.instructions || '', snapshot.manufacturerDoseText || '',
      JSON.stringify(snapshot.defaults), JSON.stringify(snapshot.products), JSON.stringify(snapshot.safety),
    ].filter(Boolean),
    warnings: [
      'Confirm the product label. Activation records no application. Dates depend on actual completion.',
      ...plan.regimen.reviews.flatMap(r => r.warnings.map(w => w.message)),
    ],
  }
}

export async function startPlan(db: DB, ctx: IntegrationContext, p: Plan, previewId: string, approvedAt: Date) {
  const { actor: requester, input, now } = await preparePlan(db, ctx, p)
  const actor = { ...requester, approval: { previewId, approvedAt: approvedAt.toISOString(), approvedBy: requester.userId } }
  const key = 'integration.' + previewId
  await previewEnrollment(db, actor, key + '.preview', input, now)
  const result = await activate(db, actor, key, key + '.preview', now)
  if (!result.planId) throw Error('Missing treatment plan')
  return { id: result.planId }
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
