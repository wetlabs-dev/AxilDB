import {
  pairEnrollments,
  bindEnrollments,
  type IncomingProtocol,
  type BoundEnrollment,
  type Target,
  type PriorEnrollments,
} from './plan-pairing'
import type { z } from 'zod'
import { reviewDigest, authorize } from '../protocols/store'
import { careAttestation } from './care-review-list'
import { permission, sessionAccess, inspect, apply } from './configuration'
import { publicBaseUrl } from './config'
import { fail, IntegrationError } from './contracts'
import { requestHash, requireCollectionScope, withReceipt } from './mutations'
import { healthTarget, isolationStep, planTreatment, treatmentStep } from './plan-health'
import { incomingSelection, planOnboarding } from './plan-onboarding'
import { planAcquisition } from './plan-acquisition'
import { labelAccess, planLabels } from './plan-labels'
import * as s from './plan-contracts'
import type { DB, Context } from './record-contracts'
import { operations, type Operation } from './registry'

type Plan = z.infer<typeof s.preview>
type Result = z.infer<typeof s.outcome>
type Evidence = z.infer<typeof s.evidence>
const commit = 'operations.plan.commit'
const opFor = (id: string) => operations.find((op) => op.id === id) ?? fail(400, 'unsupported_plan_operation')
const owner = (ctx: Context) => ({
  authorizationId: ctx.authorizationId,
  userId: ctx.user.id,
  operation: commit,
})
const json = (value: unknown) => JSON.parse(JSON.stringify(value))

// The plan is one authorization boundary, not a grant for any of its steps.
// Apply both halves of every ordinary permission pair, even before a retry.
async function access(db: DB, ctx: Context, plan: Plan) {
  const { collectionId, steps } = plan
  await permission(db, ctx, opFor(commit), collectionId)
  await authorize(db, { collectionId, userId: ctx.user.id }, 'GARDENER')
  if (steps.filter((s1) => s1.operation === s.purchase).length > 1) return fail(400, 'one_order_per_plan')
  const seen = new Set<string>()
  const botanical = new Set<number>()
  const treatment = new Set<number>()
  const prepared: Array<{
    operation: Plan['steps'][number]['operation']
    from?: Plan['steps'][number]['from']
    conditionStep?: number
    input: Record<string, unknown>
    op: Operation
  }> = []
  for (const [index, step] of steps.entries()) {
    const { operation, input, conditionStep } = step
    let { from } = step
    if ('collectionId' in input || 'idempotencyKey' in input || 'recommendationId' in input)
      return fail(400, 'invalid_plan_fields')
    const key = requestHash([operation, from ?? null, conditionStep ?? null, { ...input, reason: null }])
    if (seen.has(key)) return fail(400, 'duplicate_plan_step')
    seen.add(key)
    if (from) {
      if (
        from.step > index ||
        steps[from.step - 1].operation !== s.purchase ||
        ![
          'health.condition.preview',
          'health.quarantine.preview',
          'care.schedule.preview',
          s.labels,
          s.enrollment,
          s.incomingNote,
        ].includes(operation)
      )
        return fail(400, 'invalid_plan_reference')
      if (operation === s.enrollment) {
        for (const position of [from.accession, ...(from.additionalAccessions ?? [])]) {
          if (botanical.has(position)) return fail(400, 'duplicate_plan_target')
          botanical.add(position)
        }
      } else if (from.additionalAccessions) return fail(400, 'invalid_plan_reference')
      if (
        operation === 'care.schedule.preview' &&
        (botanical.has(from.accession) || treatment.has(from.accession))
      )
        return fail(400, 'schedule_before_enrollment')
      if (operation !== 'health.condition.preview' && operation !== isolationStep) {
        const target = requestHash([
          operation,
          from,
          operation === 'care.schedule.preview' ? input.activity : null,
        ])
        if (seen.has(target)) return fail(400, 'duplicate_plan_target')
        seen.add(target)
      }
    }
    const op = opFor(operation)
    let params: Record<string, unknown> = {
      ...input,
      collectionId,
      idempotencyKey: requestHash(['plan-step', ctx.authorizationId, plan.idempotencyKey, index]),
    }
    if (conditionStep !== undefined) {
      if (from || conditionStep > index) return fail(400, 'invalid_condition_reference')
      const source = prepared[conditionStep - 1]
      params = healthTarget(operation, params, source)
      // The only permitted second hop is through an already checked CREATE.
      // Its purchase position is inherited and cannot be supplied by the caller.
      from = source.from
    }
    if (from && (operation === isolationStep || operation === treatmentStep)) {
      const target = requestHash([operation, from.step, from.accession])
      if (seen.has(target)) return fail(400, 'duplicate_plan_target')
      seen.add(target)
      if (operation === isolationStep && seen.has(requestHash([treatmentStep, from.step, from.accession])))
        return fail(400, 'quarantine_before_enrollment')
      if (operation === treatmentStep) {
        treatment.add(from.accession)
      }
    } else if (conditionStep !== undefined) {
      const plant = String(params.plantInstanceId ?? prepared[conditionStep - 1].input.plantInstanceId).trim()
      const target = requestHash(['condition', operation, plant])
      if (seen.has(target)) return fail(400, 'duplicate_plan_target')
      seen.add(target)
      if (operation === isolationStep && seen.has(requestHash(['condition', treatmentStep, plant])))
        return fail(400, 'quarantine_before_enrollment')
    }
    if (operation === s.labels) await labelAccess(db, ctx, collectionId)
    else {
      if (op.introduced !== 'v4' || !operation.endsWith('.preview') || op.confirmation !== 'axildb')
        return fail(400, 'invalid_plan_operation')
      await permission(db, ctx, op, collectionId)
      if (!from && !op.inputSchema.safeParse(params).success) return fail(400, 'invalid_plan_step')
      await sessionAccess(db, ctx, op, params)
    }
    prepared.push({ operation, from, conditionStep, input: params, op })
  }
  return prepared
}
type Checked = Awaited<ReturnType<typeof access>>
type Action = {
  incomingProtocol?: IncomingProtocol
  pairLabels?: string[]
  state: unknown
  summary: string[]
  warnings: string[]
  attestation?: string | null
  save: (
    id: string,
    parent: Result | undefined,
    approvedAt: Date,
    planPreviewId: string,
    orderResult?: Result,
    prior?: PriorEnrollments
  ) => Promise<{ id: string }>
}
async function prepare(
  db: DB,
  ctx: Context,
  steps: Checked,
  i: number,
  prior?: PriorEnrollments
): Promise<Action> {
  const step = steps[i]
  const { operation, op, input, from } = step
  const order = from ? steps[from.step - 1].input : undefined
  if (step.conditionStep && operation === treatmentStep) {
    const source = steps[step.conditionStep - 1].input
    if (from && order) {
      const prior = steps.slice(from.step, i)
      const selection = await incomingSelection(db, ctx, order, from, prior)
      const isolated = prior.some(
        (other) =>
          other.operation === isolationStep &&
          other.from?.step === from.step &&
          other.from.accession === from.accession
      )
      return planTreatment(db, ctx, input, source, step.conditionStep, isolated, { ...selection, from })
    }
    const isolation = steps
      .slice(0, i)
      .some(
        (other) =>
          other.operation === isolationStep &&
          !other.from &&
          String(other.input.plantInstanceId).trim() === String(source.plantInstanceId).trim() &&
          (other.input.record as { action: string }).action === 'START'
      )
    return planTreatment(db, ctx, input, source, step.conditionStep, isolation)
  }
  if (operation === s.labels) return planLabels(db, ctx, order, step)
  if (from && order && (operation === s.enrollment || operation === s.incomingNote))
    return planOnboarding(db, ctx, order, { operation, input, from }, steps.slice(from.step, i))
  if (from && order) {
    const action = await planAcquisition(db, ctx, order, { operation, input, from })
    if (step.conditionStep) action.summary.unshift('Same plant as condition step ' + step.conditionStep)
    return action
  }
  const current = await inspect(db, ctx, op, input, prior)
  const { p, hash, summary, warnings } = current
  const attestation =
    operation === s.purchase
      ? 'I confirm the reported purchase, actual acquisition and quantities.'
      : operation === 'care.group.preview'
      ? 'I confirm all the listed care was performed for the selected plants on the stated dates.'
      : operation === 'collection.wishlist.research.preview' &&
        (p as { entry?: { kind?: string } }).entry?.kind === 'OBSERVATION'
      ? 'I confirm this observation was made on the stated date.'
      : careAttestation(operation, p)
  return {
    incomingProtocol:
      'enrollmentPlan' in current && current.enrollmentPlan
        ? { positions: current.enrollmentPlan.members.map((m) => m.id), plan: current.enrollmentPlan }
        : undefined,
    state: hash,
    summary: step.conditionStep
      ? ['Same plant as condition step ' + step.conditionStep, ...summary]
      : summary,
    warnings,
    attestation,
    save: async (id, _parent, approvedAt, planPreviewId) =>
      'save' in current ? current.save(id, planPreviewId) : apply(db, p, ctx, id, approvedAt),
  }
}

function evidence(step: Checked[number], action: Action): Evidence {
  return {
    operation: step.operation,
    title: step.op.displayName,
    summary: [...action.summary, ...(action.pairLabels ?? [])],
    warnings: action.warnings,
    ...(action.attestation ? { attestation: action.attestation } : {}),
  }
}

async function evaluate(db: DB, ctx: Context, plan: Plan, steps: Checked) {
  const actions: Action[] = []
  for (let i = 0; i < steps.length; i++) actions.push(await prepare(db, ctx, steps, i))
  const pairs = pairEnrollments(actions)
  const review = s.review.parse({
    purpose: 'PLAN',
    reason: plan.reason,
    steps: actions.map((a, i) => evidence(steps[i], a)),
  })
  if (Buffer.byteLength(JSON.stringify(review)) > 60000) return fail(422, 'plan_review_too_large')
  const hashes = actions.map((a) => requestHash(a.state))
  const stateHash = await reviewDigest(db, [
    'coordinated-v1',
    owner(ctx),
    ctx.clientId,
    ctx.grants,
    ctx.maxPermissions,
    ctx.disabledOperations,
    plan,
    hashes,
    review,
  ])
  return { review, stateHash, actions, hashes, pairs }
}

async function authorized(db: DB, ctx: Context, id: string, collectionId?: string) {
  const row = await db.integrationMutationPreview.findFirst({ where: { id, ...owner(ctx), collectionId } })
  if (!row) return fail(404, 'preview_not_found')
  const plan = s.preview.parse(row.parameters)
  if (plan.collectionId !== row.collectionId) return fail(409, 'preview_stale')
  return { row, plan, steps: await access(db, ctx, plan) }
}
async function recheck(db: DB, ctx: Context, checked: Awaited<ReturnType<typeof authorized>>) {
  const { row, plan, steps } = checked
  if (row.deniedAt || row.consumedAt || row.expiresAt <= new Date()) return fail(409, 'preview_closed')
  const current = await evaluate(db, ctx, plan, steps)
  if (current.stateHash !== row.stateHash || requestHash(current.review) !== requestHash(row.review))
    return fail(409, 'preview_stale')
  return { row, steps, ...current }
}
export async function loadPlan(db: DB, ctx: Context, id: string) {
  const { row, review } = await recheck(db, ctx, await authorized(db, ctx, id))
  return { row, review }
}
export async function planStatus(db: DB, ctx: Context, id: string, collectionId: string) {
  const checked = await authorized(db, ctx, id, collectionId)
  const { row } = checked
  let status = row.consumedAt
    ? 'committed'
    : row.deniedAt
    ? 'denied'
    : row.expiresAt <= new Date()
    ? 'expired'
    : row.approvedAt
    ? 'approved'
    : 'pending'
  if (status === 'approved' || status === 'pending') {
    try {
      await recheck(db, ctx, checked)
    } catch (e) {
      if (!(e instanceof IntegrationError) || ![404, 409, 422].includes(e.status)) throw e
      status = 'invalidated'
    }
  }
  return { previewId: id, status, expiresAt: row.expiresAt.toISOString() }
}

async function execute(db: DB, ctx: Context, id: string, collectionId: string) {
  await db.$queryRaw`SELECT id FROM "IntegrationMutationPreview" WHERE id=${id} AND "authorizationId"=${ctx.authorizationId} FOR UPDATE`
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${collectionId + ':catalog'},0))`
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'care-calendar:' + collectionId},0))`
  const { row, steps, review, actions, hashes, pairs } = await recheck(
    db,
    ctx,
    await authorized(db, ctx, id, collectionId)
  )
  if (!row.approvedAt) return fail(409, 'approval_required')
  const approval = await db.auditLog.findFirst({
    where: {
      userId: ctx.user.id,
      collectionId,
      action: 'APPROVE',
      entityType: 'INTEGRATION_PREVIEW',
      entityId: id,
    },
    select: { metadata: true },
  })
  const proof = {
    stateHash: row.stateHash,
    steps: review.steps.map(({ operation, attestation }) => ({
      operation,
      attestation: attestation ?? null,
    })),
  }
  if (!approval?.metadata || requestHash(JSON.parse(approval.metadata)) !== requestHash(proof))
    return fail(409, 'approval_required')
  const results: Result[] = []
  const prior = new Map<Target, BoundEnrollment>()
  for (const [i, step] of steps.entries()) {
    const { operation, from } = step
    // A prior step may have changed the next target. Never silently rebase.
    // Linked purchases and treatment plans recheck the newly saved target inside save().
    let action = actions[i]
    if (i && !from && !(step.conditionStep && operation === treatmentStep)) {
      const labels = action.pairLabels
      action = await prepare(db, ctx, steps, i, labels ? prior : undefined)
      // Pair labels are fixed by the full plan. Recheck the step's own evidence independently.
      action.pairLabels = labels
      if (
        requestHash(action.state) !== hashes[i] ||
        requestHash(evidence(step, action)) !== requestHash(review.steps[i])
      )
        return fail(409, 'plan_step_conflict')
    }
    const stepId = id + '-' + (i + 1)
    const orderResult = from ? results[from.step - 1] : undefined
    const parent =
      step.conditionStep && operation === treatmentStep
        ? results[step.conditionStep - 1]
        : orderResult ?? (step.conditionStep ? results[step.conditionStep - 1] : undefined)
    const saved = await action.save(stepId, parent, row.approvedAt, id, orderResult, prior)
    const result = s.outcome.parse({
      id: saved.id,
      operation,
      status: operation === s.labels ? 'queued' : 'committed',
      ...('accessions' in saved ? { accessions: saved.accessions } : {}),
      ...(step.conditionStep ? { conditionId: results[step.conditionStep - 1].id } : {}),
      ...('enrollments' in saved ? { enrollments: saved.enrollments } : {}),
      ...('children' in saved ? { children: saved.children } : {}),
      ...('results' in saved ? { results: saved.results } : {}),
      ...('version' in saved ? { version: saved.version } : {}),
    })
    if (action.incomingProtocol && pairs.size) {
      const bound = await bindEnrollments(
        db,
        collectionId,
        action.incomingProtocol,
        pairs,
        orderResult,
        result
      )
      for (const [position, enrollment] of bound) prior.set(position, enrollment)
    }
    results.push(result)
    await db.auditLog.create({
      data: {
        userId: ctx.user.id,
        userRole: ctx.user.role,
        collectionId,
        entityType: 'INTEGRATION_PLAN_STEP',
        entityId: result.id,
        action: 'EXTERNAL_OPERATION',
        summary: step.op.displayName,
        metadata: JSON.stringify({
          previewId: id,
          stepId,
          operation,
          position: i + 1,
          stateHash: hashes[i],
          resultHash: requestHash(result),
        }),
      },
    })
  }
  const now = new Date()
  const changed = await db.integrationMutationPreview.updateMany({
    where: {
      id,
      ...owner(ctx),
      approvedAt: row.approvedAt,
      stateHash: row.stateHash,
      consumedAt: null,
      deniedAt: null,
      expiresAt: { gt: now },
    },
    data: { consumedAt: now },
  })
  if (changed.count !== 1) return fail(409, 'preview_closed')
  return { previewId: id, status: 'committed', steps: results }
}

export async function coordinatedPlan(
  db: DB,
  ctx: Context,
  op: Operation,
  input: Record<string, unknown>,
  replayOnly = false
) {
  if (op.id === 'operations.plan.preview') {
    const plan = s.preview.parse(input)
    const steps = await access(db, ctx, plan)
    return withReceipt(db, ctx, op, input, async () => {
      const { stateHash, review } = await evaluate(db, ctx, plan, steps)
      const row = await db.integrationMutationPreview.create({
        data: {
          ...owner(ctx),
          collectionId: plan.collectionId,
          parameters: json(plan),
          stateHash,
          review: json(review),
          expiresAt: new Date(Date.now() + 900000),
        },
      })
      return {
        previewId: row.id,
        status: 'confirmation_required',
        approvalUrl: publicBaseUrl() + '/account/integrations/review/' + row.id,
        expiresAt: row.expiresAt.toISOString(),
        steps: review.steps,
      }
    })
  }
  const { previewId, collectionId } = s.lookup.parse({
    previewId: input.previewId,
    collectionId: input.collectionId,
  })
  if (op.id === 'operations.plan.receipt') {
    await requireCollectionScope(db, ctx, op, collectionId)
    const state = await planStatus(db, ctx, previewId, collectionId)
    const found =
      state.status === 'committed'
        ? await db.integrationMutationReceipt.findFirst({
            where: {
              authorizationId: ctx.authorizationId,
              operation: commit,
              result: { path: ['previewId'], equals: previewId },
            },
            select: { result: true },
          })
        : null
    return s.receipt.parse({ ...state, receipt: found?.result ?? null })
  }
  if (op.id !== commit) return fail(400, 'invalid_plan_operation')
  await authorized(db, ctx, previewId, collectionId)
  return withReceipt(db, ctx, op, input, async () => {
    if (replayOnly) return fail(409, 'configuration_changed_or_unavailable')
    return execute(db, ctx, previewId, collectionId)
  })
}
