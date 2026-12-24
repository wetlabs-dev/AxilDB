import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { starters } from '../lib/protocols/starters'
import { fixture, runFixture, type Fixture } from './check-integrations-care-fixture'
import { editProtocol, transaction } from '../lib/protocols/store'
import { review } from '../lib/integrations/plan-contracts'

runFixture(async (original) => {
  async function intake(
    mode: 'single' | 'botanical-first' | 'treatment-first',
    { prisma: db, collectionId, user, plant, def, grants, auth, call, draft, approve, commit }: Fixture
  ) {
    const paired = mode !== 'single'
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
    const recipe = await db.treatmentDefinition.create({
      data: {
        collectionId,
        name: 'Fixture',
        slug: 'health-fixture',
        category: 'OTHER',
        precautions: 'Fixture precaution',
        instructions: 'Test only',
        applicationMethod: 'OTHER',
        requiresQuarantine: true,
        minimumIntervalDays: 7,
        maximumApplications: 3,
        defaultWaterVolumeMl: 1000,
        defaultDoseAmount: 1,
        defaultDoseUnit: 'ML',
      },
    })
    const template = await transaction(db, (tx) =>
      editProtocol(tx, actor, randomUUID(), { operation: 'STARTER', index: 4 })
    )
    await transaction(db, (tx) =>
      editProtocol(tx, actor, randomUUID(), { operation: 'PUBLISH', ...template })
    )
    const revision = await db.protocolRevision.findFirstOrThrow({
      where: { collectionId, protocolId: template.id },
    })
    const input = {
      reason,
      title: 'Reviewed follow-up',
      revisionId: revision.id,
      values: [
        { key: 'recipe', value: recipe.id },
        { key: 'count', value: 1 },
      ],
    }
    const therapy = 'treatments.enroll.preview'
    const allow = async (id: string, missing = false) => {
      const row = await db.integrationMutationPreview.findUniqueOrThrow({ where: { id } })
      const rev = review.parse(row.review)
      await approve(id)
      await db.auditLog.create({
        data: {
          userId: user.id,
          userRole: user.role,
          collectionId,
          action: 'APPROVE',
          entityType: 'INTEGRATION_PREVIEW',
          entityId: id,
          summary: 'Approved exact plan',
          metadata: JSON.stringify({
            stateHash: row.stateHash,
            steps: rev.steps.map((s) => ({
              operation: s.operation,
              attestation: missing ? null : s.attestation ?? null,
            })),
          }),
        },
      })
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

    const tag = await db.plantTag.create({
      data: { collectionId, name: 'Fixture caution', slug: 'fixture-caution' },
    })
    await db.plantDefinitionTag.create({
      data: { collectionId, plantTagId: tag.id, plantDefinitionId: def.id },
    })
    const caution = await db.treatmentTagCaution.create({
      data: {
        collectionId,
        treatmentDefinitionId: recipe.id,
        plantTagId: tag.id,
        warningText: 'Fixture tag warning',
        severity: 'BLOCKING',
      },
    })
    const report = { ...observation, from: quarantine.from }
    const isolation = { operation: quarantine.operation, input: quarantine.input, conditionStep: 2 }
    const linked = {
      operation: therapy,
      conditionStep: 2,
      input: { ...input, singlePlan: { description: 'Report on the second arrival' } },
    }
    const botanical = await transaction(db, (tx) =>
      editProtocol(tx, actor, randomUUID(), { operation: 'STARTER', index: 1 })
    )
    await transaction(db, (tx) =>
      editProtocol(tx, actor, randomUUID(), { operation: 'PUBLISH', ...botanical })
    )
    const revisionB = await db.protocolRevision.findFirstOrThrow({
      where: { collectionId, protocolId: botanical.id },
    })
    const monitor = {
      operation: 'protocols.enroll.preview',
      from: { step: 1, accession: 1, additionalAccessions: [2] },
      input: { enrollProtocol: { revisionId: revisionB.id, title: 'Establish both arrivals', values: [] } },
    }
    const treatmentIndex = mode === 'botanical-first' ? 5 : 4
    const steps = [
      order,
      report,
      isolation,
      watering,
      ...(mode === 'single' ? [linked] : mode === 'botanical-first' ? [monitor, linked] : [linked, monitor]),
    ]
    await draft(op, { steps }, true)
    await db.treatmentTagCaution.update({ where: { id: caution.id }, data: { severity: 'WARNING' } })
    if (paired) {
      const draftRegimen = structuredClone(starters[4])
      draftRegimen.stages[0].care = [
        { dimension: 'GENERAL_INSPECTION', days: { parameter: 'interval' }, start: 'ENTRY' },
      ]
      const custom = await transaction(db, (tx) =>
        editProtocol(tx, actor, randomUUID(), {
          operation: 'CREATE',
          name: 'Inspection regimen',
          kind: 'TREATMENT',
          draft: draftRegimen,
        })
      )
      await transaction(db, (tx) =>
        editProtocol(tx, actor, randomUUID(), { operation: 'PUBLISH', ...custom })
      )
      const customRevision = await db.protocolRevision.findFirstOrThrow({
        where: { collectionId, protocolId: custom.id },
      })
      linked.input.revisionId = customRevision.id
      const conflicting = {
        ...linked,
        input: { ...linked.input, values: [...linked.input.values, { key: 'interval', value: 12 }] },
      }
      await draft(op, { steps: steps.map((s) => (s === linked ? conflicting : s)) }, true)
      const independent = await draft(op, {
        steps: steps.map((s) =>
          s === linked ? conflicting : s === monitor ? { ...monitor, from: observation.from } : s
        ),
      })
      assert(!JSON.stringify(independent.steps).includes('start together'))
      await draft(op, { steps: [...steps, { ...monitor, from: report.from }] }, true)
      await draft(
        op,
        { steps: [...steps, { ...watering, input: { ...watering.input, activity: 'FERTILIZING' } }] },
        true
      )
    }
    for (const bad of [
      [order, report, { ...linked, conditionStep: 1 }],
      [order, report, { ...linked, from: observation.from }],
      [order, report, { ...linked, input: { ...input, targets: { by: 'ACCESSION', ids: [plant.id] } } }],
      [order, report, { ...linked, input: { ...input, singlePlan: { conditionId: plant.id } } }],
      [
        order,
        report,
        { ...report, input: { ...report.input, plantInstanceId: plant.id } },
        { ...linked, conditionStep: 3 },
      ],
      [order, report, { ...isolation, input: { ...isolation.input, plantInstanceId: plant.id } }],
      [
        order,
        report,
        {
          ...isolation,
          input: { ...isolation.input, record: { ...isolation.input.record, startOn: '2025-03-01' } },
        },
      ],
      [
        order,
        report,
        {
          ...isolation,
          input: {
            ...isolation.input,
            record: { ...isolation.input.record, quarantineLocationId: randomUUID() },
          },
        },
      ],
      [order, report, isolation, quarantine],
      [order, report, quarantine, isolation],
      [order, report, linked, quarantine],
      [order, report, linked, watering],
      [order, report, linked, { ...linked, input: { ...input, title: 'Another treatment' } }],
      [
        order,
        report,
        linked,
        {
          operation: 'protocols.enroll.preview',
          from: report.from,
          input: { enrollProtocol: { revisionId: revision.id, title: 'Other', values: [] } },
        },
      ],
    ])
      await draft(op, { steps: bad }, true)
    const separate = await draft(op, {
      steps: [order, report, { ...quarantine, from: observation.from }, linked],
    })
    assert.match(JSON.stringify(separate.steps[3].warnings), /not currently quarantined/)
    const missing = await draft(op, { steps })
    await allow(missing.previewId, true)
    await commit(op, missing.previewId, true)
    const stale = await draft(op, { steps })
    await allow(stale.previewId)
    await db.treatmentTagCaution.update({
      where: { id: caution.id },
      data: { warningText: 'Revised caution' },
    })
    await commit(op, stale.previewId, true)
    assert.equal((await call(op + '.receipt', { previewId: stale.previewId })).status, 'invalidated')
    await untouched()
    // A rejected final label request must undo the purchase and treatment together.
    const label = { operation: 'documents.artifacts.queue', from: report.from, input: { kind: 'labels' } }
    const lateFailure = await draft(op, { steps: [...steps, label] })
    await allow(lateFailure.previewId)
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

    assert.equal(await db.treatmentPlan.count({ where: { collectionId } }), 0)
    assert.equal(
      await db.domainEvent.count({ where: { collectionId, eventType: 'condition.treatment_linked' } }),
      0
    )
    const exact = await draft(op, { steps })
    assert(exact.steps[0].attestation && exact.steps[1].attestation && exact.steps[2].attestation)
    assert(!exact.steps[3].attestation && !exact.steps[treatmentIndex].attestation)
    assert.match(JSON.stringify(exact.steps[treatmentIndex].warnings), /Revised caution/)
    assert(!JSON.stringify(exact.steps[treatmentIndex].warnings).includes('not currently quarantined'))
    assert.match(JSON.stringify(exact.steps[treatmentIndex].summary), /Purchase step 1 · New accession 2/)
    assert.match(JSON.stringify(exact.steps[treatmentIndex].summary), /Condition step 2/)
    assert(!JSON.stringify(exact.steps).includes('order-position-'))
    if (paired) {
      assert.equal(
        exact.steps.filter((step: { summary: string[] }) =>
          step.summary.some((s) =>
            s.includes('New accession 2 · Botanical and treatment plans start together in steps 5 and 6')
          )
        ).length,
        2
      )
      assert(!JSON.stringify(exact.steps).includes('New accession 1 · Botanical and treatment'))
      assert(!exact.steps[5].attestation && !exact.steps[4].attestation)
    }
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
        assert(body.includes('Condition step 2') && body.includes('Report on the second arrival'))
        assert(body.includes('Purchase step 1 · New accession 2') && body.includes('Revised caution'))
        if (paired)
          assert(
            body.includes('Botanical and treatment plans start together') &&
              body.includes('Establish both arrivals')
          )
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
    } else await allow(exact.previewId)
    const permissions = async (omit?: string) =>
      db.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(omit ? { ...grants, [omit]: undefined } : grants) },
      })
    for (const omit of [
      ...(paired ? ['protocols.enroll.preview', 'protocols.enroll.commit'] : []),
      'treatments.enroll.commit',
      'treatments.safety.read',
      'health.condition.commit',
      'botany.purchases.orders.create.commit',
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
    const key = { previewId: exact.previewId, idempotencyKey: randomUUID() }
    const saved = await call(op + '.commit', key)
    const [batch, observed, held] = saved.steps
    const started = saved.steps[treatmentIndex]
    if (paired) {
      const campaign = saved.steps[mode === 'botanical-first' ? 4 : 5]
      assert.equal(campaign.enrollments.length, 2)
      for (const [i, entry] of campaign.enrollments.entries()) {
        const id = batch.accessions[i].id
        assert.equal(entry.accession, i + 1)
        assert.equal(entry.plantInstanceId, id)
        const records = await db.protocolEnrollment.findMany({ where: { collectionId, plantInstanceId: id } })
        assert.equal(records.length, i + 1)
        assert(records.every((r) => r.status === 'ACTIVE'))
        assert(
          records.some(
            (r) =>
              r.id === entry.enrollmentId && r.campaignId === campaign.id && r.revisionId === revisionB.id
          )
        )
        if (i === 1)
          assert(
            records.some((r) => r.treatmentPlanId === started.id && r.revisionId === linked.input.revisionId)
          )
      }
    }
    const plantInstanceId = batch.accessions[1].id
    assert.equal(held.conditionId, observed.id)
    assert.equal(started.conditionId, observed.id)
    assert.match(JSON.stringify(exact.steps[treatmentIndex].summary), new RegExp(batch.accessions[1].plantId))
    assert.equal(
      await db.plantCondition.count({ where: { collectionId, id: observed.id, plantInstanceId } }),
      1
    )
    assert.equal(
      await db.plantQuarantine.count({
        where: { collectionId, id: held.id, plantInstanceId, status: 'ACTIVE' },
      }),
      1
    )
    assert.equal(
      await db.treatmentPlan.count({
        where: { collectionId, id: started.id, plantInstanceId, plantConditionId: observed.id },
      }),
      1
    )
    assert.equal(await db.treatmentApplication.count({ where: { collectionId } }), 0)
    assert.equal(
      await db.domainEvent.count({
        where: { collectionId, aggregateId: observed.id, eventType: 'condition.treatment_linked' },
      }),
      1
    )
    assert.deepEqual((await call(op + '.receipt', { previewId: exact.previewId })).receipt, saved)
    assert.deepEqual(await call(op + '.commit', key), saved)
    await permissions('health.condition.commit')
    await call(op + '.receipt', { previewId: exact.previewId }, true)
    await call(op + '.commit', key, true)
    assert.equal(await db.acquisitionBatch.count({ where: { collectionId } }), 1)
    assert.equal(
      await db.auditLog.count({ where: { collectionId, entityType: 'INTEGRATION_PLAN_STEP' } }),
      steps.length
    )
    console.log(
      mode,
      'Purchase, observation, isolation, schedule and treatment verified together. No applications recorded.'
    )
  }

  await intake('single', original)
  for (const mode of ['botanical-first', 'treatment-first'] as const) {
    const current = await fixture()
    try {
      await intake(mode, current)
    } finally {
      await current.close()
    }
  }
})
