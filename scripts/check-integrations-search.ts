import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'
import type { Hit } from '../lib/integrations/collection-search-contracts'

runFixture(async ({ collectionId, auth, grants, user, plant, def, prisma: db, call }) => {
  const search = 'collection.search'
  const explain = 'account.permissions.explain'
  const q = 'Hoya'
  const kinds = [
    'DEFINITION',
    'ACCESSION',
    'SUBSTRATE_RECIPE',
    'SUBSTRATE_COMPONENT',
    'TREATMENT',
    'TREATMENT_PRODUCT',
    'FERTILIZER_PRODUCT',
    'FERTILIZER_RECIPE',
  ]
  const change = (scopes: object) =>
    db.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(scopes) },
    })
  const lookup = (params: object, denied = false) => call(search, { q, kinds, ...params }, denied)
  const ids = (items: Hit[]) => items.map((v) => v.id)
  const hidden = 'PrivateText'
  const other = await db.collection.create({
    data: { name: 'Second search fixture', slug: randomUUID(), visibility: 'PRIVATE' },
  })
  await db.plantDefinition.update({
    where: { id: def.id },
    data: {
      cultivarName: "King's Best",
      notes: hidden,
      aliases: {
        create: [
          { collectionId, name: 'Wax flower' },
          { collectionId: other.id, name: hidden },
        ],
      },
    },
  })
  const common = { collectionId, name: 'Hoya mix' }
  const family = await db.substrateRecipe.create({
    data: { ...common, slug: 'mix', versions: { create: { collectionId, versionNumber: 1 } } },
  })
  const component = await db.substrateComponent.create({ data: { ...common, slug: 'component' } })
  const product = await db.treatmentProduct.create({ data: { ...common, activeIngredient: 'Example agent' } })
  const treatment = await db.treatmentDefinition.create({
    data: {
      ...common,
      category: 'OTHER',
      slug: 'treatment',
      products: { create: { collectionId, treatmentProductId: product.id } },
    },
  })
  const fertilizer = await db.fertilizerProduct.create({ data: common })
  const recipe = await db.fertilizerRecipe.create({ data: common })
  const foreign = await db.treatmentProduct.create({ data: { collectionId: other.id, name: hidden } })
  await db.treatmentDefinition.create({
    data: {
      ...common,
      category: 'OTHER',
      slug: 'foreign',
      products: { create: { collectionId, treatmentProductId: foreign.id } },
    },
  })
  const archived = await db.plantInstance.create({
    data: {
      collectionId,
      plantDefinitionId: def.id,
      plantId: 'A_%',
      instanceType: 'SEED',
      status: 'ARCHIVED',
    },
  })
  const expected = [
    def.id,
    ...[plant.id, archived.id].sort(),
    family.id,
    component.id,
    treatment.id,
    product.id,
    fertilizer.id,
    recipe.id,
  ]
  const all = await lookup({})
  assert.equal(all.limit, 25)
  assert.equal(all.nextCursor, null)
  assert.equal(all.hasMore, false)
  assert.deepEqual(ids(all.items), expected)
  assert.equal(all.items[0].label, 'Hoya carnosa ‘King’s Best’')
  assert.deepEqual((await lookup({ q: hidden })).items, [])
  assert.deepEqual(ids((await lookup({ q: 'Wax flower' })).items), expected.slice(0, 3))
  assert.deepEqual(ids((await lookup({ q: 'Hoya carnosa ‘King’s Best’' })).items), expected.slice(0, 3))
  assert.deepEqual(ids((await lookup({ q: 'Example agent' })).items), [treatment.id, product.id])
  assert.deepEqual(ids((await lookup({ q: '_%' })).items), [archived.id])
  assert.deepEqual(
    ids(
      (await lookup({ kinds: ['ACCESSION', 'DEFINITION'], status: 'ARCHIVED', instanceType: 'SEED' })).items
    ),
    [archived.id, def.id]
  )

  for (const invalid of [
    { kinds: [] },
    { kinds: ['ACCESSION', 'ACCESSION'] },
    { kinds: ['private'] },
    { kinds: ['DEFINITION'], status: 'ACTIVE' },
    { q: ' ' },
    { q: 'a'.repeat(201) },
    { limit: 0 },
    { limit: 51 },
    { offset: 1 },
    { collectionId: other.id },
  ])
    await lookup(invalid, true)

  const first = await lookup({ limit: 2 })
  assert(first.hasMore && first.nextCursor)
  const pages: Hit[] = [...first.items]
  let cursor = first.nextCursor
  // A new match before this boundary must never duplicate a row or shift the next page.
  await db.plantInstance.create({
    data: {
      id: 'a' + randomUUID(),
      collectionId,
      plantDefinitionId: def.id,
      plantId: 'Earlier',
      instanceType: 'SEED',
    },
  })
  while (cursor) {
    const next = await lookup({ cursor, limit: 2 })
    assert(next.items.length <= 2 && next.items.length > 0)
    pages.push(...next.items)
    assert(pages.length <= expected.length)
    assert.equal(next.hasMore, !!next.nextCursor)
    cursor = next.nextCursor
  }
  assert.deepEqual(ids(pages), expected)
  const resume = { limit: 2, cursor: first.nextCursor }
  const tampered = JSON.parse(Buffer.from(first.nextCursor, 'base64url').toString('utf8'))
  tampered[1] = randomUUID()
  assert.equal(
    (await lookup({ ...resume, cursor: Buffer.from(JSON.stringify(tampered)).toString('base64url') }, true))
      .title,
    'cursor_changed'
  )
  for (const change of [
    { q: 'carnosa' },
    { limit: 1 },
    { kinds: kinds.slice().reverse() },
    { instanceType: 'MOTHER' },
    { cursor: first.nextCursor + '=' },
    { cursor: 'garbage' },
  ])
    await lookup({ ...resume, ...change }, true)

  const plan = await call(explain, { operation: 'collection_search', searchKinds: kinds })
  assert.deepEqual(plan.missing, [])
  assert.match(plan.guide.paging, /nextCursor/)
  assert.match(plan.guide.order, /kind order/)
  await call(explain, { operation: search }, true)
  await call(explain, { operation: 'collections.read', searchKinds: kinds }, true)
  const sources = [
    'collections.read',
    'plants.instances.search',
    'plants.definitions.search',
    'plants.taxonomy.read',
    'plants.definitions.read',
    'substrates.list',
    'recipes.mix.list',
    'recipes.mix.components',
    'products.search',
    'recipes.search',
    'products.read',
  ]
  for (const source of sources) {
    assert(plan.requirements.some((item: { permission: string }) => item.permission === source))
    const reduced = { ...grants }
    delete reduced[source]
    await change(reduced)
    assert.equal((await lookup(resume, true)).status, 403)
    await change({ ...grants, [source]: [{ type: 'collection', ids: [other.id] }] })
    assert.equal((await lookup(resume, true)).status, 404)
  }
  await change({ ...grants, [search]: [{ type: 'collection', ids: [other.id] }] })
  assert.equal((await lookup({}, true)).status, 404)
  const withoutSearch = { ...grants }
  delete withoutSearch[search]
  await change(withoutSearch)
  assert.equal((await lookup({}, true)).status, 403)
  const narrow = {
    [search]: grants[search],
    [explain]: grants[explain],
    'collections.read': grants['collections.read'],
    'plants.instances.search': [{ type: 'resource', ids: [plant.id] }],
  }
  await change(narrow)
  const codes = { kinds: ['ACCESSION'], q: plant.plantId }
  assert.deepEqual(ids((await lookup(codes)).items), [plant.id])
  assert.deepEqual((await lookup({ ...codes, q: archived.plantId })).items, [])
  assert.deepEqual((await lookup({ ...codes, q: 'Wax flower' })).items, [])
  await lookup({ ...codes, kinds: ['ACCESSION', 'DEFINITION'] }, true)
  const checks = await call(explain, { operation: search, searchKinds: ['ACCESSION', 'DEFINITION'] })
  assert(checks.missing.includes('plants.taxonomy.read'))
  assert(!checks.missing.includes('plants.instances.search'))
  assert(!JSON.stringify(checks).includes(plant.id))
  await change({ ...grants, 'plants.instances.search': narrow['plants.instances.search'] })
  assert.equal((await lookup(resume, true)).title, 'cursor_changed')
  const type = await db.locationType.create({ data: { collectionId, name: 'Room', abbreviation: 'RM' } })
  const bench = await db.location.create({
    data: { collectionId, name: 'Bench', code: 'B', locationTypeId: type.id },
  })
  await change({ ...narrow, 'plants.instances.search': [{ type: 'location', ids: [bench.id] }] })
  await db.plantInstance.update({ where: { id: plant.id }, data: { currentLocationId: bench.id } })
  assert.deepEqual(ids((await lookup(codes)).items), [plant.id])
  await db.plantInstance.update({ where: { id: plant.id }, data: { currentLocationId: null } })
  assert.deepEqual((await lookup(codes)).items, [])
  await change(grants)
  await db.collectionMembership.updateMany({
    where: { collectionId, userId: user.id },
    data: { role: 'LOGGER' },
  })
  await lookup(resume, true)
})
