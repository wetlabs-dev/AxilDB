import { openStatuses } from '@/lib/plant-issues'
import { visibleApplications } from '@/lib/protocols/plan-scope'
import { filterAuthorizedCare } from '@/lib/protocols/authority'
import { activeProtocolCare } from '@/lib/inspections'
import {
  comparisons,
  drill,
  pest,
  attentionFingerprint,
  missingSources,
} from './collection-audit'
import * as audit from './integrations/audit-contracts'
import { careTaskTypes } from './care-queue'
import { inspectionActivities, inspectionCadence } from './inspections'
import { cadenceDueAt } from './care-cadences'
import { dateInputValue, addCalendarDays } from './time'
import type { Prisma } from '@prisma/client'
import { createHash } from 'node:crypto'
import { getCareQueue } from './care-queue'
import { timeZoneForPreference } from './time'
import { fail } from './integrations/contracts'
import * as schema from './integrations/intelligence-contracts'
type DB = Prisma.TransactionClient
type Metric = ReturnType<typeof schema.metric.parse>
const hash = (data: unknown) =>
  createHash('sha256').update(JSON.stringify(data)).digest('hex')
function report(metrics: Metric[], ...limitations: string[]) {
  return { metrics, limitations, fingerprint: hash(metrics) }
}
function metric(
  measure: string,
  count: number,
  sample: number,
  interpretation: string
) {
  return { measure, count, sample, interpretation }
}
export async function attention(db: DB, collectionId: string) {
  const where = { collectionId, status: 'ACTIVE' }
  const active = await db.plantInstance.count({ where })
  const count = (filter: Prisma.PlantInstanceWhereInput) =>
    db.plantInstance.count({ where: { ...where, ...filter } })
  const reportData = report(
    [
      metric(
        'No inspection profile',
        await count({
          inspectionProfileId: null,
          plantDefinition: { collectionId, inspectionProfileId: null },
        }),
        active,
        'Individual cadences may already cover these plants. Check inspection planning.'
      ),
      metric(
        'Missing locations',
        await count({ currentLocationId: null }),
        active,
        'Assign a location before evaluating environmental fit.'
      ),
      metric(
        'Open or recurring issues',
        await count({
          issues: { some: { status: { in: openStatuses } } },
        }),
        active,
        'Review observations before considering treatment.'
      ),
      metric(
        'Repotting queue',
        await count({ repottingQueueItems: { some: { status: 'QUEUED' } } }),
        active,
        'Check suitability and timing before repotting.'
      ),
      metric(
        'Sport candidates',
        await count({ isSportCandidate: true }),
        active,
        'Compare repeated observations before confirming stability.'
      ),
    ],
    'Counts cover active accessions. Categories may overlap. Missing configuration may be intentional.'
  )
  return {
    ...reportData,
    fingerprint: await attentionFingerprint(db, collectionId),
    metrics: reportData.metrics.map((m, i) => ({
      ...m,
      key: ['profile', 'placement', 'issues', 'repotting', 'sports'][i],
    })),
  }
}
export async function summary(db: DB, collectionId: string) {
  const where = { collectionId }
  const total = await db.plantInstance.count({ where })
  const definitions = await db.plantDefinition.count({ where })
  return report(
    [
      metric(
        'Active accessions',
        await db.plantInstance.count({ where: { ...where, status: 'ACTIVE' } }),
        total,
        'All recorded accessions form the comparison group.'
      ),
      metric(
        'Definitions in use',
        await db.plantDefinition.count({
          where: {
            ...where,
            instances: { some: { collectionId, status: 'ACTIVE' } },
          },
        }),
        definitions,
        'Definitions represented by active plants.'
      ),
    ],
    'Accession counts do not establish survival rates.'
  )
}
export async function history(db: DB, collectionId: string, userId: string) {
  const where = { collectionId }
  const plant = { collectionId }
  const blooms = await db.bloomEvent.count({
    where: { collectionId, plantInstance: plant },
  })
  const methods = await db.propagationEvent.groupBy({
    by: ['method', 'successStatus'],
    where,
    _count: true,
    orderBy: [{ method: 'asc' }, { successStatus: 'asc' }],
    take: 100,
  })
  const issues = await db.plantIssue.groupBy({
    by: ['category', 'status'],
    where: { plant },
    _count: true,
    orderBy: [{ category: 'asc' }, { status: 'asc' }],
    take: 100,
  })
  const outcomeScope = {collectionId, application: {collectionId, voidedAt:null,
    plantInstance:{collectionId}, ...visibleApplications(userId)}}
  const treatments = await db.treatmentApplicationOutcome.groupBy({
    by: ['effectiveness'],
    where: outcomeScope,
    _count: true,
    orderBy: { effectiveness: 'asc' },
    take: 50,
  })
  const issueCount = await db.plantIssue.count({ where: { plant } })
  const treatmentCount = await db.treatmentApplicationOutcome.count({ where: outcomeScope })
  const propagationCount = await db.propagationEvent.count({ where })
  return report(
    [
      metric(
        'Open blooms',
        await db.bloomEvent.count({
          where: { collectionId, plantInstance: plant, bloomEndDate: null },
        }),
        blooms,
        'Check for unrecorded bloom endings.'
      ),
      ...methods.map((m) =>
        metric(
          'Propagation · ' + m.method + ' · ' + m.successStatus,
          m._count,
          propagationCount,
          'Recorded outcome by method.'
        )
      ),
      ...issues.map((m) =>
        metric(
          'Issue · ' + m.category + ' · ' + m.status,
          m._count,
          issueCount,
          'Review recurring categories for inspection priorities.'
        )
      ),
      ...treatments.map((m) =>
        metric(
          'Treatment · ' + m.effectiveness,
          m._count,
          treatmentCount,
          'Reported effectiveness only.'
        )
      ),
    ],
    'All recorded history, including inactive plants. Repeated events may describe one plant. No causal inference. At most 100 groups per domain and 50 treatment groups.'
  )
}
export async function acquisitions(db: DB, collectionId: string) {
  const where = { collectionId, acquisitionStatus: 'WISHLIST' as const }
  const total = await db.plantDefinition.count({ where })
  const purchases = await db.plantAcquisitionRecord.count({
    where: { collectionId },
  })
  const missing = await missingSources(db, collectionId)
  const data = report(
    [
      metric(
        'Wishlist overlap',
        await db.plantDefinition.count({
          where: {
            ...where,
            instances: { some: { collectionId, status: 'ACTIVE' } },
          },
        }),
        total,
        'Check whether already represented definitions still belong on the wishlist.'
      ),
      metric(
        'Acquisitions without a source',
        missing.items.length,
        purchases,
        'Review provenance before relying on acquisition history.'
      ),
    ],
    'Exact local definition matches only. No price or seller assessment.'
  )
  return { ...data, fingerprint: missing.fingerprint }
}
export async function environment(db: DB, collectionId: string) {
  const { rows, fingerprint } = await comparisons(db, collectionId)
  const metrics = (['temperature', 'humidity'] as const).map((k) => {
    const eligible = rows.filter((r) => r[k].result !== 'excluded')
    return {
      ...metric(
        (k === 'humidity' ? 'Humidity' : 'Temperature') + ' range mismatch',
        eligible.filter((r) => r[k].result === 'affected').length,
        eligible.length,
        'Verify measurements before moving plants.'
      ),
      key: k,
    }
  })
  return {
    metrics,
    fingerprint,
    limitations: [
      `Of ${rows.length} active plants, incomplete or inverted ranges are excluded separately. Location bounds inherit independently. Verify recorded conditions.`,
    ],
  }
}
export async function workload(
  db: DB,
  collectionId: string,
  userId: string,
  capacity: number,
  now = new Date()
) {
  if (
    (await db.plantInstance.count({
      where: { collectionId, status: 'ACTIVE' },
    })) > 5000
  )
    return fail(422, 'collection_too_large_for_queue')
  const collection = await db.collection.findUniqueOrThrow({
    where: { id: collectionId },
  })
  const timezone = timeZoneForPreference(
    await db.emailPreference.findUnique({ where: { userId } })
  )
  const items = await getCareQueue(db, {
    collectionId,
    collectionSlug: collection.slug,
    userId,
    timezone,
    persistQuietPlan: false,
    scopedWorkflowReads: true,
    now,
  })
  const today = dateInputValue(now, timezone)
  const due = items.filter((i) => !i.quietToday && !i.schedulingConflict && dateInputValue(i.dueAt, timezone) <= today)
  const checks = due.filter(
    (i) =>
      ['HEALTH_CHECK', 'PEST_CHECK'].includes(i.taskType) &&
      i.key === i.taskType + ':' + i.plantInstanceId
  )
  const profiles = await db.plantInstance.findMany({
    where: {
      collectionId,
      id: { in: [...new Set(checks.map((i) => i.plantInstanceId!))] },
    },
    select: {
      id: true,
      inspectionProfile: { select: { coordinate: true } },
      plantDefinition: {
        select: { inspectionProfile: { select: { coordinate: true } } },
      },
    },
  })
  const coordinate = new Map(
    profiles.map((p) => [
      p.id,
      (p.inspectionProfile ?? p.plantDefinition.inspectionProfile)
        ?.coordinate ?? true,
    ])
  )
  const sessions = new Set(
    checks.map((i) =>
      collection.inspectionCombined && coordinate.get(i.plantInstanceId!)
        ? i.plantInstanceId
        : i.key
    )
  )
  const fertilizer = items.filter((i) => i.taskType === 'FERTILIZE')
  return report(
    [
      metric(
        'Overdue tasks',
        items.filter((i) => dateInputValue(i.dueAt, timezone) < today).length,
        items.length,
        'Includes missed care held during Quiet Days.'
      ),
      metric(
        'Due today',
        due.filter((i) => dateInputValue(i.dueAt, timezone) === today).length,
        items.length,
        'Excludes earlier dates.'
      ),
      metric(
        'Upcoming',
        items.filter((i) => !i.schedulingConflict && dateInputValue(i.dueAt, timezone) > today).length,
        items.length,
        'Later queue dates.'
      ),
      metric(
        'Scheduling conflicts',
        items.filter((i) => i.schedulingConflict).length,
        items.length,
        'These open tasks need a date review before scheduling.'
      ),
      metric(
        'Inspection sessions',
        sessions.size,
        checks.length,
        'Due and overdue routine checks grouped by profile preference.'
      ),
      ...careTaskTypes.map((k) =>
        metric(
          k,
          items.filter((i) => i.taskType === k).length,
          items.length,
          'Routine queue tasks.'
        )
      ),
      metric(
        'Fertilizing without a recipe',
        fertilizer.filter((i) => !i.fertilizerRecipeId).length,
        fertilizer.length,
        'Review effective recipe assignments.'
      ),
      metric(
        'Tasks beyond capacity',
        Math.max(0, items.length - capacity),
        items.length,
        `At ${capacity} tasks per session, allow ${Math.ceil(
          items.length / capacity
        )} sessions.`
      ),
    ],
    `Open queue on ${today} in ${timezone}. Counts include condition tasks, reminders and treatments. Combined visits do not reduce individual task totals. Completed entries excluded.`
  )
}
const phase = 'COLLECTION_INTELLIGENCE'
const suggestionType = 'ADVICE'
function deferral(reason: string) {
  if (/OPENAI_API_KEY/.test(reason))
    return ['PROVIDER_UNAVAILABLE', 'Provider configuration missing']
  if (/participating/.test(reason))
    return ['DISABLED', 'Collection participation disabled']
  if (/budget/i.test(reason)) return ['BUDGET', 'Budget limit']
  if (/429|rate limit/i.test(reason))
    return ['RATE_LIMIT', 'Provider rate limit']
  if (/timeout|timed out/i.test(reason)) return ['TIMEOUT', 'Provider timeout']
  if (/permission denied/i.test(reason))
    return ['ACCESS', 'Worker permissions require review']
  if (/json|response|schema/i.test(reason))
    return ['RESPONSE', 'Provider response validation failed']
  return ['RETRY', 'Retry pending · review administrator diagnostics']
}
export async function curator(db: DB, collectionId: string) {
  const jobs = await db.aiCuratorJob.findMany({
    where: { collectionId },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    take: 20,
    select: {
      id: true,
      status: true,
      jobType: true,
      updatedAt: true,
      attempts: true,
      maxAttempts: true,
      nextRetryAt: true,
      blockingReason: true,
      plantDefinitionId: true,
      cadenceProposals: {
        where: { plantDefinition: { collectionId } },
        take: 6,
        orderBy: { id: 'asc' },
        select: {
          id: true,
          activity: true,
          status: true,
          applicability: true,
          interval: true,
          unit: true,
          confidence: true,
          rationale: true,
          sourceReferences: true,
        },
      },
    },
  })
  return {
    jobs: jobs.map((j) => ({
      id: j.id,
      status: j.status,
      kind: j.jobType,
      attempts: j.attempts,
      maxAttempts: j.maxAttempts,
      retryAt: j.nextRetryAt?.toISOString() ?? null,
      definitionId: j.plantDefinitionId,
      reasonCode:
        j.status === 'DEFERRED' ? deferral(j.blockingReason ?? '')[0] : null,
      reason:
        j.status === 'DEFERRED' ? deferral(j.blockingReason ?? '')[1] : null,
      proposals: j.cadenceProposals.map(
        ({ sourceReferences, rationale, ...p }) => ({
          ...p,
          rationale: rationale.slice(0, 500),
          sources: Array.isArray(sourceReferences)
            ? sourceReferences
                .flatMap((r) =>
                  r &&
                  typeof r === 'object' &&
                  !Array.isArray(r) &&
                  typeof r.url === 'string' &&
                  /^https:\/\/[^@/?#\s]+(?:[/?#]|$)/.test(r.url)
                    ? [r.url.slice(0, 400)]
                    : []
                )
                .slice(0, 5)
            : [],
        })
      ),
      updatedAt: j.updatedAt.toISOString(),
    })),
    pendingSuggestions: await db.aiCuratorSuggestion.count({
      where: { collectionId, status: 'PENDING', NOT: { phase } },
    }),
  }
}
function references(raw: unknown) {
  const values = Array.isArray(raw) ? raw : [raw]
  return values.map((v) => schema.attribution.parse(v))
}
export async function inbox(db: DB, collectionId: string, offset = 0) {
  const rows = await db.aiCuratorSuggestion.findMany({
    where: {
      collectionId,
      phase,
      suggestionType,
      plantDefinition: { collectionId },
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    skip: offset,
    take: 26,
  })
  const implementations = await db.careCadenceProposal.findMany({
    where: {
      plantDefinition: { collectionId },
      source: 'AI_RESEARCH',
      provider: 'External integration',
      recoveryKey: { in: rows.map((row) => 'advice:' + row.id) },
    },
    select: { recoveryKey: true, status: true },
  })
  return {
    hasMore: rows.length > 25,
    items: rows.slice(0, 25).map((r) => ({
      ...schema.proposal.parse(r.suggestedValue),
      id: r.id,
      status:
        r.status === 'SNOOZED' && r.expiresAt && r.expiresAt <= new Date()
          ? 'REVIEW'
          : r.status,
      updatedAt: r.updatedAt.toISOString(),
      implementation:
        r.targetEntityType === 'IMPLEMENTATION'
          ? 'COMMITTED'
          : implementations.find((i) => i.recoveryKey === 'advice:' + r.id)
              ?.status ?? null,
      corroboration: references(r.supportingReferences)
        .slice(1)
        .map((v) => v.evidence),
      origin: 'External integration',
      outcome: r.reviewNote,
    })),
  }
}
async function lock(db: DB, key: string) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`
}
async function suggest(
  db: DB,
  collectionId: string,
  authorizationId: string,
  p: ReturnType<typeof schema.proposal.parse>
) {
  if (p.cadence && p.topic !== 'CARE') return fail(400, 'invalid_cadence_topic')
  const plantDefinitionId = p.definitionId
  if (
    !(await db.plantDefinition.findFirst({
      where: { collectionId, id: plantDefinitionId },
      select: { id: true },
    }))
  )
    return fail(404, 'definition_unavailable')
  await lock(db, 'advice:' + collectionId)
  const where = {
    collectionId,
    phase,
    suggestionType,
    plantDefinitionId,
    targetField: p.topic,
  }
  const sourceDataHash = p.cadence
    ? hash([plantDefinitionId, p.cadence])
    : hash([
        p.topic,
        plantDefinitionId,
        p.title.trim().toLowerCase().replace(/\s+/g, ' '),
        p.reason.trim().toLowerCase().replace(/\s+/g, ' '),
      ])
  const existing = await db.aiCuratorSuggestion.findFirst({
    where: { ...where, sourceDataHash },
    select: {
      id: true,
      status: true,
      supportingReferences: true,
      updatedAt: true,
    },
  })
  const reference = {
    authorizationId,
    evidence: p.evidence,
    source: p.source ?? null,
  }
  if (existing) {
    const prior = references(existing.supportingReferences)
    if (!prior.some((r) => hash(r) === hash(reference))) {
      if (prior.length >= 10) return fail(409, 'evidence_limit')
      const written = await db.aiCuratorSuggestion.updateMany({
        where: { id: existing.id, updatedAt: existing.updatedAt },
        data: { supportingReferences: [...prior, reference] },
      })
      if (!written.count) return fail(409, 'review_changed')
    }
    return {
      id: existing.id,
      status: existing.status,
      duplicate: true,
      possibleConflict: existing.status === 'CONFLICT',
    }
  }
  const possibleConflict = !!(await db.aiCuratorSuggestion.findFirst({
    where: {
      ...where,
      status: { in: ['REVIEW', 'SNOOZED', 'ACCEPTED', 'CONFLICT'] },
    },
    select: { id: true },
  }))
  if (
    (await db.aiCuratorSuggestion.count({
      where: {
        collectionId,
        phase,
        suggestionType,
        createdAt: { gte: new Date(Date.now() - 86400000) },
      },
    })) >= 100
  )
    return fail(429, 'review_limit')
  const row = await db.aiCuratorSuggestion.create({
    data: {
      ...where,
      sourceDataHash,
      title: p.title,
      reasoning: p.reason,
      confidence: p.confidence,
      suggestedValue: p,
      supportingReferences: [reference],
      status: possibleConflict ? 'CONFLICT' : 'REVIEW',
    },
    select: { id: true, status: true },
  })
  return { ...row, duplicate: false, possibleConflict }
}
export async function decide(
  db: DB,
  collectionId: string,
  userId: string,
  id: string,
  version: string,
  decision: string
) {
  await lock(db, 'advice:' + collectionId)
  if (decision === 'PREPARE') {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(186104, 1)`
    const row = await db.aiCuratorSuggestion.findFirstOrThrow({
      where: {
        id,
        phase,
        suggestionType,
        collectionId,
        status: 'ACCEPTED',
        updatedAt: new Date(version),
        plantDefinition: { collectionId },
      },
    })
    const p = schema.proposal.parse(row.suggestedValue)
    if (!p.cadence || row.plantDefinitionId !== p.definitionId)
      throw Error('No inspection proposal.')
    const { activity, interval, unit } = p.cadence
    const where = { plantDefinitionId: p.definitionId, activity }
    if (
      (await db.plantDefinitionCareCadence.findFirst({ where })) ||
      (await db.careCadenceProposal.findFirst({
        where: { ...where, status: 'PENDING' },
      }))
    )
      throw Error('A cadence or review already exists.')
    await db.careCadenceProposal.create({
      data: {
        ...where,
        interval,
        unit,
        confidence: 'LOW',
        rationale: p.reason + ' — ' + p.evidence,
        applicability: 'RECOMMENDED',
        sourceReferences: [],
        source: 'AI_RESEARCH',
        provider: 'External integration',
        recoveryKey: 'advice:' + id,
      },
    })
    await db.auditLog.create({
      data: {
        collectionId,
        userId,
        action: 'INTELLIGENCE_PREVIEW',
        entityType: 'AiCuratorSuggestion',
        entityId: id,
        summary: 'Inspection cadence submitted for administrator review',
      },
    })
    return
  }
  const outcomes = ['HELPFUL', 'INEFFECTIVE', 'UNCERTAIN']
  const feedback = outcomes.includes(decision)
  if (
    !feedback &&
    !['ACCEPTED', 'DISMISSED', 'SNOOZED', 'REVIEW'].includes(decision)
  )
    throw Error('Unknown review decision')
  if (
    !feedback &&
    (await db.careCadenceProposal.findFirst({
      where: {
        recoveryKey: 'advice:' + id,
        plantDefinition: { collectionId },
        status: 'PENDING',
      },
    }))
  )
    throw Error('Complete the administrator review first.')
  const updated = await db.aiCuratorSuggestion.updateMany({
    where: {
      collectionId,
      id,
      phase,
      suggestionType,
      plantDefinition: { collectionId },
      updatedAt: new Date(version),
      ...(feedback ? { status: 'ACCEPTED' } : {}),
    },
    data: {
      reviewedAt: new Date(),
      reviewedByUserId: userId,
      ...(feedback
        ? { reviewNote: decision }
        : {
            status: decision,
            expiresAt:
              decision === 'SNOOZED'
                ? new Date(Date.now() + 7 * 86400000)
                : null,
          }),
    },
  })
  if (!updated.count) throw Error('Review changed. Refresh the page.')
  await db.auditLog.create({
    data: {
      collectionId,
      userId,
      action: 'INTELLIGENCE_REVIEW',
      entityType: 'AiCuratorSuggestion',
      entityId: id,
      summary: decision,
    },
  })
}
async function monitor(
  db: DB,
  collectionId: string,
  owner: string,
  config?: { enabled: boolean; threshold: number }
) {
  const where = {
    collectionId,
    phase,
    suggestionType: 'WATCH',
    targetEntityId: owner,
  }
  await lock(db, 'watch:' + owner + ':' + collectionId)
  const row = await db.aiCuratorSuggestion.findFirst({ where })
  if (config) {
    const data = {
      enabled: config.enabled,
      threshold: config.threshold,
      lastRun: null,
      changed: false,
      alerts: [],
    }
    if (row)
      await db.aiCuratorSuggestion.update({
        where: { id: row.id },
        data: { suggestedValue: data },
      })
    else
      await db.aiCuratorSuggestion.create({
        data: {
          ...where,
          title: 'Attention watch',
          reasoning: 'On demand',
          status: 'WATCH',
          suggestedValue: data,
        },
      })
    return data
  }
  if (!row) return fail(409, 'configure_watch_first')
  const state = schema.monitor.parse(row.suggestedValue)
  if (!state.enabled) return { ...state, changed: false }
  const alerts = (await attention(db, collectionId)).metrics.filter(
    (m) => m.count >= state.threshold
  )
  const sourceDataHash = hash([
    alerts,
    await attentionFingerprint(db, collectionId),
  ])
  const changed =
    alerts.length > 0
      ? sourceDataHash !== row.sourceDataHash
      : state.alerts.length > 0
  const data = { ...state, lastRun: new Date().toISOString(), alerts, changed }
  await db.aiCuratorSuggestion.update({
    where: { id: row.id },
    data: { suggestedValue: data, sourceDataHash },
  })
  return data
}
export async function intelligence(
  db: DB,
  ctx: { user: { id: string }; authorizationId: string },
  handler: string,
  input: Record<string, unknown>
) {
  const { collectionId: c } = schema.scope.parse({
    collectionId: input.collectionId,
  })
  switch (handler) {
    case 'intelMissing': {
      const { limit, offset, fingerprint } = audit.sourceQuery.parse(input)
      const records = await missingSources(db, c)
      if (fingerprint && records.fingerprint !== fingerprint)
        return fail(409, 'assessment_changed')
      return {
        fingerprint: records.fingerprint,
        total: records.items.length,
        items: records.items.slice(offset, offset + limit),
        hasMore: records.items.length > offset + limit,
      }
    }
    case 'intelDrill':
      return drill(db, ctx.user.id, audit.drill.parse(input))
    case 'intelPests':
    case 'intelObserve':
      return pest(db, input, handler === 'intelObserve')
    case 'intelSimulation':
      return simulation(
        db,
        c,
        ctx.user.id,
        schema.simulation.parse(input).profileId
      )
    case 'intelPatterns':
      return patterns(db, c)
    case 'intelSummary':
      return summary(db, c)
    case 'intelAttention':
      return attention(db, c)
    case 'intelHistory':
      return history(db, c, ctx.user.id)
    case 'intelEnvironment':
      return environment(db, c)
    case 'intelAcquisitions':
      return acquisitions(db, c)
    case 'intelWorkload':
      return workload(db, c, ctx.user.id, schema.scenario.parse(input).capacity)
    case 'intelCurator':
      return curator(db, c)
    case 'intelInbox':
      return inbox(db, c, schema.browse.parse(input).offset)
    case 'intelSuggest': {
      const { collectionId, idempotencyKey, ...p } = schema.submit.parse(input)
      return suggest(db, c, ctx.authorizationId, p)
    }
    case 'intelResearch': {
      const r = schema.research.parse(input)
      return suggest(db, c, ctx.authorizationId, {
        topic: 'RESEARCH',
        definitionId: r.definitionId,
        title: 'Research · ' + r.question,
        reason:
          'Review existing Curator evidence and decide whether further research is warranted.',
        confidence: 0,
        evidence: r.evidence,
      })
    }
    case 'intelConfigure':
      return monitor(db, c, ctx.authorizationId, schema.configure.parse(input))
    case 'intelRun':
      return monitor(db, c, ctx.authorizationId)
    default:
      return fail(400, 'unsupported_analysis')
  }
}

export async function simulation(
  db: DB,
  collectionId: string,
  userId: string,
  profileId?: string
) {
  const timezone = timeZoneForPreference(
    await db.emailPreference.findUnique({ where: { userId } })
  )
  const profile = profileId
    ? await db.inspectionProfile.findFirst({
        where: { collectionId, id: profileId, archived: false },
      })
    : null
  if (profileId && !profile) return fail(404, 'profile_unavailable')
  const now = new Date()
  const where = {
    collectionId,
    status: 'ACTIVE',
    plantDefinition: { collectionId },
  }
  const total = await db.plantInstance.count({ where })
  const plants = await db.plantInstance.findMany({
    where,
    take: 500,
    orderBy: { id: 'asc' },
    select: {
      inspectionProfile: true,
      inspectionAssignedAt: true,
      protocolEnrollments: activeProtocolCare, careCadenceOverrides: true,
      inspectionWatches: { where: { endedAt: null } },
      plantDefinition: {
        select: {
          inspectionProfile: true,
          inspectionAssignedAt: true,
          careCadences: true,
        },
      },
    },
  })
  await filterAuthorizedCare(db,collectionId,plants)
  const metrics: Metric[] = []
  for (const next of profile ? [null, profile] : [null]) {
    const counts = [0, 0]
    let pairs = 0,
      watched = 0,
      missing = 0
    for (const plant of plants) {
      const dates = inspectionActivities.map((activity, index) => {
        const result = inspectionCadence(
          activity,
          next
            ? { ...plant, inspectionProfile: next, inspectionAssignedAt: now }
            : plant,
          now,
          timezone
        )
        if (result.source === 'Temporary monitoring') watched++
        const due = cadenceDueAt(now, result.cadence, timezone)
        if (!due) {
          missing++
          return null
        }
        if (due <= addCalendarDays(now, 30, timezone)) {
          counts[index]++
          return dateInputValue(due, timezone)
        }
        return null
      })
      if (dates[0] && dates[0] === dates[1]) pairs++
    }
    const prefix = next ? 'Proposed · ' : 'Current · '
    metrics.push(
      metric(
        prefix + 'Health checks',
        counts[0],
        plants.length,
        'Next interval within 30 days.'
      ),
      metric(
        prefix + 'Pest checks',
        counts[1],
        plants.length,
        'Next interval within 30 days.'
      ),
      metric(
        prefix + 'Same-day pairs',
        pairs,
        plants.length,
        'Potential combined visits.'
      ),
      metric(
        prefix + 'Temporary watches',
        watched,
        plants.length * 2,
        'Effective monitoring intervals.'
      ),
      metric(
        prefix + 'Unscheduled checks',
        missing,
        plants.length * 2,
        'Review missing inspection intervals.'
      )
    )
  }
  return report(
    metrics,
    `First ${plants.length} of ${total} active local accessions. Assumes both checks completed today in ${timezone}. Compares the next interval only with current watches held constant. The actual queue uses recorded history and calendar adjustments.`
  )
}

export async function patterns(db: DB, collectionId: string) {
  const where = { collectionId, status: 'ACTIVE' }
  const by = ['currentLocationId'] as const
  const groups = await db.plantInstance.groupBy({
    by: [...by],
    where,
    orderBy: { currentLocationId: 'asc' },
    take: 100,
    _count: true,
  })
  const ids = groups.flatMap((g) =>
    g.currentLocationId ? [g.currentLocationId] : []
  )
  const locations = await db.location.findMany({
    where: { collectionId, id: { in: ids } },
    select: { id: true, name: true },
  })
  const affected = await db.plantInstance.groupBy({
    by: [...by],
    where: {
      ...where,
      currentLocationId: { in: ids },
      issues: { some: { status: { in: openStatuses } } },
    },
    _count: true,
  })
  return report(
    groups.flatMap((g) => {
      const location = locations.find((l) => l.id === g.currentLocationId)
      return location
        ? [
            metric(
              location.name + ' · ' + location.id,
              affected.find((a) => a.currentLocationId === location.id)
                ?._count ?? 0,
              g._count,
              'Accessions with open or recurring issues.'
            ),
          ]
        : []
    }),
    'First 100 location groups by ID. Current placement may differ from location at onset. Small samples cannot establish cause.'
  )
}
