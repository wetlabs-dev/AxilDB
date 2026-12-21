import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { ensureAiCuratorSettings } from '../lib/ai-curator'
import { retryCuratorJob } from '../lib/ai-curator-job-recovery'
import { curator } from '../lib/collection-intelligence'
import { runFixture, type Fixture } from './check-integrations-care-fixture'

const jobs = 'intelligence.research.jobs.read'
const results = 'intelligence.research.results.read'
const secret = 'private-fixture-data'
const sources = [
  { url: 'https://example.org/paper' },
  { url: 'https://user:' + secret + '@example.org' },
  { url: 'https://example.org/?key=' + secret },
  { url: 'http://example.org/' + secret },
  { url: 'https://example.org/' + secret.repeat(30) },
  { label: secret },
]

// Only exercise the queue, never wake the worker. The fixture supplies all worker states.
async function enqueue({ prisma, collectionId, def, call, approve, commit }: Fixture) {
  const original = await ensureAiCuratorSettings(prisma)
  const settings = (enabled: boolean, dailyBudgetDollars = 5) =>
    prisma.aiCuratorSettings.update({
      where: { id: 'global' },
      data: { enabled, deferredCurator: true, model: 'gpt-6-luna', dailyBudgetDollars, monthlyBudgetDollars: 100 },
    })
  const preview = (denied = false) =>
    call(
      'intelligence.cadences.preview',
      { definitionId: def.id, kind: 'MISSING_CADENCES', idempotencyKey: randomUUID() },
      denied
    )
  try {
    await settings(true)
    await preview(true)
    await prisma.collection.update({
      where: { id: collectionId },
      data: { aiFeaturesEnabled: true, aiCuratorEnabled: true },
    })
    await settings(false)
    await preview(true)
    await settings(true, 0)
    await preview(true)
    await settings(true)
    const { previewId } = await preview()
    await commit('intelligence.cadences', previewId, true)
    await approve(previewId)
    const { id: jobId } = await commit('intelligence.cadences', previewId)
    const queued = await call(results, { jobId })
    assert.equal(queued.job.origin, 'REVIEWED_INTEGRATION')
    assert.equal(queued.job.status, 'QUEUED')
    assert.equal(queued.job.terminal, false)
    assert.deepEqual(queued.proposals, [])
    assert.equal(queued.suggestion, null)
    const retry = new Date(Date.now() + 300_000)
    await prisma.aiCuratorJob.update({
      where: { id: jobId },
      data: {
        status: 'DEFERRED',
        attempts: 1,
        blockingReason: 'OPENAI_API_KEY missing ' + secret,
        nextRetryAt: retry,
        humanActionRequired: secret,
        resultSummary: secret,
        retryConditions: secret,
      },
    })
    const blocked = (await call(jobs, { jobId })).items[0]
    assert.equal(blocked.reasonCode, 'PROVIDER_UNAVAILABLE')
    assert.equal(blocked.retryAt, retry.toISOString())
    assert.equal(blocked.attempts, 1)
    assert(!JSON.stringify(blocked).includes(secret))
    await prisma.aiCuratorJob.update({
      where: { id: jobId },
      data: { status: 'WAITING_FOR_HUMAN', blockingReason: 'JSON response ' + secret },
    })
    const waiting = (await call(results, { jobId })).job
    assert.equal(waiting.reasonCode, 'RESPONSE')
    assert.equal(waiting.retryAt, null)
    assert(!JSON.stringify(waiting).includes(secret))
    assert.equal(await retryCuratorJob(prisma, jobId), 'QUEUED')
    const retried = (await call(jobs, { jobId })).items[0]
    assert.equal(retried.status, 'QUEUED')
    assert.equal(retried.reasonCode, null)
    assert.equal(retried.attempts, 0)
    await prisma.aiCuratorJob.update({
      where: { id: jobId },
      data: { status: 'COMPLETED', completedAt: new Date() },
    })
    const duplicate = await preview()
    await approve(duplicate.previewId)
    await commit('intelligence.cadences', duplicate.previewId, true)
    assert.equal(await prisma.aiCuratorJob.count({ where: { collectionId } }), 1)
    return jobId as string
  } finally {
    await prisma.aiCuratorSettings.update({
      where: { id: 'global' },
      data: {
        enabled: original.enabled, deferredCurator: original.deferredCurator, model: original.model,
        dailyBudgetDollars: original.dailyBudgetDollars,
        monthlyBudgetDollars: original.monthlyBudgetDollars,
      },
    })
    await prisma.collection.update({
      where: { id: collectionId },
      data: { aiCuratorEnabled: false, aiFeaturesEnabled: false },
    })
  }
}

runFixture(async (f) => {
  const { prisma, call, def, collectionId, user, grants, auth } = f
  const jobId = await enqueue(f)
  const base = {
    collectionId,
    plantDefinitionId: def.id,
    jobType: 'REPOTTING_WINDOWS',
    phase: 'ENRICHMENT',
    status: 'COMPLETED',
    resultSummary: secret,
    reason: secret,
    promptVersion: secret,
  }
  const tie = new Date(Date.now() + 60_000)
  await prisma.aiCuratorJob.createMany({
    data: Array.from({ length: 21 }, () => ({ ...base, createdAt: tie, updatedAt: tie })),
  })
  assert(!(await curator(prisma, collectionId)).jobs.some((j) => j.id === jobId))
  const first = await call(jobs, { definitionId: def.id, limit: 20 })
  assert.equal(first.items.length, 20)
  assert(!JSON.stringify(first).includes(secret))
  const second = await call(jobs, { definitionId: def.id, afterJobId: first.nextAfterJobId, limit: 20 })
  assert.equal(second.nextAfterJobId, null)
  assert.equal(second.items.length, 2)
  assert.equal(new Set([...first.items, ...second.items].map((j) => j.jobId)).size, 22)
  const exact = (await call(jobs, { jobId })).items[0]
  assert.deepEqual(second.items[1], exact)
  assert.equal(exact.collectionId, collectionId)
  assert.equal(exact.definitionId, def.id)
  assert.equal(exact.terminal, true)

  const data = {
    jobId,
    plantDefinitionId: def.id,
    source: 'AI_RESEARCH',
    sourceReferences: sources,
    confidence: 'LOW',
    rationale: secret,
    reviewNote: secret,
    applicability: 'RECOMMENDED',
    unit: 'DAY',
    interval: 10,
  }
  const one = await prisma.careCadenceProposal.create({ data: { ...data, activity: 'WATERING' } })
  const two = await prisma.careCadenceProposal.create({
    data: {
      ...data,
      activity: 'PEST_INSPECTION',
      status: 'APPROVED',
      approvedInterval: 7,
      approvedUnit: 'DAY',
      reviewedAt: tie,
    },
  })
  const pending = await call(results, { jobId })
  assert.deepEqual(pending.job, exact)
  assert.equal(pending.proposals.length, 2)
  assert(!JSON.stringify(pending).includes(secret))
  const rejected = await prisma.careCadenceProposal.update({
    where: { id: one.id },
    data: { status: 'REJECTED', reviewedAt: tie, reviewedByUserId: user.id },
  })
  const a = await call(results, { jobId, limit: 1 })
  const b = await call(results, { jobId, limit: 1, afterProposalId: a.nextAfterProposalId })
  assert.equal(b.nextAfterProposalId, null)
  const pages = [...a.proposals, ...b.proposals]
  assert.equal(pages.length, 2)
  const decision = pages.find((row) => row.id === one.id)
  assert.equal(decision.decision, 'REJECTED')
  assert.equal(decision.version, rejected.updatedAt.toISOString())
  assert.equal(decision.reviewedAt, tie.toISOString())
  assert.equal(decision.source, 'AI_RESEARCH')
  assert.deepEqual(decision.sources, ['https://example.org/paper'])
  assert.equal(decision.approvedInterval, null)
  const approved = pages.find((row) => row.id === two.id)
  assert.equal(approved.decision, 'APPROVED')
  assert.equal(approved.interval, 10)
  assert.equal(approved.approvedInterval, 7)
  const related = first.items[0].jobId
  const suggestion = await prisma.aiCuratorSuggestion.create({
    data: {
      jobId: related,
      collectionId,
      plantDefinitionId: def.id,
      phase: base.phase,
      suggestionType: base.jobType,
      reasoning: secret,
      suggestedValue: { private: secret },
      title: secret,
      supportingReferences: sources,
      reviewNote: secret,
    },
  })
  assert.equal((await call(results, { jobId: related })).suggestion.decision, 'PENDING')
  await prisma.aiCuratorSuggestion.update({
    where: { id: suggestion.id },
    data: { status: 'REJECTED', reviewedAt: tie },
  })
  const inspected = await call(results, { jobId: related })
  assert.equal(inspected.suggestion.decision, 'REJECTED')
  assert.equal(inspected.suggestion.id, suggestion.id)
  assert.deepEqual(inspected.suggestion.sources, ['https://example.org/paper'])
  assert(!JSON.stringify(inspected).includes(secret))

  const other = await prisma.collection.create({
    data: { name: 'Unrelated', visibility: 'PRIVATE', slug: randomUUID() },
  })
  const foreign = await prisma.plantDefinition.create({
    data: { collectionId: other.id, genus: 'Hoya', species: 'bella' },
  })
  const unrelated = await prisma.aiCuratorJob.create({
    data: { ...base, collectionId: other.id, plantDefinitionId: foreign.id },
  })
  const inconsistent = await prisma.aiCuratorJob.create({ data: { ...base, plantDefinitionId: foreign.id } })
  for (const id of [unrelated.id, inconsistent.id]) {
    await call(jobs, { jobId: id }, true)
    await call(jobs, { afterJobId: id }, true)
    await call(results, { jobId: id }, true)
  }
  const mislinked = await prisma.careCadenceProposal.create({
    data: { ...data, plantDefinitionId: foreign.id, activity: 'PRUNING' },
  })
  assert.equal((await call(results, { jobId })).proposals.length, 2)
  await call(results, { jobId, afterProposalId: mislinked.id }, true)
  await call(results, { jobId: related, afterProposalId: one.id }, true)
  await call(jobs, { jobId, afterJobId: jobId }, true)
  await call(jobs, { limit: 26 }, true)
  await call(results, { jobId, includeProvider: true }, true)
  for (const permission of [
    'plants.definitions.read',
    'plants.instances.read',
    'intelligence.curator.read',
    jobs,
    results,
  ]) {
    const restricted = { ...grants }
    delete restricted[permission]
    await prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(restricted) },
    })
    await call(results, { jobId }, true)
    await call(jobs, { jobId }, permission !== results)
  }
  await prisma.integrationAuthorization.update({
    where: { id: auth.id },
    data: { grantsJson: JSON.stringify(grants) },
  })
  await prisma.collectionMembership.updateMany({
    where: { collectionId, userId: user.id },
    data: { role: 'LOGGER' },
  })
  await call(jobs, { jobId }, true)
  await call(results, { jobId }, true)
})
