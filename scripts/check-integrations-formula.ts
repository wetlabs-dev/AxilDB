import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'
import { operations } from '../lib/integrations/registry'
import { executeOperation } from '../lib/integrations/service'

runFixture(
  async ({
    user,
    collectionId,
    auth,
    grants,
    plant,
    def,
    prisma,
    call,
    draft,
    approve,
    commit,
    reviewed,
    target,
  }) => {
    const ctx = {
      user,
      authorizationId: auth.id,
      clientId: auth.clientId,
      grants,
      maxPermissions: Object.keys(grants),
      disabledOperations: [],
    }
    // The legacy operations bind an ID in the REST path. Use their shared handler here.
    const legacy = (op: string, data: object) =>
      executeOperation(ctx, operations.find((o) => o.id === op)!, {
        collectionId,
        idempotencyKey: randomUUID(),
        ...data,
      })
    const create = 'recipes.formula.create'
    const patch = 'recipes.formula.patch'
    const deactivate = 'recipes.formula.deactivate'
    const read = (id: string, denied = false) => call('recipes.formula.read', { id }, denied)
    const product = (name: string) => prisma.fertilizerProduct.create({ data: { name, collectionId } })
    const a = await product('First'),
      b = await product('Second')
    const first = { productId: a.id, amount: 0.25, unit: 'G' }
    const second = { productId: b.id, amount: 3, unit: 'ML' }
    const guidance = {
      description: 'Keep description',
      dilutionInstructions: 'Keep directions',
      declaredNpk: '03-0-1',
      calculatedNpk: '2.75-0-1',
      applicationMethod: 'FOLIAR',
      frequencyDays: 12,
      frequencyNotes: 'Review interval',
      strengthLabel: 'Quarter strength',
      seasonalNotes: 'Winter pause',
      safetyNotes: 'Read label',
      notes: 'Preserve provenance',
    }
    const fields = {
      ...guidance,
      name: 'Complete draft',
      dose: { amount: '0.250', unit: 'g' },
      referenceWater: { amount: 2, unit: 'L' },
      ingredients: [
        { ...first, notes: 'A note' },
        { ...second, notes: 'B note' },
      ],
    }
    const other = await prisma.collection.create({
      data: { name: 'Hidden collection', slug: randomUUID(), visibility: 'PRIVATE' },
    })
    const foreign = await prisma.fertilizerProduct.create({
      data: { name: 'Hidden product', collectionId: other.id },
    })
    await draft(create, { fields: { ...fields, ingredients: [{ ...first, productId: foreign.id }] } }, true)
    const empty = await reviewed(create, { fields: { name: 'Empty', ingredients: [] } })
    assert.deepEqual((await read(empty.id)).ingredients, [])
    await draft(create, { fields: { ...fields, active: true } }, true)
    await draft(create, { fields: { ...fields, ingredients: [first, first] } }, true)
    await draft(create, { fields: { ...fields, ingredients: [{ ...first, productId: randomUUID() }] } }, true)
    await draft(create, { fields: { ...fields, frequencyDays: 366 } }, true)

    const proposed = await draft(create, { fields })
    await commit(create, proposed.previewId, true)
    assert.equal(await prisma.fertilizerRecipe.count({ where: { collectionId, name: fields.name } }), 0)
    await approve(proposed.previewId)
    const { id } = await commit(create, proposed.previewId)
    const row = () => prisma.fertilizerRecipe.findUniqueOrThrow({ where: { id } })
    const current = async () => target(await row())
    const change = async (fields: object) => ({ ...(await current()), fields })
    const checkGuidance = async () => {
      const saved = await read(id)
      for (const [key, value] of Object.entries(guidance)) assert.equal(saved[key], value)
      assert.equal(saved.doseAmount, '0.250')
      assert.equal(saved.doseUnit, 'g')
      assert.equal(saved.waterVolume, '2')
      assert.equal(saved.waterVolumeUnit, 'L')
      assert.equal(saved.labelVerified, false)
      assert.equal(saved.active, false)
      assert.equal(saved.lifecycleStatus, 'DRAFT')
      return saved
    }
    await checkGuidance()
    await draft(deactivate, await current(), true)
    await draft(patch, await change({}), true)
    await draft(patch, await change({ ingredientNotes: [{ productId: randomUUID(), notes: null }] }), true)
    await draft(patch, await change({ ingredients: [first, first] }), true)
    await draft(
      patch,
      await change({ ingredients: [first], ingredientNotes: [{ productId: a.id, notes: null }] }),
      true
    )
    await draft(patch, await change({ frequencyDays: 0 }), true)
    await draft(patch, await change({ draft: false }), true)
    const replacement = {
      ...(await current()),
      kind: 'FERTILIZER',
      name: fields.name,
      ingredients: [second, first],
      referenceWater: fields.referenceWater,
      idempotencyKey: randomUUID(),
    }
    await assert.rejects(
      legacy('recipes.update', { ...replacement, ingredients: [{ ...first, productRole: 'Base' }] }),
      /invalid_product_role/
    )
    await legacy('recipes.update', replacement)
    await legacy('recipes.update', replacement)
    assert.deepEqual(
      (await checkGuidance()).ingredients.map((i: { notes: string }) => i.notes),
      ['B note', 'A note']
    )
    await reviewed(patch, await change({ ingredients: [first, second] }))
    assert.deepEqual(
      (await checkGuidance()).ingredients.map((i: { notes: string }) => i.notes),
      ['A note', 'B note']
    )
    const links = () =>
      prisma.fertilizerRecipeProduct.findMany({ where: { recipeId: id }, orderBy: { sortOrder: 'asc' } })
    const original = await links()
    await reviewed(patch, await change({ ingredientNotes: [{ productId: a.id, notes: null }] }))
    const changed = await links()
    assert.equal(changed[0].notes, null)
    assert.equal(changed[0].id, original[0].id)
    assert.deepEqual(changed[1], original[1])
    await checkGuidance()

    const stale = await draft(patch, await change({ strengthLabel: 'Invalidated' }))
    await approve(stale.previewId)
    await prisma.fertilizerProduct.update({ where: { id: a.id }, data: { name: 'Renamed' } })
    await commit(patch, stale.previewId, true)
    await checkGuidance()
    await legacy('recipes.activate', await current())
    await draft(patch, await change({ ingredients: [] }), true)
    await draft(patch, await change({ referenceWater: null }), true)
    await draft(
      patch,
      { ...(await change({ frequencyDays: 20 })), expectedUpdatedAt: new Date(0).toISOString() },
      true
    )

    const pending = await prisma.integrationMutationPreview.create({
      data: {
        collectionId,
        userId: user.id,
        authorizationId: auth.id,
        operation: 'care.record.commit',
        parameters: { fertilizerRecipeId: id },
        review: {},
        stateHash: randomUUID(),
        expiresAt: new Date(Date.now() + 60000),
      },
    })
    await draft(patch, await change({ frequencyDays: 10 }), true)
    await draft(deactivate, await current(), true)
    await prisma.integrationMutationPreview.update({
      where: { id: pending.id },
      data: { deniedAt: new Date() },
    })
    const expanded = await draft(patch, await change({ frequencyDays: 10 }))
    await approve(expanded.previewId)
    const guide = await prisma.plantHusbandryGuide.create({
      data: { collectionId, plantDefinitionId: def.id, fertilizerRecipeId: id, fertilizationCadenceDays: 21 },
    })
    await commit(patch, expanded.previewId, true)
    assert.equal((await row()).active, true)
    const event = await prisma.plantCareEvent.create({
      data: {
        collectionId,
        plantInstanceId: plant.id,
        eventType: 'FERTILIZED',
        performedAt: new Date(),
        fertilizerRecipeId: id,
        metadata: { original: 'Recorded mix' },
      },
    })
    const revoked = await draft(patch, await change({ frequencyDays: 27 }))
    await approve(revoked.previewId)
    const grantChange = (denied?: string) =>
      prisma.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify({ ...grants, ...(denied ? { [denied]: undefined } : {}) }) },
      })
    await grantChange('products.read')
    await read(id, true)
    await commit(patch, revoked.previewId, true)
    await grantChange('recipes.usage.read')
    await draft(patch, await change({ frequencyDays: 27 }), true)
    await grantChange()
    assert.equal((await row()).frequencyDays, 12)
    const result = await reviewed(patch, await change({ dose: null, frequencyDays: 13, seasonalNotes: null }))
    const updated = await read(id)
    assert.equal(updated.doseAmount, null)
    assert.equal(updated.doseUnit, null)
    assert.equal(updated.seasonalNotes, null)
    assert.equal(updated.frequencyDays, 13)
    assert.deepEqual(await links(), changed)
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: {
        entityType: 'FERTILIZER_RECIPE',
        entityId: id,
        summary: patch,
        metadata: { contains: result.previewId },
      },
    })
    const evidence = JSON.parse(audit.metadata!)
    assert.equal(evidence.before.frequencyDays, 12)
    assert.equal(evidence.after.frequencyDays, 13)
    await draft(deactivate, await current(), true)
    assert.equal((await row()).active, true)
    assert.deepEqual(await prisma.plantHusbandryGuide.findUnique({ where: { id: guide.id } }), guide)
    const cadence = await prisma.plantDefinitionCareCadence.findFirstOrThrow({
      where: { plantDefinitionId: def.id, activity: 'FERTILIZING' },
    })
    assert.equal(cadence.interval, 21)
    // A separate assignment change is needed before the scheduled default can be withdrawn.
    const substitute = await prisma.fertilizerRecipe.create({
      data: { collectionId, name: 'Replacement', active: true },
    })
    const reassigned = await prisma.plantHusbandryGuide.update({
      where: { id: guide.id },
      data: { fertilizerRecipeId: substitute.id },
    })
    await reviewed(deactivate, await current())
    assert.equal((await read(id)).lifecycleStatus, 'INACTIVE')
    await draft(deactivate, await current(), true)
    await reviewed(patch, await change({ description: 'Inactive review' }))
    assert.equal((await read(id)).lifecycleStatus, 'INACTIVE')
    assert.deepEqual(await prisma.plantHusbandryGuide.findUnique({ where: { id: guide.id } }), reassigned)
    assert.deepEqual(
      await prisma.plantDefinitionCareCadence.findUnique({ where: { id: cadence.id } }),
      cadence
    )
    assert.deepEqual(await prisma.plantCareEvent.findMany({ where: { collectionId } }), [event])
    await prisma.fertilizerProduct.update({ where: { id: b.id }, data: { active: false } })
    await draft(patch, await change({ ingredients: [second] }), true)
    const archived = await prisma.fertilizerRecipe.update({
      where: { id: empty.id },
      data: { archivedAt: new Date() },
    })
    assert.equal((await read(archived.id)).lifecycleStatus, 'ARCHIVED')
    await draft(patch, { ...target(archived), fields: { description: 'Forbidden' } }, true)
    await draft(deactivate, target(archived), true)
  }
)
