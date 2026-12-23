import { dateInputValue } from '../lib/time'
import { processBriefings } from '../lib/briefing/generate'
import { pollCurator, processClaimedCuratorJob } from '../lib/ai-curator'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { adminSchema, type Offer } from '../lib/wishlist-watch/domain'
import { runWatch } from '../lib/wishlist-watch/worker'
import { openAI, type ResearchProvider } from '../lib/wishlist-watch/provider'
import { saveDigest, sendWatchDigests } from '../lib/wishlist-watch/digest'
import { readFileSync } from 'node:fs'

const url = new URL(process.env.DATABASE_URL!)
assert.equal(url.hostname, '127.0.0.1')
assert.equal(url.username, 'axil_worker')
assert.match(process.env.WATCH_FIXTURE ?? '', /^axil-watch-[a-f0-9]{16}$/)
assert(!process.env.OPENAI_API_KEY)
const db = new PrismaClient()
const local = new URL(url)
local.username = 'axil_app'
local.password = readFileSync(process.env.AXILDB_BACKUP_ROOT + '/credentials/app', 'utf8')
const app = new PrismaClient({ datasourceUrl: local.href })
async function test() {
  const id = 'prior',
    collectionId = 'fixture'
  assert.equal(await app.plantObservation.count({ where: { id: 'legacy', vendor: 'Original' } }), 1)
  const user = await app.user.create({
    data: {
      email: 'synthetic@example.test',
      passwordHash: 'disabled',
      emailVerifiedAt: new Date(),
      twoFactor: { create: { secretCiphertext: 'fixture', enabledAt: new Date() } },
    },
  })
  await app.collection.update({
    where: { id: collectionId },
    data: {
      aiFeaturesEnabled: true,
      aiCuratorEnabled: true,
      memberships: { create: { userId: user.id, role: 'MANAGER', status: 'ACTIVE' } },
    },
  })
  await app.plantDefinition.update({
    where: { id },
    data: { acquisitionStatus: 'WISHLIST', idealPurchasePrice: 12 },
  })
  const s = adminSchema.parse({ enabled: true, allowTemporaryStorage: true, budget: 10 })
  await app.aiCuratorSettings.upsert({
    where: { id: 'global' },
    create: { enabled: true, wishlistWatch: s },
    update: { enabled: true, wishlistWatch: s },
  })
  let now = new Date()
  await saveDigest(app, user.id, { frequency: 'CYCLE' }, now)
  const x: Offer = {
    url: 'https://shop.example.org/hoya',
    variant: '',
    retailer: 'Nursery',
    title: 'Hoya carnosa',
    condition: 'ESTABLISHED',
    size: null,
    sizeMatches: null,
    match: 'EXACT',
    stock: 'IN_STOCK',
    price: '9.00',
    currency: 'USD',
    shipping: 'UNKNOWN',
    shippingCost: null,
    shippingCurrency: null,
    shippingTerms: null,
    purchasable: true,
    evidence: 'PRODUCT',
    excerpt: 'Hoya carnosa in stock $9.00',
    uncertainty: null,
  }
  const provider: ResearchProvider = {
    ...openAI,
    available: () => true,
    submit: async (plan) => ({
      id: 'resp_' + plan.target,
      state: 'completed',
      cost: 10100,
      opened: [x.url],
      sources: [],
      data: { target: plan.target, broadPerformed: true, complete: true, listings: [x] },
    }),
  }
  assert.equal(await runWatch(db, provider, () => now), 'COMPLETED')
  now = new Date(+now + 3600001)
  assert.equal(
    await sendWatchDigests(db, now, async (mail) => {
      assert.equal(mail.to, user.email)
    }),
    1
  )
  now = new Date(+now + 4 * 86400000)
  assert.equal(
    await runWatch(
      db,
      {
        ...provider,
        submit: async () => ({ id: 'resp_pending', state: 'pending', opened: [], sources: [] }),
      },
      () => now
    ),
    'PENDING'
  )
  const other = await app.plantDefinition.create({
    data: { collectionId, genus: 'Hoya', species: 'bella', acquisitionStatus: 'WISHLIST' },
  })
  await app.watchJob.create({ data: { collectionId, plantDefinitionId: other.id, activeKey: other.id } })
  await assert.rejects(db.plantObservation.findMany({ select: { notes: true } }))
  await assert.rejects(db.integrationAuthorization.findMany({ select: { tokenHash: true } }))
  await assert.rejects(db.deferredAiRequest.deleteMany({ where: { id: 'missing' } }))
  const settings = await app.aiCuratorSettings.update({
    where: { id: 'global' },
    data: { deferredCurator: true, deferredBriefings: true, model: 'gpt-6-luna' },
  })
  await app.collection.update({ where: { id: collectionId }, data: { aiBriefingEnabled: true } })
  const today = dateInputValue(new Date(), 'UTC')
  const note = await app.collectionBriefing.create({
    data: {
      collectionId,
      generatedByUserId: user.id,
      timezone: 'UTC',
      localDate: today,
      promptVersion: 'collection-briefing-v3',
      sourceHash: 'fixture',
      title: 'Fixture',
      summaryMarkdown: 'Fallback',
      structuredJson: { deferredLimits: { daily: 1, tokens: 1200 } },
      status: 'QUEUED',
    },
  })
  const job = await app.aiCuratorJob.create({
    data: {
      collectionId,
      plantDefinitionId: id,
      jobType: 'REFERENCE_RESEARCH',
      phase: 'ENRICHMENT',
      targetField: 'references',
      status: 'RUNNING',
      claimedBy: 'restricted-worker',
      claimedAt: new Date(),
      attempts: 1,
    },
  })
  let count = 0
  const original = globalThis.fetch
  try {
    process.env.OPENAI_API_KEY = 'offline'
    globalThis.fetch = async (url, init) => {
      if (init?.method === 'POST') return Response.json({ id: 'resp_restricted_' + ++count, status: 'queued' })
      const ref = String(url).split('/').at(-1)
      return Response.json({
        id: ref,
        status: 'completed',
        model: settings.model,
        usage: { input_tokens: 300, output_tokens: 30 },
        output_text:
          ref === 'resp_restricted_1'
            ? JSON.stringify({
                title: 'Reference',
                reasoning: 'No change',
                suggestedValue: null,
                confidence: 0.8,
              })
            : 'Fixture note',
      })
    }
    await processClaimedCuratorJob(db, settings, job)
    await processBriefings(db)
    assert.equal(count, 2)
    await app.deferredAiRequest.updateMany({ where: { state: 'PENDING' }, data: { dueAt: new Date(0) } })
    await pollCurator(db)
    await processBriefings(db)
    assert.equal((await app.aiCuratorJob.findUniqueOrThrow({ where: { id: job.id } })).status, 'SKIPPED')
    assert.equal(
      (await app.collectionBriefing.findUniqueOrThrow({ where: { id: note.id } })).summaryMarkdown,
      'Fixture note'
    )
    assert.equal(await app.deferredAiRequest.count({ where: { state: 'SETTLED', usageId: { not: null } } }), 2)
    assert.equal(count, 2)
  } finally {
    delete process.env.OPENAI_API_KEY
    globalThis.fetch = original
  }
}
test()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await db.$disconnect()
    await app.$disconnect()
  })
