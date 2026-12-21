import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'
import { calendarDay } from '../lib/integrations/personal-day'

runFixture(
  async ({
    user,
    collectionId,
    coll,
    auth,
    grants,
    plant,
    def,
    prisma: db,
    call,
    reviewed,
    draft,
    approve,
    commit,
  }) => {
    for (const [date, hours] of [
      ['2026-03-08', 23],
      ['2026-11-01', 25],
    ] as const) {
      const d = calendarDay(new Date(date + 'T12:00Z'), 'America/New_York')
      assert.equal(Date.parse(d.endExclusive) - Date.parse(d.start), hours * 3600000)
    }
    const read = 'account.preferences.read',
      edit = 'account.preferences.edit'
    const first = await call(read, {})
    assert.equal(first.source, 'DEFAULTS')
    assert.equal(first.timezone, first.siteTimezone)
    await call(read, { userId: 'someone-else' }, true)
    const patch = {
      expectedUpdatedAt: null,
      changes: { timezone: 'Asia/Tokyo', temperatureUnit: 'FAHRENHEIT', lightUnit: 'FOOT_CANDLE' },
    }
    await draft(edit, { ...patch, collectionId }, true)
    await draft(edit, { ...patch, changes: { timezone: 'Unknown/Bad' } }, true)
    await draft(edit, { ...patch, changes: { welcomeEmails: false } }, true)
    const stale = await draft(edit, patch)
    await commit(edit, stale.previewId, true)
    await reviewed(edit, patch)
    await approve(stale.previewId)
    await commit(edit, stale.previewId, true)
    const changed = await call(read, {})
    assert.equal(changed.timezone, 'Asia/Tokyo')
    assert.equal(changed.temperatureUnit, 'FAHRENHEIT')
    assert.equal(changed.lightUnit, 'FOOT_CANDLE')
    assert(changed.updatedAt)
    await reviewed(edit, { expectedUpdatedAt: changed.updatedAt, changes: { lightUnit: 'LUX' } })
    assert.equal((await call(read, {})).timezone, 'Asia/Tokyo')
    const label = 'plants.labels.resolve'
    const path = '/c/' + coll.slug + '/instances/' + plant.id
    for (const payload of [
      plant.id,
      plant.plantId,
      path,
      'https://axildb.example.test' + path,
      '/instances/' + plant.id + '?collection=' + coll.slug,
    ])
      assert.equal((await call(label, { payload })).plantInstanceId, plant.id)
    for (const payload of [
      '/c/other/instances/' + plant.id,
      '/public/' + plant.id,
      '/locations/' + plant.id,
      '/instances/' + plant.plantId,
      'https://evil.example' + path,
      '/c//instances/' + plant.id,
      'https:///axildb.example.test' + path,
      'https://@axildb.example.test' + path,
      '/exhibit/withdrawn?token=' + plant.id,
      path + '?collection=x',
      path + '#token',
      '/c/../instances/' + plant.id,
      randomUUID(),
    ])
      await call(label, { payload }, true)
    const grantsFor = async (key: string, scopes: object[]) =>
      db.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify({ ...grants, [key]: scopes }) },
      })
    for (const key of ['plants.instances.read', label]) {
      await grantsFor(key, [{ type: 'resource', ids: [randomUUID()] }])
      await call(label, { payload: path }, true)
    }
    const type = await db.locationType.create({ data: { collectionId, name: 'Room', abbreviation: 'RM' } })
    const bench = await db.location.create({
      data: { collectionId, locationTypeId: type.id, name: 'Bench', code: 'B' },
    })
    await db.plantInstance.update({ where: { id: plant.id }, data: { currentLocationId: bench.id } })
    await grantsFor('plants.instances.read', [{ type: 'location', ids: [bench.id] }])
    assert.equal((await call(label, { payload: path })).plantInstanceId, plant.id)
    await db.plantInstance.update({ where: { id: plant.id }, data: { currentLocationId: null } })
    await call(label, { payload: path }, true)
    await db.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(grants) },
    })
    await db.plantInstance.update({ where: { id: plant.id }, data: { status: 'ARCHIVED' } })
    await call(label, { payload: path }, true)
    const days = (n: number) => new Date(Date.now() - 86400000 * n)
    await db.plantInstance.update({
      where: { id: plant.id },
      data: { status: 'ACTIVE', acquisitionDate: days(200) },
    })
    const add = 'activity.observations.add',
      correct = 'activity.observations.correct',
      feed = 'activity.events.read'
    const input = {
      plantInstanceId: plant.id,
      visibility: 'COLLECTION_MEMBER',
      title: 'Historical leaf',
      description: 'One leaf',
      observed: { date: '2025-03-09' },
    }
    await draft(add, { ...input, visibility: 'PUBLIC' }, true)
    await draft(add, { ...input, observed: { date: '2025-03-09', instant: '2025-03-09T15:00:00Z' } }, true)
    await draft(add, { ...input, observed: { date: '2099-10-10' } }, true)
    const saved = await reviewed(add, input)
    const original = (await call(feed, { eventId: saved.id })).items[0]
    assert.equal(original.observation.description, input.description)
    assert.equal(original.precision, 'DATE')
    assert.equal(original.localDate, input.observed.date)
    assert.equal(original.occurredAt, null)
    const amend = {
      eventId: saved.id,
      plantInstanceId: plant.id,
      visibility: input.visibility,
      correctedSummary: 'Two leaves',
    }
    await draft(correct, { ...amend, plantInstanceId: randomUUID() }, true)
    await draft(correct, { ...amend, visibility: 'STAFF' }, true)
    const competing = await draft(correct, amend)
    await approve(competing.previewId)
    const updated = await reviewed(correct, amend)
    await commit(correct, competing.previewId, true)
    const page = await call(feed, { plantInstanceId: plant.id, limit: 1 })
    assert(page.hasMore)
    assert.equal(page.items[0].observation.description, input.description)
    assert(page.items[0].superseded)
    const second = await call(feed, { plantInstanceId: plant.id, after: page.next })
    assert.equal(second.items[0].id, updated.id)
    assert.equal(second.items[0].correctionOf, saved.id)
    assert.equal(second.items[0].observation.description, amend.correctedSummary)
    assert.equal(second.items[0].localDate, input.observed.date)
    assert.equal(await db.plantCareEvent.count({ where: { collectionId } }), 0)
    const staff = await reviewed(add, {
      ...input,
      visibility: 'STAFF',
      observed: { instant: '2025-03-09T10:30:00-04:00' },
    })
    assert.equal((await call(feed, { eventId: staff.id })).items[0].occurredAt, '2025-03-09T14:30:00.000Z')
    await db.domainEvent.update({ where: { id: saved.id }, data: { redactedAt: new Date() } })
    assert.equal((await call(feed, { eventId: updated.id })).items.length, 0)

    const cal = 'activity.calibration.read',
      query = { definitionId: def.id, activity: 'WATERING' }
    const count = () =>
      Promise.all([
        db.metricCalibrationState.count({ where: { collectionId } }),
        db.aiCuratorJob.count({ where: { collectionId } }),
      ])
    const before = await count()
    assert.equal((await call(cal, query)).status, 'UNAVAILABLE')
    await call(cal, { ...query, definitionId: randomUUID() }, true)
    assert.deepEqual(await count(), before)
    await db.plantDefinitionCareCadence.create({
      data: { plantDefinitionId: def.id, activity: 'WATERING', interval: 7, unit: 'DAY' },
    })
    const events = Array.from({ length: 10 }, (_, i) => ({
      collectionId,
      plantInstanceId: plant.id,
      eventType: 'WATERED',
      performedAt: days(140 - i * 14),
    }))
    await db.plantCareEvent.createMany({ data: events.slice(0, 2) })
    await grantsFor('care.inspections.read', [{ type: 'collection', ids: [randomUUID()] }])
    await call(cal, query, true)
    await db.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(grants) },
    })
    const small = await call(cal, query)
    assert.equal(small.status, 'SUPPRESSED')
    assert.equal(small.summary, null)
    await db.plantCareEvent.createMany({ data: events.slice(2) })
    const report = await call(cal, query)
    assert.equal(report.status, 'AVAILABLE')
    assert.equal(report.summary.medianDays, 14)
    await db.plantInstanceCareCadenceOverride.create({
      data: { plantInstanceId: plant.id, activity: 'WATERING', mode: 'OVERRIDE', interval: 5, unit: 'DAY' },
    })
    assert.equal((await call(cal, query)).summary, null)
    assert.deepEqual(await count(), before)
    await db.collectionMembership.updateMany({
      where: { collectionId, userId: user.id },
      data: { role: 'LOGGER' },
    })
    assert.equal((await call(feed, { eventId: staff.id })).items.length, 0)
    await draft(add, input, true)
    await db.collectionMembership.updateMany({
      where: { collectionId, userId: user.id },
      data: { status: 'REMOVED' },
    })
    await call(cal, query, true)
    await call(feed, {}, true)
    await call(label, { payload: path }, true)
    assert.equal((await call(read, {})).lightUnit, 'LUX')
  }
)
