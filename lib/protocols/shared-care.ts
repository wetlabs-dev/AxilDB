import { dateInputValue } from '../time'

export const missedReviewAttention='Missed recurring work. A manager must review the schedule and retry. The occurrence remains pending.'

type Candidate = {
  enrollmentId: string
  timezone: string
  dueAt: Date
  kind: string
  title: string
  instructions?: string
  stageInstructions?: string
}

/** Only independently scheduled, identical inspection dimensions can share evidence.
 * The caller scopes to a single collection, accession and eligible occurrence. */
export function sharedInspection(rows: Candidate[]) {
  if (rows.length < 2 || new Set(rows.map(r => r.enrollmentId)).size !== rows.length) return false
  const first = rows[0]
  if (first.kind !== 'HEALTH_CHECK' && first.kind !== 'PEST_CHECK') return false
  const day = dateInputValue(first.dueAt, first.timezone)
  return rows.every(row => row.kind === first.kind && row.title === first.title &&
    row.instructions === first.instructions && row.stageInstructions === first.stageInstructions && row.timezone === first.timezone &&
    dateInputValue(row.dueAt, row.timezone) === day)
}
