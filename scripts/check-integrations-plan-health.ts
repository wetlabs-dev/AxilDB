import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'
import { editProtocol, transaction } from '../lib/protocols/store'
import { review } from '../lib/integrations/plan-contracts'

runFixture(
  async ({ prisma: db, collectionId, plant, user, auth, grants, call, draft, approve, commit, target }) => {
    const op = 'operations.plan'
    const reason = 'Review the reported health concern'
    const actor = { collectionId, userId: user.id }
    const create = () =>
      db.plantInstance.create({
        data: {
          collectionId,
          plantId: randomUUID(),
          plantDefinitionId: plant.plantDefinitionId,
          instanceType: 'MOTHER',
        },
      })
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
    const direct = {
      operation: therapy,
      input: { ...input, targets: { by: 'ACCESSION', ids: [plant.id] }, singlePlan: {} },
    }
    const note = {
      operation: 'collection.notes.add.preview',
      input: { ...target(plant), reason, note: 'Reviewed condition history' },
    }
    const first = await draft(op, { steps: [note, direct] })
    await allow(first.previewId)
    const saved = await commit(op, first.previewId)
    assert.equal(
      (await db.treatmentPlan.findUniqueOrThrow({ where: { id: saved.steps[1].id } })).plantInstanceId,
      plant.id
    )
    const specimen = await create()
    const plantInstanceId = specimen.id
    const condition = {
      operation: 'health.condition.preview',
      input: {
        plantInstanceId,
        reason,
        reported: true,
        record: {
          action: 'CREATE',
          category: 'WILTING',
          severity: 'MODERATE',
          observedOn: '2026-01-02',
          status: 'OPEN',
          notes: 'Leaves drooping',
        },
      },
    }
    const isolation = {
      operation: 'health.quarantine.preview',
      conditionStep: 1,
      input: {
        reason,
        record: {
          action: 'START',
          reported: true,
          startOn: '2026-01-02',
          targetReleaseOn: '2026-01-21',
          riskLevel: 'LOW',
          quarantineReason: 'Reported isolation',
        },
      },
    }
    const linked = {
      operation: therapy,
      conditionStep: 1,
      input: { ...input, singlePlan: { description: 'Follow this report' } },
    }
    const steps = [condition, isolation, linked]
    for (const bad of [
      [condition, { ...linked, conditionStep: 2 }],
      [note, linked],
      [condition, { ...linked, from: { step: 1, accession: 1 } }],
      [condition, { ...linked, input: direct.input }],
      [condition, { ...linked, input: { ...input, singlePlan: { conditionId: plant.id } } }],
      [condition, { ...linked, input: { ...input, campaignId: plant.id } }],
      [condition, { ...isolation, input: { ...isolation.input, plantInstanceId: plant.id } }],
      [
        condition,
        {
          ...isolation,
          input: { ...isolation.input, record: { ...isolation.input.record, reported: false } },
        },
      ],
      [condition, { ...note, conditionStep: 1 }],
      [condition, linked, isolation],
      [condition, linked, { ...linked, input: { ...input, title: 'Duplicate enrollment' } }],
      [{ ...condition, input: { ...condition.input, plantInstanceId: randomUUID() } }, linked],
    ])
      await draft(op, { steps: bad }, true)

    const untouched = async () => {
      for (const count of [
        await db.plantCondition.count({ where: { collectionId, plantInstanceId } }),
        await db.plantQuarantine.count({ where: { collectionId, plantInstanceId } }),
        await db.treatmentPlan.count({ where: { collectionId, plantInstanceId } }),
        await db.protocolEnrollment.count({ where: { collectionId, plantInstanceId } }),
      ])
        assert.equal(count, 0)
    }
    const directAudit = await db.auditLog.findFirstOrThrow({
      where: { collectionId, entityType: 'ProtocolCampaign', action: 'ACTIVATE_ENROLLMENT' },
    })
    assert.equal(JSON.parse(directAudit.metadata!).approval.previewId, first.previewId)
    await db.treatmentConditionType.create({
      data: { collectionId, treatmentDefinitionId: recipe.id, conditionType: 'PESTS' },
    })
    const unisolated = await draft(op, { steps: [condition, linked] })
    assert.match(JSON.stringify(unisolated.steps[1].warnings), /not currently quarantined/)
    const missing = await draft(op, { steps })
    await allow(missing.previewId, true)
    await commit(op, missing.previewId, true)
    const stale = await draft(op, { steps })
    await allow(stale.previewId)
    const grant = async (key?: string) =>
      db.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(key ? { ...grants, [key]: undefined } : grants) },
      })
    for (const key of [
      'treatments.enroll.commit',
      'health.condition.preview',
      'health.quarantine.commit',
      'treatments.safety.read',
    ]) {
      await grant(key)
      await commit(op, stale.previewId, true)
      await call(op + '.receipt', { previewId: stale.previewId }, true)
      await grant()
    }
    await db.treatmentDefinition.update({
      where: { id: recipe.id },
      data: { precautions: 'Changed after approval' },
    })
    assert.equal((await call(op + '.receipt', { previewId: stale.previewId })).status, 'invalidated')
    await commit(op, stale.previewId, true)
    await untouched()

    // Both selections are initially valid. The earlier activation creates
    // a conflict at the last step, so even the condition and isolation roll back.
    const competing = {
      ...direct,
      input: { ...direct.input, targets: { by: 'ACCESSION', ids: [plantInstanceId] } },
    }
    // Use an enrollment without a quarantine requirement for this conflict,
    // so the competing enrollment itself remains valid after isolation starts.
    await db.treatmentDefinition.update({ where: { id: recipe.id }, data: { requiresQuarantine: false } })
    const conflict = await draft(op, {
      steps: [
        condition,
        isolation,
        { ...competing, input: { ...competing.input, singlePlan: { description: 'Competing' } } },
        linked,
      ],
    })
    await allow(conflict.previewId)
    await commit(op, conflict.previewId, true)
    await untouched()
    await db.treatmentDefinition.update({ where: { id: recipe.id }, data: { requiresQuarantine: true } })
    const exact = await draft(op, { steps })
    assert(exact.steps[0].attestation && exact.steps[1].attestation && !exact.steps[2].attestation)
    assert.match(JSON.stringify(exact.steps[2].warnings), /not marked for/i)
    assert(!JSON.stringify(exact.steps[2].warnings).includes('not currently quarantined'))
    assert(JSON.stringify(exact.steps[2].summary).includes(specimen.plantId))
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
        assert(
          body.includes('Condition step 1') &&
            body.includes('Leaves drooping') &&
            body.includes('Follow this report')
        )
        assert.equal(await page.locator('[name^=attested-]').count(), 2)
        assert(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)))
        for (const name of ['completed', 'warnings', 'attested-0', 'attested-1'])
          await page.check('[name=' + name + ']')
        await button.click()
        await page.waitForURL(/approved=1/)
        assert(
          (await db.integrationMutationPreview.findUniqueOrThrow({ where: { id: exact.previewId } }))
            .approvedAt
        )
        await untouched()
        console.log('Browser confirmed the reported condition and quarantine without attesting to treatment.')
      } finally {
        await browser.close()
        await db.session.delete({ where: { id: session.id } })
      }
    } else await allow(exact.previewId)
    await untouched()
    const submitted = await commit(op, exact.previewId)
    const [report, held, started] = submitted.steps
    assert.equal(held.conditionId, report.id)
    assert.equal(started.conditionId, report.id)
    const plan = await db.treatmentPlan.findUniqueOrThrow({ where: { id: started.id } })
    assert.equal(plan.plantConditionId, report.id)
    assert.equal(plan.plantInstanceId, specimen.id)
    assert.equal(
      await db.plantQuarantine.count({
        where: { collectionId, id: held.id, plantInstanceId, status: 'ACTIVE' },
      }),
      1
    )
    assert.equal(
      await db.domainEvent.count({
        where: { collectionId, aggregateId: report.id, eventType: 'condition.treatment_linked' },
      }),
      1
    )
    assert.equal(await db.treatmentApplication.count({ where: { collectionId } }), 0)
    assert.deepEqual((await call(op + '.receipt', { previewId: exact.previewId })).receipt, submitted)
    await grant('health.conditions.read')
    await call(op + '.receipt', { previewId: exact.previewId }, true)
    console.log(
      'Coordinated condition, quarantine and treatment safety, approval, rollback, grants and receipts passed.'
    )
  }
)
