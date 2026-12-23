export type AiModelPricing = {
  inputPerMillion: number
  cachedInputPerMillion?: number
  outputPerMillion: number
}

export const AI_MODEL_PRICING: Record<string, AiModelPricing> = {
  // Responses Standard short-context USD rates, verified 2026-12-21.
  'gpt-6-luna': { inputPerMillion: 0.10, cachedInputPerMillion: 0.01, outputPerMillion: 0.50 },
  'gpt-6.1-terra': { inputPerMillion: 1, cachedInputPerMillion: 0.05, outputPerMillion: 5 },
  'gpt-5.4-mini': { inputPerMillion: 0.75, cachedInputPerMillion: 0.075, outputPerMillion: 4.50 },
  'gpt-5.4': { inputPerMillion: 2.50, cachedInputPerMillion: 0.25, outputPerMillion: 15.00 },
  'gpt-5.5': { inputPerMillion: 5.00, cachedInputPerMillion: 0.50, outputPerMillion: 30.00 },
  'gpt-5.6-luna': { inputPerMillion: 0.20, cachedInputPerMillion: 0.02, outputPerMillion: 1.20 },
  'gpt-5.6-terra': { inputPerMillion: 2.00, cachedInputPerMillion: 0.20, outputPerMillion: 12.00 },
  'gpt-5.6-sol': { inputPerMillion: 4.00, cachedInputPerMillion: 0.40, outputPerMillion: 20.00 },
}

export const DEFAULT_AI_MODEL_PRICING: AiModelPricing = { inputPerMillion: 2.50, cachedInputPerMillion: 0.25, outputPerMillion: 15.00 }
export const WEB_SEARCH_CALL_DOLLARS = 10 / 1000
export const WEB_SEARCH_PREVIEW_REASONING_CALL_DOLLARS = 10 / 1000
export const WEB_SEARCH_PREVIEW_NON_REASONING_CALL_DOLLARS = 25 / 1000

export function aiModelPricing(model?: string | null) {
  return model ? AI_MODEL_PRICING[model] || DEFAULT_AI_MODEL_PRICING : DEFAULT_AI_MODEL_PRICING
}

export function isReasoningModel(model?: string | null) {
  const normalized = (model || '').toLowerCase()
  return normalized.startsWith('gpt-5') || normalized.startsWith('gpt-6') || /^o\d/.test(normalized)
}

export function estimateAiCostDollars(inputTokens: number, outputTokens: number, model?: string | null, cachedInputTokens = 0) {
  const pricing = aiModelPricing(model)
  const cached = Math.max(0, Math.min(inputTokens, cachedInputTokens))
  const uncached = Math.max(0, inputTokens - cached)
  return (uncached / 1_000_000) * pricing.inputPerMillion
    + (cached / 1_000_000) * (pricing.cachedInputPerMillion ?? pricing.inputPerMillion)
    + (Math.max(0, outputTokens) / 1_000_000) * pricing.outputPerMillion
}

export function webSearchToolCostDollars(input: {
  webSearchCalls?: number | null
  webSearchPreviewCalls?: number | null
}, model?: string | null) {
  const webSearchCost = Math.max(0, input.webSearchCalls || 0) * WEB_SEARCH_CALL_DOLLARS
  const previewRate = isReasoningModel(model)
    ? WEB_SEARCH_PREVIEW_REASONING_CALL_DOLLARS
    : WEB_SEARCH_PREVIEW_NON_REASONING_CALL_DOLLARS
  return webSearchCost + Math.max(0, input.webSearchPreviewCalls || 0) * previewRate
}

export function tokenUsageCostDollars(usage: {
  inputTokens?: number | null
  cachedInputTokens?: number | null
  outputTokens?: number | null
}, model?: string | null) {
  return estimateAiCostDollars(usage.inputTokens || 0, usage.outputTokens || 0, model, usage.cachedInputTokens || 0)
}

export const MAX_CACHE_WRITE_PREMIUM = 1.5

// GPT-6 cache writes are included in input_tokens. Add only the premium.
// Missing TTL detail is priced at the higher rate. Inconsistent totals must
// fall back to the held amount rather than appearing cheaper than measured.
export function cacheWritePremium(details: unknown, uncached: number) {
  if (details == null) return 0
  if (typeof details !== 'object' || Array.isArray(details)) return null
  const d = details as Record<string, unknown>
  const split = d.cache_write_tokens_details as Record<string, unknown> | undefined
  if (split != null && (typeof split !== 'object' || Array.isArray(split))) return null
  const total = d.cache_write_tokens ?? 0
  const short = split?.ttl_30m_tokens ?? 0
  const long = split?.ttl_12h_tokens ?? 0
  const valid = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
  if (!valid(total) || !valid(short) || !valid(long) || short + long > total || total > uncached) return null
  return short * 0.25 + (total - short) * MAX_CACHE_WRITE_PREMIUM
}

export function deferredCostMicros(
  model: string, input: number, cached: number, output: number, calls: number,
  tokenFactor: number, premiumInput: number
) {
  const long = input > 272000
  const price = aiModelPricing(model)
  const inputCost = (input - cached + premiumInput) * price.inputPerMillion +
    cached * (price.cachedInputPerMillion ?? price.inputPerMillion)
  const tokens = inputCost * (long ? 2 : 1) + output * price.outputPerMillion * (long ? 1.5 : 1)
  return Math.ceil(tokens * tokenFactor + calls * WEB_SEARCH_CALL_DOLLARS * 1e6)
}

export function aiUsageCostDollars(usage: {
  inputTokens?: number | null
  cachedInputTokens?: number | null
  outputTokens?: number | null
  webSearchCalls?: number | null
  webSearchPreviewCalls?: number | null
}, model?: string | null) {
  if ((model || '').startsWith('omni-moderation') || (model || '').startsWith('text-moderation')) return 0
  return tokenUsageCostDollars(usage, model) + webSearchToolCostDollars(usage, model)
}
