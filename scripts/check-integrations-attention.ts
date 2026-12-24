import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { digestTopic, digestEntity } from '../lib/care-digest-topics'
import { sendCareQueueDigestAlerts, type CareQueueDigest } from '../lib/email-alerts'
import { runFixture } from './check-integrations-care-fixture'

runFixture(
  async ({ prisma: db, user, collectionId, plant, auth, grants, call, draft, approve, commit, reviewed }) => {
    const read = 'care.notifications.attention.read',
      op = 'care.notifications.delivery',
      userId = user.id
    const now = new Date(),
      past = new Date(now.getTime() - 86400000)
    await db.user.update({ where: { id: userId }, data: { emailVerifiedAt: now } })
    await db.emailPreference.create({
      data: {
        userId,
        timezone: 'UTC',
        careQueueDigestEmailEnabled: true,
        careQueueDigestPushEnabled: true,
        careQueueDigestSendTime: '00:00',
      },
    })
    const plan = await db.treatmentPlan.create({
      data: {
        collectionId,
        plantInstanceId: plant.id,
        title: 'Fixture',
        steps: {
          create: { collectionId, stepType: 'APPLICATION', title: 'Private treatment', scheduledAt: past },
        },
      },
      include: { steps: true },
    })
    await db.plantCondition.create({
      data: {
        collectionId,
        plantInstanceId: plant.id,
        category: 'PESTS',
        severity: 'CRITICAL',
        observedAt: past,
        followUpAt: past,
      },
    })
    assert.equal(digestTopic({ source: 'protocol', taskType: 'REMINDER' }), 'WORKFLOW')
    const original = await call(read, {})
    assert(!JSON.stringify(original).includes('Private treatment'))
    assert.equal(original.topics.length, 4)
    assert((await call(read, { limit: 1 })).hasMore)
    const treatment = { topic: 'TREATMENT', channel: 'email', enabled: false }
    const monitoring = { topic: 'MONITORING', channel: 'push', enabled: false }
    const step = (await call(read, { topic: 'TREATMENT' })).items[0]
    assert.equal(step.status, 'DUE')
    assert.deepEqual(step.included, { email: true, push: true })
    assert.equal((await call(read, { topic: 'MONITORING' })).items[0].status, 'DUE')
    await draft(op, { ...monitoring, occurrenceId: step.occurrenceId }, true)
    await draft(op, { ...monitoring, userId }, true)
    const pending = await draft(op, treatment)
    await commit(op, pending.previewId, true)
    await reviewed(op, treatment)
    await approve(pending.previewId)
    await commit(op, pending.previewId, true)
    await draft(op, treatment, true)
    await reviewed(op, monitoring)
    const after = await call(read, {})
    assert.equal(after.total, original.total)
    assert.deepEqual((await call(read, { topic: 'TREATMENT' })).items[0].included, {
      email: false,
      push: true,
    })
    assert.deepEqual((await call(read, { topic: 'MONITORING' })).items[0].included, {
      email: true,
      push: false,
    })
    const worker = new PrismaClient({
      datasourceUrl: process.env.DATABASE_URL!.replace('axil_app:', 'axil_worker:'),
    })
    try {
      const messages: CareQueueDigest[] = [],
        push: string[] = []
      const send = () =>
        sendCareQueueDigestAlerts(worker, now, {
          email: async (to, message) => {
            if (to.id === userId) messages.push(message)
            return { mode: 'log', messageId: 'fixture' }
          },
          push: async (id, message) => {
            if (id === userId) push.push(message.body ?? '')
            return { sent: 1, skipped: false, considered: 1 }
          },
        })
      assert.equal((await send()).failed, 0)
      assert.equal((await send()).failed, 0)
      assert.equal(messages.length, 1)
      assert.equal(messages[0].categories.treatment, 0)
      assert.equal(messages[0].categories['pest/health check'], 1)
      assert.equal(push.length, 1)
      assert(
        push[0].startsWith(
          String(after.items.filter((i: { included: { push: boolean } }) => i.included.push).length) + ' '
        )
      )
    } finally {
      await worker.$disconnect()
    }
    await reviewed(op, { ...treatment, enabled: true })
    const one = { ...treatment, occurrenceId: step.occurrenceId }
    await reviewed(op, one)
    const silenced = await call(read, { topic: 'TREATMENT' })
    assert.deepEqual(silenced.items[0].occurrence, { email: false, push: true })
    assert.equal(silenced.topics.find((t: { topic: string }) => t.topic === 'TREATMENT').email, true)
    const restore = await draft(op, { ...one, enabled: true })
    await approve(restore.previewId)
    await db.treatmentPlanStep.update({
      where: { id: plan.steps[0].id },
      data: { scheduledAt: new Date(past.getTime() - 86400000) },
    })
    await commit(op, restore.previewId, true)
    assert.deepEqual((await call(read, { topic: 'TREATMENT' })).items[0].occurrence, {
      email: true,
      push: true,
    })
    assert.equal(await db.follow.count({ where: { userId, entityType: digestEntity } }), 2)
    const changed = await draft(op, { ...monitoring, enabled: true })
    await approve(changed.previewId)
    await db.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify({ ...grants, 'care.tasks.read': undefined }) },
    })
    await call(read, {}, true)
    await commit(op, changed.previewId, true)
    assert.deepEqual(
      (await db.treatmentPlanStep.findUniqueOrThrow({ where: { id: plan.steps[0].id } })).status,
      'PENDING'
    )
  }
)
