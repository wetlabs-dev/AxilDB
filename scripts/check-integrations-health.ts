import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'
import { simulation } from '../lib/collection-intelligence'

runFixture(
  async ({
    prisma,
    coll,
    collectionId,
    user,
    def,
    plant,
    auth,
    grants,
    call,
    draft,
    commit,
    approve,
    reviewed,
    target,
  }) => {
    const plantInstanceId = plant.id
    const where = { collectionId, plantInstanceId }
    const revoke = async (permission?: string) =>
      prisma.integrationAuthorization.update({
        where: { id: auth.id },
        data: {
          grantsJson: JSON.stringify({
            ...grants,
            ...(permission ? { [permission]: undefined } : {}),
          }),
        },
      })
    const photo = await prisma.photo.create({
      data: {
        collectionId,
        entityType: 'PLANT_INSTANCE',
        entityId: plantInstanceId,
        filename: 'inspection.jpg',
        path: '/uploads/inspection.jpg',
        moderationStatus: 'APPROVED',
      },
    })
    const plan = await prisma.treatmentPlan.create({
      data: { ...where, title: 'Inspection plan' },
    })
    const issue = {
      title: 'Unusual tip',
      severity: 'Minor',
      status: 'Open',
      certainty: 'Observed symptom',
      trend: 'Stable',
    }
    const data = {
      plantInstanceId,
      checks: ['HEALTH_CHECK', 'PEST_CHECK'],
      observedOn: '2024-01-05',
      issues: [issue, { ...issue, title: 'Leaf spot' }],
      photoId: photo.id,
      treatmentId: plan.id,
      performed: true,
    }
    await draft('health.session', { ...data, performed: false }, true)
    for (const permission of [
      'care.issues.observe',
      'care.record.commit',
      'media.timeline.read',
      'care.plans.read',
    ]) {
      await revoke(permission)
      await draft('health.session', data, true)
    }
    await revoke()
    await draft('health.session', { ...data, eventId: randomUUID() }, true)
    const key = randomUUID()
    const stale = await draft('health.session', {
      ...data,
      idempotencyKey: key,
    })
    await draft(
      'health.session',
      { ...data, careNotes: 'Changed request', idempotencyKey: key },
      true
    )
    await approve(stale.previewId)
    await revoke('media.timeline.read')
    await commit('health.session', stale.previewId, true)
    await revoke()
    await prisma.photo.update({
      where: { id: photo.id },
      data: { nsfwFlagged: true },
    })
    await commit('health.session', stale.previewId, true)
    assert.equal(await prisma.plantCareEvent.count({ where }), 0)
    await prisma.photo.update({
      where: { id: photo.id },
      data: { nsfwFlagged: false },
    })
    const { id: issueId } = await reviewed('health.session', data)
    assert.equal(await prisma.plantCareEvent.count({ where }), 2)
    assert.equal(
      await prisma.plantIssue.count({ where: { plantInstanceId } }),
      2
    )
    const query = { plantInstanceId, issueId }
    const first = (await call('health.observations.read', query)).items[0]
    assert.equal(first.photoId, photo.id)
    assert.equal(first.treatmentId, plan.id)
    assert.equal(first.eventIds.length, 2)
    assert.equal(first.actor, 'self')
    assert.notEqual(first.observedAt, first.recordedAt)
    assert(!JSON.stringify(first).includes(user.id))
    await draft(
      'health.session',
      { ...data, issues: [], photoId: undefined, treatmentId: undefined },
      true
    )
    await reviewed('health.session', {
      plantInstanceId,
      checks: ['PEST_CHECK'],
      issues: [],
      observedOn: '2024-01-06',
      performed: true,
    })
    const updated = { ...issue, issueId, status: 'Monitoring', version: 1 }
    const append = {
      ...data,
      issues: [updated],
      checks: [],
      eventId: first.eventIds[0],
    }
    await draft(
      'health.session',
      { ...append, issues: [{ ...updated, title: 'Wrong' }] },
      true
    )
    await reviewed('health.session', append)
    await draft('health.session', append, true)
    await prisma.photo.update({
      where: { id: photo.id },
      data: { moderationStatus: 'PENDING' },
    })
    const type = await prisma.locationType.create({
      data: { collectionId, name: 'Shelf', abbreviation: 'SH' },
    })
    const location = await prisma.location.create({
      data: {
        collectionId,
        name: 'Upper shelf',
        code: 'SH1',
        locationTypeId: type.id,
      },
    })
    await prisma.plantInstance.update({
      where: { id: plantInstanceId },
      data: { currentLocationId: location.id },
    })
    const resultPage = await call('care.accessions.query', {
      genus: 'Hoya',
      locationId: location.id,
      openIssues: true,
    })
    assert(
      resultPage.items[0].openIssues.some(
        (o: { id: string; status: string }) =>
          o.id === issueId && o.status === 'Monitoring'
      )
    )
    const hidden = (await call('health.observations.read', query)).items[0]
    assert.equal(hidden.photoId, null)
    assert(hidden.linksUnavailable)
    const { title: _title, ...detail } = issue
    await prisma.issueObservation.createMany({
      data: Array.from({ length: 9 }, () => ({
        ...detail,
        observedAt: new Date(),
        eventIds: [],
        issueId,
        userId: user.id,
      })),
    })
    const a = await call('health.observations.read', { ...query, limit: 10 })
    assert.equal(a.items.length, 10)
    const b = await call('health.observations.read', {
      ...query,
      after: a.nextCursor,
    })
    assert.equal(b.items.length, 1)
    assert.equal(b.nextCursor, null)

    await reviewed('health.starters', {})
    assert.equal(
      await prisma.inspectionProfile.count({ where: { collectionId } }),
      4
    )
    await draft('health.starters', {}, true)
    await reviewed('health.combine', {
      previous: coll.inspectionCombined,
      combined: !coll.inspectionCombined,
    })
    const current = await call('health.assignments.read', {
      definitionId: def.id,
      plantInstanceId,
    })
    assert.equal(current.combined, !coll.inspectionCombined)
    const { id: profileId } = await prisma.inspectionProfile.findFirstOrThrow({
      where: { collectionId, starter: 'Standard' },
    })
    await reviewed('health.definition', {
      ...target(def),
      previousProfileId: null,
      profileId,
    })
    assert.equal(
      (await call('health.profile.read', { id: profileId })).affected,
      1
    )
    const setting = {
      profileId,
      name: 'Standard',
      health: 14,
      pest: 7,
      healthUnit: 'DAY',
      pestUnit: 'DAY',
      coordinate: false,
      archived: false,
    }
    const profileEdit = async (extra: object) => {
      const { previewId } = await call('intelligence.profiles.preview', {
        ...setting,
        ...extra,
        idempotencyKey: randomUUID(),
      })
      await approve(previewId)
      await commit('intelligence.profiles', previewId)
      return prisma.inspectionProfile.findUniqueOrThrow({
        where: { id: profileId },
      })
    }
    await call(
      'intelligence.profiles.preview',
      {
        ...setting,
        recommendationId: randomUUID(),
        idempotencyKey: randomUUID(),
      },
      true
    )
    assert.equal(
      (await profileEdit({ description: 'Testing' })).coordinate,
      false
    )
    assert.equal((await profileEdit({})).description, 'Testing')
    assert.equal((await profileEdit({ description: null })).description, null)
    const override = await prisma.plantInstanceCareCadenceOverride.create({
      data: {
        plantInstanceId,
        activity: 'GENERAL_INSPECTION',
        mode: 'DISABLED',
      },
    })
    const assign = async (overridePolicy: string, profile: string | null) => {
      const { previewId } = await call('care.inspections.assign.preview', {
        plantInstanceIds: [plantInstanceId],
        profileId: profile,
        overridePolicy,
        idempotencyKey: randomUUID(),
      })
      await approve(previewId)
      await call('care.inspections.assign.commit', {
        collectionId: undefined,
        previewId,
        idempotencyKey: randomUUID(),
      })
    }
    await assign('KEEP', profileId)
    assert(
      await prisma.plantInstanceCareCadenceOverride.findUnique({
        where: { id: override.id },
      })
    )
    await assign('CLEAR', null)
    assert.equal(
      await prisma.plantInstanceCareCadenceOverride.findUnique({
        where: { id: override.id },
      }),
      null
    )
    const inherited = await call('health.assignments.read', {
      definitionId: def.id,
      plantInstanceId,
    })
    assert.equal(inherited.plant.profileId, null)
    assert.equal(inherited.definition.profileId, profileId)
    await profileEdit({ archived: true })
    await call(
      'care.inspections.assign.preview',
      {
        plantInstanceIds: [plantInstanceId],
        profileId,
        idempotencyKey: randomUUID(),
      },
      true
    )
    await profileEdit({ archived: false })
    const watch = {
      plantInstanceId,
      issueId,
      startsAt: '2024-01-01T12:00:00.000Z',
      activity: 'BOTH',
      interval: 2,
      unit: 'DAY',
      reason: 'Observe leaves',
    }
    const { id: watchId } = await call('care.inspections.monitor', {
      ...watch,
      idempotencyKey: randomUUID(),
    })
    await call('care.inspections.monitor', {
      ...watch,
      startsAt: '2099-01-01T00:00:00.000Z',
      idempotencyKey: randomUUID(),
    })
    await call('care.inspections.monitor', {
      ...watch,
      interval: 1,
      startsAt: '2024-02-02T00:00:00.000Z',
      idempotencyKey: randomUUID(),
    })
    await revoke('care.issues.read')
    await call('health.watches.read', { plantInstanceId }, true)
    await revoke()
    const stop = await call('intelligence.watches.preview', {
      plantInstanceId,
      watchId,
      idempotencyKey: randomUUID(),
    })
    await approve(stop.previewId)
    await commit('intelligence.watches', stop.previewId)
    const history = await call('health.watches.read', { plantInstanceId })
    assert.equal(history.items.length, 3)
    assert(history.items[2].endedAt)
    assert.equal(history.items[2].reason, watch.reason)

    const create = {
      action: 'CREATE',
      category: 'WILTING',
      status: 'OPEN',
      severity: 'HIGH',
      observedOn: '2024-01-03',
      followUpOn: '2024-01-04',
    }
    const condition = (record: object) =>
      reviewed('health.condition', { plantInstanceId, reported: true, record })
    const { id } = await condition(create)
    const find = () =>
      prisma.plantCondition.findUniqueOrThrow({ where: { id } })
    const before = target(await find())
    await condition({
      ...before,
      action: 'REVIEW',
      severity: 'LOW',
      followUpOn: '2024-02-01',
      notes: 'Review',
    })
    await draft(
      'health.condition',
      {
        plantInstanceId,
        reported: true,
        record: { ...before, action: 'RESOLVE' },
      },
      true
    )
    await condition({ ...target(await find()), action: 'RESOLVE' })
    assert.equal((await find()).followUpAt, null)
    await condition({
      ...target(await find()),
      action: 'REOPEN',
      status: 'OPEN',
    })
    assert.equal((await find()).resolvedAt, null)
    assert.equal(
      (await call('health.conditions.read', { plantInstanceId })).items[0]
        .severity,
      'LOW'
    )
    const changes = await call('health.transitions.read', {
      plantInstanceId,
      recordId: id,
      kind: 'CONDITION',
    })
    assert.equal(changes.items.length, 4)
    assert.equal(changes.items[0].eventType, 'condition.reopened')
    assert(changes.items[0].snapshotAvailable)
    assert.equal(changes.items[0].previousStatus, 'RESOLVED')
    assert.equal(changes.items[2].previousSeverity, 'HIGH')
    assert.equal(changes.items[2].severity, 'LOW')
    const start = {
      action: 'START',
      quarantineLocationId: location.id,
      startOn: '2024-01-01',
      riskLevel: 'HIGH',
      quarantineReason: 'Pest review',
      targetReleaseOn: '2024-01-15',
      reported: true,
      completed: ['Inspect leaves'],
    }
    const isolation = (record: object) =>
      reviewed('health.quarantine', { plantInstanceId, record })
    await draft(
      'health.quarantine',
      {
        plantInstanceId,
        record: { ...start, quarantineLocationId: randomUUID() },
      },
      true
    )
    await revoke('locations.read')
    await draft('health.quarantine', { plantInstanceId, record: start }, true)
    await revoke()
    await draft(
      'health.quarantine',
      { plantInstanceId, record: { ...start, move: true } },
      true
    )
    const result = await isolation(start)
    await draft('health.quarantine', { plantInstanceId, record: start }, true)
    const active = () =>
      prisma.plantQuarantine.findFirstOrThrow({
        where: { ...where, status: 'ACTIVE' },
      })
    await isolation({
      ...target(await active()),
      action: 'UPDATE',
      riskLevel: 'LOW',
      targetReleaseOn: '2024-01-17',
    })
    await isolation({
      ...target(await active()),
      action: 'RELEASE',
      reported: true,
      endedOn: '2024-01-23',
    })
    assert.equal(
      (await call('health.quarantines.read', { plantInstanceId })).items[0]
        .status,
      'RELEASED'
    )
    assert.equal(
      (
        await call('health.transitions.read', {
          plantInstanceId,
          recordId: result.id,
          kind: 'QUARANTINE',
        })
      ).items.length,
      3
    )
    await isolation(start)
    await isolation({
      ...target(await active()),
      action: 'CANCEL',
      endedOn: '2024-01-30',
    })
    assert.equal(await prisma.plantLocationMove.count({ where: { collectionId, plantInstanceId } }), 0)
    await prisma.collectionMembership.updateMany({
      where: { collectionId, userId: user.id },
      data: { role: 'LOGGER' },
    })
    await call('health.conditions.read', { plantInstanceId })
    await draft('health.quarantine', { plantInstanceId, record: start }, true)
    await prisma.collectionMembership.updateMany({
      where: { collectionId, userId: user.id },
      data: { role: 'MANAGER' },
    })
    await prisma.plantInstance.createMany({
      data: Array.from({ length: 500 }, () => ({
        plantId: randomUUID(),
        collectionId,
        plantDefinitionId: def.id,
        instanceType: 'MOTHER',
      })),
    })
    await call(
      'intelligence.profiles.preview',
      { ...setting, idempotencyKey: randomUUID() },
      true
    )
    assert.equal(
      (await call('health.profile.read', { id: profileId })).assigned,
      501
    )
    const report = await simulation(prisma, collectionId, user.id, profileId)
    assert(JSON.stringify(report.limitations).includes('500'))
  }
)
