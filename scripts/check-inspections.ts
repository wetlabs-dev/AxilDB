import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import {
  inspectionCadence,
  inspectionInclude,
  starters,
} from '../lib/inspections'
import { observeIssue } from '../lib/plant-issues'
import { getCareQueue } from '../lib/care-queue'
import { executeCareOperation } from '../lib/care-queue-operations'
import {
  applyCareQueueMutation,
  type MutationContext,
} from '../lib/care-queue-mutations'

const db = new PrismaClient()
async function main() {
  assert.equal(
    new URL(process.env.DATABASE_URL!).pathname,
    '/axildb_integrations'
  )
  const collection = await db.collection.create({
    data: { name: 'Fixture', slug: randomUUID() },
  })
  const user = await db.user.create({
    data: { email: randomUUID() + '@example.test', passwordHash: 'test' },
  })
  const collectionId = collection.id,
    userId = user.id
  try {
    const membership = await db.collectionMembership.create({
      data: { userId, collectionId, status: 'ACTIVE', role: 'LOGGER' },
    })
    const context: MutationContext = {
      collection,
      user,
      membership,
      role: 'LOGGER',
    }
    const data = starters.map(([name, health, pest]) => ({
      collectionId,
      name,
      health,
      pest,
      starter: name,
    }))
    for (const count of [4, 0])
      assert.equal(
        (await db.inspectionProfile.createMany({ data, skipDuplicates: true }))
          .count,
        count
      )
    const profile = await db.inspectionProfile.findFirstOrThrow({
      where: { collectionId, name: 'Resilient' },
    })
    const def = await db.plantDefinition.create({
      data: {
        collectionId,
        genus: 'Test',
        inspectionProfileId: profile.id,
        inspectionAssignedAt: new Date(),
      },
    })
    const plant = await db.plantInstance.create({
      data: {
        collectionId,
        plantDefinitionId: def.id,
        plantId: 'TEST-1',
        instanceType: 'ACQUIRED',
      },
      include: inspectionInclude,
    })
    const plantInstanceId = plant.id,
      activity = 'GENERAL_INSPECTION'
    const now = new Date()
    assert.equal(inspectionCadence(activity, plant, now).cadence?.interval, 42)
    const queue = await getCareQueue(db, {
      collectionId,
      collectionSlug: collection.slug,
      userId,
    })
    assert.equal(
      queue.filter((i) => ['HEALTH_CHECK', 'PEST_CHECK'].includes(i.taskType))
        .length,
      2
    )
    plant.careCadenceOverrides.push({
      id: randomUUID(),
      plantInstanceId,
      activatedAt: null,
      activity,
      mode: 'DISABLED',
      interval: null,
      unit: null,
    })
    assert.equal(inspectionCadence(activity, plant, now).cadence, null)
    for (const interval of [7, 3])
      plant.inspectionWatches.push(
        await db.inspectionWatch.create({
          data: {
            plantInstanceId,
            reason: 'Test',
            interval,
            unit: 'DAY',
            startsAt: now,
            endsAt: new Date(+now + 86400000),
            activity,
          },
        })
      )
    assert.equal(inspectionCadence(activity, plant, now).cadence?.interval, 3)
    assert.equal(
      inspectionCadence(activity, plant, new Date(+now + 86400000)).cadence,
      null
    )
    const input = {
      collectionId,
      plantInstanceId,
      title: 'Thrips',
      severity: 'Minor',
      trend: 'Unknown',
      certainty: 'Suspected',
      status: 'Open',
    } as const
    const create = () =>
      db.$transaction((tx) => observeIssue(tx, userId, input))
    const issue = await create()
    await assert.rejects(create())
    await assert.rejects(
      db.$transaction((tx) =>
        observeIssue(tx, userId, { ...input, collectionId: 'wrong' })
      )
    )
    await assert.rejects(
      db.$transaction((tx) =>
        observeIssue(
          tx,
          userId,
          { ...input, title: 'Wilting' },
          { photoId: 'wrong' }
        )
      )
    )
    const close = () =>
      db.$transaction((tx) =>
        observeIssue(tx, userId, {
          ...input,
          issueId: issue.id,
          version: 1,
          status: 'Resolved',
        })
      )
    await close()
    await assert.rejects(close())
    assert.equal(
      await db.issueObservation.count({ where: { issueId: issue.id } }),
      2
    )
    const identity = { operationId: randomUUID(), issuedAt: Date.now() }
    const record = (fail = false) =>
      executeCareOperation(
        db,
        {
          collectionId,
          userId,
          action: 'complete',
          fd: new FormData(),
          identity,
        },
        async (tx) => {
          const ids = []
          for (const task of ['HEALTH_CHECK', 'PEST_CHECK']) {
            const fd = new FormData()
            fd.set('taskType', task)
            fd.set('plantInstanceId', plantInstanceId)
            fd.set('queueCompletion', 'on')
            ids.push(
              (await applyCareQueueMutation(tx, context, 'complete', fd))
                .eventId
            )
            if (fail) throw new Error('interrupted')
          }
          return { ids }
        }
      )
    await assert.rejects(record(true), /interrupted/)
    assert.equal(
      await db.plantCareEvent.count({ where: { plantInstanceId } }),
      0
    )
    assert.deepEqual(await record(), await record())
    assert.equal(
      await db.plantCareEvent.count({ where: { plantInstanceId } }),
      2
    )
    console.log(
      'Inspection schedules, issue isolation, append-only history, rollback and retries passed.'
    )
  } finally {
    await db.inspectionWatch.deleteMany({ where: { plant: { collectionId } } })
    await db.plantInstance.deleteMany({ where: { collectionId } })
    await db.plantDefinition.deleteMany({ where: { collectionId } })
    await db.collection.delete({ where: { id: collectionId } })
    await db.user.delete({ where: { id: userId } })
  }
}
main().finally(() => db.$disconnect())
