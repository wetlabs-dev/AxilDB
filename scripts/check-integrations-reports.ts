import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'
import {
  summary,
  history,
  patterns,
  simulation,
  workload,
  acquisitions,
} from '../lib/collection-intelligence'

runFixture(async ({ prisma, call, collectionId, plant, def, user, auth, grants }) => {
  const timezone = 'America/New_York',
    userId = user.id
  await prisma.emailPreference.create({ data: { userId, timezone } })
  const type = await prisma.locationType.create({ data: { collectionId, name: 'Room', abbreviation: 'RM' } })
  const location = await prisma.location.create({
    data: { collectionId, locationTypeId: type.id, name: 'Fixture · shelf', code: 'SHELF' },
  })
  const currentLocationId = location.id
  await prisma.plantInstance.update({ where: { id: plant.id }, data: { currentLocationId } })
  const accession = { collectionId, currentLocationId, plantDefinitionId: def.id, instanceType: 'MOTHER' }
  const other = await prisma.plantInstance.create({ data: { ...accession, plantId: randomUUID() } })
  const inactive = await prisma.plantInstance.create({
    data: { ...accession, plantId: randomUUID(), status: 'ARCHIVED' },
  })
  await prisma.plantIssue.createMany({
    data: [plant, plant, inactive].map((p, index) => ({
      plantInstanceId: p.id,
      title: 'Issue ' + index,
      category: 'Pest',
      status: 'Recurring',
    })),
  })
  await prisma.plantDefinition.update({ where: { id: def.id }, data: { acquisitionStatus: 'WISHLIST' } })
  await prisma.plantDefinition.create({
    data: { collectionId, genus: 'Hoya', species: 'bella', acquisitionStatus: 'WISHLIST' },
  })
  await prisma.plantAcquisitionRecord.create({ data: { collectionId, plantDefinitionId: def.id } })
  const now = new Date()
  await prisma.reminder.createMany({
    data: ['A', 'B'].map((title) => ({ collectionId, userId, dueAt: now, title })),
  })
  const profile = await prisma.inspectionProfile.create({
    data: { collectionId, name: 'Frequent', health: 4, pest: 4 },
  })
  const profileId = profile.id
  async function reconcile(
    domain: string,
    report: Awaited<ReturnType<typeof summary>>,
    kind: string,
    extra: object = {},
    scenario?: string
  ) {
    const metric = report.metrics.find(
      (r) => r.group?.kind === kind && (!scenario || ('scenario' in r.group && r.group.scenario === scenario))
    )
    assert(metric?.group)
    const query = { group: metric.group, reportFingerprint: report.fingerprint, ...extra, limit: 1 }
    const op = 'intelligence.' + domain + '.members'
    const first = await call(op, query)
    assert.equal(first.sample, metric.sample)
    assert.equal(first.count, metric.count)
    const rows = [...first.items]
    if (first.hasMore) {
      const rest = await call(op, {
        ...query,
        offset: first.nextOffset,
        limit: 50,
        fingerprint: first.fingerprint,
      })
      assert(!rest.hasMore)
      rows.push(...rest.items)
    }
    assert.equal(new Set(rows.map((r) => r.id)).size, metric.sample)
    assert.equal(rows.filter((r) => r.included).length, metric.count)
    return { first, rows, op, query }
  }
  const data = await summary(prisma, collectionId)
  await reconcile('summary', data, 'active')
  await reconcile('summary', data, 'represented')
  const byLocation = await reconcile('patterns', await patterns(prisma, collectionId), 'location')
  assert.equal(byLocation.first.count, 1)
  assert.equal(byLocation.first.sample, 2)
  const purchases = await acquisitions(prisma, collectionId)
  await reconcile('acquisitions', purchases, 'wishlist')
  await reconcile('acquisitions', purchases, 'missingSource')
  const planned = await simulation(prisma, collectionId, userId, profileId)
  const proposed = await reconcile('inspections', planned, 'pairs', { profileId }, 'proposed')
  assert.equal(proposed.first.count, 2)
  assert.equal(proposed.first.timezone, timezone)
  await reconcile('inspections', planned, 'unscheduled', { profileId }, 'current')
  await call(proposed.op, { ...proposed.query, profileId: undefined }, true)
  const queue = await workload(prisma, collectionId, userId, 1)
  const capacity = await reconcile('workload', queue, 'overflow', { capacity: 1 })
  assert(capacity.first.sample >= 2)
  await call(capacity.op, { ...capacity.query, capacity: 2 }, true)
  await call(capacity.op, { group: { kind: 'sessions' }, includeWorkflows: true })
  await call(byLocation.op, { ...byLocation.query, offset: 1 }, true)
  await call(byLocation.op, { ...byLocation.query, limit: 51 }, true)
  await call(
    byLocation.op,
    { ...byLocation.query, group: { kind: 'location', locationId: randomUUID() } },
    true
  )
  // Equal denominator, different membership.
  await prisma.plantInstance.update({ where: { id: other.id }, data: { currentLocationId: null } })
  await prisma.plantInstance.create({ data: { ...accession, plantId: randomUUID() } })
  await call(
    byLocation.op,
    { ...byLocation.query, offset: 1, fingerprint: byLocation.first.fingerprint },
    true
  )
  const plantInstanceId = inactive.id
  await prisma.bloomEvent.createMany({
    data: [null, now].map((bloomEndDate) => ({
      collectionId,
      plantInstanceId,
      bloomStartDate: now,
      bloomEndDate,
    })),
  })
  await prisma.propagationEvent.create({ data: { collectionId, date: now, method: 'CUTTING' } })
  const treatment = await prisma.treatmentDefinition.create({
    data: { collectionId, name: 'Fixture', category: 'OTHER', slug: 'fixture' },
  })
  const plan = await prisma.treatmentPlan.create({
    data: {
      collectionId,
      plantInstanceId,
      title: 'Completed',
      status: 'COMPLETED',
      finalOutcome: 'IMPROVED',
    },
  })
  const base = {
    collectionId,
    plantInstanceId,
    treatmentNameSnapshot: 'Fixture',
    treatmentDefinitionId: treatment.id,
  }
  const applied = await prisma.treatmentApplication.create({ data: { ...base, treatmentPlanId: plan.id } })
  const standalone = await prisma.treatmentApplication.create({ data: base })
  const observedAt = new Date('2025-01-01T00:00:00Z')
  await prisma.treatmentApplicationOutcome.createMany({
    data: [applied, applied, standalone].map((r, i) => ({
      collectionId,
      treatmentApplicationId: r.id,
      observedAt,
      effectiveness: i ? 'HIGH' : 'SLIGHT',
      outcome: 'IMPROVED',
    })),
  })
  // Legacy single-column plan relations can point outside the application collection.
  const inaccessible = await prisma.collection.create({
    data: { name: 'Private', visibility: 'PRIVATE', slug: randomUUID() },
  })
  const foreignPlan = await prisma.treatmentPlan.create({
    data: { collectionId: inaccessible.id, plantInstanceId, title: 'Hidden' },
  })
  const inconsistent = await prisma.treatmentApplication.create({
    data: { ...base, treatmentPlanId: foreignPlan.id },
  })
  await prisma.treatmentApplicationOutcome.create({
    data: { collectionId, treatmentApplicationId: inconsistent.id, effectiveness: 'HIGH' },
  })
  const historic = await history(prisma, collectionId, userId)
  await reconcile('history', historic, 'issues')
  await reconcile('history', historic, 'blooms')
  await reconcile('history', historic, 'propagation')
  const outcomes = await reconcile('history', historic, 'treatment')
  assert.equal(outcomes.first.sample, 3)
  assert(!JSON.stringify(outcomes.rows).includes(foreignPlan.id))
  assert.equal(outcomes.first.distinctApplications, 2)
  assert.equal(outcomes.first.distinctPlants, 1)
  const group = {
    kind: 'treatment',
    planStatus: 'COMPLETED',
    finalOutcome: 'IMPROVED',
    treatmentId: treatment.id,
    outcome: 'IMPROVED',
    observedFrom: observedAt.toISOString(),
  }
  const filtered = await call(outcomes.op, { group })
  assert.equal(filtered.sample, 2)
  assert.equal(
    (await call(outcomes.op, { group: { kind: 'treatment', observedBefore: observedAt.toISOString() } }))
      .sample,
    0
  )
  await call(outcomes.op, { group: { ...group, observedBefore: observedAt.toISOString() } }, true)
  await prisma.treatmentApplication.update({
    where: { id: applied.id },
    data: { voidedAt: new Date(), voidedByUserId: user.id, voidReason: 'Fixture correction' },
  })
  await call(outcomes.op, { group, fingerprint: filtered.fingerprint }, true)
  assert.equal((await call(outcomes.op, { group })).sample, 0)
  assert.equal(
    await prisma.treatmentApplicationOutcome.count({ where: { treatmentApplicationId: applied.id } }),
    2
  )
  for (const dependency of [
    'intelligence.history.read',
    'protocols.progress.read',
    'treatments.history.read',
    'plants.instances.read',
  ]) {
    await prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: {
        grantsJson: JSON.stringify({
          ...grants,
          [dependency]: [{ type: 'collection', ids: [randomUUID()] }],
        }),
      },
    })
    await call(outcomes.op, { group }, true)
  }
  await prisma.integrationAuthorization.update({
    where: { id: auth.id },
    data: { grantsJson: JSON.stringify(grants) },
  })
  await prisma.plantInstance.createMany({
    data: Array.from({ length: 499 }, () => ({ ...accession, plantId: randomUUID() })),
  })
  const limited = await call(proposed.op, { group: proposed.query.group, profileId })
  assert(limited.truncated)
  assert.equal(limited.sample, 500)
  assert.equal(limited.population, 502)
  await prisma.collectionMembership.updateMany({ where: { collectionId, userId }, data: { role: 'LOGGER' } })
  await call(outcomes.op, { group }, true)
})
