import type { Prisma } from '@prisma/client'

type DB = Prisma.TransactionClient
export const reviewedResearchReason = 'Research missing care cadences after integration review'
export const reviewedDefinitionReason = 'Definition research after signed integration review'
const terminalJobs = ['COMPLETED', 'SKIPPED', 'CANCELLED', 'EXPIRED', 'FAILED'] as const
export const jobStatuses = [
  'QUEUED',
  'RUNNING',
  'DEFERRED',
  'WAITING_FOR_HUMAN',
  ...terminalJobs,
  'UNKNOWN',
] as const
export const decisions = [
  'PENDING',
  'APPROVED',
  'ACCEPTED',
  'REJECTED',
  'SUPERSEDED',
  'EXPIRED',
  'FAILED',
  'UNKNOWN',
] as const
export const proposalSources = [
  'AI_RESEARCH',
  'CADENCE_CALIBRATION',
  'BULK_RESEARCH',
  'LEGACY_RECOVERY',
  'MAGIC_FILL',
  'UNKNOWN',
] as const

// Only emit static categories, including when a provider body is embedded in the diagnostic.
export function deferral(reason: string) {
  if (/OPENAI_API_KEY/.test(reason))
    return ['PROVIDER_UNAVAILABLE', 'Provider configuration missing'] as const
  if (/participating|disabled for this collection/i.test(reason))
    return ['DISABLED', 'Collection participation disabled'] as const
  if (/budget/i.test(reason)) return ['BUDGET', 'Budget limit'] as const
  if (/429|rate limit/i.test(reason)) return ['RATE_LIMIT', 'Provider rate limit'] as const
  if (/timeout|timed out/i.test(reason)) return ['TIMEOUT', 'Provider timeout'] as const
  if (/permission denied/i.test(reason)) return ['ACCESS', 'Worker permissions require review'] as const
  if (/lease expired/i.test(reason)) return ['LEASE_EXPIRED', 'Worker lease expired'] as const
  if (/json|response|schema/i.test(reason))
    return ['RESPONSE', 'Provider response validation failed'] as const
  return ['RETRY', 'Retry pending · review administrator diagnostics'] as const
}

// Preserve exact public citations or withhold them. Never truncate a URL into a different resource.
export function researchSources(raw: Prisma.JsonValue) {
  const sources: string[] = []
  if (!Array.isArray(raw)) return sources
  for (const ref of raw) {
    if (!ref || typeof ref !== 'object' || Array.isArray(ref)) continue
    const url = ref.url
    if (
      typeof url !== 'string' ||
      url.length > 400 ||
      !/^https:\/\/[^/]+/.test(url) ||
      /[\\\s@?#]/.test(url) ||
      !URL.canParse(url)
    )
      continue
    sources.push(url)
    if (sources.length === 5) break
  }
  return sources
}

const jobFields = {
  id: true,
  collectionId: true,
  plantDefinitionId: true,
  jobType: true,
  reason: true,
  status: true,
  attempts: true,
  maxAttempts: true,
  lastAttemptAt: true,
  nextRetryAt: true,
  blockingReason: true,
  createdAt: true,
  updatedAt: true,
  completedAt: true,
} as const
type Job = Prisma.AiCuratorJobGetPayload<{ select: typeof jobFields }>

function jobSummary(row: Job) {
  const status = jobStatuses.find((value) => value === row.status) ?? 'UNKNOWN'
  const blocked = status === 'DEFERRED' || status === 'WAITING_FOR_HUMAN'
  const code = blocked ? deferral(row.blockingReason ?? '')[0] : null
  return {
    jobId: row.id,
    collectionId: row.collectionId,
    definitionId: row.plantDefinitionId,
    kind: /^[A-Z][A-Z0-9_]{0,99}$/.test(row.jobType) ? row.jobType : 'UNKNOWN',
    // Legacy individual requests share a reason with browser work. Never infer the initiator.
    origin:
      (row.jobType === 'CADENCE_RESEARCH' && row.reason === reviewedResearchReason) || row.reason === reviewedDefinitionReason
        ? 'REVIEWED_INTEGRATION'
        : row.jobType === 'CADENCE_BULK_RESEARCH'
        ? 'BULK_RESEARCH'
        : row.jobType === 'CADENCE_CALIBRATION'
        ? 'CALIBRATION'
        : 'UNKNOWN',
    status,
    terminal: terminalJobs.some((value) => value === status),
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    lastAttemptAt: row.lastAttemptAt?.toISOString() ?? null,
    retryAt: status === 'DEFERRED' ? row.nextRetryAt?.toISOString() ?? null : null,
    reasonCode: status === 'WAITING_FOR_HUMAN' && code === 'RETRY' ? 'HUMAN_REVIEW' : code,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  }
}

function localJobs(collectionId: string): Prisma.AiCuratorJobWhereInput {
  return { collectionId, OR: [{ plantDefinitionId: null }, { plantDefinition: { collectionId } }] }
}

export async function researchJobs(
  db: DB,
  input: { collectionId: string; definitionId?: string; jobId?: string; afterJobId?: string; limit: number }
) {
  const { collectionId, jobId, definitionId, afterJobId, limit } = input
  const where = { ...localJobs(collectionId), plantDefinitionId: definitionId }
  // Revalidate the cursor within the same scope before using it as a sort boundary.
  if (
    afterJobId &&
    !(await db.aiCuratorJob.findFirst({ where: { ...where, id: afterJobId }, select: { id: true } }))
  )
    return null
  const rows = await db.aiCuratorJob.findMany({
    where: { ...where, id: jobId },
    ...(afterJobId ? { cursor: { id: afterJobId }, skip: 1 } : {}),
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    select: jobFields,
  })
  if (jobId && !rows.length) return null
  return {
    items: rows.slice(0, limit).map(jobSummary),
    nextAfterJobId: rows.length > limit ? rows[limit - 1].id : null,
  }
}

const reviewFields = { id: true, status: true, updatedAt: true, reviewedAt: true } as const
function review(
  row: { id: string; status: string; updatedAt: Date; reviewedAt: Date | null },
  references: Prisma.JsonValue
) {
  return {
    id: row.id,
    decision: decisions.find((value) => value === row.status) ?? 'UNKNOWN',
    version: row.updatedAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    sources: researchSources(references),
  }
}

export async function researchResults(
  db: DB,
  input: { collectionId: string; jobId: string; afterProposalId?: string; limit: number }
) {
  const { collectionId, jobId, afterProposalId, limit } = input
  const job = await db.aiCuratorJob.findFirst({
    where: { ...localJobs(collectionId), id: jobId },
    select: jobFields,
  })
  if (!job) return null
  const plantDefinitionId = job.plantDefinitionId
  // Suggestions are one-to-one with their job. Never project advice, payloads, notes or provider text.
  const suggestion = await db.aiCuratorSuggestion.findFirst({
    where: {
      jobId,
      plantDefinitionId,
      collectionId,
      phase: { in: ['ENRICHMENT', 'REVIEW', 'STEWARDSHIP'] },
      suggestionType: job.jobType,
    },
    select: { ...reviewFields, confidence: true, supportingReferences: true, expiresAt: true },
  })
  const where = {
    jobId,
    plantDefinitionId: plantDefinitionId ?? undefined,
    plantDefinition: { collectionId },
  }
  if (
    afterProposalId &&
    (!plantDefinitionId ||
      !(await db.careCadenceProposal.findFirst({
        where: { ...where, id: afterProposalId },
        select: { id: true },
      })))
  )
    return null
  const rows = plantDefinitionId
    ? await db.careCadenceProposal.findMany({
        where,
        ...(afterProposalId ? { cursor: { id: afterProposalId }, skip: 1 } : {}),
        orderBy: { id: 'asc' },
        take: limit + 1,
        select: {
          ...reviewFields,
          activity: true,
          applicability: true,
          interval: true,
          unit: true,
          confidence: true,
          source: true,
          sourceReferences: true,
          researchedAt: true,
          approvedInterval: true,
          approvedUnit: true,
        },
      })
    : []
  return {
    job: jobSummary(job),
    suggestion: suggestion
      ? {
          ...review(suggestion, suggestion.supportingReferences),
          confidence: suggestion.confidence,
          expiresAt: suggestion.expiresAt?.toISOString() ?? null,
        }
      : null,
    proposals: rows.slice(0, limit).map((row) => ({
      ...review(row, row.sourceReferences),
      source: proposalSources.find((value) => value === row.source) ?? 'UNKNOWN',
      researchedAt: row.researchedAt.toISOString(),
      activity: row.activity,
      applicability: row.applicability,
      interval: row.interval,
      unit: row.unit,
      confidence: row.confidence,
      approvedInterval: row.status === 'APPROVED' ? row.approvedInterval : null,
      approvedUnit: row.status === 'APPROVED' ? row.approvedUnit : null,
    })),
    nextAfterProposalId: rows.length > limit ? rows[limit - 1].id : null,
  }
}
