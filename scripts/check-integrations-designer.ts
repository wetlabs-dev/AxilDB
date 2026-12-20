import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'

runFixture(
  async ({ prisma, plant, user, collectionId, grants, auth, call, draft, commit, reviewed, approve }) => {
    const create = 'workflows.drafts.create',
      save = 'workflows.drafts.save',
      list = 'workflows.drafts.list',
      read = 'workflows.drafts.read'
    const recipeOp = 'workflows.drafts.recipe',
      project = 'workflows.simulate'
    const start = '2026-08-02T08:00:00.000Z'
    const initial = {
      kind: 'BOTANICAL',
      name: 'Acclimation',
      category: '',
      description: '',
      outcome: '',
      parameters: [
        { key: 'exposures', label: 'Exposures', type: 'INTEGER', default: 0 },
        { key: 'vent', label: 'Vent', type: 'BOOLEAN', default: false },
      ],
      stages: [{ key: 'review', title: 'Evaluate' }],
    }
    await draft(create, { draft: { ...initial, stages: Array(51).fill(initial.stages[0]) } }, true)
    const action = {
      key: 'observe',
      title: 'Inspect',
      kind: 'OBSERVE',
      repeat: { interval: { amount: 1, unit: 'HOUR' }, count: 3, anchor: 'SCHEDULE', missed: 'REVIEW' },
    }
    const stage = {
      ...initial.stages[0],
      actions: [action],
      care: [{ dimension: 'WATERING', days: 3 }],
      evaluation: {
        question: 'Continue?',
        answers: [
          { label: 'Yes', to: 'complete' },
          { label: 'Uncertain', to: 'review' },
        ],
      },
    }
    await draft(
      create,
      { draft: { ...initial, stages: [{ ...stage, actions: Array(21).fill(action) }] } },
      true
    )
    await draft(create, { draft: { ...initial, script: 'noop' } }, true)
    const preview = await draft(create, { draft: initial })
    await commit(create, preview.previewId, true)
    await approve(preview.previewId)
    const { id, version } = await commit(create, preview.previewId)
    assert.equal(version, 1)
    const first = await call(read, { id })
    assert.equal(first.publishable, false)
    assert.equal(first.draft.parameters[0].default, 0)
    assert.equal(first.draft.parameters[1].default, false)
    const publish = (version: number, deny = false) =>
      call(
        'protocols.publish.preview',
        { idempotencyKey: randomUUID(), protocolPublish: { id, version } },
        deny
      )
    await publish(version, true)
    await call(project, { id, version, start }, true)
    const base = {
      ...initial,
      category: 'Observation',
      description: 'Acclimate',
      outcome: 'Ready',
      stages: [stage],
    }
    const incomplete = await reviewed(save, { id, version, draft: base })
    assert.equal(incomplete.version, 2)
    await publish(incomplete.version, true)
    await draft(save, { id, version, draft: base }, true)
    const type = await prisma.locationType.create({
      data: { collectionId, name: 'Room', abbreviation: 'RM' },
    })
    const location = await prisma.location.create({
      data: { collectionId, locationTypeId: type.id, name: 'Bench', code: 'B' },
    })
    const lookup = await call('workflows.references.read', { kind: 'LOCATION', search: 'Bench' })
    assert.equal(lookup.items[0].id, location.id)
    const definition = {
      ...base,
      parameters: [
        ...base.parameters,
        { key: 'bench', label: 'Destination', type: 'LOCATION', default: location.id },
      ],
      stages: [{ ...stage, anchor: 'ACTIONS', wait: { unit: 'HOUR', amount: 1 } }],
    }
    await draft(
      save,
      {
        id,
        version: 2,
        draft: { ...definition, parameters: [{ ...definition.parameters[2], default: 'unavailable' }] },
      },
      true
    )
    const change = await draft(save, { id, version: 2, draft: definition })
    await approve(change.previewId)
    await prisma.location.update({ where: { id: location.id }, data: { code: 'R' } })
    await commit(save, change.previewId, true)
    const ready = await reviewed(save, { id, version: 2, draft: definition })
    assert.equal(ready.version, 3)
    assert.equal((await call(read, { id })).publishable, true)
    const proposed = await call(project, {
      id,
      version: 3,
      start,
      accession: plant.plantId,
      draft: { ...definition, stages: [{ ...definition.stages[0], wait: { amount: 2, unit: 'HOUR' } }] },
    })
    assert.equal(proposed.subject, plant.plantId)
    assert.equal(proposed.earliestCompletion, '2026-08-02T12:00:00.000Z')
    await call(project, { id, version: 3, start, accession: 'unknown' }, true)
    const simulation = await call(project, { id, version: 3, start })
    assert.equal(simulation.projected, true)
    assert.equal(simulation.values[0].value, 0)
    assert.equal(simulation.values[1].value, false)
    assert.equal(simulation.stages[0].care[0].days, 3)
    assert.equal(simulation.earliestCompletion, '2026-08-02T11:00:00.000Z')
    assert.equal(simulation.stages[0].milestones[0].dates.length, 3)
    assert.equal(simulation.stages[0].branches[1].to, 'review')
    await call(
      project,
      {
        id,
        version: 3,
        start,
        values: [
          { key: 'vent', value: false },
          { key: 'vent', value: true },
        ],
      },
      true
    )
    const a = await publish(3),
      b = await publish(3)
    await approve(a.previewId)
    await approve(b.previewId)
    assert.equal((await commit('protocols.publish', a.previewId)).version, 4)
    await commit('protocols.publish', b.previewId, true)
    const after = await call(read, { id })
    assert.equal(after.published, 1)
    assert.equal(after.version, 4)
    await reviewed(save, { id, version: 4, draft: { ...definition, name: 'Revised acclimation' } })
    const revisions = await prisma.protocolRevision.findMany({ where: { collectionId, protocolId: id } })
    assert.equal(revisions.length, 1)
    assert.equal((revisions[0].definition as { name: string }).name, initial.name)
    const edit = async (operation: string, version: number) => {
      const p = await call('protocols.edit.preview', {
        idempotencyKey: randomUUID(),
        protocolEdit: { id, version, operation },
      })
      await approve(p.previewId)
      return commit('protocols.edit', p.previewId)
    }
    assert.equal((await edit('ARCHIVE', 5)).version, 6)
    assert.equal((await call(list, {})).items.length, 0)
    assert.equal((await call(list, { archived: true })).items[0].version, 6)
    assert.equal((await call(read, { id })).archived, true)
    await draft(save, { id, version: 6, draft: definition }, true)
    assert.equal((await edit('RESTORE', 6)).version, 7)
    assert.equal((await call(list, {})).items[0].version, 7)
    const product = await prisma.treatmentProduct.create({
      data: { collectionId, name: 'Fixture', lotNumber: 'sensitive lot' },
    })
    const recipe = await prisma.treatmentDefinition.create({
      data: {
        collectionId,
        name: 'Fixture',
        slug: 'mix',
        category: 'OTHER',
        instructions: 'Fixture',
        applicationMethod: 'OTHER',
        defaultRepeatCount: 1,
        defaultRepeatIntervalDays: 7,
        minimumIntervalDays: 7,
        maximumApplications: 3,
        products: { create: { collectionId, treatmentProductId: product.id, amount: 1, unit: 'ML' } },
      },
    })
    const recipeId = recipe.id
    const linked = await draft(recipeOp, { recipeId })
    assert(!JSON.stringify(linked).includes('sensitive lot'))
    await approve(linked.previewId)
    await prisma.treatmentProduct.update({ where: { id: product.id }, data: { name: 'Updated' } })
    await commit(recipeOp, linked.previewId, true)
    const created = await reviewed(recipeOp, { recipeId })
    const fromRecipe = await call(read, { id: created.id })
    assert.equal(fromRecipe.kind, 'TREATMENT')
    assert.equal(
      fromRecipe.draft.parameters.find((p: { key: string }) => p.key === 'recipe').default,
      recipeId
    )
    const set = (g: unknown) =>
      prisma.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(g) },
      })
    for (const grant of [
      'products.read',
      'recipes.read',
      'locations.read',
      'substrates.list',
      'care.profiles.read',
    ]) {
      const restricted = { ...grants }
      delete restricted[grant]
      await set(restricted)
      await call(read, { id }, true)
      await publish(7, true)
    }
    await set(grants)
    await prisma.collectionMembership.updateMany({
      where: { collectionId, userId: user.id },
      data: { role: 'GARDENER' },
    })
    await call(list, {}, true)
    await call(read, { id }, true)
    await draft(create, { draft: initial }, true)
  }
)
