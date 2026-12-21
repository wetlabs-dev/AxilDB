import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'
import { editProtocol, transaction } from '../lib/protocols/store'
import { treatmentExample } from '../lib/protocols/starters'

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
    target,
    grants,
    auth,
  }) => {
    const create = () =>
      prisma.plantInstance.create({
        data: { collectionId, plantId: randomUUID(), plantDefinitionId: def.id, instanceType: 'MOTHER' },
      })
    const product = await prisma.treatmentProduct.create({
      data: { collectionId, name: 'Fixture product', lotNumber: 'secret lot' },
    })
    const recipe = await prisma.treatmentDefinition.create({
      data: {
        collectionId,
        name: 'Fixture',
        slug: 'mix',
        category: 'OTHER',
        precautions: 'Fixture precaution',
        instructions: 'Test only',
        applicationMethod: 'OTHER',
        minimumIntervalDays: 7,
        maximumApplications: 3,
        defaultWaterVolumeMl: 1000,
        products: { create: { collectionId, treatmentProductId: product.id, amount: 1, unit: 'ML' } },
      },
    })
    const safety = await call('treatments.safety.read', { kind: 'RECIPE', id: recipe.id })
    assert.equal(safety.recipe.safety.precautions, recipe.precautions)
    assert(!JSON.stringify(safety).includes('secret lot'))
    const b = await create()
    const condition = await prisma.plantCondition.create({
      data: { collectionId, plantInstanceId: plant.id, category: 'PESTS' },
    })
    const applications = [
      {
        plantInstanceId: plant.id,
        conditionId: condition.id,
        doseAmount: 0.3,
        individualVolumeMl: 300,
        notes: 'Measured',
      },
      { plantInstanceId: b.id, conditionId: null },
    ]
    const batch = {
      treatmentDefinitionId: recipe.id,
      productId: product.id,
      applications,
      appliedAt: new Date().toISOString(),
      doseAmount: 1,
      doseUnit: 'ML',
      waterVolumeMl: 1000,
      applicationMethod: 'OTHER',
      physicallyApplied: true,
      strength: 'test',
      targetArea: 'ROOTS',
    }
    for (const individualVolumeMl of [301, 1001])
      await draft(
        'treatments.batch',
        { ...batch, applications: [{ ...applications[0], individualVolumeMl }, applications[1]] },
        true
      )
    await draft(
      'treatments.batch',
      { ...batch, applications: [{ plantInstanceId: b.id, conditionId: condition.id }] },
      true
    )
    await prisma.treatmentProduct.update({ where: { id: product.id }, data: { expirationDate: new Date(0) } })
    await draft('treatments.batch', batch, true)
    await prisma.treatmentProduct.update({ where: { id: product.id }, data: { expirationDate: null } })
    const stale = await draft('treatments.batch', batch)
    assert(stale.summary.some((s:string)=>s.includes('individual dose · 0.3 mL · individual volume · 300 mL')))
    assert(stale.summary.some((s:string)=>s.includes('individual dose · unknown · individual volume · unknown')))
    await approve(stale.previewId)
    await prisma.treatmentDefinition.update({ where: { id: recipe.id }, data: { safetyNotes: 'Updated' } })
    await commit('treatments.batch', stale.previewId, true)
    const setRole = (role: 'LOGGER' | 'GARDENER' | 'MANAGER') =>
      prisma.collectionMembership.updateMany({ where: { collectionId, userId: user.id }, data: { role } })
    await setRole('LOGGER')
    const { id: batchId } = await reviewed('treatments.batch', batch)
    const report = (await call('treatments.batches.read', { id: batchId })).items[0]
    assert.equal(report.validCount, 2)
    assert.equal(report.shared.doseAmount, 1)
    const rows = (await call('treatments.applications.read', { batchId })).items
    assert(!JSON.stringify(rows).includes('secret lot'))
    const measured = rows.find((a: { plantInstanceId: string }) => a.plantInstanceId === plant.id)
    assert.equal(measured.formulation.products[0].id, product.id)
    assert.equal(measured.plantConditionId, condition.id)
    assert.ok(measured.formulation.updatedAt)
    assert.equal(measured.individualVolumeMl, 300)
    assert.equal(rows.find((a: { plantInstanceId: string }) => a.plantInstanceId === b.id).doseAmount, null)
    const ref = { id: measured.id, expectedUpdatedAt: measured.updatedAt }
    await draft('treatments.correct', { ...ref, fields: { notes: 'Denied' } }, true)
    await setRole('GARDENER')
    await draft('treatments.correct', { ...ref, fields: { doseAmount: 2 } }, true)
    await reviewed('treatments.correct', { ...ref, fields: { notes: 'Amended' } })
    await draft('treatments.correct', { ...ref, fields: { notes: 'Stale' } }, true)
    const corrected = await prisma.treatmentApplication.findUniqueOrThrow({ where: { id: measured.id } })
    const response = {
      ...target(corrected),
      observed: true,
      observedAt: new Date().toISOString(),
      effectiveness: 'UNCERTAIN',
      outcome: 'ADVERSE_REACTION',
      adverseEffects: 'Fixture',
    }
    await reviewed('treatments.outcome', response)
    assert.equal(
      (await call('treatments.applications.read', { id: measured.id, adverseReaction: true })).items[0]
        .outcomes.length,
      1
    )
    const independent = await prisma.treatmentPlan.create({
      data: { collectionId, plantInstanceId: plant.id, title: 'Manual' },
    })
    const edit = {
      ...target(independent),
      stepType: 'NOTE',
      title: 'Review',
      instructions: null,
      scheduledDate: '2025-01-01',
      required: true,
    }
    const { id: stepId } = await reviewed('treatments.steps.edit', edit)
    const step = await prisma.treatmentPlanStep.findUniqueOrThrow({ where: { id: stepId } })
    await draft('treatments.steps.edit', { ...edit, step: target(step), required: false }, true)
    await reviewed('treatments.steps.complete', {
      ...target(independent),
      step: target(step),
      physicallyCompleted: true,
      notes: 'Observed',
    })
    const fresh = await create()
    const own = await prisma.treatmentPlan.create({
      data: { collectionId, plantInstanceId: fresh.id, title: 'Independent application' },
    })
    const task = await prisma.treatmentPlanStep.create({
      data: {
        treatmentPlanId: own.id,
        collectionId,
        treatmentDefinitionId: recipe.id,
        stepType: 'APPLY_TREATMENT',
        title: 'Due application',
        scheduledAt: new Date('2025-01-01'),
      },
    })
    const stepRequest = {
      ...batch,
      appliedAt: new Date().toISOString(),
      plan: target(own),
      step: target(task),
      applications: [{ plantInstanceId: fresh.id, conditionId: null }],
    }
    await draft('treatments.steps.apply', { ...stepRequest, plan: target(independent) }, true)
    await reviewed('treatments.steps.apply', stepRequest)
    assert.equal(
      (await prisma.treatmentPlanStep.findUniqueOrThrow({ where: { id: task.id } })).status,
      'COMPLETED'
    )
    await draft('treatments.steps.apply', stepRequest, true)
    const done = await prisma.treatmentPlan.update({
      where: { id: independent.id },
      data: { status: 'COMPLETED' },
    })
    await reviewed('treatments.plans.amend', {
      ...target(done),
      finalNotes: 'Assessment',
      finalOutcome: 'IMPROVED',
      finalEffectiveness: 'MODERATE',
    })

    await setRole('MANAGER')
    const actor = { collectionId, userId: user.id }
    const schedule = treatmentExample()
    delete schedule.stages[0].wait
    schedule.parameters = schedule.parameters.filter((p) => p.key !== 'follow_up')
    const custom = await transaction(prisma, (db) =>
      editProtocol(db, actor, 'custom-series-create', {
        operation: 'CREATE',
        kind: 'TREATMENT',
        name: 'Custom series',
        draft: schedule,
      })
    )
    await transaction(prisma, (db) =>
      editProtocol(db, actor, 'custom-series-publish', { operation: 'PUBLISH', ...custom })
    )
    const revision = await prisma.protocolRevision.findFirstOrThrow({ where: { protocolId: custom.id } })
    const a = await create(),
      c = await create()
    const request = {
      revisionId: revision.id,
      title: 'Fixture',
      targets: { by: 'DEFINITION', id: def.id },
      exclude: [plant.id, b.id,fresh.id],
      values: [
        { key: 'recipe', value: recipe.id },
        { key: 'count', value: 1 },
      ],
    }
    await setRole('GARDENER')
    const drift = await draft('treatments.enroll', request)
    await approve(drift.previewId)
    const omitted = await create()
    await commit('treatments.enroll', drift.previewId, true)
    request.exclude.push(omitted.id)
    const { id: campaignId } = await reviewed('treatments.enroll', request)
    const plans = async () => (await call('treatments.plans.read', { campaignId })).items
    const plan = async (id: string) =>
      (await plans()).find((p: { plantInstanceId: string }) => p.plantInstanceId === id)
    assert.equal((await plans()).length, 2)
    async function selection(id: string) {
      const p = await plan(id)
      return { planId: p.id, enrollmentId: p.enrollment.id, version: p.enrollment.version }
    }
    await draft('treatments.cancel', await selection(c.id), true)
    await reviewed('treatments.pause', await selection(a.id))
    await reviewed('treatments.resume', await selection(a.id))
    await setRole('MANAGER')
    await reviewed('treatments.cancel', await selection(c.id))
    const { planId, ...link } = await selection(a.id)
    const current = await plan(a.id)
    assert.equal(current.steps.length, 1)
    const workload = await call('intelligence.workload.members', {
      group: { kind: 'TREATMENT' },
      includeWorkflows: true,
      limit: 50,
    })
    assert(workload.items.some((r: { included: boolean; enrollmentIds: string[] }) =>
      r.included && r.enrollmentIds.includes(link.enrollmentId)
    ))
    const mix = {
      productId: product.id,
      preparedAt: new Date().toISOString(),
      productAmount: 1,
      productUnit: 'ML',
      preparedVolume: 1,
      volumeUnit: 'L',
      applicationMethod: 'OTHER',
    }
    const regimen = await call('treatments.regimen.preview', {
      idempotencyKey: randomUUID(),
      treatmentDefinitionId: recipe.id,
      preparedAndApplied: true,
      appliedAt: new Date().toISOString(),
      mix,
      applications: [{ plantInstanceId: a.id, stepId: current.steps[0].id, ...link }],
      plantInstanceIds: [a.id],
    })
    await approve(regimen.previewId)
    const confirm = { previewId: regimen.previewId, idempotencyKey: randomUUID() }
    const { id: preparationId } = await call('treatments.regimen.commit', confirm)
    const member = { collectionId, userId: user.id }
    await prisma.user.update({ where: { id: user.id }, data: { role: 'SERVER_ADMIN' } })
    await prisma.collectionMembership.updateMany({ where: member, data: { status: 'REMOVED' } })
    await call('treatments.regimen.commit', confirm, true)
    await prisma.collectionMembership.updateMany({ where: member, data: { status: 'ACTIVE' } })
    await prisma.user.update({ where: { id: user.id }, data: { role: user.role } })
    const assessment = await plan(a.id)
    await reviewed('treatments.evaluate', {
      ...(await selection(a.id)),
      taskId: assessment.enrollment.obligations[0].id,
      observed: true,
      answer: 'Improved',
      observedAt: new Date().toISOString(),
      notes: 'Fixture response',
    })
    assert.equal((await plan(a.id)).status, 'COMPLETED')
    const item = await prisma.treatmentApplication.findFirstOrThrow({ where: { treatmentPlanId: planId } })
    const dispute = {
      ...(await selection(a.id)),
      ...target(item),
      stepId: item.treatmentPlanStepId,
      recordedInError: true,
    }
    await draft('treatments.void', { ...dispute, stepId: step.id }, true)
    const staleVoid = await draft('treatments.void', dispute)
    await approve(staleVoid.previewId)
    await reviewed('treatments.outcome', {
      ...target(item),
      observedAt: new Date().toISOString(),
      observed: true,
      outcome: 'IMPROVED',
      effectiveness: 'MODERATE',
    })
    await commit('treatments.void', staleVoid.previewId, true)
    const updated = await prisma.treatmentApplication.findUniqueOrThrow({ where: { id: item.id } })
    const { previewId } = await draft('treatments.void', { ...dispute, ...target(updated) })
    await approve(previewId)
    const restricted = { ...grants }
    delete restricted['treatments.batches.read']
    const set = (g: unknown) =>
      prisma.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(g) },
      })
    await set(restricted)
    await commit('treatments.void', previewId, true)
    await set(grants)
    const group = { kind: 'treatment', treatmentId: recipe.id, effectiveness: 'MODERATE' }
    const history = 'intelligence.history.members'
    const before = await call(history, { group })
    const linked = before.items.find((r: { applicationId: string }) => r.applicationId === item.id)
    assert.equal(linked.enrollmentId, link.enrollmentId)
    assert(linked.included)
    await commit('treatments.void', previewId)
    await call(history, { group, fingerprint: before.fingerprint }, true)
    const after = await call(history, { group })
    assert.equal(after.sample, before.sample - 1)
    assert.equal(after.count, before.count - 1)
    assert(await prisma.treatmentApplicationOutcome.findUnique({ where: { id: linked.id } }))
    const disputed = (await call('treatments.batches.read', { id: preparationId })).items[0]
    assert.equal(disputed.validCount, 0)
    assert.equal(disputed.voidCount, 1)
    assert.deepEqual(disputed.preparation, mix)
    assert.equal((await call('treatments.applications.read', { id: item.id, voided: true })).items.length, 1)
    assert.equal((await plan(a.id)).status, 'REVIEW')
    await draft('treatments.resume', await selection(a.id), true)
  }
)
