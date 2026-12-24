import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'
import { review } from '../lib/integrations/plan-contracts'

runFixture(
  async ({ prisma: db, collectionId, user, plant, def, grants, auth, call, draft, approve, commit }) => {
    const op = 'operations.plan',
      reason = 'Verified intake fixture'
    const locationType = await db.locationType.create({
      data: { collectionId, name: 'Room', abbreviation: 'RM' },
    })
    const location = await db.location.create({
      data: { collectionId, name: 'Incoming', code: 'LOC-IN', locationTypeId: locationType.id },
    })
    await db.plantDefinition.update({ where: { id: def.id }, data: { acquisitionStatus: 'WISHLIST' } })
    const order = {
      operation: 'botany.purchases.orders.create.preview',
      input: {
        reason,
        acquisitionConfirmed: true,
        acquiredDate: '2025-03-09',
        orderNumber: 'Order 1',
        currency: 'USD',
        subtotal: '25',
        shippingCost: '5',
        tax: '0',
        totalCost: '30',
        documents: [],
        lines: [
          {
            definitionId: def.id,
            locationId: location.id,
            quantity: 2,
            instanceType: 'MOTHER',
            substrate: { mode: 'RECEIVED_SUBSTRATE' },
            sources: [],
            unitPrice: '12.50',
            fulfillmentChoice: 'FULFILLED',
          },
        ],
      },
    }
    const quarantine = {
      operation: 'health.quarantine.preview',
      from: { step: 1, accession: 2 },
      input: {
        reason,
        record: {
          action: 'START',
          reported: true,
          startOn: '2025-03-10',
          targetReleaseOn: '2025-03-31',
          riskLevel: 'LOW',
          quarantineReason: 'New arrival',
          quarantineLocationId: location.id,
        },
      },
    }
    const observation = {
      operation: 'health.condition.preview',
      from: { step: 1, accession: 1 },
      input: {
        reason,
        reported: true,
        record: {
          action: 'CREATE',
          category: 'WILTING',
          severity: 'LOW',
          status: 'OPEN',
          observedOn: '2025-03-09',
        },
      },
    }
    const watering = {
      operation: 'care.schedule.preview',
      from: { step: 1, accession: 2 },
      input: { target: 'ACCESSION', activity: 'WATERING', change: 'SET', interval: 9, unit: 'DAY' },
    }
    const steps = [order, quarantine, observation, watering]
    const approvePlan = async (id: string) => {
      const row = await db.integrationMutationPreview.findUniqueOrThrow({ where: { id } })
      const decisions = review
        .parse(row.review)
        .steps.map((s) => ({ operation: s.operation, attestation: s.attestation ?? null }))
      await db.auditLog.create({
        data: {
          collectionId,
          userId: user.id,
          userRole: user.role,
          action: 'APPROVE',
          entityType: 'INTEGRATION_PREVIEW',
          entityId: id,
          summary: 'Approved exact plan',
          metadata: JSON.stringify({ stateHash: row.stateHash, steps: decisions }),
        },
      })
      await approve(id)
    }
    const untouched = async () => {
      assert.equal(await db.plantInstance.count({ where: { collectionId } }), 1)
      assert.equal(await db.acquisitionBatch.count({ where: { collectionId } }), 0)
      assert.equal(await db.plantQuarantine.count({ where: { collectionId } }), 0)
      assert.equal(await db.plantCondition.count({ where: { collectionId } }), 0)
      assert.equal(
        (await db.plantDefinition.findUniqueOrThrow({ where: { id: def.id } })).acquisitionStatus,
        'WISHLIST'
      )
    }
    for (const next of [
      { ...quarantine, from: { step: 1, accession: 3 } },
      { ...quarantine, from: { step: 2, accession: 1 } },
      { ...quarantine, input: { ...quarantine.input, plantInstanceId: plant.id } },
      {
        ...quarantine,
        input: { ...quarantine.input, record: { ...quarantine.input.record, reported: false } },
      },
      {
        ...quarantine,
        input: {
          ...quarantine.input,
          record: { ...quarantine.input.record, quarantineLocationId: randomUUID() },
        },
      },
      {
        ...observation,
        input: { ...observation.input, record: { ...observation.input.record, observedOn: '2025-03-08' } },
      },
      { ...watering, input: { ...watering.input, target: 'DEFINITION' } },
      { ...watering, input: { ...watering.input, targetId: plant.id } },
      { ...watering, input: { ...watering.input, activity: 'FERTILIZING' } },
    ])
      await draft(op, { steps: [order, next] }, true)
    await draft(op, { steps: [order, quarantine, quarantine] }, true)
    await draft(op, { steps: [order, watering, watering] }, true)
    const stale = await draft(op, { steps })
    assert(stale.steps[0].attestation && stale.steps[1].attestation && stale.steps[2].attestation)
    assert.equal(stale.steps[3].attestation, undefined)
    await approvePlan(stale.previewId)
    await db.location.update({ where: { id: location.id }, data: { name: 'Changed' } })
    await commit(op, stale.previewId, true)
    await untouched()
    const exact = await draft(op, { steps })
    await approvePlan(exact.previewId)
    const permissions = async (omit?: string) =>
      db.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(omit ? { ...grants, [omit]: undefined } : grants) },
      })
    for (const omit of [
      'care.schedule.commit',
      'health.quarantine.preview',
      'health.conditions.read',
      'collection.wishlist.fulfill.commit',
    ]) {
      await permissions(omit)
      await commit(op, exact.previewId, true)
    }
    await permissions()
    await untouched()
    const body = { previewId: exact.previewId, idempotencyKey: randomUUID() }
    const result = await call(op + '.commit', body)
    assert.deepEqual(result, await call(op + '.commit', body))
    const [b, q, o, w] = result.steps
    const [first, second] = b.accessions
    assert(exact.steps[1].summary.join(' ').includes(second.plantId))
    assert(exact.steps[2].summary.join(' ').includes(first.plantId))
    assert.equal(w.id, second.id)
    assert.equal(
      (
        await db.plantInstanceCareCadenceOverride.findFirstOrThrow({
          where: { plantInstanceId: second.id, activity: 'WATERING' },
        })
      ).interval,
      9
    )
    assert.equal(
      (await db.plantQuarantine.findUniqueOrThrow({ where: { id: q.id } })).plantInstanceId,
      second.id
    )
    assert.equal(
      (await db.plantCondition.findUniqueOrThrow({ where: { id: o.id } })).plantInstanceId,
      first.id
    )
    assert.equal(
      (await db.plantDefinition.findUniqueOrThrow({ where: { id: def.id } })).acquisitionStatus,
      'FULFILLED'
    )
    assert.equal(await db.plantInstance.count({ where: { collectionId } }), 3)
    assert.equal(await db.acquisitionBatch.count({ where: { collectionId } }), 1)
    assert.equal(await db.plantCareEvent.count({ where: { collectionId } }), 0)
    await permissions('health.quarantine.commit')
    await call(op + '.commit', body, true)
  }
)
