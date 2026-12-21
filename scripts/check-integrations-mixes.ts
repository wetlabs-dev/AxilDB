import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'
import { setPlantSubstrate } from '../lib/substrates'
import { publishSubstrateDraft, replaceSubstrateDraft } from '../lib/substrate-lifecycle'

runFixture(async (f) => {
  const { collectionId, prisma, user, plant, auth, grants, call, reviewed, approve, draft, commit } = f
  const op = 'recipes.mix.'
  const component = async (id: string) => (await call(op + 'components', { id })).items[0]
  const detail = (versionId: string) => call(op + 'read', { versionId })
  const target = ({ id, updatedAt }: { id: string; updatedAt: string }) => ({
    id,
    expectedUpdatedAt: updatedAt,
  })
  const current = async (versionId: string) => ({
    versionId,
    expectedRevision: (await detail(versionId)).revision,
  })
  const foreign = await prisma.collection.create({ data: { name: 'Other collection', slug: randomUUID() } })
  const outsider = await prisma.substrateComponent.create({
    data: { collectionId: foreign.id, name: 'Other', slug: 'other' },
  })
  const { id: a } = await reviewed(op + 'component.create', {
    fields: { name: 'Coir', category: 'COIR', renewable: false, notes: 'Rinse' },
  })
  const { id: b } = await reviewed(op + 'component.create', {
    fields: { name: 'Grit', category: 'AGGREGATE' },
  })
  const original = target(await component(a))
  await reviewed(op + 'component.edit', { ...original, fields: { waterRetention: 'HIGH' } })
  assert.equal((await component(a)).renewable, false)
  assert.equal((await component(a)).notes, 'Rinse')
  await draft(op + 'component.edit', { ...original, fields: { notes: null } }, true)
  await reviewed(op + 'component.edit', { ...target(await component(a)), fields: { notes: null } })
  assert.equal((await component(a)).notes, null)
  assert.equal(await component(outsider.id), undefined)
  const row = (substrateComponentId: string, percentByVolume: number) => ({
    substrateComponentId,
    percentByVolume,
  })
  const fields = { name: 'Potting mix', intendedUse: 'Pots', description: 'Original' }
  for (const components of [
    [row(a, 90)],
    [row(a, 50), row(a, 50)],
    [row(outsider.id, 100)],
    [row(a, 50.0001), row(b, 49.9999)],
  ])
    await draft(op + 'create', { fields, components }, true)
  const components = [
    { ...row(a, 60), notes: 'Washed' },
    { ...row(b, 40), notes: 'Top layer' },
  ]
  const { id: familyId } = await reviewed(op + 'create', { fields, components, notes: 'Version notes' })
  const first = (await call(op + 'list', { familyId })).items[0]
  assert.equal(first.status, 'DRAFT')
  assert.equal(first.family.activeVersionId, null)
  const v1 = first.id
  await reviewed(op + 'edit', { ...target(first.family), fields: { description: null } })
  assert.equal((await detail(v1)).family.intendedUse, 'Pots')
  assert.equal((await detail(v1)).family.description, null)
  const activate = op + 'activate'
  const publication = await draft(activate, await current(v1))
  await commit(activate, publication.previewId, true)
  await approve(publication.previewId)
  await reviewed(op + 'draft', { ...(await current(v1)), changeSummary: 'New draft' })
  await commit(activate, publication.previewId, true)
  assert.equal((await detail(v1)).status, 'DRAFT')
  await reviewed(activate, await current(v1))
  assert.equal(await prisma.plantInstanceSubstrate.count({ where: { collectionId } }), 0)
  await draft(op + 'draft', { ...(await current(v1)), notes: 'Overwrite' }, true)
  await setPlantSubstrate(prisma, {
    collectionId,
    plantInstanceId: plant.id,
    mode: 'RECIPE',
    recipeVersionId: v1,
    changedByUserId: user.id,
  })
  const { id: v2 } = await reviewed(op + 'revise', await current(v1))
  assert.deepEqual((await detail(v2)).components, (await detail(v1)).components)
  await reviewed(op + 'draft', {
    ...(await current(v2)),
    components: [{ ...row(b, 70), notes: null }, row(a, 30)],
  })
  const second = await detail(v2)
  assert.equal(second.notes, 'Version notes')
  assert.deepEqual(
    second.components.map((c: { notes: string | null }) => c.notes),
    [null, 'Washed']
  )
  const unavailable = await draft(activate, await current(v2))
  await approve(unavailable.previewId)
  await reviewed(op + 'component.status', { ...target(await component(a)), active: false })
  await commit(activate, unavailable.previewId, true)
  await draft(activate, await current(v2), true)
  await draft(op + 'create', { fields: { name: 'Unavailable' }, components }, true)
  await reviewed(op + 'component.status', { ...target(await component(a)), active: true })
  const ready = await current(v2)
  await assert.rejects(
    prisma.$transaction(async (tx) => {
      await publishSubstrateDraft(tx, collectionId, { id: user.id }, v2, ready.expectedRevision)
      throw Error('roll back')
    }),
    /roll back/
  )
  assert.equal((await detail(v2)).family.activeVersionId, v1)
  const staged = await draft(activate, ready)
  await approve(staged.previewId)
  const limited = { ...grants }
  delete limited[op + 'components']
  await prisma.integrationAuthorization.update({
    where: { id: auth.id },
    data: { grantsJson: JSON.stringify(limited) },
  })
  await commit(activate, staged.previewId, true)
  await call(op + 'read', { versionId: v1 }, true)
  await prisma.integrationAuthorization.update({
    where: { id: auth.id },
    data: { grantsJson: JSON.stringify(grants) },
  })
  await commit(activate, staged.previewId)
  await assert.rejects(
    prisma.$transaction((tx) =>
      replaceSubstrateDraft(
        tx,
        collectionId,
        v2,
        ready.expectedRevision,
        {
          notes: null,
          changeSummary: null,
          components: [{ ...row(b, 100), notes: null, sortOrder: 0 }],
        },
        true
      )
    ),
    /draft/
  )
  assert.equal((await detail(v2)).family.activeVersionId, v2)
  assert.equal((await detail(v1)).status, 'SUPERSEDED')
  assert.equal((await detail(v1)).components[0].percentByVolume, 60)
  await prisma.collectionMembership.updateMany({
    where: { collectionId, userId: user.id },
    data: { role: 'GARDENER' },
  })
  await draft(op + 'archive', target((await detail(v2)).family), true)
  await draft(op + 'component.status', { ...target(await component(b)), active: false }, true)
  await prisma.collectionMembership.updateMany({
    where: { collectionId, userId: user.id },
    data: { role: 'MANAGER' },
  })
  await reviewed(op + 'archive', target((await detail(v2)).family))
  await draft(op + 'revise', await current(v2), true)
  await reviewed(op + 'restore', target((await detail(v2)).family))
  assert.equal((await detail(v2)).family.archivedAt, null)
  const assigned = await prisma.plantInstanceSubstrate.findUniqueOrThrow({
    where: { plantInstanceId: plant.id },
  })
  assert.equal(assigned.substrateRecipeVersionId, v1)
  assert.equal(await prisma.plantSubstrateHistory.count({ where: { collectionId } }), 1)
  assert.equal(await prisma.plantCareEvent.count({ where: { plantInstanceId: plant.id } }), 0)
  const { id: v3 } = await reviewed(op + 'revise', await current(v2))
  const { expectedRevision } = await current(v3)
  const results = await Promise.allSettled(
    ['First', 'Second'].map((notes) =>
      prisma.$transaction(
        (tx) =>
          replaceSubstrateDraft(
            tx,
            collectionId,
            v3,
            expectedRevision,
            {
              notes,
              changeSummary: null,
              components: [{ ...row(a, 100), notes: null, sortOrder: 0 }],
            },
            true
          ),
        { isolationLevel: 'Serializable' }
      )
    )
  )
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  const third = await detail(v3)
  assert.equal(third.components.length, 1)
  assert(['First', 'Second'].includes(third.notes))
  const malformed = await prisma.substrateRecipeComponent.create({
    data: {
      collectionId,
      substrateRecipeVersionId: v3,
      substrateComponentId: outsider.id,
      percentByVolume: 5,
      sortOrder: 1,
    },
  })
  await call(op + 'read', { versionId: v3 }, true)
  await call(op + 'list', { familyId }, true)
  await draft(op + 'archive', target(third.family), true)
  await prisma.substrateRecipeComponent.delete({ where: { id: malformed.id } })
  await prisma.collectionMembership.updateMany({
    where: { collectionId, userId: user.id },
    data: { role: 'LOGGER' },
  })
  await call(op + 'read', { versionId: v1 }, true)
  const audit = await prisma.auditLog.findMany({
    where: { collectionId, entityId: v2, entityType: 'SUBSTRATE_RECIPE_VERSION', summary: activate },
  })
  assert.equal(audit.length, 1)
  assert.equal(audit[0].userId, user.id)
  assert.equal(JSON.parse(audit[0].metadata!).before.prior.status, 'DRAFT')
  assert.equal(JSON.parse(audit[0].metadata!).after.version.status, 'ACTIVE')
})
