import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { currentValueForJob, ensureAiCuratorSettings } from '../lib/ai-curator'
import { creditIncident } from '../lib/ai-credits'
import { hashToken } from '../lib/auth'
import { decide, inbox } from '../lib/collection-intelligence'
import { runFixture } from './check-integrations-care-fixture'

// No worker or provider request. All job transitions below are synthetic.
runFixture(
  async ({
    prisma: db,
    collectionId,
    def,
    plant,
    user,
    auth,
    grants,
    call,
    draft,
    commit,
    approve,
    reviewed,
    target,
  }) => {
    const base = 'intelligence.research.'
    const options = () => call(base + 'options.read', { definitionId: def.id })
    const advice = 'intelligence.recommendations'
    const link = advice + '.evidence'
    const trace = (id: string, deny = false) => call(advice + '.trace', { id }, deny)
    const get = (id: string) => db.aiCuratorSuggestion.findUniqueOrThrow({ where: { id } })
    async function accepted(topic: string, extra: object = {}) {
      const { id } = await call(advice + '.submit', {
        topic,
        definitionId: def.id,
        title: 'Consider ' + topic,
        reason: 'Fixture reasoning',
        evidence: 'Synthetic observation',
        confidence: 0.8,
        idempotencyKey: randomUUID(),
        ...extra,
      })
      const row = await get(id)
      await db.$transaction((tx) =>
        decide(tx, collectionId, user.id, id, row.updatedAt.toISOString(), 'ACCEPTED')
      )
      return target(await get(id))
    }
    async function restrict(key?: string) {
      const copy = { ...grants }
      if (key) delete copy[key]
      await db.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(copy) },
      })
    }
    const original = await ensureAiCuratorSettings(db)
    const prior = process.env.OPENAI_API_KEY
    const data = { collectionId, plantDefinitionId: def.id }
    try {
      delete process.env.OPENAI_API_KEY
      await db.aiCuratorSettings.update({
        where: { id: 'global' },
        data: {
          enabled: true,
          deferredCurator: true,
          model: 'gpt-6-luna',
          dailyBudgetDollars: 5,
          monthlyBudgetDollars: 100,
        },
      })
      await db.collection.update({
        where: { id: collectionId },
        data: { aiFeaturesEnabled: true, aiCuratorEnabled: true },
      })
      assert.equal((await options()).available, false)
      process.env.OPENAI_API_KEY = 'synthetic-noncredential'
      const pause = await db.serverIncident.create({
        data: {
          category: 'AI',
          type: creditIncident,
          title: 'Test pause',
          severity: 'CRITICAL',
          detectedAt: new Date(),
        },
      })
      try {
        assert.equal((await options()).available, false)
      } finally {
        await db.serverIncident.update({ where: { id: pause.id }, data: { status: 'RESOLVED' } })
      }
      const initial = await options()
      assert(
        initial.available && initial.fields.length && initial.repotting && initial.consolidation,
        JSON.stringify(initial)
      )
      const paid = { definitionId: def.id, expectedUpdatedAt: initial.updatedAt, paidResearchConfirmed: true }
      const op = base + 'completeness'
      const request = { ...paid, field: initial.fields[0] }
      await draft(op, { ...request, paidResearchConfirmed: false }, true)
      await draft(op, { ...request, field: 'repottingWindows' }, true)
      await draft(op, { ...request, definitionId: randomUUID() }, true)
      await draft(op, { ...request, expectedUpdatedAt: new Date(0).toISOString() }, true)
      await draft(base + 'repotting', request, true)
      const research = await accepted('RESEARCH')
      const { previewId } = await draft(op, request)
      await commit(op, previewId, true)
      assert.equal(await db.aiCuratorJob.count({ where: data }), 0)
      if (process.env.VIB_BROWSER === '1') {
        const { chromium } = await import('@playwright/test')
        const secret = randomUUID()
        await db.session.create({
          data: {
            userId: user.id,
            tokenHash: hashToken(secret),
            expiresAt: new Date(Date.now() + 3600000),
            twoFactorVerifiedAt: new Date(),
          },
        })
        const browser = await chromium.launch({ channel: 'chrome', headless: true })
        try {
          const context = await browser.newContext()
          const origin = 'http://localhost:3105'
          await context.addCookies([{ name: 'axildb_session', value: secret, url: origin }])
          const page = await context.newPage()
          await page.goto(origin + '/account/integrations/review/' + previewId)
          assert((await page.locator('body').innerText()).includes('paid research'))
          await page.check('[name=completed]')
          await page.check('[name=warnings]')
          const button = page.getByRole('button', { name: 'Approve changes' })
          assert.equal(await page.locator('[name=reported]:invalid').count(), 1)
          await page.check('[name=reported]')
          await button.click()
          await page.waitForURL(/approved=1/)
        } finally {
          await browser.close()
        }
      } else await approve(previewId)

      await db.aiCuratorSettings.update({ where: { id: 'global' }, data: { dailyBudgetDollars: 0 } })
      await commit(op, previewId, true)
      await db.aiCuratorSettings.update({ where: { id: 'global' }, data: { dailyBudgetDollars: 5 } })
      await commit(op, previewId, true)
      const { id: jobId } = await reviewed(op, request)
      await draft(op, request, true)
      await reviewed(base + 'repotting', paid)
      await reviewed(base + 'consolidation', paid)
      const after = await options()
      assert(!after.fields.includes(request.field) && !after.repotting && !after.consolidation)
      assert.equal(await db.aiCuratorJob.count({ where: { ...data, status: 'QUEUED' } }), 3)
      const job = await db.aiCuratorJob.findUniqueOrThrow({ where: { id: jobId } })
      assert.equal(job.targetField, request.field)
      const recipe = await db.substrateRecipe.create({
        data: { collectionId, name: 'Fixture mix', slug: randomUUID() },
      })
      await db.substrateRecipeVersion.create({
        data: {
          collectionId,
          substrateRecipeId: recipe.id,
          versionNumber: 1,
          totalPercent: 100,
          status: 'ACTIVE',
        },
      })
      const worker = new PrismaClient({
        datasourceUrl: process.env.DATABASE_URL!.replace('axil_app:', 'axil_worker:'),
      })
      try {
        assert.equal(
          (await worker.$queryRaw<{ role: string }[]>`SELECT current_user AS role`)[0].role,
          'axil_worker'
        )
        for (const queued of await db.aiCuratorJob.findMany({ where: data })) {
          const context = await currentValueForJob(worker, queued)
          assert.match(JSON.stringify(context), /Ingredients unavailable/)
          assert.match(JSON.stringify(context), /Fixture mix/)
        }
        await assert.rejects(
          currentValueForJob(worker, { ...job, plantDefinitionId: null }),
          /target changed/
        )
      } finally {
        await worker.$disconnect()
      }
      assert.equal((await call(base + 'results.read', { jobId })).job.origin, 'REVIEWED_INTEGRATION')
      const attach = { ...research, recordId: jobId, recordKind: 'CURATOR_JOB' }
      await draft(link, { ...attach, recordKind: 'ISSUE' }, true)
      await draft(link, { ...attach, recordId: randomUUID() }, true)
      const pending = await draft(link, attach)
      await approve(pending.previewId)
      await restrict(base + 'results.read')
      await commit(link, pending.previewId, true)
      await restrict()
      await commit(link, pending.previewId)
      await draft(link, { ...attach, ...target(await get(research.id)) }, true)
      await restrict(base + 'results.read')
      await trace(research.id, true)
      await restrict()
      const queued = (await trace(research.id)).implementation
      assert.equal(queued.execution, 'EVIDENCE_LINKED')
      assert.equal(queued.jobStatus, 'QUEUED')
      await db.aiCuratorJob.update({ where: { id: jobId }, data: { status: 'COMPLETED' } })
      const suggestion = await db.aiCuratorSuggestion.create({
        data: {
          ...data,
          jobId,
          phase: job.phase,
          suggestionType: job.jobType,
          title: 'Synthetic',
          reasoning: 'private-fixture',
          suggestedValue: {},
        },
      })
      const done = (await trace(research.id)).implementation
      assert.equal(done.jobStatus, 'COMPLETED')
      assert.equal(done.proposals[0].id, suggestion.id)
      assert(!JSON.stringify(done).includes('private-fixture'))
      await draft(op, request, true)
      const health = await accepted('HEALTH')
      const issue = await db.plantIssue.create({
        data: { plantInstanceId: plant.id, title: 'Fixture issue', category: 'Other' },
      })
      const issueLink = { ...health, recordKind: 'ISSUE', recordId: issue.id }
      const stale = await draft(link, issueLink)
      await approve(stale.previewId)
      await db.plantIssue.update({ where: { id: issue.id }, data: { version: { increment: 1 } } })
      await commit(link, stale.previewId, true)
      await reviewed(link, issueLink)
      assert.equal((await trace(health.id)).implementation.result, 'CURRENT')
      await db.plantIssue.update({ where: { id: issue.id }, data: { version: { increment: 1 } } })
      assert.equal((await trace(health.id)).implementation.result, 'CHANGED')
      await db.plantIssue.delete({ where: { id: issue.id } })
      assert.equal((await trace(health.id)).implementation.result, 'UNAVAILABLE')
      const care = await accepted('CARE')
      const event = await db.plantCareEvent.create({
        data: { collectionId, plantInstanceId: plant.id, eventType: 'WATER', performedAt: new Date() },
      })
      await reviewed(link, { ...care, recordKind: 'CARE_EVENT', recordId: event.id })
      const env = await accepted('ENVIRONMENT')
      const guide = await db.plantHusbandryGuide.create({ data })
      await reviewed(link, { ...env, recordKind: 'GUIDE_RECORD', recordId: guide.id })
      const botany = await accepted('BOTANY')
      const botLink = { ...botany, recordKind: 'DEFINITION', recordId: def.id }
      await draft(link, botLink, true)
      await db.plantDefinition.update({ where: { id: def.id }, data: { updatedAt: new Date() } })
      await reviewed(link, botLink)
      assert.equal(
        (await inbox(db, collectionId)).items.filter((i) => i.implementation === 'EVIDENCE_LINKED').length,
        5
      )
      assert.equal(await db.auditLog.count({ where: { collectionId, summary: 'EVIDENCE_LINKED' } }), 5)
    } finally {
      if (prior === undefined) delete process.env.OPENAI_API_KEY
      else process.env.OPENAI_API_KEY = prior
      const { enabled, deferredCurator, model, dailyBudgetDollars, monthlyBudgetDollars } = original
      await db.aiCuratorSettings.update({
        where: { id: 'global' },
        data: { enabled, deferredCurator, model, dailyBudgetDollars, monthlyBudgetDollars },
      })
      await db.collection.update({
        where: { id: collectionId },
        data: { aiFeaturesEnabled: false, aiCuratorEnabled: false },
      })
    }
  }
)
