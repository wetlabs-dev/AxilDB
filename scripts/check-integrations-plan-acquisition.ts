import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'
import { editProtocol, transaction } from '../lib/protocols/store'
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
    const actor = { collectionId, userId: user.id }
    const template = await transaction(db, (tx) =>
      editProtocol(tx, actor, randomUUID(), { operation: 'STARTER', index: 1 })
    )
    await transaction(db, (tx) =>
      editProtocol(tx, actor, randomUUID(), { operation: 'PUBLISH', ...template })
    )
    const revision = await db.protocolRevision.findFirstOrThrow({
      where: { collectionId, protocolId: template.id },
    })
    const treatment = await transaction(db, (tx) =>
      editProtocol(tx, actor, randomUUID(), { operation: 'STARTER', index: 4 })
    )
    await transaction(db, (tx) =>
      editProtocol(tx, actor, randomUUID(), { operation: 'PUBLISH', ...treatment })
    )
    const regimen = await db.protocolRevision.findFirstOrThrow({
      where: { collectionId, protocolId: treatment.id },
    })
    const note = {
      operation: 'collection.notes.add.preview',
      from: { step: 1, accession: 2 },
      input: { reason, note: 'Original nursery tag retained.' },
    }
    const enrollment = {
      operation: 'protocols.enroll.preview',
      from: { step: 1, accession: 2, additionalAccessions: [1] },
      input: { enrollProtocol: { revisionId: revision.id, title: 'Establishment review', values: [] } },
    }
    const steps = [order, quarantine, observation, watering, note, enrollment]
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
      { ...note, input: { ...note.input, id: plant.id } },
      { ...note, input: { ...note.input, expectedUpdatedAt: plant.updatedAt.toISOString() } },
      { ...note, from: enrollment.from },
      { ...enrollment, from: { step: 1, accession: 2, additionalAccessions: [2] } },
      { ...enrollment, from: { step: 1, accession: 2, additionalAccessions: [3] } },
      {
        ...enrollment,
        input: { enrollProtocol: { ...enrollment.input.enrollProtocol, plantInstanceIds: [plant.id] } },
      },
      {
        ...enrollment,
        input: { enrollProtocol: { ...enrollment.input.enrollProtocol, revisionId: randomUUID() } },
      },
      {
        ...enrollment,
        input: { enrollProtocol: { ...enrollment.input.enrollProtocol, revisionId: regimen.id } },
      },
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
    await draft(op, { steps: [order, enrollment, watering] }, true)
    await draft(op, { steps: [order, enrollment, { ...enrollment, from: note.from }] }, true)
    const stale = await draft(op, { steps })
    assert(stale.steps[0].attestation && stale.steps[1].attestation && stale.steps[2].attestation)
    assert.equal(stale.steps[3].attestation, undefined)
    await approvePlan(stale.previewId)
    await db.location.update({ where: { id: location.id }, data: { name: 'Changed' } })
    await commit(op, stale.previewId, true)
    await untouched()
    const withdrawn = await draft(op, { steps })
    await approvePlan(withdrawn.previewId)
    await db.protocol.update({ where: { id: template.id }, data: { published: 2 } })
    await commit(op, withdrawn.previewId, true)
    assert.equal((await call(op + '.receipt', { previewId: withdrawn.previewId })).status, 'invalidated')
    await db.protocol.update({ where: { id: template.id }, data: { published: 1 } })
    await untouched()
    const label = { operation: 'documents.artifacts.queue', from: note.from, input: { kind: 'labels' } }
    const lateFailure = await draft(op, { steps: [...steps, label] })
    await approvePlan(lateFailure.previewId)
    const quota = Array.from({ length: 30 }, () => randomUUID())
    await db.integrationMutationPreview.createMany({
      data: quota.map((id) => ({
        id,
        operation: label.operation,
        collectionId,
        authorizationId: auth.id,
        userId: user.id,
        stateHash: '0'.repeat(64),
        parameters: {},
        review: { status: 'cancelled' },
        deniedAt: new Date(),
        expiresAt: new Date(Date.now() + 60000),
      })),
    })
    await commit(op, lateFailure.previewId, true)
    await untouched()
    assert.equal(await db.protocolEnrollment.count({ where: { collectionId } }), 0)
    assert.equal(await db.protocolCampaign.count({ where: { collectionId } }), 0)
    assert.equal(await db.note.count({ where: { collectionId } }), 0)
    assert.equal(await db.auditLog.count({ where: { collectionId, entityType: 'INTEGRATION_PLAN_STEP' } }), 0)
    await db.integrationMutationPreview.updateMany({
      where: { collectionId, id: { in: quota } },
      data: { expiresAt: new Date(0) },
    })
    const exact = await draft(op, { steps })
    if (process.env.VIB_BROWSER === '1') {
      const { chromium } = await import('@playwright/test')
      const { hashToken } = await import('../lib/auth')
      const secret = randomUUID()
      const session = await db.session.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(secret),
          expiresAt: new Date(Date.now() + 600000),
          twoFactorVerifiedAt: new Date(),
        },
      })
      const browser = await chromium.launch({ channel: 'chrome', headless: true })
      try {
        const origin = 'http://localhost:3105'
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
        await context.addCookies([{ name: 'axildb_session', value: secret, url: origin }])
        const page = await context.newPage()
        await page.goto(origin + '/account/integrations/review/' + exact.previewId)
        const button = page.getByRole('button', { name: 'Approve all changes' })
        await button.waitFor()
        const body = await page.locator('form:has([name=completed])').innerText()
        assert(body.includes('Establishment review') && body.includes(note.input.note))
        for (const line of exact.steps[5].summary.slice(4, 6)) assert(body.includes(line))
        assert.equal(await page.locator('[name^=attested-]').count(), 3)
        assert(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)))
        for (const name of ['completed', 'warnings', 'attested-0', 'attested-1', 'attested-2'])
          await page.check('[name=' + name + ']')
        await button.click()
        await page.waitForURL(/approved=1/)
        assert(
          (await db.integrationMutationPreview.findUniqueOrThrow({ where: { id: exact.previewId } }))
            .approvedAt
        )
        await untouched()
        console.log('Browser reviewed both purchase positions and confirmed only the three reported events.')
      } finally {
        await browser.close()
        await db.session.delete({ where: { id: session.id } })
      }
    } else await approvePlan(exact.previewId)
    const permissions = async (omit?: string) =>
      db.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(omit ? { ...grants, [omit]: undefined } : grants) },
      })
    for (const omit of [
      'protocols.enroll.commit',
      'protocols.templates.read',
      'collection.notes.add.preview',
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
    const campaign = result.steps[5]
    assert.equal(campaign.enrollments.length, 2)
    assert.deepEqual(
      campaign.enrollments.map((e: { plantInstanceId: string }) => e.plantInstanceId),
      [second.id, first.id]
    )
    assert.deepEqual((await call(op + '.receipt', { previewId: exact.previewId })).receipt, result)
    assert.equal(await db.protocolEnrollment.count({ where: { collectionId } }), 2)
    assert.equal(
      await db.protocolEnrollment.count({
        where: { collectionId, campaignId: campaign.id, plantInstanceId: plant.id },
      }),
      0
    )
    for (const item of campaign.enrollments) {
      const e = await db.protocolEnrollment.findUniqueOrThrow({ where: { id: item.enrollmentId } })
      assert.equal(e.plantInstanceId, item.plantInstanceId)
      assert.equal(e.campaignId, campaign.id)
      assert.equal(e.status, item.status)
      assert.equal(e.revisionId, revision.id)
    }
    assert.equal((await db.note.findUniqueOrThrow({ where: { id: result.steps[4].id } })).entityId, second.id)
    assert(exact.steps[5].summary.join(' ').includes(second.plantId))
    assert.equal(exact.steps[5].attestation, undefined)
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
    await permissions('protocols.enroll.preview')
    await call(op + '.receipt', { previewId: exact.previewId }, true)
    await permissions('health.quarantine.commit')
    await call(op + '.commit', body, true)
    await permissions()
    const extra = await db.plantDefinition.create({ data: { collectionId, genus: 'Hoya', species: 'bella' } })
    const single = { ...order.input.lines[0], quantity: 1, fulfillmentChoice: 'REPEAT_PURCHASE' }
    const nextOrder = {
      ...order,
      input: {
        ...order.input,
        orderNumber: 'Order 2',
        lines: [single, { ...single, definitionId: extra.id, fulfillmentChoice: 'KEEP_ACTIVE' }],
      },
    }
    const join = {
      ...enrollment,
      from: note.from,
      input: { enrollProtocol: { ...enrollment.input.enrollProtocol, campaignId: campaign.id } },
    }
    await draft(
      op,
      {
        steps: [
          nextOrder,
          {
            ...join,
            input: { enrollProtocol: { ...join.input.enrollProtocol, title: 'Different settings' } },
          },
        ],
      },
      true
    )
    const next = await draft(op, { steps: [nextOrder, join] })
    await approvePlan(next.previewId)
    const added = await commit(op, next.previewId)
    assert.equal(added.steps[1].id, campaign.id)
    assert.equal(
      (
        await db.plantInstance.findUniqueOrThrow({
          where: { id: added.steps[1].enrollments[0].plantInstanceId },
        })
      ).plantDefinitionId,
      extra.id
    )
    assert.equal(added.steps[1].enrollments[0].plantInstanceId, added.steps[0].accessions[1].id)
    assert.equal(await db.protocolEnrollment.count({ where: { collectionId, campaignId: campaign.id } }), 3)
    assert.equal(await db.plantCareEvent.count({ where: { collectionId } }), 0)
  }
)
