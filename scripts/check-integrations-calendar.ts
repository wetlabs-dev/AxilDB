import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'
import {
  dateInputValue,
  addCalendarDays,
  startOfDayInTimeZone,
} from '../lib/time'

type Task = {
  key: string
  taskType: string
  canRecord: boolean
  projected: boolean
  plantInstanceId: string | null
  occurrence: string | null
}

runFixture(
  async ({
    prisma,
    collectionId,
    user,
    def,
    plant,
    call,
    draft,
    commit,
    approve,
    reviewed,
  }) => {
    const timezone = 'America/New_York'
    const now = startOfDayInTimeZone(new Date(), timezone)
    const at = (days: number) => addCalendarDays(now, days, timezone)
    const date = (days: number) => dateInputValue(at(days), timezone)
    const plantInstanceId = plant.id
    const member = await prisma.collectionMembership.findFirstOrThrow({
      where: { collectionId, userId: user.id },
    })
    const other = await prisma.user.create({
      data: { email: randomUUID() + '@example.test', passwordHash: 'disabled' },
    })
    const reminder = await prisma.reminder.create({
      data: {
        collectionId,
        userId: user.id,
        title: 'Personal reminder',
        dueAt: at(0),
      },
    })
    await prisma.reminder.create({
      data: {
        collectionId,
        userId: other.id,
        title: 'Other member only',
        dueAt: at(0),
      },
    })
    await prisma.emailPreference.create({ data: { userId: user.id, timezone } })
    const locationType = await prisma.locationType.create({
      data: { collectionId, name: 'Room', abbreviation: 'RM' },
    })
    const home = await prisma.location.create({
      data: {
        collectionId,
        locationTypeId: locationType.id,
        name: 'Home',
        code: 'HOME',
      },
    })
    const room = await prisma.location.create({
      data: {
        collectionId,
        locationTypeId: locationType.id,
        parentLocationId: home.id,
        name: 'Office',
        code: 'OFFICE',
      },
    })
    await prisma.plantInstance.update({
      where: { id: plantInstanceId },
      data: { currentLocationId: room.id },
    })
    const recipe = await prisma.fertilizerRecipe.create({
      data: { collectionId, name: 'Fixture mix' },
    })
    await prisma.plantHusbandryGuide.create({
      data: {
        collectionId,
        plantDefinitionId: def.id,
        fertilizerRecipeId: recipe.id,
      },
    })
    for (const [activity, eventType] of [
      ['WATERING', 'WATERED'],
      ['FERTILIZING', 'FERTILIZED'],
      ['PRUNING', 'PRUNED'],
    ]) {
      await prisma.plantDefinitionCareCadence.create({
        data: { plantDefinitionId: def.id, activity, interval: 3, unit: 'DAY' },
      })
      await prisma.plantCareEvent.create({
        data: { collectionId, plantInstanceId, eventType, performedAt: at(-3) },
      })
    }
    const forecast = () => call('care.forecast.read', {})
    const page = await call('care.forecast.read', { limit: 1 })
    assert.equal(page.nextOffset, 1)
    const initial = await forecast()
    assert(!JSON.stringify(initial).includes('Other member only'))
    assert(
      initial.items.some(
        (r: Task) => r.projected && !r.canRecord && r.occurrence === null
      )
    )
    const entry = (data: { items: Task[] }, type: string) => {
      const row = data.items.find((r) => r.taskType === type && !r.projected)
      assert(row, type + ' missing from ' + JSON.stringify(data))
      const { key, occurrence, plantInstanceId } = row
      return { key, occurrence, plantInstanceId }
    }
    const count = () => prisma.plantCareEvent.count({ where: { collectionId } })
    const snooze = 'care.forecast.snooze',
      sync = 'care.forecast.sync',
      record = 'care.visible.record'
    await reviewed(snooze, { ...entry(initial, 'REMINDER'), days: 2 })
    assert.equal(
      (
        await prisma.reminder.findUniqueOrThrow({ where: { collectionId, id: reminder.id } })
      ).dueAt.toISOString(),
      at(2).toISOString()
    )
    await reviewed(snooze, { ...entry(initial, 'WATER'), days: 1 })
    await draft(snooze, { ...entry(initial, 'WATER'), days: 2 }, true)
    assert.equal(await count(), 3)
    const after = await forecast()
    await draft(
      record,
      { physicallyCompleted: true, entries: [entry(after, 'WATER')] },
      true
    )
    await call(
      'care.record.preview',
      {
        plantInstanceIds: [plantInstanceId],
        taskType: 'WATER',
        mode: 'SCHEDULED',
        occurrences: [entry(after, 'WATER')],
        performedDate: date(0),
        idempotencyKey: randomUUID(),
      },
      true
    )
    const syncInput = {
      entries: [entry(after, 'WATER')],
      locationId: home.id,
      includeNested: true,
      targetDate: date(0),
      targetTime: '09:00',
      createMissing: true,
    }
    await draft(sync, { ...syncInput, includeNested: false }, true)
    await reviewed(sync, syncInput)
    assert.equal(await count(), 3)
    const group = await forecast()
    const entries = [
      entry(group, 'WATER'),
      {
        ...entry(group, 'FERTILIZE'),
        notes: 'Measured',
        fertilizer: {
          strength: 'half',
          dose: { amount: 1.25, unit: 'mL' },
          waterVolume: { amount: 2, unit: 'L' },
        },
      },
      { ...entry(group, 'PRUNE'), skipReason: 'Deferred' },
    ]
    const batch = {
      entries,
      physicallyCompleted: true,
      sharedNote: 'Morning round',
      locationId: home.id,
      includeNested: true,
    }
    await draft(record, { ...batch, physicallyCompleted: false }, true)
    await draft(
      record,
      {
        ...batch,
        entries: [entries[0], { ...entries[1], occurrence: 'a'.repeat(64) }],
      },
      true
    )
    const stale = await draft(record, batch)
    await approve(stale.previewId)
    await prisma.fertilizerRecipe.update({
      where: { id: recipe.id },
      data: { strengthLabel: 'New formula' },
    })
    await commit(record, stale.previewId, true)
    assert.equal(await count(), 3)
    const withoutApproval = await draft(record, batch)
    await commit(record, withoutApproval.previewId, true)
    const result = await reviewed(record, batch)
    assert.equal(await count(), 5)
    assert.equal(result.results[2].status, 'skipped')
    await draft(record, batch, true)
    const history = () => call('care.events.read', { plantInstanceId })
    const logged = (await history()).items.find(
      (r: { id: string }) => r.id === result.results[1].eventId
    )
    assert.equal(logged.actorId, member.id)
    assert.equal(logged.notes, 'Morning round\n\nMeasured')
    assert.equal(logged.fertilizerDose, '1.25 mL')
    assert.equal(logged.fertilizerWaterVolume, '2 L')
    assert.equal(logged.fertilizerStrength, 'half')
    const legacy = await prisma.plantCareEvent.create({
      data: {
        collectionId,
        plantInstanceId,
        eventType: 'FERTILIZED',
        performedAt: at(-90),
        notes: 'Private checklist',
        metadata: { source: 'WORKFLOW', fertilizerDose: 'Private checklist' },
      },
    })
    const redacted = await call('care.events.read', {
      plantInstanceId,
      eventId: legacy.id,
    })
    assert(!JSON.stringify(redacted).includes('Private checklist'))
    assert.equal(redacted.items[0].fertilizerDose, null)
    const calendar = () => call('care.calendar.read', {})
    const edit = 'care.calendar.change',
      resolve = 'care.calendar.resolve'
    const change = async (draft: object) =>
      reviewed(edit, {
        calendarVersion: (await calendar()).calendarVersion,
        draft,
      })
    const oldCalendar = await calendar()
    const staleEdit = await draft(edit, {
      calendarVersion: oldCalendar.calendarVersion,
      draft: { kind: 'weekly', weekdays: [1, 2] },
    })
    await approve(staleEdit.previewId)
    await change({
      kind: 'rule',
      careType: 'WATER',
      active: true,
      defaultShiftDirection: 'EARLIER',
      maxShiftDaysBefore: 0,
      maxShiftDaysAfter: 0,
    })
    await commit(edit, staleEdit.previewId, true)
    assert.equal((await calendar()).rules[0].maxShiftDaysBefore, 0)
    await change({
      kind: 'create',
      name: 'Closed',
      active: true,
      quietType: 'ONE_TIME',
      date: date(3),
    })
    const conflicts = await call('care.calendar.conflicts', {})
    const water = conflicts.items.find(
      (i: Task) => i.taskType === 'WATER' && !i.projected
    )
    assert(water?.previous?.earlyWatering, JSON.stringify(conflicts))
    const choice = {
      calendarVersion: conflicts.calendarVersion,
      selections: [
        { key: water.key, token: water.token, direction: 'EARLIER' },
      ],
      confirmExceptions: true,
      confirmEarlyWatering: true,
    }
    await draft(resolve, { ...choice, confirmEarlyWatering: false }, true)
    await reviewed(resolve, choice)
    assert.equal(
      await prisma.careQuietDayAdjustment.count({
        where: { collectionId, scheduleKey: water.key },
      }),
      1
    )
    await change({ kind: 'remove', id: (await calendar()).items[0].id })
    assert.equal(await count(), 6)
    const wateringEventId = result.results[0].eventId
    const correctionInput = { plantInstanceId, wateringEventId, correctedDate: date(-1),
      idempotencyKey: randomUUID(), reason: 'Fixture correction' }
    const { previewId: correctionId } = await call('care.watering.correction.preview', correctionInput)
    await approve(correctionId)
    const confirmation = { previewId: correctionId, idempotencyKey: randomUUID() }
    await call('care.watering.correction.commit', confirmation)
    await prisma.collectionMembership.update({ where: { id: member.id }, data: { role: 'GARDENER' } })
    await call('care.watering.correction.preview', correctionInput, true)
    await call('care.watering.correction.commit', confirmation, true)
    await prisma.collectionMembership.update({ where: { id: member.id }, data: { role: 'MANAGER' } })
    const correction = (await history()).items.find(
      (i: { id: string }) => i.id === wateringEventId
    ).amendments[0]
    assert.equal(correction.actorId, member.id)
    assert.equal(correction.corrected, at(-1).toISOString())
    const measured = {
      taskType: 'FERTILIZE',
      mode: 'PROACTIVE',
      performedDate: date(-2),
      plantInstanceIds: [plantInstanceId],
      fertilizer: { dose: { amount: 1.2, unit: 'g' } },
    }
    await call(
      'care.record.preview',
      { ...measured, taskType: 'WATER', idempotencyKey: randomUUID() },
      true
    )
    const prepared = await call('care.record.preview', {
      ...measured,
      idempotencyKey: randomUUID(),
    })
    await approve(prepared.previewId)
    const measuredResult = await call('care.record.commit', {
      collectionId: undefined,
      previewId: prepared.previewId,
      idempotencyKey: randomUUID(),
    })
    const mixed = (await history()).items.find(
      (i: { id: string }) => i.id === measuredResult.recordIds[0]
    )
    assert.equal(mixed.fertilizerDose, '1.2 g')
    assert.equal(mixed.fertilizerRecipeId, null)
    assert.equal(mixed.fertilizerWaterVolume, null)
  }
)
