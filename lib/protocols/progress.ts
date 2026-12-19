import type { Prisma } from '@prisma/client'

/** Future steps may not exist until the previous application has actually occurred. */
export function regimenTotal(context: Prisma.JsonValue) {
  const count = (context as { regimen?: { count?: number } } | null)?.regimen?.count
  return count && Number.isSafeInteger(count) && count > 0 ? count : null
}

export function treatmentProgress(plan: {
  protocolEnrollment: {context: Prisma.JsonValue} | null
  steps: {status: string}[]
}) {
  const completed = plan.steps.filter(step => step.status === 'COMPLETED').length
  return plan.protocolEnrollment
    ? `${completed} of ${regimenTotal(plan.protocolEnrollment.context) ?? 'unknown'} applications`
    : `${completed}/${plan.steps.length} steps`
}

/** Earlier observations remain in history, including assessments before the first dose. */
export function followsApplication(
  evaluation: { ordinal: number; observedAt: Date },
  latest: { ordinal: number; appliedAt: Date } | null
) {
  return !!latest && evaluation.ordinal >= latest.ordinal && evaluation.observedAt >= latest.appliedAt
}
