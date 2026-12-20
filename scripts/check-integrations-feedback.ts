import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { decide } from '../lib/collection-intelligence'
import { linkImplementation } from '../lib/integrations/review-feedback'
import { runFixture } from './check-integrations-care-fixture'

runFixture(
  async ({
    user,
    auth,
    collectionId,
    prisma,
    plant,
    def,
    call,
    draft,
    approve,
    commit,
    reviewed,
    grants,
  }) => {
    const advice = 'intelligence.recommendations'
    const trace = advice + '.trace'
    const feedback = advice + '.feedback'
    const overrides = 'intelligence.overrides'
    const cadence = { activity: 'GENERAL_INSPECTION', interval: 8, unit: 'DAY' }
    const proposal = async (topic: string, extra: object = {}) => {
      const { id } = await call(advice + '.submit', {
        topic,
        definitionId: def.id,
        title: 'Fixture ' + topic,
        reason: 'Review this suggestion',
        evidence: 'Fixture observations',
        confidence: 0.6,
        idempotencyKey: randomUUID(),
        ...extra,
      })
      return String(id)
    }
    const get = (id: string) => prisma.aiCuratorSuggestion.findUniqueOrThrow({ where: { id } })
    async function browser(id: string, decision: string) {
      const version = (await get(id)).updatedAt.toISOString()
      await prisma.$transaction((db) => decide(db, collectionId, user.id, id, version, decision))
    }
    async function restrict(permission?: string) {
      const scoped = { ...grants }
      if (permission) delete scoped[permission]
      await prisma.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(scoped) },
      })
    }
    const id = await proposal('CARE', { cadence })
    const item = await call(trace, { id })
    assert.equal(item.review.status, 'REVIEW')
    assert.equal(item.implementation.execution, 'NONE')
    await draft(feedback, { id, outcome: 'HELPFUL', expectedUpdatedAt: item.updatedAt }, true)
    await call(trace, { id, collectionId: randomUUID() }, true)
    await browser(id, 'ACCEPTED')
    const accepted = await get(id)
    const config = { recommendationId: id, plantInstanceId: plant.id, change: 'SET', ...cadence }
    const preview = (change: object, denied = false) =>
      call(overrides + '.preview', { ...config, idempotencyKey: randomUUID(), ...change }, denied)
    await preview({ interval: 9 }, true)
    await call(
      'intelligence.guides.preview',
      {
        definitionId: def.id,
        dimension: 'humidity',
        min: 40,
        max: 70,
        evidence: 'Fixture',
        recommendationId: id,
        idempotencyKey: randomUUID(),
      },
      true
    )
    const stale = await preview({})
    await approve(stale.previewId)
    await prisma.plantInstance.update({ where: { id: plant.id }, data: { updatedAt: new Date() } })
    await commit(overrides, stale.previewId, true)
    assert.equal((await get(id)).targetEntityId, null)
    const current = await preview({})
    await approve(current.previewId)
    const linked = await commit(overrides, current.previewId)
    await preview({}, true)
    await assert.rejects(browser(id, 'PREPARE'))
    const state = await call(trace, { id })
    assert.equal(state.implementation.target.id, linked.id)
    assert.equal(state.implementation.target.kind, 'OVERRIDE_SET')
    assert.equal(state.implementation.result, 'CURRENT')
    assert.equal(state.latestFeedback, null)
    const feedbackInput = {
      id,
      expectedUpdatedAt: state.updatedAt,
      outcome: 'HELPFUL',
      idempotencyKey: randomUUID(),
    }
    const pending = await draft(feedback, feedbackInput)
    await draft(feedback, { ...feedbackInput, outcome: 'UNCERTAIN' }, true)
    await commit(feedback, pending.previewId, true)
    await approve(pending.previewId)
    await restrict('care.inspections.read')
    await call(trace, { id }, true)
    await draft(feedback, feedbackInput, true)
    await commit(feedback, pending.previewId, true)
    await restrict()
    const apply = { previewId: pending.previewId, idempotencyKey: randomUUID() }
    await call(feedback + '.commit', apply)
    await restrict('care.inspections.read')
    await call(feedback + '.commit', apply, true)
    await restrict()
    const first = await get(id)
    assert.equal(first.reviewedAt?.getTime(), accepted.reviewedAt?.getTime())
    assert.equal(first.reviewedByUserId, accepted.reviewedByUserId)
    assert.equal(first.reviewNote, 'HELPFUL')
    await draft(feedback, { ...feedbackInput, idempotencyKey: randomUUID() }, true)
    const second = { id, expectedUpdatedAt: first.updatedAt.toISOString(), outcome: 'UNCERTAIN' }
    const replaced = await draft(feedback, second)
    await approve(replaced.previewId)
    await browser(id, 'INEFFECTIVE')
    await commit(feedback, replaced.previewId, true)
    await reviewed(feedback, { ...second, expectedUpdatedAt: (await get(id)).updatedAt.toISOString() })
    const history = await call(trace, { id, limit: 1 })
    assert.deepEqual(history.review, state.review)
    assert.equal(history.feedback[0].outcome, 'UNCERTAIN')
    assert.equal(history.feedback[0].reviewer, 'self')
    assert.equal(history.hasMore, true)
    const older = await call(trace, { id, offset: 1 })
    assert.deepEqual(
      older.feedback.map((x: { outcome: string }) => x.outcome),
      ['INEFFECTIVE', 'HELPFUL']
    )
    assert.equal(older.hasMore, false)
    assert.equal(await prisma.plantCareEvent.count({ where: { collectionId } }), 0)
    const override = await prisma.plantInstanceCareCadenceOverride.findUniqueOrThrow({
      where: { id: linked.id },
    })
    assert.equal(override.interval, 8)
    await prisma.plantInstanceCareCadenceOverride.update({ where: { id: linked.id }, data: { interval: 9 } })
    assert.equal((await call(trace, { id })).implementation.result, 'CHANGED')
    const referral = await proposal('CARE', { cadence: { ...cadence, interval: 10 } })
    await browser(referral, 'ACCEPTED')
    await browser(referral, 'PREPARE')
    const referred = await call(trace, { id: referral })
    assert.equal(referred.implementation.execution, 'REFERRED')
    assert.equal(referred.implementation.proposals[0].status, 'PENDING')
    await preview({ recommendationId: referral, interval: 10 }, true)
    // Synthetic queue state only. Never enable the worker or contact a provider.
    const research = await proposal('RESEARCH')
    await browser(research, 'ACCEPTED')
    const job = await prisma.aiCuratorJob.create({
      data: {
        collectionId,
        plantDefinitionId: def.id,
        jobType: 'CADENCE_RESEARCH',
        targetField: 'careCadences',
        targetEntityType: 'PLANT_DEFINITION',
        targetEntityId: def.id,
        phase: 'ENRICHMENT',
        resultSummary: 'DO_NOT_EXPOSE',
      },
    })
    await prisma.$transaction((db) =>
      linkImplementation(
        db,
        {
          collectionId,
          recommendationId: research,
          kind: 'MISSING_CADENCES',
          definitionId: def.id,
          idempotencyKey: randomUUID(),
        },
        randomUUID(),
        new Date(),
        job.id
      )
    )
    const queued = await call(trace, { id: research })
    assert.equal(queued.implementation.execution, 'QUEUED_FOR_RESEARCH')
    assert.equal(queued.implementation.target.id, job.id)
    assert.equal(queued.implementation.jobStatus, 'QUEUED')
    assert.deepEqual(queued.implementation.proposals, [])
    assert.equal(queued.latestFeedback, null)
    assert(!JSON.stringify(queued).includes('DO_NOT_EXPOSE'))
    await restrict('intelligence.research.jobs.read')
    await call(trace, { id: research }, true)
    await restrict('intelligence.recommendations.read')
    await call(trace, { id }, true)
    await restrict()
  }
)
