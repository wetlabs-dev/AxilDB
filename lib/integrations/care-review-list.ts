import { specs as calendar } from './review-calendar-contracts'
import { specs as health } from './review-health-contracts'
import { specs as therapy } from './review-therapy-contracts'
import { specs as husbandry } from './review-husbandry-contracts'
import type { Spec } from './care-review-spec'
import { specs as lifecycle } from './review-lifecycle-contracts'
import { specs as designer } from './review-designer-contracts'
import { specs as obligations } from './review-obligations-contracts'
import { specs as campaigns } from './review-campaigns-contracts'
import { specs as reports } from './review-reports-contracts'
import { specs as research } from './review-research-contracts'
import { specs as feedback } from './review-feedback-contracts'
import { specs as monitoring } from './review-monitoring-contracts'
import { specs as gallery } from './review-gallery-contracts'
import { specs as handoffs } from './review-handoffs-contracts'
import { specs as formulation } from './review-formulation-contracts'
import { specs as activity } from './review-activity-contracts'
import { specs as search } from './collection-search-contracts'
const specs = { search, activity, formulation, gallery, handoffs, reports, research, feedback, monitoring, lifecycle, designer, obligations, campaigns, calendar, health, therapy, husbandry }
export const reviews = (Object.keys(specs) as (keyof typeof specs)[]).flatMap((domain) =>
  specs[domain].map((spec) => ({ ...spec, domain }))
)
export const identifiers = (s: Spec) => (s.output ? [s.id] : [s.id + '.preview', s.id + '.commit'])
export function reviewSpec(operation: string) {
  return reviews.find((s) => identifiers(s).includes(operation))
}
export function careAttestation(operation: string, params: unknown) {
  const confirm = reviewSpec(operation)?.confirm
  return typeof confirm === 'function' ? confirm(params as Record<string, unknown>) : confirm ?? null
}
