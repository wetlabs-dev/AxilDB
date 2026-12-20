import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { workload } from '../lib/collection-intelligence'
import { getCareQueue } from '../lib/care-queue'
import { loadCareForecast } from '../lib/care-forecast-service'
import { dateInputValue } from '../lib/time'
import { claimReminder, pendingReminders, reminderAllowed } from '../lib/quiet-reminders'
import { sendCareQueueDigestAlerts, type CareQueueDigest } from '../lib/email-alerts'
import { filterCareQueue } from '../lib/care-queue-view'

const url = new URL(process.env.DATABASE_URL!)
assert.equal(url.host, '127.0.0.1:55487')
assert.equal(url.pathname, '/axildb_test')
const db = new PrismaClient()
const timezone = 'America/New_York'
const now = new Date('2026-12-20T17:00:00Z')
async function main() {
  const user = await db.user.create({
    data: { email: 'quiet-' + randomUUID() + '@example.test', passwordHash: 'fixture', emailVerifiedAt: now },
  })
  const collection = await db.collection.create({
    data: { name: 'Quiet fixture', slug: 'quiet-' + randomUUID() },
  })
  const collectionId = collection.id,
    userId = user.id
  const scope = { collectionId, userId, timezone, now, collectionSlug: collection.slug }
  try {
    const membership = await db.collectionMembership.create({
      data: { collectionId, userId, status: 'ACTIVE', role: 'MANAGER' },
    })
    await db.emailPreference.create({
      data: {
        userId,
        timezone,
        careQueueDigestEmailEnabled: true,
        careQueueDigestPushEnabled: false,
        careQueueDigestSendTime: '00:00',
      },
    })
    const locationTypeId = (
      await db.locationType.create({ data: { collectionId, name: 'Room', abbreviation: 'RM' } })
    ).id
    const location = (name: string, parentLocationId?: string) =>
      db.location.create({ data: { collectionId, locationTypeId, name, code: name, parentLocationId } })
    const office = await location('Office'),
      shelf = await location('Shelf', office.id),
      home = await location('Home')
    const plantDefinitionId = (await db.plantDefinition.create({ data: { collectionId, genus: 'Test' } })).id
    const recipe = await db.fertilizerRecipe.create({ data: { collectionId, name: 'Fixture feed' } })
    await db.plantHusbandryGuide.create({
      data: { collectionId, plantDefinitionId, fertilizerRecipeId: recipe.id },
    })
    await db.plantDefinitionCareCadence.create({
      data: { plantDefinitionId, activity: 'FERTILIZING', interval: 28, unit: 'DAY', activatedAt: null },
    })
    const plants: { id: string }[] = []
    for (const place of [office, shelf, home]) {
      const plant = await db.plantInstance.create({
        data: {
          collectionId,
          plantDefinitionId,
          plantId: place.name,
          currentLocationId: place.id,
          instanceType: 'ACQUIRED',
          status: 'ACTIVE',
        },
      })
      plants.push(plant)
      await db.plantCareEvent.create({
        data: {
          collectionId,
          plantInstanceId: plant.id,
          eventType: 'FERTILIZED',
          performedAt: new Date('2026-11-20T16:00:00Z'),
        },
      })
      await db.plantCareAdjustment.create({
        data: { collectionId, plantInstanceId: plant.id, taskType: 'FERTILIZE', snoozedUntil: now },
      })
    }
    await db.collectionQuietDay.create({
      data: {
        collectionId,
        locationId: office.id,
        name: 'Sunday',
        quietType: 'WEEKLY_RECURRING',
        dayOfWeek: 0,
        timezone,
      },
    })
    const feed = async () => (await getCareQueue(db, scope)).filter((i) => i.taskType === 'FERTILIZE')
    const dates = async () => (await feed()).map((i) => dateInputValue(i.dueAt, timezone)).sort()
    assert.deepEqual(await dates(), ['2026-12-20', '2026-12-21', '2026-12-21'])
    assert.deepEqual(
      filterCareQueue(await feed(), 'today', now, timezone).map((i) => i.plantId),
      ['Home']
    )
    await db.collectionQuietDay.create({
      data: {
        collectionId,
        locationId: shelf.id,
        name: 'Monday',
        quietType: 'WEEKLY_RECURRING',
        dayOfWeek: 1,
        timezone,
      },
    })
    assert.deepEqual(await dates(), ['2026-12-20', '2026-12-21', '2026-12-22'])
    assert.deepEqual(
      (await loadCareForecast(db, scope)).days.slice(0, 3).map((d) => d.categories.FERTILIZE),
      [1, 1, 1]
    )
    await db.location.update({ where: { id: shelf.id }, data: { parentLocationId: home.id } })
    assert.deepEqual(await dates(), ['2026-12-20', '2026-12-20', '2026-12-21'])
    await db.location.update({ where: { id: shelf.id }, data: { parentLocationId: office.id } })
    const messages: CareQueueDigest[] = []
    const digest = () =>
      sendCareQueueDigestAlerts(db, now, {
        email: async (to, body) => {
          if (to.id === userId) messages.push(body)
          return { mode: 'log', messageId: 'test' }
        },
        push: async () => {
          throw Error('Unexpected push')
        },
      })
    await digest()
    assert.equal(messages[0]?.totalDue, 1)
    const reset = () =>
      db.emailPreference.update({
        where: { userId },
        data: { careDigestEmailClaimedAt: null, careQueueDigestLastSentAt: null },
      })
    await db.plantInstance.update({ where: { id: plants[2].id }, data: { currentLocationId: office.id } })
    await reset()
    await digest()
    assert.equal(messages.length, 1)
    await db.plantCondition.create({
      data: {
        collectionId,
        plantInstanceId: plants[0].id,
        category: 'PESTS',
        severity: 'CRITICAL',
        observedAt: now,
        followUpAt: now,
      },
    })
    await db.emailPreference.update({
      where: { userId },
      data: { quietHoursStart: '11:00', quietHoursEnd: '13:00' },
    })
    await digest()
    assert.equal(messages.length, 1)
    await db.emailPreference.update({
      where: { userId },
      data: { quietHoursStart: null, quietHoursEnd: null },
    })
    await digest()
    assert.equal(messages[1]?.criticalWarnings, 1)
    assert.equal(messages[1]?.totalDue, 0)
    const { metrics } = await workload(db, collectionId, userId, 10, now)
    const count = (measure: string) => metrics.find((m) => m.measure === measure)?.count
    assert.equal(count('Due today'), 0)
    assert.equal(count('Upcoming'), 3)
    assert.equal(count('Scheduling conflicts'), 1)
    await reset()
    await digest()
    assert.equal(messages.length, 2)
    await db.plantInstance.update({ where: { id: plants[2].id }, data: { currentLocationId: home.id } })
    const reminder = {
      collectionId,
      userId,
      entityType: 'PLANT_INSTANCE',
      title: 'Test',
      dueAt: now,
      nextSendAt: now,
    }
    await db.reminder.createMany({
      data: Array.from({ length: 50 }, () => ({
        ...reminder,
        entityId: plants[0].id,
        nextSendAt: new Date(+now - 1000),
      })),
    })
    const allowed = await db.reminder.create({ data: { ...reminder, entityId: plants[2].id } })
    const found = []
    for await (const r of pendingReminders(db, now)) {
      const row = await db.reminder.findUniqueOrThrow({ where: { id: r.id } })
      if (row.userId === userId && (await reminderAllowed(db, row, timezone, now))) found.push(row.id)
    }
    assert.deepEqual(found, [allowed.id])
    assert.equal(
      (await Promise.all([1, 2].map(() => claimReminder(db, allowed, 'email', user.email)))).filter(Boolean)
        .length,
      1
    )
    await db.collectionMembership.delete({ where: { id: membership.id } })
    assert.equal(await claimReminder(db, allowed, 'push', userId), null)
    assert.equal(await db.reminder.count({ where: { collectionId, lastSentAt: null } }), 51)
    assert.equal(await db.plantCareEvent.count({ where: { collectionId } }), 3)
    assert.equal(await db.plantCareAdjustment.count({ where: { collectionId, snoozedUntil: now } }), 3)
    console.log(
      'Quiet Days database checks passed. Calendar reconciliation, mixed and empty digests, critical warning deduplication, 50 deferrals, concurrent claims and revoked access.'
    )
  } finally {
    await db.collection.delete({ where: { id: collectionId } })
    await db.user.delete({ where: { id: userId } })
  }
}
main().finally(() => db.$disconnect())
