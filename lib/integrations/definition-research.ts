import { createHash } from 'node:crypto'
import {
  budgetSnapshot,
  estimatedJobCost,
  hasDuplicateWork,
  insertCuratorJob,
  jobsForCompleteness,
  type CuratorJobInput,
} from '../ai-curator'
import { currentCreditPause } from '../ai-credits'
import { catalogIncident } from '../ai-curator-job-recovery'
import { reviewedDefinitionReason } from '../curator-research'
import { deferredModels } from '../deferred-ai'
import { curatorTask, resolveModel } from '../task-models'
import { husbandryLinkTarget } from '../husbandry-consolidation'
import { evaluatePlantDefinitionCompletenessBatch } from '../plant-definition-completeness'
import { plantName } from '../utils'
import { fail } from './contracts'
import { version, type Proposal } from './record-review'
import type { DB } from './record-contracts'
import * as s from './review-research-contracts'

async function workerReady(db: DB) {
  const [row] = await db.$queryRaw<{ ok: boolean }[]>`
 SELECT has_table_privilege('axil_worker','public."PlantDefinition"','SELECT')
 AND has_table_privilege('axil_worker','public."PlantHusbandryGuide"','SELECT')
 AND has_table_privilege('axil_worker','public."RepottingWindow"','SELECT')
 AND has_table_privilege('axil_worker','public."AiCuratorJob"','UPDATE')
 AND has_table_privilege('axil_worker','public."AiCuratorSuggestion"','INSERT')
 AND has_table_privilege('axil_worker','public."DeferredAiRequest"','INSERT')
 AND bool_and(has_column_privilege('axil_worker',rel,col,'SELECT')) AS ok
 FROM (VALUES
 ('public."TaxonomicAuthorityScopeRule"',ARRAY['id','taxonomicAuthorityId','rank','taxonName','qualifier','priority','notes']),
 ('public."FertilizerRecipeProduct"',ARRAY['id','recipeId','productId','amount','unit','notes','sortOrder']),
 ('public."SubstrateRecipe"',ARRAY['id','collectionId','name','description','intendedUse','archivedAt'])
 ) AS required(rel,cols) CROSS JOIN LATERAL unnest(cols) AS col`
  return row?.ok
}

async function plan(db: DB, collectionId: string, definitionId: string) {
  const definition = await db.plantDefinition.findFirstOrThrow({
    where: { id: definitionId, collectionId },
    include: {
      collection: { select: { aiFeaturesEnabled: true, aiCuratorEnabled: true, status: true } },
      husbandryGuide: { select: { updatedAt: true, collectionId: true, sourcePlantDefinitionId: true } },
      _count: { select: { aliases: true, instances: true, husbandrySourceFor: true } },
    },
  })
  const empty = {
    definitionId,
    updatedAt: definition.updatedAt.toISOString(),
    available: false,
    fields: [] as string[],
    repotting: false,
    consolidation: false,
  }
  const settings = await db.aiCuratorSettings.findUnique({ where: { id: 'global' } })
  const c = definition.collection
  if (
    !settings?.enabled ||
    !settings.deferredCurator ||
    !process.env.OPENAI_API_KEY?.trim() ||
    !c?.aiFeaturesEnabled ||
    !c.aiCuratorEnabled ||
    c.status !== 'ACTIVE' ||
    !deferredModels.includes(settings.model) ||
    settings.maxTokens < 1 ||
    settings.maxTokens > 8000 ||
    settings.concurrency < 1 ||
    !['none', 'low', 'medium', 'high', 'xhigh', 'max'].includes(settings.reasoningEffort) ||
    (await currentCreditPause(db)) ||
    (await db.serverIncident.count({ where: { type: catalogIncident, status: 'OPEN' } })) ||
    !(await workerReady(db))
  )
    return { public: empty }
  if (definition.husbandryGuide && definition.husbandryGuide.collectionId !== collectionId)
    return fail(409, 'review_guide_scope')
  const budget = await budgetSnapshot(db, settings)
  const hard = Math.min(100, settings.hardLimitPercent) / 100
  if (budget.hardStop || budget.dailyBudget <= 0 || budget.monthlyBudget <= 0 || hard <= 0)
    return { public: empty }
  const completeness = (
    await evaluatePlantDefinitionCompletenessBatch(db, { collectionId, definitionIds: [definitionId] })
  ).get(definitionId)
  if (!completeness) return fail(409, 'research_unavailable')
  const candidates = jobsForCompleteness(collectionId, definition, completeness, settings, true)
  for (const [targetField, jobType] of [
    ['repottingWindows', 'REPOTTING_WINDOWS'],
    [husbandryLinkTarget, 'HUSBANDRY_CONSOLIDATION'],
  ]) {
    candidates.push({
      collectionId,
      plantDefinitionId: definitionId,
      phase: 'ENRICHMENT',
      targetField,
      jobType,
      reason: reviewedDefinitionReason,
      manualBoost: true,
      priority: 1000,
      dataHash: createHash('sha256')
        .update(JSON.stringify([definitionId, definition.updatedAt, targetField, definition.husbandryGuide]))
        .digest('hex'),
    })
  }
  const recent = await db.aiCuratorJob.findMany({
    where: {
      collectionId,
      plantDefinitionId: definitionId,
      OR: [
        { createdAt: { gte: new Date(Date.now() - 86400000) } },
        { status: { in: ['QUEUED', 'RUNNING', 'DEFERRED', 'WAITING_FOR_HUMAN'] } },
      ],
    },
    select: { targetField: true },
    distinct: ['targetField'],
  })
  const eligible = new Map<string, { job: CuratorJobInput; model: string; estimate: number }>()
  for (const candidate of candidates) {
    const field = candidate.targetField
    if (
      !field ||
      field === 'images' ||
      recent.some((x) => x.targetField === field) ||
      (await hasDuplicateWork(db, candidate, settings.rejectedSuggestionCooldownDays || 90))
    )
      continue
    const model = resolveModel(settings, curatorTask(candidate))
    const estimate = estimatedJobCost(model, field)
    if (
      !deferredModels.includes(model) ||
      !Number.isFinite(estimate) ||
      estimate <= 0 ||
      budget.todaySpend + estimate > budget.dailyBudget * hard ||
      budget.monthSpend + estimate > budget.monthlyBudget * hard
    )
      continue
    eligible.set(field, { job: { ...candidate, reason: reviewedDefinitionReason }, model, estimate })
  }
  const fields = [...eligible.keys()].filter((k) => k !== husbandryLinkTarget && k !== 'repottingWindows')
  return {
    public: {
      ...empty,
      available: eligible.size > 0,
      fields,
      repotting: eligible.has('repottingWindows'),
      consolidation: eligible.has(husbandryLinkTarget),
    },
    settings,
    definition,
    eligible,
  }
}

export async function researchOptions(db: DB, input: unknown) {
  const { collectionId, definitionId } = s.options.parse(input)
  return (await plan(db, collectionId, definitionId)).public
}

export async function reviewDefinitionJob(db: DB, op: string, input: unknown): Promise<Proposal> {
  const p =
    op === 'intelligence.research.completeness' ? s.completeness.parse(input) : s.seasonal.parse(input)
  const field =
    'field' in p
      ? p.field
      : op === 'intelligence.research.repotting'
      ? 'repottingWindows'
      : op === 'intelligence.research.consolidation'
      ? husbandryLinkTarget
      : null
  if (typeof field !== 'string' || !field) return fail(400, 'invalid_operation')
  // Use the same transaction lock as cadence research. Recompute under this lock at commit.
  await db.$executeRaw`SELECT pg_advisory_xact_lock(186104, 1)`
  const { definition, settings, eligible } = await plan(db, p.collectionId, p.definitionId)
  const selected = eligible?.get(field)
  if (!settings || !definition || !selected) return fail(409, 'research_unavailable')
  version(definition, p.expectedUpdatedAt)
  const { job, model, estimate } = selected
  return {
    state: [
      definition,
      selected,
      settings.updatedAt,
      settings.promptVersion,
      settings.maxTokens,
      settings.reasoningEffort,
      settings.dailyBudgetDollars,
      settings.monthlyBudgetDollars,
      settings.hardLimitPercent,
    ],
    summary: [
      'Queue one paid Curator job · ' + plantName(definition),
      'Target · ' + field + ' · ' + model,
      'Estimated cost · USD ' + estimate.toFixed(6) + ' · Actual charges vary.',
    ],
    warnings: [
      'The worker may send botanical and related collection context for eight-hour background research with temporary provider storage. Budget and availability are checked again at execution. Queueing a job does not approve its findings or change care.',
    ],
    save: async () => {
      const saved = await insertCuratorJob(db, job, settings)
      if (!saved) return fail(409, 'duplicate_research')
      return { id: saved.id }
    },
  }
}
