import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'
import { setPlantSubstrate } from '../lib/substrates'

runFixture(
  async ({
    prisma: db,
    collectionId,
    user,
    plant,
    def,
    auth,
    grants,
    call,
    draft,
    commit,
    approve,
    reviewed,
  }) => {
    const plantInstanceId = plant.id,
      plantDefinitionId = def.id
    const recipe = await db.fertilizerRecipe.create({
      data: {
        collectionId,
        name: 'Recorded',
        doseAmount: '0',
        doseUnit: 'g',
        products: {
          create: { amount: '0', unit: 'g', product: { create: { collectionId, name: 'Original product' } } },
        },
      },
      include: { products: { include: { product: true } } },
    })
    const captured = JSON.parse(JSON.stringify(recipe))
    const data = { collectionId, plantInstanceId, eventType: 'FERTILIZED', fertilizerRecipeId: recipe.id }
    const event = await db.plantCareEvent.create({
      data: { ...data, metadata: { fertilizerSnapshot: captured } },
    })
    const history = 'recipes.formula.history'
    const evidence = { plantInstanceId, eventId: event.id }
    const successor = await db.fertilizerRecipe.create({ data: { collectionId, name: 'New' } })
    await db.fertilizerRecipe.update({
      where: { id: recipe.id },
      data: { name: 'Later', supersededById: successor.id, active: false },
    })
    await db.fertilizerProduct.update({
      where: { id: captured.products[0].productId },
      data: { name: 'Changed' },
    })
    const original = await call(history, evidence)
    assert.equal(original.formulation.name, 'Recorded')
    assert.equal(original.formulation.doseAmount, '0')
    assert.deepEqual(Object.keys(original.formulation.products[0].product).sort(), [
      'brand',
      'collectionId',
      'id',
      'name',
    ])
    assert.equal(original.formulation.products[0].product.name, 'Original product')
    assert.equal(original.formulation.products[0].amount, '0')
    assert.equal(original.performedAt, event.performedAt.toISOString())
    const previous = await db.plantCareEvent.create({ data })
    const missing = await call(history, { plantInstanceId, eventId: previous.id })
    assert.equal(missing.status, 'UNAVAILABLE')
    assert.equal(missing.formulation, null)
    captured.products[0].product.collectionId = 'foreign'
    const invalid = await db.plantCareEvent.create({
      data: { ...data, metadata: { fertilizerSnapshot: captured } },
    })
    await call(history, { plantInstanceId, eventId: invalid.id }, true)
    await call(history, { ...evidence, plantInstanceId: 'wrong' }, true)
    const pref = 'recipes.preferences.'
    const component = await reviewed('recipes.mix.component.create', {
      fields: { name: 'Grit', category: 'AGGREGATE' },
    })
    async function mix(name: string) {
      const { id: familyId } = await reviewed('recipes.mix.create', {
        fields: { name },
        components: [{ substrateComponentId: component.id, percentByVolume: 100 }],
      })
      const versionId = (await call('recipes.mix.list', { familyId })).items[0].id
      const { revision } = await call('recipes.mix.read', { versionId })
      await reviewed('recipes.mix.activate', { versionId, expectedRevision: revision })
      return versionId
    }
    const a = await mix('A'),
      b = await mix('B')
    const read = () => call(pref + 'read', { plantDefinitionId })
    const row = { rank: 1, suitability: 'RECOMMENDED', notes: 'Check drainage' }
    const empty = await db.plantDefinition.create({ data: { collectionId, genus: 'Aloe' } })
    await reviewed(pref + 'add', { plantDefinitionId: empty.id, versionId: a, ...row })
    assert.equal((await call(pref + 'read', { plantDefinitionId: empty.id })).workflowVersionId, a)
    await setPlantSubstrate(db, {
      collectionId,
      plantInstanceId,
      mode: 'RECIPE',
      recipeVersionId: a,
      changedByUserId: user.id,
    })
    const current = () =>
      db.plantInstanceSubstrate.findFirstOrThrow({ where: { collectionId, plantInstanceId } })
    const assigned = await current()
    await reviewed(pref + 'add', { plantDefinitionId, versionId: a, ...row })
    const suggestion = { ...row, versionId: b, confidence: 0 }
    await draft(pref + 'accept', { plantDefinitionId, suggestions: [suggestion, suggestion] }, true)
    await draft(
      pref + 'accept',
      { plantDefinitionId, suggestions: [suggestion, { ...suggestion, versionId: 'unavailable' }] },
      true
    )
    assert.equal((await read()).items.length, 1)
    await reviewed(pref + 'accept', { plantDefinitionId, suggestions: [suggestion] })
    const tied = await read()
    assert.equal(tied.topRankTied, true)
    assert.equal(tied.workflowVersionId, null)
    const target = (result: typeof tied, id: string) => {
      const item = result.items.find((i: { versionId: string }) => i.versionId === id)
      return { plantDefinitionId, id: item.id, expectedUpdatedAt: item.updatedAt }
    }
    const edit = { ...target(tied, b), fields: { rank: 2, notes: null } }
    const stale = await draft(pref + 'edit', edit)
    await approve(stale.previewId)
    const { id: protocolId } = await db.protocol.create({
      data: {
        collectionId,
        name: randomUUID(),
        kind: 'BOTANICAL',
        draft: {},
        createdBy: user.id,
        modifiedBy: user.id,
      },
    })
    const { id: revisionId } = await db.protocolRevision.create({
      data: {
        collectionId,
        protocolId,
        number: 1,
        definition: {},
        digest: randomUUID(),
        publishedBy: user.id,
      },
    })
    const { id: campaignId } = await db.protocolCampaign.create({
      data: {
        collectionId,
        protocolId,
        revisionId,
        title: 'Test',
        selection: {},
        parameters: {},
        initiatedBy: user.id,
      },
    })
    const { id: enrollmentId } = await db.protocolEnrollment.create({
      data: {
        collectionId,
        protocolId,
        revisionId,
        campaignId,
        plantInstanceId,
        parameters: {},
        context: {},
        timezone: 'UTC',
      },
    })
    const visit = await db.protocolVisit.create({
      data: {
        collectionId,
        protocolId,
        revisionId,
        enrollmentId,
        ordinal: 1,
        stageKey: 'one',
        enteredAt: new Date(),
        context: { substrate: a },
      },
    })
    await commit(pref + 'edit', stale.previewId, true)
    await reviewed(pref + 'edit', edit)
    await draft(pref + 'edit', edit, true)
    const ranked = await read()
    assert.equal(ranked.workflowVersionId, a)
    const second = ranked.items[1]
    assert.equal(second.notes, null)
    assert.equal(second.confidence, 0)
    assert.equal(second.source, 'EXTERNAL_SUGGESTION')
    const removal = target(ranked, a)
    await draft(pref + 'remove', { ...removal, plantDefinitionId: empty.id }, true)
    await reviewed(pref + 'remove', removal)
    assert.equal((await read()).workflowVersionId, b)
    assert.deepEqual(await current(), assigned)
    assert.deepEqual(await db.protocolVisit.findUnique({ where: { id: visit.id } }), visit)
    const foreign = await db.collection.create({ data: { slug: randomUUID(), name: 'Elsewhere' } })
    const other = await db.plantDefinition.create({ data: { collectionId: foreign.id, genus: 'Cattleya' } })
    await call(pref + 'read', { plantDefinitionId: other.id }, true)
    const pending = await draft(pref + 'remove', target(await read(), b))
    await approve(pending.previewId)
    const reduced = { ...grants }
    delete reduced['products.read']
    delete reduced['protocols.progress.read']
    await db.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(reduced) },
    })
    await call(history, evidence, true)
    await commit(pref + 'remove', pending.previewId, true)
    assert.equal((await read()).items.length, 1)
  }
)
