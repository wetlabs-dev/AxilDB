import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'
import { binary } from '../lib/integrations/media'
import { drainDocument } from '../lib/integrations/artifacts'
import { scheduleDocuments } from '../lib/integrations/document-scheduler'

runFixture(async ({ prisma: db, plant, call, collectionId, grants, auth }) => {
  const original = { kind: 'inventory', plantInstanceIds: [plant.id] }
  const { previewHash } = await call('documents.report.preview', original)
  const queue = 'documents.artifacts.queue'
  const read = (artifactId: string, denied = false) =>
    call('documents.artifacts.read', { artifactId }, denied)
  const download = (artifactId: string, denied = false) =>
    call('documents.artifacts.download', { artifactId }, denied)
  const enqueue = (more: object = {}, denied = false) =>
    call(queue, { ...original, previewHash, ...more, idempotencyKey: randomUUID() }, denied)
  const store = db.integrationMutationPreview
  const { id } = await enqueue()
  await assert.rejects(
    db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "IntegrationMutationPreview" WHERE id=${id} FOR UPDATE`
      await drainDocument()
      assert.equal((await read(id)).status, 'queued')
      throw Error('interrupted')
    }),
    /interrupted/
  )
  if (process.env.VIB_TIMER === '1') {
    scheduleDocuments()
    scheduleDocuments()
    for (let i = 0; i < 25; i++) {
      await new Promise((r) => setTimeout(r, 1000))
      if ((await store.findUniqueOrThrow({ where: { id } })).consumedAt) break
    }
  } else await drainDocument()
  const before = await read(id)
  assert.equal(before.status, 'completed')
  assert.equal(before.options.kind, 'inventory')
  const bytes = await download(id)
  assert.equal(bytes.sha256, before.sha256)
  const { id: second } = await enqueue({ ...before.options, predecessorId: id })
  await enqueue({ fields: ['accession'], predecessorId: id }, true)
  await enqueue({ predecessorId: randomUUID() }, true)
  const cancel = { artifactId: second, idempotencyKey: randomUUID() }
  await call('documents.artifacts.cancel', cancel)
  await drainDocument()
  assert.equal((await read(second)).status, 'cancelled')
  await download(second, true)
  await call(
    'documents.artifacts.cancel',
    { ...cancel, artifactId: id, idempotencyKey: randomUUID() },
    true
  )
  const { id: stale } = await enqueue({ predecessorId: id })
  await db.plantInstance.update({ where: { id: plant.id }, data: { plantId: randomUUID() } })
  await drainDocument()
  const failed = await read(stale)
  assert.equal(failed.predecessorId, id)
  assert.match(failed.failure, /fresh preview/)
  assert.equal((await download(id)).sha256, before.sha256)
  const latest = await call('documents.report.preview', failed.options)
  const { id: retry } = await enqueue({ predecessorId: stale, previewHash: latest.previewHash })
  await drainDocument()
  assert.equal((await read(retry)).predecessorId, stale)
  assert.notEqual((await download(retry)).sha256, before.sha256)
  const list = 'documents.artifacts.list'
  const page = await call(list, { limit: 2 })
  const older = await call(list, { cursor: page.nextCursor, limit: 2 })
  assert.equal(new Set([...page.items, ...older.items].map((row) => row.id)).size, 4)
  assert.equal(older.nextCursor, null)
  await call(list, { cursor: randomUUID() }, true)
  for (const key of [
    queue,
    'documents.report.generate',
    'plants.instances.read',
    'plants.definitions.read',
  ]) {
    await db.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify({ ...grants, [key]: undefined }) },
    })
    await download(id, true)
    assert.equal((await call(list, {})).items.length, 0)
    await enqueue({ predecessorId: id }, true)
  }
  await db.integrationAuthorization.update({
    where: { id: auth.id },
    data: { grantsJson: JSON.stringify(grants) },
  })
  // Synthetic delivery boundary. Never replace a real artifact.
  assert.throws(() => binary(Buffer.alloc(3000001), 'text/csv'), /reduce_selection/)
  const file = binary(Buffer.alloc(3000000, 65), 'text/csv')
  const data = {
    operation: queue,
    collectionId,
    userId: auth.userId,
    authorizationId: auth.id,
    stateHash: previewHash,
    parameters: { ...original, collectionId, previewHash },
    expiresAt: new Date(Date.now() + 60000),
    consumedAt: new Date(),
  }
  const test = await store.create({ data: { ...data, review: { status: 'completed', file } } })
  assert.equal((await download(test.id)).bytes, 3000000)
  await store.update({ where: { id: test.id }, data: { expiresAt: new Date(0) } })
  await download(test.id, true)
  assert.equal((await read(test.id)).status, 'expired')
  await store.createMany({
    data: Array.from({ length: 26 }, () => ({ ...data, review: { status: 'failed' } })),
  })
  await enqueue({}, true)
})
