import { IntegrationError } from './contracts'

// Only stable domain codes, never exception details or submitted values.
export function failureDetails(error: unknown, requestId: string) {
  const { status, code } = error instanceof IntegrationError ? error : { status: 500, code: 'internal_error' }
  const advice = () => {
    if (status === 410 || code === 'idempotency_conflict')
      return { stage: 'receipt', retry: 'reconcile_before_new_request' }
    if (status === 429)
      return { stage: 'rate_limit', retry: 'wait_then_repeat_exact_request', retryAfterSeconds: 60 }
    if (status === 401) return { stage: 'authentication', retry: 'reauthorize' }
    if (status === 403 || status === 404)
      return { stage: 'access_or_selection', retry: 'check_access_and_selection' }
    if (status === 408 || status >= 500)
      return { stage: 'transport_or_execution', retry: 'backoff_then_repeat_exact_request' }
    if (code === 'approval_required' || code === 'confirmation_required') return { stage: 'review', retry: 'await_human_approval' }
    if (code === 'assessment_changed' || code.includes('cursor') || code.includes('fingerprint'))
      return { stage: 'continuation', retry: 'restart_query' }
    if (status === 409 || /preview|stale|changed/.test(code))
      return { stage: 'state', retry: 'reread_and_review' }
    return { stage: 'validation', retry: 'correct_request' }
  }
  return { status, code, requestId, ...advice() }
}
