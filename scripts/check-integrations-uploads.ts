import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { unlink } from 'node:fs/promises'
import sharp from 'sharp'
import { hashToken } from '../lib/auth'
import { openUpload } from '../lib/integrations/upload-request'
import { runFixture } from './check-integrations-care-fixture'

runFixture(async ({ user, coll, call, plant, def, prisma, auth, grants, request }) => {
  const collectionId = coll.id
  const owner = { ...user, twoFactorVerifiedAt: new Date() }
  const open = (id: string, actor = owner) => prisma.$transaction((db) => openUpload(db, actor, id))
  const permissions = (value: object) =>
    prisma.integrationAuthorization.update({
      where: { id: auth.id }, data: { grantsJson: JSON.stringify(value) },
    })
  const bloom = await prisma.bloomEvent.create({
    data: { collectionId, plantInstanceId: plant.id, bloomStartDate: new Date() },
  })
  const incumbent = await prisma.photo.create({
    data: {
      collectionId, entityType: 'PLANT_DEFINITION', entityId: def.id, isType: true,
      filename: 'incumbent.jpg', path: '/uploads/incumbent.jpg', moderationStatus: 'APPROVED',
    },
  })
  const cases = [
    {
      prefix: 'media.upload', entityType: 'PLANT_INSTANCE', entityId: plant.id, label: plant.plantId,
      source: 'plants.instances.read', input: { plantInstanceId: plant.id },
    },
    {
      prefix: 'media.upload.bloom', entityType: 'BLOOM_EVENT', entityId: bloom.id, label: bloom.id,
      source: 'botany.blooms.read', input: { plantInstanceId: plant.id, bloomEventId: bloom.id },
    },
    {
      prefix: 'media.upload.definition', entityType: 'PLANT_DEFINITION', entityId: def.id, label: def.id,
      source: 'plants.definitions.read', input: { plantDefinitionId: def.id },
    },
  ]
  const create = (c: typeof cases[number], denied = false) =>
    call(c.prefix + '.request', { ...c.input, idempotencyKey: randomUUID() }, denied)
  const other = await prisma.plantInstance.create({
    data: { collectionId, plantDefinitionId: def.id, plantId: randomUUID(), instanceType: 'MOTHER' },
  })
  await call('media.upload.bloom.request', {
    plantInstanceId: other.id, bloomEventId: bloom.id, idempotencyKey: randomUUID(),
  }, true)
  const global = await prisma.plantDefinition.create({ data: { genus: 'Hoya', isValidated: true } })
  await call('media.upload.definition.request', { plantDefinitionId: global.id, idempotencyKey: randomUUID() }, true)
  const browser = process.env.VIB_BROWSER === '1'
    ? await (await import('@playwright/test')).chromium.launch({ channel: 'chrome', headless: true })
    : null
  try {
    for (const c of cases) {
      const { prefix, entityType, entityId, source } = c
      const status = (requestId: string, denied = false) => call(prefix + '.status', { requestId }, denied)
      const withdraw = (requestId: string, denied = false) =>
        call(prefix + '.withdraw', { requestId, idempotencyKey: randomUUID() }, denied)
      const { requestId } = await create(c)
      assert.deepEqual(await status(requestId), { status: 'waiting', photoId: null })
      const { selection } = await open(requestId)
      assert.equal(selection.entityId, entityId)
      assert.equal(selection.entityType, entityType)
      await assert.rejects(open(requestId, { ...owner, id: randomUUID() }))
      await assert.rejects(prisma.$transaction((db) => openUpload(db, user, requestId)))
      assert.equal((await request('mutations/previews/' + requestId, { method: 'GET' })).status, 404)
      await call(prefix + '.request', {
        ...c.input, idempotencyKey: randomUUID(), url: 'https://example.invalid',
      }, true)
      await call(prefix + '.request', { ...c.input, idempotencyKey: randomUUID(), bytes: 'AAAA' }, true)
      const wrong = cases.find((x) => x.prefix !== prefix)!
      await call(wrong.prefix + '.status', { requestId }, true)
      await call(wrong.prefix + '.withdraw', { requestId, idempotencyKey: randomUUID() }, true)
      for (const key of [prefix + '.request', source]) {
        const reduced = { ...grants }
        delete reduced[key]
        await permissions(reduced)
        await create(c, true)
        await assert.rejects(open(requestId))
        await status(requestId, true)
        await withdraw(requestId, true)
      }
      const requestOnly = { ...grants }
      delete requestOnly[prefix + '.status']
      delete requestOnly[prefix + '.withdraw']
      await permissions(requestOnly)
      await open(requestId)
      await status(requestId, true)
      await withdraw(requestId, true)
      await permissions({ ...grants, [source]: [{ type: 'collection', ids: [randomUUID()] }] })
      await assert.rejects(open(requestId))
      await status(requestId, true)
      await permissions(grants)
      for (const change of [{ entityId: randomUUID() }, { entityType: wrong.entityType }, { collectionId: randomUUID() }]) {
        await assert.rejects(prisma.$transaction((db) =>
          openUpload(db, owner, requestId, { collectionId, entityType, entityId, photoId: randomUUID(), ...change })
        ))
      }
      await withdraw(requestId)
      await assert.rejects(open(requestId))
      assert.equal((await status(requestId)).status, 'withdrawn')
      const expired = await create(c)
      await prisma.integrationMutationPreview.update({
        where: { id: expired.requestId }, data: { expiresAt: new Date(0) },
      })
      await assert.rejects(open(expired.requestId))
      assert.equal((await status(expired.requestId)).status, 'expired')
      const link = await create(c)
      const id = link.requestId
      if (browser) {
        const secret = randomUUID()
        await prisma.session.create({
          data: {
            userId: user.id, tokenHash: hashToken(secret),
            expiresAt: new Date(Date.now() + 3600000), twoFactorVerifiedAt: new Date(),
          },
        })
        const context = await browser.newContext()
        const origin = 'http://localhost:3105'
        await context.addCookies([{ name: 'axildb_session', value: secret, url: origin }])
        const page = await context.newPage()
        await page.goto(origin + new URL(link.uploadUrl).pathname)
        assert((await page.locator('body').innerText()).includes(c.label))
        assert.equal(await page.locator('[name=entityType]').inputValue(), entityType)
        assert.equal(await page.locator('[name=entityId]').inputValue(), entityId)
        const upload = async (buffer: Buffer) => {
          await page.setInputFiles('[name=photo]', { name: 'synthetic.png', mimeType: 'image/png', buffer })
          const sent = page.waitForResponse((r) => r.url() === origin + '/api/photos')
          await page.getByRole('button', { name: 'Upload photo' }).click()
          return (await sent).status()
        }
        assert.equal(await upload(Buffer.from('invalid')), 303)
        await page.waitForURL(/processing_failed/)
        assert.equal((await status(id)).status, 'waiting')
        const buffer = await sharp({ create: { width: 48, height: 48, channels: 3, background: 'green' } })
          .png().toBuffer()
        assert.equal(await upload(buffer), 303)
        await page.waitForURL(entityType === 'PLANT_DEFINITION' ? /\/plants\/[^/]+\/edit/ : /\/instances\//)
        await context.close()
      } else {
        const submit = () => prisma.$transaction(async (db) => {
          const photoId = randomUUID()
          await openUpload(db, owner, id, { collectionId, entityType, entityId, photoId })
          await db.photo.create({
            data: {
              id: photoId, collectionId, entityType, entityId, uploadedByUserId: user.id,
              filename: 'fixture.jpg', path: '/uploads/fixture.jpg',
            },
          })
        })
        const results = await Promise.allSettled([submit(), submit()])
        assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
      }
      const photos = await prisma.photo.findMany({ where: { collectionId, entityType, entityId, uploadedByUserId: user.id } })
      assert.equal(photos.length, 1)
      const p = photos[0]
      try {
        assert.equal(p.isType, false)
        assert((await prisma.photo.findUniqueOrThrow({ where: { collectionId, id: incumbent.id } })).isType)
        await assert.rejects(open(id))
        await withdraw(id, true)
        assert.deepEqual(await status(id), { status: 'processing', photoId: null })
        await prisma.photo.update({ where: { id: p.id }, data: { moderationStatus: 'APPROVED' } })
        assert.deepEqual(await status(id), { status: 'approved', photoId: p.id })
        const note = await prisma.note.create({
          data: { collectionId, entityType: 'PHOTO_DOCUMENTATION', entityId: p.id, note: JSON.stringify({ archived: true }) },
        })
        assert.deepEqual(await status(id), { status: 'unavailable', photoId: null })
        await prisma.note.update({ where: { id: note.id }, data: { note: JSON.stringify({ archived: false }) } })
        assert.deepEqual(await status(id), { status: 'approved', photoId: p.id })
        await prisma.photo.update({ where: { id: p.id }, data: { entityType: wrong.entityType } })
        assert.deepEqual(await status(id), { status: 'unavailable', photoId: null })
        await prisma.photo.update({
          where: { id: p.id }, data: { entityType, moderationStatus: 'CENSORED', nsfwFlagged: true },
        })
        assert.deepEqual(await status(id), { status: 'unavailable', photoId: null })
      } finally {
        if (browser && /^[0-9a-f-]+-synthetic\.jpg$/.test(p.filename))
          await unlink('public/uploads/' + p.filename)
      }
    }
  } finally {
    await browser?.close()
  }
  const staleBloom = await create(cases[1])
  await prisma.bloomEvent.update({ where: { id: bloom.id }, data: { plantInstanceId: other.id } })
  await assert.rejects(open(staleBloom.requestId))
  const staleDef = await create(cases[2])
  await prisma.plantDefinition.update({ where: { id: def.id }, data: { species: 'pubicalyx' } })
  await assert.rejects(open(staleDef.requestId))
  for (let i = 0; i < 8; i++) await create(cases[i % 2 ? 2 : 0])
  await create(cases[0], true)
  const active = await prisma.integrationMutationPreview.findFirstOrThrow({
    where: { authorizationId: auth.id, operation: 'media.upload.definition.request', id: { not: staleDef.requestId },
      deniedAt: null, consumedAt: null, expiresAt: { gt: new Date() } },
  })
  await open(active.id)
  await prisma.userTwoFactor.update({ where: { userId: user.id }, data: { enabledAt: null } })
  await assert.rejects(open(active.id))
  await call('media.upload.definition.status', { requestId: active.id }, true)
  await prisma.userTwoFactor.update({ where: { userId: user.id }, data: { enabledAt: new Date() } })
  await open(active.id)
  await prisma.integrationAuthorization.update({ where: { id: auth.id }, data: { revokedAt: new Date() } })
  await assert.rejects(open(active.id))
})
