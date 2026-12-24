import { existingReview, type PriorEnrollments } from './plan-pairing'
import {quantityEvidence} from './care-evidence'
import type { DB, Context } from './record-contracts'
import { type Proposal, zone, version } from './record-review'
import { fail } from './contracts'
import { dateInputValue, parseDateLocal } from '../time'
import {
  saveApplicationOutcome,
  amendApplication,
  checkCorrection,
  finishTreatmentStep,
  saveTreatmentStep,
  amendAssessment,
} from '../treatment-history'
import { recordBatchTreatmentApplicationsService } from '../catalog-service'
import { checkBatchMeasurements } from '../protocols/volumes'
import { checkPreparation } from '../protocols/concentration'
import { voidRegimenApplication } from '../protocols/void-application'
import type { IncomingPlant } from '../protocols/context'
import { activate, previewEnrollment, resolve, reviewAfterIsolation, reviewIncomingTreatment, selectionSchema } from '../protocols/enrollment'
import { evaluationEvidence, decide, resumePreview } from '../protocols/engine'
import { validateDefinition } from '../protocols/definition'
import { simulate } from '../protocols/simulate'
import { enrollmentAuthorized } from '../protocols/store'
import { hasTreatmentConflict } from '../protocols/treatment-conflict'
import { operations } from './registry'
import { collectionContext } from './mutations'
import { previewState } from './workflows'
import { onePlan, oneApplication, recipeDetail } from './review-therapy-history'
import * as s from './review-therapy-contracts'

export { read } from './review-therapy-history'
async function approved(db: DB, ctx: Context, collectionId: string, previewId: string) {
  const userId = ctx.user.id
  const { approvedAt } = await db.integrationMutationPreview.findFirstOrThrow({
    where: { collectionId, userId, id: previewId, authorizationId: ctx.authorizationId },
  })
  if (!approvedAt) return fail(409, 'approval_required')
  return {
    collectionId,
    userId,
    approval: { previewId, approvedBy: userId, approvedAt: approvedAt.toISOString() },
  }
}
async function allocations(db: DB, ctx: Context, input: unknown, independent = false): Promise<Proposal> {
  const chosen = independent ? s.stepApplication.parse(input) : null
  const p = chosen ?? s.batch.parse(input)
  const { collectionId, appliedAt, applications, treatmentDefinitionId, applicationMethod, idempotencyKey } =
    p
  const plantInstanceIds = applications.map((a) => a.plantInstanceId)
  const conditions = new Map(applications.map((a) => [a.plantInstanceId, a.conditionId]))
  const selected = chosen ? await onePlan(db, ctx.user.id, collectionId, chosen.plan.id) : null
  const steps = new Map<string, string>()
  if (chosen && selected) {
    version(selected, chosen.plan.expectedUpdatedAt)
    const step = selected.steps.find((v) => v.id === chosen.step.id)
    if (
      !step ||
      step.application ||
      step.stepType !== 'APPLY_TREATMENT' ||
      step.status !== 'PENDING' ||
      step.treatmentDefinitionId !== treatmentDefinitionId ||
      step.scheduledAt > new Date(appliedAt) ||
      selected.status !== 'ACTIVE' ||
      selected.protocolEnrollment ||
      selected.plantInstanceId !== plantInstanceIds[0] ||
      selected.plantConditionId !== applications[0].conditionId
    )
      return fail(409, 'independent_step_unavailable')
    version(step, chosen.step.expectedUpdatedAt)
    steps.set(selected.plantInstanceId, step.id)
  }
  const recipe = await recipeDetail(db, collectionId, treatmentDefinitionId)
  if (
    recipe.archivedAt ||
    !recipe.active ||
    recipe.products.length > 1 ||
    recipe.products[0]?.product.id !== p.productId ||
    recipe.products.some(
      ({ product }) =>
        !product.active ||
        product.archivedAt ||
        (product.expirationDate && product.expirationDate <= new Date(appliedAt))
    ) ||
    (recipe.applicationMethod && recipe.applicationMethod !== applicationMethod) ||
    (p.doseAmount === null) !== (p.doseUnit === null)
  )
    return fail(409, 'review_formulation')
  if (
    await hasTreatmentConflict(
      db,
      collectionId,
      plantInstanceIds,
      treatmentDefinitionId,
      p.productId ? [p.productId] : [],
      selected ? [selected.id] : []
    )
  )
    return fail(409, 'use_pending_treatment_step')
  const fd = new FormData()
  for (const [key, v] of Object.entries({
    treatmentDefinitionId,
    treatmentProductId: p.productId,
    applicationMethod,
    appliedAt,
    doseAmount: p.doseAmount,
    doseUnit: p.doseUnit,
    waterVolumeMl: p.waterVolumeMl,
    strength: p.strength,
    targetArea: p.targetArea,
    notes: p.notes,
    acknowledgeWarnings: 'on',
    physicallyApplied: p.physicallyApplied ? 'on' : undefined,
  }))
    if (v != null) fd.set(key, String(v))
  for (const a of applications) {
    const id = a.plantInstanceId
    fd.append('plantInstanceId', id)
    for (const field of ['doseAmount', 'individualVolumeMl', 'notes'] as const)
      if (a[field] != null) fd.set(field + ':' + id, String(a[field]))
  }
  try {
    if (p.doseAmount !== null && (recipe.defaultDoseAmount != null || recipe.products.length))
      checkPreparation(recipe, p)
    checkBatchMeasurements(fd, plantInstanceIds, p)
  } catch {
    return fail(400, 'invalid_treatment_measurements')
  }
  const op = operations.find((o) => o.id === 'treatments.record.preview')!
  const check = await previewState(
    db,
    ctx,
    op,
    {
      collectionId,
      plantInstanceIds,
      appliedAt,
      treatmentDefinitionId,
      applicationMethod,
      idempotencyKey,
      notes: p.notes ?? '',
    },
    conditions,
    !!selected
  )
  return {
    state: [recipe, check.hash, selected],
    summary: [
      recipe.name,
      ...(selected
        ? selected.steps
            .filter((v) => v.id === chosen?.step.id)
            .map((v) => v.title + ' · ' + v.scheduledAt.toISOString())
        : []),
      'Applied · '+appliedAt+' · '+applicationMethod,
      'Batch dose · '+quantityEvidence(p.doseAmount,p.doseUnit)+' · water · '+quantityEvidence(p.waterVolumeMl,'mL'),
      ...check.review.targets.map(a=>{
        const item=applications.find(x=>x.plantInstanceId===a.id)!
        return a.plantId+' ('+a.id+') · individual dose · '+quantityEvidence(item.doseAmount,p.doseUnit)+
          ' · individual volume · '+quantityEvidence(item.individualVolumeMl,'mL')
      }),
    ],
    warnings: [
      ...check.warnings,
      selected
        ? 'Complete only the selected step of ' + selected.title + ' using the reviewed current formulation.'
        : 'One batch. Only reported individual quantities will be saved. No plan steps will advance.',
    ],
    save: async (previewId) => {
      fd.set('idempotencyKey', 'therapy.' + previewId)
      return recordBatchTreatmentApplicationsService(
        db,
        check.actor,
        fd,
        true,
        selected ? steps : undefined,
        selected ? (await approved(db, ctx, collectionId, previewId)).approval : undefined,
        selected ? undefined : conditions
      )
    },
  }
}
async function applicationChange(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const p =
    op === 'treatments.outcome'
      ? s.outcome.parse(input)
      : op === 'treatments.correct'
      ? s.correction.parse(input)
      : s.dispute.parse(input)
  const { collectionId, id, reason } = p
  const state = await oneApplication(db, ctx.user.id, collectionId, id)
  const { row, plan } = state
  const e = plan?.protocolEnrollment
  version(row, p.expectedUpdatedAt)
  const summary = [
    row.plantInstance.plantId + ' · ' + row.treatmentNameSnapshot + ' · ' + row.appliedAt.toISOString(),
    'Application · ' + row.id,
    ...(plan ? ['Plan · ' + plan.title + ' · ' + plan.id] : []),
    ...(e ? ['Enrollment · ' + e.id + ' · step ' + row.treatmentPlanStepId] : []),
    ...(row.batchItem ? ['Batch · ' + row.batchItem.batchId] : []),
  ]
  if ('observedAt' in p) {
    if (row.outcomes.length >= 50) return fail(409, 'review_outcome_history')
    const observedAt = new Date(p.observedAt)
    if (observedAt < row.appliedAt || observedAt > new Date()) return fail(400, 'invalid_observation_time')
    const { outcome, effectiveness, notes, adverseEffects, conditionResponse, observedConditionSeverity } = p
    return {
      state,
      summary,
      warnings: ['Records a reported response. Conditions and treatment steps stay unchanged.'],
      save: () =>
        saveApplicationOutcome(db, ctx.user, row, {
          outcome,
          effectiveness,
          notes,
          adverseEffects,
          conditionResponse,
          observedConditionSeverity,
          observedAt,
        }),
    }
  }
  if (e && plan?.status === 'REVIEW') return fail(409, 'review_disputed_evidence')
  if ('fields' in p) {
    if (!Object.keys(p.fields).length) return fail(400, 'empty_change')
    try {
      checkCorrection(row, p.fields)
    } catch {
      return fail(400, 'shared_quantities_locked')
    }
    const next = { ...row, ...p.fields }
    if ((next.doseAmount === null) !== (next.doseUnit === null) && !row.batchItem)
      return fail(400, 'dose_unit_required')
  } else if (
    !e ||
    e.id !== p.enrollmentId ||
    e.version !== p.version ||
    plan?.id !== p.planId ||
    row.treatmentPlanStepId !== p.stepId
  )
    return fail(409, 'review_regimen_application')
  const prior = {
    notes: row.notes,
    adverseReaction: row.adverseReaction,
    adverseReactionNotes: row.adverseReactionNotes,
    doseAmount: row.doseAmount,
    doseUnit: row.doseUnit,
    waterVolumeMl: row.waterVolumeMl,
    strength: row.strength,
    applicationMethod: row.applicationMethod,
    correctedAt: row.correctedAt,
    correctionReason: row.correctionReason,
    voidedAt: row.voidedAt,
    voidReason: row.voidReason,
  }
  summary.push('Current record · ' + JSON.stringify(prior))
  return {
    state,
    summary,
    warnings: [
      'Shared totals and original snapshots are preserved.',
      ...(e
        ? ['Dependent evidence requires human review. Temporary care stops and progression is held.']
        : []),
    ],
    save: async (previewId) => {
      const actor = await approved(db, ctx, collectionId, previewId)
      if ('fields' in p) await amendApplication(db, ctx.user, row, reason, p.fields)
      else
        await voidRegimenApplication(
          db,
          actor,
          'therapy.' + previewId,
          {
            applicationId: id,
            planId: p.planId,
            updatedAt: p.expectedUpdatedAt,
            reason,
            enrollmentVersion: p.version,
            recordedInError: true,
          },
          new Date()
        )
      const after = await db.treatmentApplication.findUniqueOrThrow({ where: { id } })
      const replacement = Object.fromEntries(
        Object.keys(prior).map((k) => [k, after[k as keyof typeof prior]])
      )
      await db.auditLog.create({
        data: {
          userId: ctx.user.id,
          collectionId,
          entityType: 'TreatmentApplication',
          entityId: id,
          action: op,
          metadata: JSON.stringify({
            approval: actor.approval,
            authorizationId: ctx.authorizationId,
            reason,
            prior,
            replacement,
            before: row.updatedAt,
            after: after.updatedAt,
          }),
        },
      })
      return { id }
    },
  }
}
export async function assessEnrollment(db: DB, ctx: Context, input: unknown, afterIsolation = false, incoming?: IncomingPlant, prior?: PriorEnrollments) {
  const { collectionId, values, revisionId, title, campaignId, singlePlan, targets, exclude } =
    s.enroll.parse(input)
  if (new Set(values.map((v) => v.key)).size !== values.length) return fail(400, 'duplicate_parameter')
  const selection = selectionSchema.parse({
    revisionId,
    title,
    campaignId,
    singlePlan,
    targets,
    exclude,
    values: Object.fromEntries(values.map((v) => [v.key, v.value])),
  })
  const now = new Date()
  const resolvePlan = afterIsolation ? reviewAfterIsolation : resolve
  const actor = { collectionId, userId: ctx.user.id }
  const plan = existingReview(await (incoming
    ? reviewIncomingTreatment(db, actor, selection, now, incoming, afterIsolation)
    : resolvePlan(db, actor, selection, now)).catch(() =>
    fail(409, 'review_regimen_selection')
  ), prior)
  if (!plan.regimen) return fail(400, 'treatment_revision_required')
  const recipe = await recipeDetail(db, collectionId, plan.regimen.recipe.id)
  const project = simulate(plan.def, plan.values, now, plan.timezone, recipe.minimumIntervalDays)
  const date = (v: string) => dateInputValue(new Date(v), plan.timezone)
  const dates = project.stages.flatMap((stage) => [
    stage.title + ' · earliest entry ' + date(stage.entry),
    ...stage.milestones.map((m) => m.title + ' · ' + m.dates.map(date).join(', ')),
  ])
  const summary = [
    plan.def.name + ' · revision ' + plan.revision + ' · ' + plan.timezone,
    JSON.stringify(plan.regimen.recipe),
    ...plan.members.map(
      (m) =>
        m.plantId +
        ' · ' +
        (incoming ? 'New accession' : m.id) +
        ' · ' +
        (m.excluded ?? 'Enroll') +
        ' · ' +
        m.overlaps.length +
        ' overlapping settings'
    ),
    ...dates,
    ...plan.def.stages.map((stage) => JSON.stringify(stage)),
  ]
  return {
    collectionId, selection, now, plan, recipe, summary, dates,
    warnings: [
      'Projected dates depend on actual completion. No applications are recorded.',
      ...plan.regimen.reviews.flatMap((r) => r.warnings.map((w) => r.plantId + ' · ' + w.message)),
    ],
  }
}
async function enroll(db: DB, ctx: Context, input: unknown): Promise<Proposal> {
  const { collectionId, selection, now, plan, recipe, summary, warnings } = await assessEnrollment(db, ctx, input)
  return {
    state: [plan, recipe], summary, warnings,
    save: async (previewId, planPreviewId) => {
      // Each enrollment has its own retry key, but a coordinated plan has one browser approval.
      const actor = await approved(db, ctx, collectionId, planPreviewId ?? previewId),
        key = 'therapy.' + previewId
      await previewEnrollment(db, actor, key + '.preview', selection, now)
      const result = await activate(db, actor, key, key + '.preview', now)
      return { id: result.planId ?? result.campaignId }
    },
  }
}
async function decision(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const evaluation = op === 'treatments.evaluate' ? s.evaluation.parse(input) : null
  const p = evaluation ?? s.control.parse(input)
  const { collectionId, planId, enrollmentId, version, reason } = p
  const plan = await onePlan(db, ctx.user.id, collectionId, planId)
  const e = plan.protocolEnrollment
  const visit = e?.visits[0]
  if (
    !e ||
    !visit ||
    e.id !== enrollmentId ||
    e.version !== version ||
    e.endedAt ||
    e.status !== plan.status ||
    plan.plantInstance.status !== 'ACTIVE' ||
    (await db.protocolObligation.count({ where: { status: 'REVIEW', visit: { enrollmentId } } }))
  )
    return fail(409, 'review_regimen_state')
  const command = op.slice('treatments.'.length).toUpperCase()
  if (
    (command === 'RESUME' && e.status !== 'PAUSED') ||
    (['PAUSE', 'EVALUATE'].includes(command) && e.status !== 'ACTIVE') ||
    (['RESUME', 'EVALUATE'].includes(command) && !(await enrollmentAuthorized(db, e)))
  )
    return fail(409, 'regimen_unavailable')
  const now = new Date()
  const resume = command === 'RESUME' ? await resumePreview(db, collectionId, e.id, now) : null
  const summary = [
    plan.plantInstance.plantId + ' · ' + plan.title + ' · ' + e.timezone,
    ...visit.obligations.map((t) => t.kind + ' · ' + t.id + ' · ' + t.dueAt.toISOString()),
  ]
  if (resume)
    summary.push(
      resume.policy,
      ...resume.projection,
      ...resume.care.map((c) => c.dimension + ' · ' + c.description),
      ...(resume.hold ? [resume.hold] : [])
    )
  const base = { command, enrollmentId, version }
  let request: unknown = resume ? { ...base, preview: resume.digest } : { ...base, reason }
  if (evaluation) {
    const p = evaluation
    const { taskId, observedAt, notes, answer } = p
    const task = visit.obligations.find(
      (o) => o.kind === 'EVALUATE' && o.status === 'PENDING' && o.id === taskId
    )
    const stage = validateDefinition(e.revision.definition).stages.find((x) => x.key === visit.stageKey)
    if (!task || !stage?.evaluation) return fail(409, 'assessment_unavailable')
    await evaluationEvidence(
      db,
      collectionId,
      e.plantInstanceId,
      visit.enteredAt,
      stage,
      p,
      task.eligibleAt,
      now
    ).catch(() => fail(409, 'review_observation'))
    request = { ...base, taskId, observedAt, notes, answer }
    summary.push(
      stage.evaluation.question,
      JSON.stringify(stage.evaluation.answers.find((x) => x.label === answer))
    )
  }
  return {
    state: [plan, resume],
    summary,
    warnings: ['Only the reviewed enrollment changes. The plant condition remains unchanged.'],
    save: async (previewId) =>
      decide(db, await approved(db, ctx, collectionId, previewId), 'therapy.' + previewId, request, now),
  }
}
async function independent(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const p =
    op === 'treatments.steps.edit'
      ? s.stepEdit.parse(input)
      : op === 'treatments.steps.complete'
      ? s.stepComplete.parse(input)
      : s.amend.parse(input)
  const { id, collectionId } = p
  const plan = await onePlan(db, ctx.user.id, collectionId, id)
  version(plan, p.expectedUpdatedAt)
  if (
    plan.protocolEnrollment ||
    plan.status !== ('finalOutcome' in p ? 'COMPLETED' : 'ACTIVE') ||
    plan.plantInstance.status !== 'ACTIVE'
  )
    return fail(409, 'independent_plan_required')
  const summary = [plan.plantInstance.plantId + ' · ' + plan.title]
  if ('finalOutcome' in p) {
    summary.push(
      'Previous assessment · ' + JSON.stringify([plan.finalOutcome, plan.finalEffectiveness, plan.finalNotes])
    )
    return {
      state: plan,
      summary,
      save: () =>
        amendAssessment(db, plan, ctx.user.id, p.reason, {
          finalOutcome: p.finalOutcome,
          finalEffectiveness: p.finalEffectiveness,
          finalNotes: p.finalNotes,
        }),
    }
  }
  const step = plan.steps.find((t) => t.id === p.step?.id) ?? null
  if (p.step) {
    if (
      !step ||
      step.application ||
      step.status !== 'PENDING' ||
      step.completedAt ||
      !s.manual.safeParse(step.stepType).success
    )
      return fail(409, 'manual_step_required')
    version(step, p.step.expectedUpdatedAt)
    summary.push(step.title + ' · ' + step.stepType + ' · ' + step.scheduledAt.toISOString())
  }
  if ('physicallyCompleted' in p) {
    if (!step) return fail(409, 'manual_step_required')
    return {
      state: plan,
      summary,
      warnings: [
        'Records completion of this step only. No treatment application or condition change will be recorded.',
      ],
      save: async () => {
        const result = await finishTreatmentStep(
          db,
          await collectionContext(db, ctx, collectionId, 'LOGGER'),
          { ...step, plan },
          p.notes,
          new Date()
        )
        if (result.count !== 1) return fail(409, 'step_changed')
        return { id: step.id }
      },
    }
  }
  if ((step?.required && (!p.required || p.stepType !== step.stepType)) || (!step && plan.steps.length >= 60))
    return fail(409, 'review_required_steps')
  const tz = await zone(db, ctx.user.id)
  const scheduledAt = parseDateLocal(p.scheduledDate, tz)
  if (!scheduledAt || dateInputValue(scheduledAt, tz) !== p.scheduledDate) return fail(400, 'invalid_date')
  return {
    state: [plan, tz, scheduledAt],
    summary: [...summary, tz],
    save: () =>
      saveTreatmentStep(db, collectionId, id, step, {
        title: p.title,
        stepType: p.stepType,
        instructions: p.instructions,
        scheduledAt,
        required: p.required,
        ...(!step ? { sortOrder: (plan.steps.at(-1)?.sortOrder ?? -1) + 1 } : {}),
      }),
  }
}
export async function review(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  if (op === 'treatments.batch' || op === 'treatments.steps.apply')
    return allocations(db, ctx, input, op === 'treatments.steps.apply')
  if (op === 'treatments.enroll') return enroll(db, ctx, input)
  if (['treatments.outcome', 'treatments.correct', 'treatments.void'].includes(op))
    return applicationChange(db, ctx, op, input)
  if (['treatments.steps.edit', 'treatments.steps.complete', 'treatments.plans.amend'].includes(op))
    return independent(db, ctx, op, input)
  return decision(db, ctx, op, input)
}
