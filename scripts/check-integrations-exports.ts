import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import jsQR from 'jsqr'
import { runFixture } from './check-integrations-care-fixture'
import { drainDocument } from '../lib/integrations/artifacts'
import { recordQrUrl } from '../lib/qr-labels'
import { preview } from '../lib/integrations/media-contracts'

// Inspect only RGB XObjects produced by PDFKit in this disposable fixture.
function decodedLinks(data: string) {
  const pdf = Buffer.from(data, 'base64')
  const links = []
  for (const m of pdf
    .toString('latin1')
    .matchAll(/\/Subtype \/Image\s[^>]+?\/ColorSpace \/DeviceRGB[^>]+?>>\s*stream\r?\n/g)) {
    const pixels = inflateSync(pdf.subarray(m.index! + m[0].length))
    assert.equal(pixels.length, 256 * 256 * 3)
    const rgba = new Uint8ClampedArray(256 * 256 * 4).fill(255)
    for (let i = 0; i < 256 * 256; i++) rgba.set(pixels.subarray(i * 3, i * 3 + 3), i * 4)
    links.push(jsQR(rgba, 256, 256)?.data)
  }
  return links
}

runFixture(async ({ call, prisma: db, grants, auth, coll, plant, def, collectionId, user }) => {
  const inspect = async (args: object) =>
    preview.parse(await call('documents.report.preview', args))
  const restrict = async (key?: string) =>
    db.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify({ ...grants, ...(key ? { [key]: undefined } : {}) }) },
    })
  const type = await db.locationType.create({
    data: { collectionId, name: 'Room', abbreviation: 'RM' },
  })
  const room = await db.location.create({
    data: { collectionId, locationTypeId: type.id, name: 'West', code: 'W' },
  })
  const shelf = await db.location.create({
    data: {
      collectionId,
      locationTypeId: type.id,
      name: 'Shelf',
      code: 'S',
      parentLocationId: room.id,
    },
  })
  const second = await db.plantInstance.create({
    data: {
      collectionId,
      plantDefinitionId: def.id,
      plantId: 'Z-900',
      instanceType: 'MOTHER',
      createdAt: new Date(0),
    },
  })
  const label = {
    kind: 'labels',
    format: 'sheet',
    sort: 'added-oldest',
    locationIds: [shelf.id],
    plantInstanceIds: [plant.id, second.id],
  }
  const mixed = await inspect(label)
  assert(mixed.lines.includes('sheet · portrait'))
  assert(mixed.lines.includes('West / Shelf'))
  assert.deepEqual(
    mixed.manifest?.map((x) => x.sourceId),
    [second.id, plant.id, shelf.id]
  )
  const { id: artifactId } = await call('documents.artifacts.queue', {
    ...label,
    previewHash: mixed.previewHash,
    idempotencyKey: randomUUID(),
  })
  await drainDocument()
  const pdf = await call('documents.artifacts.download', { artifactId })
  const expected = [
    recordQrUrl('plant', coll.slug, second.id),
    recordQrUrl('plant', coll.slug, plant.id),
    recordQrUrl('location', coll.slug, shelf.id),
  ]
  assert.deepEqual(decodedLinks(pdf.data).sort(), expected.sort())
  const locationOnly = { kind: 'labels', locationIds: [shelf.id] }
  await restrict('plants.instances.read')
  await inspect(locationOnly)
  await call('documents.report.preview', label, true)
  await restrict('locations.read')
  await call('documents.report.preview', label, true)
  await restrict()
  await db.location.update({ where: { id: room.id }, data: { name: 'East' } })
  await call('documents.report.generate', { ...label, previewHash: mixed.previewHash }, true)
  await call('documents.artifacts.download', { artifactId }, true)
  const east = await inspect(label)
  await db.location.update({ where: { id: shelf.id }, data: { parentLocationId: null } })
  assert.notEqual((await inspect(label)).previewHash, east.previewHash)
  const defs = { kind: 'plant-definitions', recordIds: [def.id] }
  await db.plantDefinition.update({
    where: { id: def.id },
    data: {
      description: ' =1+1 → “rose”',
      notes: 'private',
      acquisitionStatus: 'WISHLIST',
      idealPurchasePrice: 0,
    },
  })
  const wish = { kind: 'wishlist', recordIds: [def.id] }
  const acquisition = await db.plantAcquisitionRecord.create({
    data: {
      collectionId,
      plantDefinitionId: def.id,
      price: 0,
      notes: 'private',
      plantInstances: { create: { plantInstanceId: plant.id } },
    },
  })
  const purchase = { kind: 'acquisition-provenance', recordIds: [acquisition.id] }
  const recipe = await db.substrateRecipe.create({
    data: { collectionId, name: 'Old mix', slug: 'mix' },
  })
  const component = await db.substrateComponent.create({
    data: { collectionId, name: 'Möss', slug: 'moss' },
  })
  const v = await db.substrateRecipeVersion.create({
    data: {
      collectionId,
      substrateRecipeId: recipe.id,
      versionNumber: 7,
      status: 'SUPERSEDED',
      notes: 'private',
      components: {
        create: { collectionId, substrateComponentId: component.id, percentByVolume: 100 },
      },
    },
  })
  await db.plantSubstrateHistory.create({
    data: {
      collectionId,
      plantInstanceId: plant.id,
      newMode: 'RECIPE',
      newRecipeVersionId: v.id,
      notes: 'private',
    },
  })
  const recipeArgs = { kind: 'substrate-recipes', recordIds: [v.id] }
  const substrate = { kind: 'plant-substrates', plantInstanceIds: [plant.id] }
  const since = '2026-01-01T00:00:00.000Z',
    until = '2026-01-02T00:00:00.000Z'
  const application = await db.treatmentApplication.create({
    data: {
      collectionId,
      plantInstanceId: plant.id,
      treatmentNameSnapshot: 'Example',
      correctedAt: new Date(),
      appliedAt: new Date(since),
      notes: 'private',
    },
  })
  const treatment = { kind: 'treatments', recordIds: [application.id] }
  for (const [args, expected] of [
    [defs, 'temperatureMinimum'],
    [wish, 'priority'],
    [purchase, 'primarySourceId'],
    [recipeArgs, 'percent_by_volume'],
    [substrate, 'recipe_version'],
    [treatment, 'application_id'],
  ] as const) {
    const result = await inspect(args)
    assert(result.columns?.some((c) => c.startsWith(expected)))
    assert(!result.columns?.some((c) => /notes|price/i.test(c)))
    const file = await call('documents.report.generate', {
      ...args,
      previewHash: result.previewHash,
    })
    assert.equal(file.mimeType, 'text/csv')
    assert.equal(Buffer.from(file.data, 'base64').toString(), result.lines.join('\r\n'))
    assert(!result.lines.join('').includes('private'))
  }
  assert((await inspect(defs)).lines[1].includes("' =1+1 → “rose”"))
  assert((await inspect(substrate)).lines[2].includes('"Old mix","7","100% Möss"'))
  for (const [args, key] of [
    [purchase, 'price'],
    [wish, 'idealPrice'],
  ] as const) {
    const financial = await inspect({ ...args, includeFinancial: true })
    assert(financial.columns?.includes(key))
    assert.equal(financial.lines[1].split(',')[financial.columns!.indexOf(key)], '"0"')
  }
  await restrict('botany.purchases.read')
  await call('documents.report.preview', { ...purchase, includeFinancial: true }, true)
  await call('documents.report.preview', purchase, true)
  await inspect(wish)
  await call('documents.report.preview', { ...wish, includeFinancial: true }, true)
  await restrict()
  await db.collectionMembership.updateMany({
    where: { collectionId, userId: user.id },
    data: { role: 'GARDENER' },
  })
  await call('documents.report.preview', wish, true)
  await db.collectionMembership.updateMany({
    where: { collectionId, userId: user.id },
    data: { role: 'MANAGER' },
  })
  await db.plantCareEvent.createMany({
    data: [since, since, until].map((date, i) => ({
      collectionId,
      plantInstanceId: plant.id,
      performedAt: new Date(date),
      eventType: i === 2 ? 'EXCLUDED' : 'WATERED',
    })),
  })
  const dossier = {
    kind: 'dossier',
    plantInstanceIds: [plant.id],
    includeSourceIds: true,
    since,
    until,
    historyLimit: 1,
  }
  const history = await inspect(dossier)
  assert(history.manifest?.some((x) => x.kind === 'care' && x.truncated))
  assert(history.manifest?.some((x) => x.sourceId === application.id && x.correctedAt))
  assert(!history.lines.join('').includes('EXCLUDED'))
  assert(history.lines.some((x) => x.includes('No recorded relationships')))
  const queued = await call('documents.artifacts.queue', {
    ...dossier,
    previewHash: history.previewHash,
    idempotencyKey: randomUUID(),
  })
  await drainDocument()
  assert.equal(
    (await call('documents.artifacts.read', { artifactId: queued.id })).status,
    'completed'
  )
  const event = await db.propagationEvent.create({
    data: {
      collectionId,
      method: 'CUTTING',
      date: new Date(since),
      parents: { create: { parentPlantInstanceId: plant.id, parentRole: 'PARENT' } },
      children: { create: { childPlantInstanceId: second.id } },
    },
  })
  const graph = await inspect({ kind: 'lineage', plantInstanceIds: [plant.id] })
  assert(
    graph.manifest?.some(
      (x) => x.sourceId === event.id && x.fromId === plant.id && x.toId === second.id
    )
  )
  assert(graph.lines.some((line) => line.includes(plant.plantId) && line.includes(second.plantId)))
  const filename = randomUUID() + '.jpg'
  const archived = await db.photo.create({
    data: {
      collectionId,
      entityType: 'PLANT_INSTANCE',
      entityId: plant.id,
      filename,
      path: '/uploads/' + filename,
      source: 'Fixture',
      moderationStatus: 'APPROVED',
      createdAt: new Date(since),
    },
  })
  await db.note.create({
    data: {
      collectionId,
      entityType: 'PHOTO_DOCUMENTATION',
      entityId: archived.id,
      note: JSON.stringify({ archived: true }),
    },
  })
  assert.equal((await inspect({ ...dossier, includePhotos: true })).photoIds.length, 0)
  const before = await inspect(treatment)
  await db.treatmentApplication.update({
    where: { id: application.id },
    data: { treatmentNameSnapshot: 'Changed' },
  })
  await call('documents.report.generate', { ...treatment, previewHash: before.previewHash }, true)
  await db.treatmentApplication.update({
    where: { id: application.id },
    data: { voidedAt: new Date(), voidedByUserId: user.id, voidReason: 'Fixture correction' },
  })
  await call('documents.artifacts.download', { artifactId: queued.id }, true)
  await call('documents.report.preview', treatment, true)
  await call('documents.report.generate', { ...dossier, previewHash: history.previewHash }, true)
})
