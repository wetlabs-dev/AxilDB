import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { dateInputValue, addCalendarDays } from '../lib/time'
import { runFixture } from './check-integrations-care-fixture'

runFixture(
  async ({
    prisma,
    call,
    collectionId,
    plant,
    def,
    approve,
    commit,
    user,
    auth,
    grants,
  }) => {
    const timezone = 'America/New_York',
      now = new Date()
    await prisma.emailPreference.create({ data: { userId: user.id, timezone } })
    const at = (days: number) => addCalendarDays(now, days, timezone)
    const date = (days: number) => dateInputValue(at(days), timezone)
    const accession = {
      target: 'ACCESSION',
      targetId: plant.id,
      activity: 'WATERING',
    }
    const definition = {
      target: 'DEFINITION',
      targetId: def.id,
      activity: 'WATERING',
    }
    const op = 'care.cadence.impact'
    const edit = async (data: object) => {
      const p = await call('care.schedule.preview', {
        idempotencyKey: randomUUID(),
        ...data,
      })
      await approve(p.previewId)
      return p.previewId
    }
    const schedule = async (data: object) =>
      commit('care.schedule', await edit(data))
    const key = { collectionId, plantInstanceId: plant.id, taskType: 'WATER' }
    await prisma.plantCareAdjustment.create({
      data: {
        ...key,
        snoozedUntil: at(3),
        nextDueAt: at(2),
        disabled: true,
        cadenceOverrideDays: 12,
      },
    })
    await schedule({ ...accession, change: 'DISABLE' })
    const reset = (await call(op, accession)).items[0]
    assert.equal(reset.manual.snoozedUntil, null)
    assert.equal(reset.manual.cadenceOverrideDays, null)
    assert.equal(reset.manual.nextDueAt, null)
    assert.equal(reset.manual.disabled, false)
    await schedule({
      ...accession,
      change: 'SET',
      unit: 'DAY',
      interval: 7,
      initialDate: date(4),
    })
    assert.equal(
      (await call(op, accession)).items[0].effective.dueDate,
      date(4)
    )
    const profile = await prisma.inspectionProfile.create({
      data: { collectionId, name: 'Frequent inspection', pest: 5, health: 7 },
    })
    await prisma.plantDefinition.update({
      where: { id: def.id },
      data: { inspectionProfileId: profile.id, inspectionAssignedAt: now },
    })
    const watch = await prisma.inspectionWatch.create({
      data: {
        plantInstanceId: plant.id,
        activity: 'BOTH',
        interval: 2,
        unit: 'DAY',
        startsAt: at(-2),
        endsAt: at(1),
        reason: 'Fixture',
      },
    })
    const inspection = { ...accession, activity: 'PEST_INSPECTION' }
    const current = (await call(op, inspection)).items[0]
    assert.equal(current.permanent.interval, 5)
    assert.equal(current.effective.interval, 2)
    assert.equal(current.watches[0].id, watch.id)
    await prisma.inspectionWatch.update({
      where: { id: watch.id },
      data: { endsAt: at(-1) },
    })
    assert.equal((await call(op, inspection)).items[0].effective.interval, 5)
    const add = (count: number) =>
      prisma.plantInstance.createMany({
        data: Array.from({ length: count }, () => ({
          collectionId,
          plantId: randomUUID(),
          plantDefinitionId: def.id,
          instanceType: 'MOTHER',
        })),
      })
    const input = { ...definition, change: 'SET', interval: 6, unit: 'DAY', idempotencyKey: randomUUID() }
    const previewId = await edit(input)
    const confirmation = { previewId, idempotencyKey: randomUUID() }
    await call('care.schedule.commit', confirmation)
    const where = { collectionId, userId: user.id }
    await prisma.collectionMembership.updateMany({ where, data: { role: 'GARDENER' } })
    await call('care.schedule.preview', input, true)
    await call('care.schedule.commit', confirmation, true)
    await prisma.collectionMembership.updateMany({ where, data: { role: 'MANAGER' } })
    await schedule({ ...definition, change: 'CLEAR' })
    await add(50)
    const page = await call(op, { ...definition, limit: 50 })
    assert.equal(page.total, 51)
    assert.equal(page.hasMore, true)
    const next = { ...definition, offset: 50, fingerprint: page.fingerprint }
    assert.equal((await call(op, next)).items.length, 1)
    await call(op, { ...definition, offset: 50 }, true)
    const draft = await edit({
      ...definition,
      change: 'SET',
      interval: 3,
      unit: 'DAY',
    })
    await add(1)
    await call(op, next, true)
    await commit('care.schedule', draft, true)
    assert.equal(
      await prisma.plantDefinitionCareCadence.count({
        where: { plantDefinitionId: def.id },
      }),
      0
    )
    assert.equal(
      await prisma.plantCareEvent.count({ where: { collectionId } }),
      0
    )
    await prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: {
        grantsJson: JSON.stringify({
          ...grants,
          'protocols.progress.read': undefined,
        }),
      },
    })
    await call(op, accession, true)
  }
)
