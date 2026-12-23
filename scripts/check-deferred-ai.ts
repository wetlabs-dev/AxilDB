import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Prisma, PrismaClient } from '@prisma/client'
import { processClaimedCuratorJob, pollCurator, budgetSnapshot, processAiCuratorWake } from '../lib/ai-curator'
import { pollDeferred, closeUncertain, reserveDeferred } from '../lib/deferred-ai'
import { processPendingImageModeration } from '../lib/image-moderation'
import { getOrCreateTodaysCollectionBriefing } from '../lib/briefing'
import { generateBriefing, processBriefings } from '../lib/briefing/generate'
import { retryCuratorJob } from '../lib/ai-curator-job-recovery'

const target = new URL(process.env.DATABASE_URL!)
assert.equal(target.host, '127.0.0.1:55445')
assert.equal(target.pathname, '/axildb_deferred_test')
assert(!process.env.OPENAI_API_KEY)
const db = new PrismaClient()
const cwd = process.cwd()
const original = globalThis.fetch
let posts = 0,
  gets = 0,
  screens = 0,
  lost = false,
  wrong = false
let text = ''
const sentinel = 'SECRET-' + randomUUID()
const model = 'gpt-6-luna'
const terra = 'gpt-6.1-terra'
async function main() {
  const tmp = await mkdtemp(join(tmpdir(), 'deferred-fixture-'))
  const collectionId = randomUUID(),
    userId = randomUUID(),
    other = randomUUID()
  const scope = { collectionId, collectionSlug: collectionId, userId, timezone: 'UTC' }
  const before = await db.aiCuratorSettings.findUnique({ where: { id: 'global' } })
  const opts = {
    taskModels: { definition: model },
    deferredCurator: true,
    deferredImages: true,
    deferredBriefings: true,
    enabled: true,
    concurrency: 1,
    model,
    dailyBudgetDollars: 5,
    monthlyBudgetDollars: 50,
  }
  await db.user.createMany({
    data: [userId, other].map((id) => ({ id, email: id + '@example.invalid', passwordHash: 'disabled' })),
  })
  await db.collection.create({
    data: {
      id: collectionId,
      slug: collectionId,
      name: 'Synthetic',
      aiFeaturesEnabled: true,
      aiCuratorEnabled: true,
      aiBriefingEnabled: true,
      memberships: { create: [userId, other].map((userId) => ({ userId, status: 'ACTIVE', role: 'MANAGER' })) },
    },
  })
  const settings = await db.aiCuratorSettings.upsert({ where: { id: 'global' }, create: opts, update: opts })
  process.env.OPENAI_API_KEY = 'synthetic'
  process.env.AXILDB_IMAGE_MODERATION_ENABLED = 'true'
  process.env.OPENAI_PLANT_IMAGE_CHECK_MODEL = 'gpt-5.4-mini'
  process.env.OPENAI_IMAGE_MODERATION_MODEL = 'gpt-5.4-mini'
  process.env.AXILDB_BACKUP_ROOT = join(tmp, 'backups')
  let manual = 0
  process.env.AXILDB_AI_BRIEFING_ENABLED = 'true'
  let violation = ''
  globalThis.fetch = async (url, init) => {
    try {
      const address = String(url)
      assert(address.startsWith('https://api.openai.com/v1/'))
      if (address.endsWith('/moderations')) {
        screens++
        assert(!JSON.parse(String(init?.body)).background)
        assert.equal(JSON.parse(String(init?.body)).model, 'omni-moderation-latest')
        return Response.json({ results: [{ flagged: false }] })
      }
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body))
        if (!body.background) {
          manual++
          assert(!JSON.stringify(body).includes(sentinel))
          assert(body.input.includes('public-botany'))
          await writeFile(join(tmp, 'backups/.migration/outbound-hold.json'), '{}')
          return Response.json({ status: 'incomplete', usage: { input_tokens: 25, output_tokens: 5 } })
        }
        posts++
        assert.equal(body.model, posts === 5 ? terra : model)
        assert.equal(body.background, true)
        assert.equal(body.stream, false)
        assert.equal(body.store, false)
        assert.equal(body.service_tier, 'default')
        assert.equal(body.background_options.completion_window, '8h')
        assert(!JSON.stringify(body).includes(sentinel))
        assert(!JSON.stringify(body).includes('maximumPurchasePrice'))
        if (lost) return Promise.reject(Error('uncertain POST'))
        return Response.json({ id: 'resp_' + posts, status: 'queued', model: body.model })
      }
      assert.equal(init?.method, 'GET')
      assert(!init.body)
      gets++
      return Response.json({
        id: wrong ? 'resp_wrong' : address.split('/').at(-1),
        status: 'completed',
        model: posts === 5 ? terra : model,
        service_tier: 'default',
        ...(posts === 1 ? { background_options: { completion_window: '8h' } } : {}),
        usage: { input_tokens: 1000, output_tokens: 100, cached_tokens: 3000000000 },
        output_text: text,
      })
    } catch (error) {
      violation = String(error)
      throw error
    }
  }
  const due = async () =>
    db.deferredAiRequest.updateMany({ where: { collectionId, state: 'PENDING' }, data: { dueAt: new Date(0) } })
  const job = async () => {
    const def = await db.plantDefinition.create({
      data: {
        collectionId,
        genus: 'Hoya',
        species: 'carnosa',
        notes: sentinel,
        maximumPurchasePrice: 73,
        watchPolicy: { private: sentinel },
      },
    })
    return db.aiCuratorJob.create({
      data: {
        collectionId,
        plantDefinitionId: def.id,
        jobType: 'REFERENCE_RESEARCH',
        phase: 'ENRICHMENT',
        targetField: 'references',
        status: 'RUNNING',
        claimedBy: randomUUID(),
        claimedAt: new Date(),
        attempts: 1,
      },
    })
  }
  try {
    text = JSON.stringify({
      suggestedValue: { gbifUrl: 'https://example.org/botany' },
      reasoning: 'Botanical fixture',
      title: 'Reference',
      confidence: 0.8,
    })
    const startingSpend = (await budgetSnapshot(db, settings)).todaySpend
    const addedMicros = (value: number) => Math.round((value - startingSpend) * 1e6)
    const first = await job()
    await processClaimedCuratorJob(db, settings, first)
    assert.equal(posts, 1, violation)
    assert((await budgetSnapshot(db, settings)).reserved > 0)
    await processAiCuratorWake(db)
    assert.equal(posts, 1, 'concurrency is bounded across wakes')
    await db.plantDefinition.update({
      where: { id: first.plantDefinitionId! },
      data: { watchLastAttempt: new Date() },
    })
    await db.aiCuratorSettings.update({ where: { id: 'global' }, data: { taskModels: { definition: 'gpt-6.1-terra' } } })
    await due()
    wrong = true
    await pollCurator(db)
    assert.equal(await db.aiUsageEvent.count({ where: { collectionId } }), 0)
    wrong = false
    await due()
    await assert.rejects(
      pollDeferred(db, 'AI_CURATOR', async () => {
        throw Error('simulated crash')
      }),
      /simulated crash/
    )
    assert.equal(await db.aiUsageEvent.count({ where: { collectionId } }), 0)
    assert.equal(await db.deferredAiRequest.count({ where: { collectionId, state: 'PENDING' } }), 1)
    await due()
    const fresh = new PrismaClient()
    try {
      await Promise.all([pollCurator(fresh), pollCurator(db)])
    } finally {
      await fresh.$disconnect()
    }
    assert.equal(posts, 1)
    assert.equal(await db.aiCuratorSuggestion.count({ where: { jobId: first.id } }), 1)
    const usage = await db.aiUsageEvent.findMany({ where: { collectionId } })
    assert.equal(usage.length, 1)
    assert(usage[0].success)
    assert.equal(usage[0].model, model)
    assert.equal(usage[0].totalTokens, 1100)
    assert.equal(usage[0].cachedInputTokens, null)
    assert.equal((await db.aiCuratorSuggestion.findFirstOrThrow({where:{jobId:first.id}})).model,model)
    await db.aiCuratorSettings.update({ where: { id: 'global' }, data: { taskModels: opts.taskModels } })
    assert.equal(Number(usage[0].estimatedCostDollars), 0.00009)
    assert.equal((await budgetSnapshot(db, settings)).reserved, 0)
    const spent = await budgetSnapshot(db, settings)
    assert.equal(addedMicros(spent.todaySpend), 90)
    await db.plantDefinition.delete({ where: { id: first.plantDefinitionId! } })
    assert.equal(await db.aiCuratorJob.count({ where: { id: first.id } }), 0)
    assert.deepEqual(await budgetSnapshot(db, settings), spent)
    const stale = await job()
    await processClaimedCuratorJob(db, settings, stale)
    await db.plantDefinition.update({ where: { id: stale.plantDefinitionId! }, data: { species: 'bella' } })
    await due()
    await pollCurator(db)
    assert(!(await db.aiCuratorSuggestion.count({ where: { jobId: stale.id } })))
    const failed = await db.aiUsageEvent.findFirstOrThrow({ where: { collectionId, success: false } })
    assert.equal(Number(failed.estimatedCostDollars), 0.00015)
    assert.equal(addedMicros((await budgetSnapshot(db, settings)).todaySpend), 240)
    const uncertain = await job()
    lost = true
    await processClaimedCuratorJob(db, settings, uncertain)
    lost = false
    const hold = await db.deferredAiRequest.findFirstOrThrow({ where: { collectionId, state: 'REVIEW' } })
    assert.equal(await retryCuratorJob(db, uncertain.id), 'WORKER_BUSY')
    assert.equal(posts, 3)
    await closeUncertain(db, hold.id)
    await assert.rejects(closeUncertain(db, hold.id))
    assert.equal((await budgetSnapshot(db, settings)).reserved, 0)
    const closed = await budgetSnapshot(db, settings)
    assert.equal(addedMicros(closed.todaySpend), 240 + hold.reservedMicros)
    await db.aiUsageEvent.deleteMany({ where: { collectionId, feature: 'AI_CURATOR' } })
    assert.deepEqual(await budgetSnapshot(db, settings), closed)
    const beforeLimit = await job()
    await db.aiCuratorSettings.update({ where: { id: 'global' }, data: { dailyBudgetDollars: 0 } })
    await processClaimedCuratorJob(db, settings, beforeLimit)
    assert.equal(posts, 3)
    console.log(
      'Bounded submission, crash rollback, recovery, stale context, discount evidence, full-rate fallback accounting and lost acknowledgement passed.'
    )
    await db.reminder.create({
      data: { collectionId, userId, title: sentinel, body: sentinel, dueAt: new Date() },
    })
    const note = await getOrCreateTodaysCollectionBriefing(db, scope)
    assert.equal(note.status, 'QUEUED')
    const second = await getOrCreateTodaysCollectionBriefing(db, { ...scope, userId: other })
    assert(!JSON.stringify(second).includes(sentinel))
    assert.equal(note.id, second.id)
    text = 'Today’s fixture briefing.'
    await processBriefings(db)
    assert.equal(posts, 4, violation)
    await due()
    await processBriefings(db)
    assert.equal(
      (await db.collectionBriefing.findUniqueOrThrow({ where: { id: note.id } })).summaryMarkdown,
      text
    )
    console.log('Shared daily note, member privacy, local fallback, worker submission and recovery passed.')
    await mkdir(join(tmp, 'public/uploads'), { recursive: true })
    process.chdir(tmp)
    await writeFile('public/uploads/test.jpg', 'synthetic-not-a-real-image')
    const photo = () =>
      db.photo.create({
        data: {
          collectionId,
          entityType: 'PLANT_DEFINITION',
          entityId: stale.plantDefinitionId!,
          uploadedByUserId: userId,
          path: '/uploads/test.jpg',
          filename: 'test.jpg',
        },
      })
    const firstPhoto = await photo()
    text = JSON.stringify({ containsPlant: 'yes', confidence: 0.9, suggestedCaption: 'Plant' })
    await db.aiCuratorSettings.update({ where: { id: 'global' }, data: { deferredImages: false } })
    await processPendingImageModeration(db, 1)
    assert.equal(screens, 1)
    assert.equal(posts, 4)
    await db.aiCuratorSettings.update({ where: { id: 'global' }, data: { deferredImages: true, taskModels: { image: terra } } })
    await processPendingImageModeration(db, 1)
    await processPendingImageModeration(db, 1)
    assert.equal(screens, 1)
    assert.equal(posts, 5, violation)
    const imageJob = await db.deferredAiRequest.findFirstOrThrow({where:{subject:firstPhoto.id}})
    const reserve = (model:string) => reserveDeferred({model,max_output_tokens:450},true)
    assert.equal(imageJob.model, terra)
    assert.equal(imageJob.reservedMicros, reserve(terra))
    assert(reserve(terra)>reserve(model))
    await db.aiCuratorSettings.update({where:{id:'global'},data:{taskModels:opts.taskModels}})
    await db.photo.update({ where: { id: firstPhoto.id }, data: { caption: 'Human' } })
    await due()
    await processPendingImageModeration(db, 1)
    const saved = await db.photo.findUniqueOrThrow({ where: { id: firstPhoto.id } })
    const imageUsage = await db.aiUsageEvent.findFirstOrThrow({where:{collectionId,model:terra}})
    assert.equal(Number(imageUsage.estimatedCostDollars),0.0015)
    assert.equal(saved.caption, 'Human')
    assert.equal(saved.moderationStatus, 'APPROVED')
    const changed = await photo()
    await processPendingImageModeration(db)
    await writeFile('public/uploads/test.jpg', 'different')
    await due()
    await processPendingImageModeration(db)
    assert.equal(
      (await db.photo.findUniqueOrThrow({ where: { id: changed.id } })).moderationStatus,
      'MODERATION_FAILED'
    )
    await mkdir(join(tmp, 'backups/.migration'), { recursive: true })
    const regen = () =>
      generateBriefing(db, {
        collectionId,
        userId,
        force: true,
        source: {
          ...(note.structuredJson as any),
          genus: 'public-botany',
          recentNotes: [sentinel],
          detail: { caption: sentinel, location: sentinel, distributor: sentinel },
        },
      })
    assert.equal((await regen()).status, 'FAILED')
    assert.equal(manual, 1, 'restore hold prevents the interactive retry')
    assert.equal((await regen()).status, 'FAILED')
    assert.equal(manual, 1, 'restore hold prevents an initial submission')
    console.log('Deletion-safe budgets, legacy photo options, manual filtering and restore holds passed.')
    assert.equal(violation, '')
    assert(gets >= 7)
    console.log(
      'Safety screening, delayed plant check, consent, caption race, changed bytes and usage passed.',
      { posts, gets, screens }
    )
  } finally {
    process.chdir(cwd)
    globalThis.fetch = original
    await rm(tmp, { recursive: true, force: true })
    await db.deferredAiRequest.deleteMany({ where: { collectionId } })
    await db.collection.delete({ where: { id: collectionId } })
    await db.user.deleteMany({ where: { id: { in: [userId, other] } } })
    if (before) {
      const { id, calibrationPolicy, wishlistWatch, ...data } = before
      await db.aiCuratorSettings.update({ where: { id }, data: {...data,taskModels:data.taskModels ?? Prisma.DbNull} })
    } else await db.aiCuratorSettings.deleteMany({ where: { id: 'global' } })
  }
}
main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => db.$disconnect())
