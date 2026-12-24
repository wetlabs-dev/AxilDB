import { fail } from './contracts'
import { requestHash } from './mutations'
import type { DB, Context } from './record-contracts'
import { prepareRecord } from './records'
import { condition, quarantine } from './review-health-contracts'
import { enroll } from './review-therapy-contracts'
import { assessEnrollment } from './review-therapy'
import { treatmentSafetyWarnings } from '../treatments'

export const treatmentStep = 'treatments.enroll.preview'
export const isolationStep = 'health.quarantine.preview'
type Fields = Record<string, unknown>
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
  source?: { operation: string; input: Fields; from?: unknown }
) {
  if (!source || source.operation !== 'health.condition.preview' || source.from)
    return fail(400, 'invalid_condition_reference')
  const reported = condition.safeParse(source.input)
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
    return { ...parsed.data, plantInstanceId }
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
  afterIsolation: boolean
) {
  const { collectionId, plantInstanceId, record } = condition.parse(source)
  if (record.action !== 'CREATE') return fail(400, 'invalid_condition_reference')
  const fields = enroll.parse(input)
  const assessment = await assessEnrollment(db, ctx, fields, afterIsolation)
  const { plan, recipe, summary, warnings } = assessment
  if (
    plan.count !== 1 ||
    plan.members.length !== 1 ||
    plan.members[0].id !== plantInstanceId ||
    plan.condition
  )
    return fail(409, 'invalid_condition_target')
  // Compare every part of the resolved plan before binding the new condition ID.
  // Include the projected dates as a midnight change requires fresh review.
  const fingerprint = (review: typeof assessment) =>
    requestHash([review.plan, review.recipe, review.summary, review.warnings])
  const hash = fingerprint(assessment)
  const conditionWarnings = treatmentSafetyWarnings({
    treatment: { id: recipe.id, name: recipe.name, category: recipe.category },
    conditionCategory: record.category,
    applicableConditionTypes: recipe.conditionTypes.map((t) => t.conditionType),
  })
  return {
    state: { hash, step, afterIsolation },
    summary: [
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
      planPreviewId: string
    ) => {
      if (parent?.operation !== 'health.condition.preview') return fail(409, 'invalid_condition_result')
      const conditionId = parent.id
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
      const current = await assessEnrollment(db, ctx, fields)
      if (fingerprint(current) !== hash) return fail(409, 'treatment_review_changed')
      const actual = await prepareRecord(db, ctx, treatmentStep, {
        ...fields,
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
