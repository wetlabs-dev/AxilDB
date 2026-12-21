import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { executeOperation } from '../lib/integrations/service'
import { operations } from '../lib/integrations/registry'
import { saveTreatmentDefinitionService } from '../lib/catalog-service'
import { runFixture } from './check-integrations-care-fixture'

runFixture(
  async ({
    prisma,
    collectionId,
    coll,
    user,
    plant,
    auth,
    grants,
    call,
    draft,
    approve,
    commit,
    reviewed,
    target,
    exercised,
  }) => {
    const create = 'recipes.safety.create',
      edit = 'recipes.safety.edit',
      read = 'recipes.safety.read',
      starters = 'recipes.safety.starters'
    const tag = await prisma.plantTag.create({ data: { collectionId, name: 'Sensitive', slug: 'sensitive' } })
    const product = await prisma.treatmentProduct.create({
      data: { collectionId, name: 'Fixture', lotNumber: 'private lot' },
    })
    const other = await prisma.collection.create({
      data: { name: 'Separate collection', slug: randomUUID(), visibility: 'PRIVATE' },
    })
    const alien = await prisma.plantTag.create({
      data: { collectionId: other.id, name: 'Hidden', slug: 'hidden' },
    })
    const inactive = await prisma.treatmentProduct.create({
      data: { collectionId, name: 'Inactive', active: false },
    })
    const fields = {
      name: 'Manual pest removal',
      category: 'MECHANICAL',
      targetArea: 'FOLIAGE',
      targetSummary: 'Fixture only',
      instructions: 'Original',
      manufacturerDoseText: 'Label text',
      defaultDoseAmount: 1,
      defaultDoseUnit: 'ML',
      defaultWaterVolumeMl: 200,
      defaultStrength: 'Recorded',
      minimumIntervalDays: 2,
      maximumApplications: 3,
      defaultRepeatCount: 1,
      defaultRepeatIntervalDays: 2,
      defaultFollowUpDays: 3,
      petSafety: 'UNKNOWN',
      ventilationRequired: true,
      reentryIntervalHours: 0,
      requiresQuarantine: true,
      indoorUseAllowed: false,
      keepAwayAquaticSystems: true,
      outdoorApplicationPreferred: true,
      avoidBlooms: true,
      avoidHeat: true,
      avoidDirectLight: true,
      ppeRequirements: ['GLOVES'],
      safetyNotes: 'Retain',
      precautions: 'Caution',
      disposalNotes: 'Retain disposal',
      incompatibilities: 'Fixture',
      contraindications: 'Fixture',
      sourceUrls: ['https://example.test/a', 'https://example.test/b'],
      temperatureMin: { value: 32, unit: 'FAHRENHEIT' },
      temperatureMax: { value: 26, unit: 'CELSIUS' },
      ingredients: [{ productId: product.id, amount: 5, unit: 'ML', role: 'Carrier', notes: 'Label notes' }],
      conditions: [{ conditionType: 'OTHER', suitability: 'NOT_RECOMMENDED', notes: 'Original evidence' }],
      cautions: [{ plantTagId: tag.id, warningText: 'Custom caution', severity: 'BLOCKING' }],
    }
    const grant = async (remove?: string) => {
      const next = { ...grants }
      if (remove) delete next[remove]
      await prisma.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(next) },
      })
    }
    for (const dep of ['health.conditions.read', 'collection.tags.read', 'products.read', 'recipes.create']) {
      await grant(dep)
      await draft(create, { fields }, true)
    }
    await grant()
    for (const changes of [
      { temperatureMin: { value: 27, unit: 'CELSIUS' } },
      { temperatureMin: 32 },
      { temperatureMax: { value: 10, unit: 'K' } },
      { defaultDoseUnit: null },
      { defaultRepeatIntervalDays: 1 },
      { maximumApplications: 1 },
      { ingredients: [...fields.ingredients, ...fields.ingredients] },
      { cautions: [...fields.cautions, ...fields.cautions] },
      { conditions: [...fields.conditions, ...fields.conditions] },
      { cautions: [{ ...fields.cautions[0], plantTagId: 'missing' }] },
      { cautions: [{ ...fields.cautions[0], plantTagId: alien.id }] },
      { ingredients: [{ ...fields.ingredients[0], productId: inactive.id }] },
    ])
      await draft(create, { fields: { ...fields, ...changes } }, true)
    const proposal = await draft(create, { fields })
    await commit(create, proposal.previewId, true)
    await approve(proposal.previewId)
    const { id } = await commit(create, proposal.previewId)
    const lookup = () => call(read, { id })
    const detail = await lookup()
    assert(!JSON.stringify(detail).includes('private lot'))
    assert.equal(detail.temperatureMinC, 0)
    assert.equal(detail.temperatureMaxC, 26)
    assert.equal(detail.indoorUseAllowed, false)
    assert.equal(detail.reentryIntervalHours, 0)
    assert.equal(detail.ingredients[0].role, 'Carrier')
    assert.deepEqual(detail.conditions, fields.conditions)
    assert.equal(detail.cautions[0].warningText, 'Custom caution')
    const existing = () =>
      prisma.treatmentDefinition.findUniqueOrThrow({
        where: { id },
        include: { conditionTypes: true, products: true, cautionTags: true },
      })
    const original = await existing()
    await reviewed(starters, {})
    await reviewed(starters, {})
    assert.deepEqual(await existing(), original)
    assert.equal(await prisma.treatmentDefinition.count({ where: { collectionId } }), 5)
    assert.equal(
      await prisma.treatmentConditionType.count({ where: { collectionId, suitability: 'POSSIBLE' } }),
      4
    )
    const snapshot = { prior: 'Historical safety evidence' }
    const application = await prisma.treatmentApplication.create({
      data: {
        collectionId,
        plantInstanceId: plant.id,
        treatmentDefinitionId: id,
        treatmentNameSnapshot: fields.name,
        safetySnapshotJson: snapshot,
      },
    })
    const plan = await prisma.treatmentPlan.create({
      data: {
        collectionId,
        plantInstanceId: plant.id,
        title: 'Plan',
        steps: {
          create: {
            collectionId,
            treatmentDefinitionId: id,
            title: 'Step',
            stepType: 'APPLY_TREATMENT',
            scheduledAt: new Date(),
            treatmentSnapshotJson: snapshot,
          },
        },
      },
      include: { steps: true },
    })
    const patch = {
      ...target(original),
      fields: { indoorUseAllowed: null, ventilationRequired: false, precautions: 'New' },
    }
    for (const dep of [
      'collection.tags.read',
      'health.conditions.read',
      'treatments.plans.read',
      'recipes.update',
    ]) {
      await grant(dep)
      await draft(edit, patch, true)
      if (dep === 'collection.tags.read' || dep === 'health.conditions.read') await call(read, { id }, true)
    }
    await grant()
    for (const mutate of [
      () => prisma.plantTag.update({ where: { id: tag.id }, data: { name: 'Updated tag' } }),
      () => prisma.treatmentProduct.update({ where: { id: product.id }, data: { name: 'Updated product' } }),
      () => prisma.treatmentPlan.update({ where: { id: plan.id }, data: { title: 'Changed' } }),
      () => prisma.treatmentPlanStep.update({ where: { id: plan.steps[0].id }, data: { title: 'Changed' } }),
      () => grant('health.conditions.read'),
    ]) {
      const p = await draft(edit, patch)
      await approve(p.previewId)
      await mutate()
      await commit(edit, p.previewId, true)
      assert.deepEqual(await existing(), original)
      await grant()
    }
    await reviewed(edit, patch)
    await draft(edit, patch, true)
    const reviewedRow = await existing()
    const context = {
      user,
      authorizationId: auth.id,
      clientId: auth.clientId,
      grants,
      maxPermissions: Object.keys(grants),
      disabledOperations: [],
    }
    const update = operations.find((op) => op.id === 'recipes.update')!
    const legacy = (changes: object) =>
      executeOperation(context, update, {
        ...target(reviewedRow),
        collectionId,
        kind: 'TREATMENT',
        name: fields.name,
        ingredients: [{ productId: product.id, amount: 5, unit: 'ML' }],
        referenceWater: { amount: 200, unit: 'ML' },
        idempotencyKey: randomUUID(),
        ...changes,
      })
    await assert.rejects(legacy({}), /treatment_safety_review_required/)
    await prisma.treatmentPlan.update({ where: { id: plan.id }, data: { status: 'COMPLETED' } })
    for (const changes of [
      { safetyNotes: '' },
      { minimumIntervalDays: 1 },
      { maximumApplications: 5 },
      { ingredients: [{ productId: product.id, amount: 5, unit: 'ML', productRole: null }] },
    ])
      await assert.rejects(legacy(changes), /treatment_safety_review_required/)
    await legacy({})
    const fromLegacy = await existing()
    assert.deepEqual(fromLegacy.conditionTypes, original.conditionTypes)
    assert.deepEqual(fromLegacy.cautionTags, original.cautionTags)
    assert.deepEqual(fromLegacy.products, original.products)
    assert.equal(fromLegacy.safetyNotes, fields.safetyNotes)
    assert.equal(fromLegacy.maximumApplications, fields.maximumApplications)

    // Simulate the native editor, including its hidden version and per-condition suitability.
    const fd = new FormData()
    for (const [key, value] of Object.entries(fromLegacy)) {
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
        fd.set(key, String(value))
    }
    fd.set('expectedUpdatedAt', fromLegacy.updatedAt.toISOString())
    fd.set('productIds', product.id)
    fd.set('productRole:' + product.id, 'Carrier')
    fd.set('productUnit:' + product.id, 'ML')
    fd.set('productAmount:' + product.id, '5')
    fd.set('conditionTypes', 'OTHER')
    fd.set('conditionSuitability:OTHER', 'NOT_RECOMMENDED')
    fd.set('cautionTagIds', tag.id)
    fd.set('ppeRequirements', 'GLOVES')
    for (const url of fields.sourceUrls) fd.append('sourceUrls', url)
    await assert.rejects(
      prisma.$transaction(async (tx) => {
        fd.set('productRole:' + product.id, 'Rolled back')
        await saveTreatmentDefinitionService(tx, { user, collection: coll }, fd)
        throw Error('Fixture rollback')
      }),
      /Fixture rollback/
    )
    assert.deepEqual(await existing(), fromLegacy)
    fd.set('productRole:' + product.id, 'Carrier')
    await prisma.$transaction((tx) => saveTreatmentDefinitionService(tx, { user, collection: coll }, fd))
    await assert.rejects(
      prisma.$transaction((tx) => saveTreatmentDefinitionService(tx, { user, collection: coll }, fd)),
      /treatment changed/
    )
    const saved = await existing()
    assert.equal(saved.indoorUseAllowed, null)
    assert.equal(saved.ventilationRequired, false)
    assert.deepEqual(saved.products, original.products)
    assert.deepEqual(saved.cautionTags, original.cautionTags)
    assert.deepEqual(saved.conditionTypes, original.conditionTypes)
    assert.deepEqual(saved.sourceUrlsJson, fields.sourceUrls)
    assert.deepEqual(saved.ppeRequirementsJson, fields.ppeRequirements)
    assert.deepEqual(
      await prisma.treatmentApplication.findUnique({ where: { id: application.id } }),
      application
    )
    assert.deepEqual(
      (await prisma.treatmentPlanStep.findUniqueOrThrow({ where: { id: plan.steps[0].id } }))
        .treatmentSnapshotJson,
      snapshot
    )
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { collectionId, entityType: 'TREATMENT_DEFINITION', entityId: id, summary: edit },
    })
    const changes = JSON.parse(audit.metadata!)
    assert.equal(changes.before.indoorUseAllowed, false)
    assert.equal(changes.after.indoorUseAllowed, null)
    await draft(edit, { ...target(saved), fields: { sourceUrls: [] } }, true)
    const denied = await draft(edit, { ...target(saved), fields: { description: 'Rejected' } })
    await prisma.integrationMutationPreview.update({
      where: { id: denied.previewId },
      data: { deniedAt: new Date() },
    })
    await commit(edit, denied.previewId, true)
    await prisma.collectionMembership.updateMany({
      where: { collectionId, userId: user.id },
      data: { role: 'GARDENER' },
    })
    await draft(edit, { ...target(saved), fields: { sourceUrls: [] }, confirmClearSources: true }, true)
    await prisma.collectionMembership.updateMany({
      where: { collectionId, userId: user.id },
      data: { role: 'MANAGER' },
    })
    assert.deepEqual(await existing(), saved)
    const replacement = await prisma.treatmentProduct.create({ data: { collectionId, name: 'Second' } })
    const second = { productId: replacement.id, amount: 1, unit: 'ML', role: 'Secondary', notes: 'Keep' }
    const retained = { productId: product.id, amount: 4, unit: 'ML' }
    await reviewed(edit, {
      ...target(saved),
      fields: {
        ingredients: [second, retained],
        conditions: [{ conditionType: 'OTHER', suitability: 'PRIMARY' }],
      },
    })
    const reordered = await lookup()
    assert.deepEqual(
      reordered.ingredients.map((i: { role: string }) => i.role),
      ['Secondary', 'Carrier']
    )
    assert.equal(reordered.ingredients[1].notes, 'Label notes')
    assert.equal(reordered.conditions[0].notes, 'Original evidence')
    await reviewed(edit, {
      ...target(await existing()),
      fields: {
        ingredients: [{ ...retained, role: null, notes: null }],
        cautions: [],
        conditions: [],
        sourceUrls: [],
        ppeRequirements: [],
      },
      confirmClearSources: true,
    })
    const cleared = await lookup()
    assert.equal(cleared.ingredients.length, 1)
    assert.equal(cleared.ingredients[0].role, null)
    assert.equal(cleared.ingredients[0].notes, null)
    for (const key of ['cautions', 'conditions', 'ppeRequirements', 'sourceUrls'])
      assert.deepEqual(cleared[key], [])
    assert.equal(cleared.disposalNotes, fields.disposalNotes)
    // Two approved reviews compete for the same version. Exactly one may consume it.
    const same = target(await existing())
    const alternatives = []
    for (const description of ['First', 'Second']) {
      const { previewId } = await draft(edit, { ...same, fields: { description } })
      await approve(previewId)
      alternatives.push({ collectionId, previewId, idempotencyKey: randomUUID() })
    }
    const operation = operations.find((o) => o.id === edit + '.commit')!
    const results = await Promise.allSettled(
      alternatives.map((input) => executeOperation(context, operation, input))
    )
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    assert(['First', 'Second'].includes((await existing()).description!))
    assert.equal(exercised.size, 7)
  }
)
