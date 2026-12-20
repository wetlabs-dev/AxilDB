import type { DB, Context } from './record-contracts'
import { version, type Proposal } from './record-review'
import { fail } from './contracts'
import { requireCollectionScope } from './mutations'
import { operations } from './registry'
import { decide } from '../collection-intelligence'
import { proposal } from './intelligence-contracts'
import { attribution } from './health-records'
import * as s from './review-feedback-contracts'
import type * as config from './audit-contracts'

type Change = ReturnType<
  (typeof config.guide | typeof config.override | typeof config.stop | typeof config.researchJob)['parse']
>
export async function linkImplementation(db: DB, p: Change, previewId: string, approvedAt: Date, id: string) {
  const row = await db.aiCuratorSuggestion.findFirstOrThrow({
    where: {
      id: p.recommendationId!,
      collectionId: p.collectionId,
      status: 'ACCEPTED',
      phase: 'COLLECTION_INTELLIGENCE',
      suggestionType: 'ADVICE',
      targetEntityId: null,
    },
    select: { id: true, updatedAt: true, plantDefinitionId: true },
  })
  const target =
    'kind' in p
      ? { kind: 'RESEARCH_JOB', id }
      : 'dimension' in p
      ? { kind: 'GUIDE', id, dimension: p.dimension, min: p.min, max: p.max }
      : 'watchId' in p
      ? { kind: 'WATCH_ENDED', id, plantInstanceId: p.plantInstanceId }
      : p.change === 'CLEAR'
      ? { kind: 'OVERRIDE_CLEARED', id, plantInstanceId: p.plantInstanceId, activity: p.activity }
      : {
          kind: 'OVERRIDE_SET',
          id,
          plantInstanceId: p.plantInstanceId,
          activity: p.activity,
          interval: p.interval,
          unit: p.unit,
        }
  const currentValue = s.link.parse({
    version: 1,
    definitionId: row.plantDefinitionId,
    target,
    approvedAt: approvedAt.toISOString(),
    committedAt: new Date().toISOString(),
  })
  await db.aiCuratorSuggestion.update({
    where: { id: row.id, updatedAt: row.updatedAt, targetEntityId: null },
    data: { targetEntityId: previewId, targetEntityType: 'IMPLEMENTATION', currentValue },
  })
}

const fields = { id: true, status: true, updatedAt: true } as const
const reference = (row: { id: string; status: string; updatedAt: Date }) => ({
  id: row.id,
  status: s.proposalStatus.catch('UNKNOWN').parse(row.status),
  updatedAt: row.updatedAt.toISOString(),
})
async function recommendation(
  db: DB,
  ctx: Context,
  { collectionId, id }: { collectionId: string; id: string }
) {
  const row = await db.aiCuratorSuggestion.findFirst({
    where: {
      id,
      collectionId,
      phase: 'COLLECTION_INTELLIGENCE',
      suggestionType: 'ADVICE',
      plantDefinition: { collectionId },
    },
    select: {
      ...fields,
      plantDefinitionId: true,
      targetEntityId: true,
      targetEntityType: true,
      currentValue: true,
      suggestedValue: true,
      targetField: true,
      reviewNote: true,
      expiresAt: true,
    },
  })
  if (!row || !row.plantDefinitionId) return fail(404, 'recommendation_unavailable')
  const advice = proposal.parse(row.suggestedValue)
  const definitionId = row.plantDefinitionId
  if (advice.definitionId !== definitionId || advice.topic !== row.targetField)
    return fail(409, 'recommendation_target_mismatch')

  const referral = await db.careCadenceProposal.findFirst({
    where: {
      recoveryKey: 'advice:' + id,
      plantDefinitionId: definitionId,
      source: 'AI_RESEARCH',
      provider: 'External integration',
    },
    select: fields,
  })
  const parsed = s.link.safeParse(row.currentValue)
  const link =
    row.targetEntityType === 'IMPLEMENTATION' &&
    row.targetEntityId &&
    parsed.success &&
    parsed.data.definitionId === definitionId
      ? parsed.data
      : null

  // A reference to an implementation is not authority to see its underlying domain.
  const sources = new Set<string>()
  if (referral) sources.add('intelligence.curator.read')
  if (link) {
    switch (link.target.kind) {
      case 'GUIDE':
        sources.add('intelligence.environment.read')
        break
      case 'RESEARCH_JOB':
        sources.add('intelligence.research.results.read')
        break
      default:
        sources.add('care.inspections.read')
    }
  }
  for (const name of sources) {
    const op = operations.find((o) => o.id === name)
    if (!op) return fail(403, 'operation_denied')
    await requireCollectionScope(db, ctx, op, collectionId)
    for (const dep of op.dependencies ?? []) sources.add(dep)
  }
  return { row, definitionId, advice, referral, link }
}

// Recheck conditional source grants even when a retry would return a cached receipt.
export async function feedbackAccess(db: DB, ctx: Context, input: unknown) {
  await recommendation(db, ctx, s.feedback.parse(input))
}

async function implementation(
  db: DB,
  collectionId: string,
  record: Awaited<ReturnType<typeof recommendation>>,
  reviewState?: unknown[]
) {
  const { row, definitionId, link, referral, advice } = record
  const empty = {
    execution: 'NONE',
    approvedAt: null,
    committedAt: null,
    target: null,
    result: 'NONE',
    jobStatus: null,
    proposals: [],
    hasMoreProposals: false,
  }
  if (!row.targetEntityId) {
    if (!referral) return empty
    if (advice.topic !== 'CARE' || !advice.cadence) return fail(409, 'recommendation_target_mismatch')
    return {
      ...empty,
      execution: 'REFERRED',
      target: { kind: 'CADENCE_PROPOSAL', id: referral.id },
      result: 'PROPOSAL',
      proposals: [reference(referral)],
    }
  }
  // Old links only retained a preview ID. Never guess the record from a similar change.
  const missing = { ...empty, execution: 'COMMITTED', result: 'UNAVAILABLE' }
  if (!link || referral) return missing
  const { approvedAt, committedAt, target } = link
  const current = { ...empty, execution: 'COMMITTED', approvedAt, committedAt, target, result: 'CURRENT' }
  const plant = { collectionId, plantDefinitionId: definitionId, status: 'ACTIVE' }
  const id = target.id
  if (target.kind === 'RESEARCH_JOB') {
    if (advice.topic !== 'RESEARCH') return missing
    const job = await db.aiCuratorJob.findFirst({
      where: {
        id,
        collectionId,
        plantDefinitionId: definitionId,
        jobType: 'CADENCE_RESEARCH',
        targetField: 'careCadences',
        targetEntityType: 'PLANT_DEFINITION',
        targetEntityId: definitionId,
      },
      select: {
        status: true,
        updatedAt: true,
        cadenceProposals: {
          where: { plantDefinitionId: definitionId },
          select: fields,
          orderBy: { id: 'asc' },
          take: 26,
        },
      },
    })
    if (!job) return missing
    reviewState?.push(job.updatedAt)
    return {
      ...current,
      execution: 'QUEUED_FOR_RESEARCH',
      result: 'JOB',
      jobStatus: s.jobStatus.catch('UNKNOWN').parse(job.status),
      proposals: job.cadenceProposals.slice(0, 25).map(reference),
      hasMoreProposals: job.cadenceProposals.length > 25,
    }
  }
  if (target.kind === 'GUIDE') {
    if (advice.topic !== 'ENVIRONMENT') return missing
    const guide = await db.plantHusbandryGuide.findFirst({
      where: { id, collectionId, plantDefinitionId: definitionId, sourcePlantDefinitionId: null },
      select: {
        updatedAt: true,
        environmentTemperatureMinC: true,
        environmentTemperatureMaxC: true,
        environmentHumidityMinPercent: true,
        environmentHumidityMaxPercent: true,
      },
    })
    if (!guide) return missing
    reviewState?.push(guide.updatedAt)
    const [min, max] =
      target.dimension === 'humidity'
        ? [guide.environmentHumidityMinPercent, guide.environmentHumidityMaxPercent]
        : [guide.environmentTemperatureMinC, guide.environmentTemperatureMaxC]
    return { ...current, result: min === target.min && max === target.max ? 'CURRENT' : 'CHANGED' }
  }
  if (advice.topic !== 'CARE') return missing
  const { plantInstanceId } = target
  if (target.kind === 'WATCH_ENDED') {
    const watch = await db.inspectionWatch.findFirst({
      where: { id, plantInstanceId, plant },
      select: { endedAt: true },
    })
    reviewState?.push(watch)
    return watch ? { ...current, result: watch.endedAt ? 'CURRENT' : 'CHANGED' } : missing
  }
  const instance = await db.plantInstance.findFirst({
    where: { id: plantInstanceId, ...plant },
    select: { updatedAt: true, careCadenceOverrides: { where: { activity: target.activity }, take: 1 } },
  })
  if (!instance) return missing
  reviewState?.push(instance)
  const [setting] = instance.careCadenceOverrides
  if (target.kind === 'OVERRIDE_CLEARED') return { ...current, result: setting ? 'CHANGED' : 'CURRENT' }
  if (!setting || setting.id !== id) return missing
  return {
    ...current,
    result:
      setting.mode === 'OVERRIDE' && setting.interval === target.interval && setting.unit === target.unit
        ? 'CURRENT'
        : 'CHANGED',
  }
}

export async function read(db: DB, ctx: Context, _op: string, input: unknown) {
  const query = s.trace.parse(input)
  const { collectionId, id, offset, limit } = query
  const record = await recommendation(db, ctx, query)
  const { row, definitionId, advice } = record
  const where = {
    collectionId,
    entityType: 'AiCuratorSuggestion',
    entityId: id,
    action: 'INTELLIGENCE_REVIEW',
  }
  const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }]
  const select = { id: true, summary: true, userId: true, createdAt: true }
  const decision = await db.auditLog.findFirst({
    where: { ...where, summary: { in: s.decision.options } },
    orderBy,
    select,
  })
  const revisions = await db.auditLog.findMany({
    where: { ...where, summary: { in: s.outcome.options } },
    orderBy,
    skip: offset,
    take: limit + 1,
    select,
  })
  return {
    id,
    definitionId,
    topic: advice.topic,
    updatedAt: row.updatedAt.toISOString(),
    review: {
      status:
        row.status === 'SNOOZED' && row.expiresAt && row.expiresAt <= new Date() ? 'REVIEW' : row.status,
      decidedAt: decision?.createdAt.toISOString() ?? null,
      reviewer: attribution(ctx, decision?.userId ?? null),
    },
    implementation: await implementation(db, collectionId, record),
    latestFeedback: row.reviewNote,
    feedback: revisions.slice(0, limit).map((r) => ({
      id: r.id,
      outcome: r.summary,
      reviewer: attribution(ctx, r.userId),
      recordedAt: r.createdAt.toISOString(),
    })),
    hasMore: revisions.length > limit,
  }
}

export async function review(db: DB, ctx: Context, _op: string, input: unknown): Promise<Proposal> {
  const p = s.feedback.parse(input)
  const record = await recommendation(db, ctx, p)
  const { row, advice } = record
  version(row, p.expectedUpdatedAt)
  if (row.status !== 'ACCEPTED') return fail(409, 'accepted_recommendation_required')
  const reviewState: unknown[] = []
  const trace = await implementation(db, p.collectionId, record, reviewState)
  return {
    state: { row, trace, reviewState },
    summary: [
      'Accepted advice · ' + advice.title,
      'Definition · ' + record.definitionId + ' · ' + advice.topic,
      'Previous feedback · ' + (row.reviewNote ?? 'None'),
      'Implementation · ' + trace.execution + ' · ' + trace.result,
    ],
    warnings: [
      'Feedback leaves the browser decision and all botanical records unchanged. It does not certify care or implementation.',
    ],
    save: async (previewId) => {
      await decide(db, p.collectionId, ctx.user.id, p.id, p.expectedUpdatedAt, p.outcome, previewId)
      return { id: p.id }
    },
  }
}
