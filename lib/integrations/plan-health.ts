import { reviewedMember, type PriorEnrollments } from './plan-pairing'
import { fail } from './contracts'
import { requestHash } from './mutations'
import type { DB, Context } from './record-contracts'
import { resolveAccession } from './plan-acquisition'
import type { incomingSelection } from './plan-onboarding'
import { prepareRecord } from './records'
import { condition, quarantine } from './review-health-contracts'
import { enroll } from './review-therapy-contracts'
import { assessEnrollment } from './review-therapy'
import { treatmentSafetyWarnings } from '../treatments'

export const treatmentStep = 'treatments.enroll.preview'
export const isolationStep = 'health.quarantine.preview'
type Fields = Record<string, unknown>
type PurchaseRef = { step: number; accession: number }
type Incoming = Awaited<ReturnType<typeof incomingSelection>> & { from: PurchaseRef }

export function conditionSource(input: Fields, from?: PurchaseRef): Fields {
  if (!from) return input
  if ('plantInstanceId' in input) return fail(400, 'invalid_order_target')
  return { ...input, plantInstanceId: 'order-position-' + from.accession }
}
const linkedEnrollment = enroll
  .omit({ targets: true, exclude: true, campaignId: true, singlePlan: true })
  .extend({
    singlePlan: enroll.shape.singlePlan.unwrap().omit({ conditionId: true }).optional(),
  })

// Only the reviewed CREATE identifies the plant. No direct target, cross-order
// reference, replacement condition or dynamically selected campaign is accepted.
export function healthTarget(
  operation: string,
  input: Fields,
  source?: { operation: string; input: Fields; from?: PurchaseRef }
) {
  if (!source || source.operation !== 'health.condition.preview')
    return fail(400, 'invalid_condition_reference')
  const reported = condition.safeParse(conditionSource(source.input, source.from))
  if (
    !reported.success ||
    reported.data.record.action !== 'CREATE' ||
    reported.data.collectionId !== input.collectionId
  )
    return fail(400, 'invalid_condition_reference')
  const { plantInstanceId } = reported.data
  if (operation === isolationStep) {
    const parsed = quarantine.omit({ plantInstanceId: true }).safeParse(input)
    if (!parsed.success || parsed.data.record.action !== 'START')
      return fail(400, 'invalid_condition_isolation')
    return source.from ? parsed.data : { ...parsed.data, plantInstanceId }
  }
  const parsed = linkedEnrollment.safeParse(input)
  if (operation !== treatmentStep || !parsed.success) return fail(400, 'invalid_condition_enrollment')
  return {
    ...parsed.data,
    targets: { by: 'ACCESSION', ids: [plantInstanceId] },
    singlePlan: parsed.data.singlePlan ?? {},
    exclude: [],
  }
}

export async function planTreatment(
  db: DB,
  ctx: Context,
  input: Fields,
  source: Fields,
  step: number,
  afterIsolation: boolean,
  purchase?: Incoming
) {
  const {
    collectionId,
    plantInstanceId: reviewedId,
    record,
  } = condition.parse(conditionSource(source, purchase?.from))
  if (record.action !== 'CREATE') return fail(400, 'invalid_condition_reference')
  const fields = enroll.parse(input)
  const assessment = await assessEnrollment(db, ctx, fields, afterIsolation, purchase?.incoming[0])
  const { plan, recipe, summary, warnings } = assessment
  if (plan.count !== 1 || plan.members.length !== 1 || plan.members[0].id !== reviewedId || plan.condition)
    return fail(409, 'invalid_condition_target')
  // Compare every part of the resolved plan before binding the new condition ID.
  // Include the projected dates as a midnight change requires fresh review.
  const fingerprint = (review: typeof assessment, prior?: PriorEnrollments) => {
    if (!purchase) return requestHash([review.plan, review.recipe, review.summary, review.warnings])
    const { members, input, ...rest } = review.plan
    const member = members[0]
    if (
      members.length !== 1 ||
      member.excluded ||
      input.targets.by !== 'ACCESSION' ||
      input.targets.ids.length !== 1 ||
      input.targets.ids[0] !== member.id
    )
      return fail(409, 'invalid_condition_target')
    // Only the generated primary key changes. Keep the accession code, routine
    // settings, projected calendar, recipe, safety review and all parameters.
    return requestHash([
      purchase.from,
      rest,
      { ...reviewedMember(member, purchase.from.accession, review.plan, prior), id: reviewedId },
      { ...input, targets: { by: 'ACCESSION', ids: [reviewedId] } },
      review.recipe,
      review.dates,
      review.warnings,
    ])
  }
  const hash = fingerprint(assessment)
  const conditionWarnings = treatmentSafetyWarnings({
    treatment: { id: recipe.id, name: recipe.name, category: recipe.category },
    conditionCategory: record.category,
    applicableConditionTypes: recipe.conditionTypes.map((t) => t.conditionType),
  })
  return {
    incomingProtocol: { positions: [purchase ? purchase.from.accession : reviewedId], plan },
    state: { hash, step, afterIsolation },
    summary: [
      ...(purchase
        ? [
            'Purchase step ' +
              purchase.from.step +
              ' · New accession ' +
              purchase.from.accession +
              ' · ' +
              purchase.selected[0].plantId,
          ]
        : []),
      'Condition step ' + step + ' · ' + record.category + ' · ' + record.severity + ' · ' + record.status,
      fields.title,
      'Reason · ' + fields.reason,
      ...(fields.singlePlan?.description ? [fields.singlePlan.description] : []),
      'Parameters · ' + JSON.stringify(plan.values),
      ...summary,
    ],
    warnings: [
      ...warnings,
      ...conditionWarnings.map((w) => w.message),
      ...(afterIsolation ? ['Safety review includes the reported quarantine start in this plan.'] : []),
    ],
    save: async (
      id: string,
      parent: { operation: string; id: string } | undefined,
      _approvedAt: Date,
      planPreviewId: string,
      orderResult?: unknown,
      prior?: PriorEnrollments
    ) => {
      if (parent?.operation !== 'health.condition.preview') return fail(409, 'invalid_condition_result')
      const conditionId = parent.id
      const plantInstanceId = purchase
        ? await resolveAccession(db, collectionId, purchase.selected[0], orderResult, purchase.from.accession)
        : reviewedId
      const resolved = purchase ? { ...fields, targets: { by: 'ACCESSION', ids: [plantInstanceId] } } : fields
      const conditionRow = await db.plantCondition.findFirst({
        where: {
          collectionId,
          plantInstanceId,
          id: conditionId,
          userId: ctx.user.id,
          category: record.category,
          severity: record.severity,
          status: record.status,
        },
        select: { id: true },
      })
      if (
        !conditionRow ||
        (afterIsolation &&
          !(await db.plantQuarantine.findFirst({
            where: { collectionId, plantInstanceId, status: 'ACTIVE' },
            select: { id: true },
          })))
      )
        return fail(409, 'condition_target_changed')
      const current = await assessEnrollment(
        db,
        ctx,
        resolved,
        false,
        undefined,
        purchase ? undefined : prior
      )
      if (fingerprint(current, prior) !== hash) return fail(409, 'treatment_review_changed')
      const actual = await prepareRecord(db, ctx, treatmentStep, {
        ...resolved,
        singlePlan: { ...fields.singlePlan, conditionId },
      })
      const saved = await actual.save(id, planPreviewId)
      const created = await db.treatmentPlan.findFirst({
        where: { collectionId, id: saved.id, plantInstanceId, plantConditionId: conditionId },
        select: { id: true },
      })
      if (!created) return fail(409, 'condition_target_changed')
      return saved
    },
  }
}
