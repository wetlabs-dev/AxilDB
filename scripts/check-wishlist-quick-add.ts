import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { processClaimedCuratorJob } from '../lib/ai-curator'
import { queueWishlistResearch } from '../lib/wishlist-queue'
import { wishProposal, readWishlistDraft, wishInput } from '../lib/wishlist-draft'
import { recordWish, reviewTarget, quickReview } from '../lib/wishlist-quick-add'

const url = new URL(process.env.DATABASE_URL || '')
assert.equal(url.host, '127.0.0.1:55445')
assert.equal(url.pathname, '/axildb_integrations')
const prisma = new PrismaClient()
const rollback = new Error('Discard fixture')
const raw = { name: 'Sumatra Blue', maximum: '35' }
const response = {
  identity: 'Sarcopyramis sp.',
  aliases: ['Sumatra Blue'],
  alternatives: ['Unresolved trade plant'],
  confidence: 'ambiguous',
  guidance: 'Uncertain identity. Pet safety unknown.',
}
const source = 'https://botanical.example.test/study'
const provider = {
  output: [
    {
      type: 'web_search_call',
      status: 'completed',
      action: { sources: [{ url: source }, { url: 'javascript:alert(1)' }] },
    },
  ],
  output_text: JSON.stringify({
    suggestedValue: response,
    supportingReferences: [{ url: 'https://invented.example.test' }],
  }),
  usage: { input_tokens: 80, output_tokens: 110 },
}
assert.equal(wishInput.safeParse({ ...raw, maximum: '-1' }).success, false)
assert.equal(wishProposal({}, response)?.guidance, '')
assert.equal(wishProposal(provider, null), null)
assert.deepEqual(wishProposal(provider, response)?.sources, [source])

async function run() {
  const original = globalThis.fetch
  const key = process.env.OPENAI_API_KEY
  let calls = 0
  globalThis.fetch = async (_url, init) => {
    const request = JSON.parse(String(init?.body))
    assert.deepEqual(JSON.parse(request.input[1].content[0].text).context, { suppliedName: raw.name })
    assert(!request.input[1].content[0].text.includes('maximum'))
    assert(request.tools[0].type === 'web_search')
    calls++
    return Response.json(provider)
  }
  try {
    await prisma.$transaction(
      async (tx) => {
        const user = await tx.user.create({
          data: { email: randomUUID() + '@example.test', passwordHash: 'disabled' },
        })
        const { id } = await tx.collection.create({
          data: {
            name: 'Quick Add fixture',
            slug: randomUUID(),
            aiFeaturesEnabled: true,
            aiCuratorEnabled: true,
            memberships: { create: { userId: user.id, role: 'MANAGER', status: 'ACTIVE' } },
          },
        })
        const shape = {
          ...raw,
          choice: 'new',
          label: raw.name,
          note: '',
          request: randomUUID(),
          acknowledged: true,
        }
        const queue = () => queueWishlistResearch(tx, id, user.id, raw)
        delete process.env.OPENAI_API_KEY
        await assert.rejects(queue, /provider unavailable/)
        const manual = await reviewTarget(tx, id, user.id, raw.name, '')
        assert(manual && manual.matches.length === 0)
        const input = quickReview.parse({ ...shape, review: manual.review })
        const first = await recordWish(tx, id, user, input)
        assert(first.id)
        assert((await recordWish(tx, id, user, input)).error)
        assert((await recordWish(tx, id, user, { ...input, request: randomUUID() })).error)
        const entry = await tx.plantDefinition.findUniqueOrThrow({ where: { id: first.id } })
        assert.equal(entry.provisionalTaxon, raw.name)
        assert.equal(entry.maximumPurchasePrice?.toString(), '35')
        assert.equal(entry.identificationStatus, 'PROVISIONAL')
        process.env.OPENAI_API_KEY = 'synthetic'
        await tx.aiCuratorSettings.upsert({
          where: { id: 'global' },
          create: { id: 'global', enabled: true, deferredCurator: true, model: 'gpt-6-luna', dailyBudgetDollars: 0 },
          update: { enabled: true, deferredCurator: true, model: 'gpt-6-luna', dailyBudgetDollars: 0 },
        })
        await assert.rejects(queue, /budget unavailable/)
        const settings = await tx.aiCuratorSettings.update({
          where: { id: 'global' },
          data: { enabled: true, deferredCurator: true, model: 'gpt-6-luna', dailyBudgetDollars: 100, monthlyBudgetDollars: 500 },
        })
        const job = await queue()
        assert.equal((await queue()).id, job.id)
        await tx.collection.update({ where: { id }, data: { aiCuratorEnabled: false } })
        await assert.rejects(queue, /Curator is disabled/)
        await tx.collection.update({ where: { id }, data: { aiCuratorEnabled: true } })
        const reused = await queueWishlistResearch(tx, id, user.id, { ...raw, maximum: '40' })
        assert.equal(reused.id, job.id)
        assert.equal(
          JSON.parse((await tx.aiCuratorJob.findUniqueOrThrow({ where: { id: job.id } })).reason!).maximum,
          '40'
        )
        assert.equal((await readWishlistDraft(tx, id, user.id, job.id))?.status, 'QUEUED')
        assert.equal(await readWishlistDraft(tx, id, 'other', job.id), null)
        assert.equal(await readWishlistDraft(tx, 'other', user.id, job.id), null)
        const claimed = await tx.aiCuratorJob.update({
          where: { id: job.id },
          data: { status: 'RUNNING', claimedBy: 'fixture', attempts: 1 },
        })
        const result = await processClaimedCuratorJob(tx as PrismaClient, settings, claimed)
        assert.equal(calls, 1)
        assert.equal(result.status, 'COMPLETED')
        const review = await reviewTarget(tx, id, user.id, raw.name, job.id)
        assert(review?.draft?.proposal)
        assert.equal(review.matches[0].id, first.id)
        assert.equal(review.matches[0].exact, true)
        assert.deepEqual(review.draft.proposal.sources, [source])
        const again = await recordWish(tx, id, user, {
          ...input,
          request: randomUUID(),
          choice: first.id,
          id: job.id,
          maximum: '40',
          note: 'Edited by owner',
          review: review.review,
        })
        assert.equal(again.id, first.id)
        assert.equal(await tx.plantDefinition.count({ where: { collectionId: id } }), 1)
        const updated = await tx.plantDefinition.findUniqueOrThrow({ where: { id: first.id } })
        assert.equal(updated.maximumPurchasePrice?.toString(), '40')
        assert.equal(updated.acquisitionResearchSummary, null)
        assert.equal(await tx.plantInstance.count({ where: { collectionId: id } }), 0)
        const note = await tx.acquisitionResearchEntry.findFirstOrThrow({ where: { collectionId: id } })
        await tx.aiCuratorJob.update({ where: { id: job.id }, data: { expiresAt: new Date(0) } })
        assert.equal(await readWishlistDraft(tx, id, user.id, job.id), null)
        assert.equal(await reviewTarget(tx, id, user.id, raw.name, job.id), null)
        const failed = await queue()
        globalThis.fetch = async () =>
          Response.json({ error: { message: 'Private provider failure' } }, { status: 503 })
        const errorResult = await processClaimedCuratorJob(
          tx as PrismaClient,
          settings,
          await tx.aiCuratorJob.update({
            where: { id: failed.id },
            data: { status: 'RUNNING', claimedBy: 'fixture', attempts: 1 },
          })
        )
        assert.equal(errorResult.status, 'WAITING_FOR_HUMAN')
        const failedDraft = await readWishlistDraft(tx, id, user.id, failed.id)
        assert.equal(failedDraft?.proposal, null)
        assert(!JSON.stringify(failedDraft).includes('Private provider failure'))
        assert(await reviewTarget(tx, id, user.id, raw.name, ''))
        const revoked = await queueWishlistResearch(tx, id, user.id, { ...raw, name: 'another plant' })
        await tx.collectionMembership.updateMany({
          where: { userId: user.id, collectionId: id },
          data: { role: 'VIEWER' },
        })
        await assert.rejects(queue, /Access denied/)
        const ignored = await processClaimedCuratorJob(
          tx as PrismaClient,
          settings,
          await tx.aiCuratorJob.update({
            where: { id: revoked.id },
            data: { status: 'RUNNING', claimedBy: 'fixture', attempts: 1 },
          })
        )
        assert.equal(ignored.status, 'SKIPPED')
        assert.equal(calls, 1)
        assert.equal(note.body, 'Edited by owner')
        assert.deepEqual(note.urlsJson, [source])
        throw rollback
      },
      { timeout: 20000 }
    )
  } catch (e) {
    if (e !== rollback) throw e
  } finally {
    globalThis.fetch = original
    if (key) process.env.OPENAI_API_KEY = key
    else delete process.env.OPENAI_API_KEY
    await prisma.$disconnect()
  }
  console.log(
    'Quick Add manual, duplicate, stale review, mocked provider, budget, owner scope, journal and ownership checks passed.'
  )
}
void run()
