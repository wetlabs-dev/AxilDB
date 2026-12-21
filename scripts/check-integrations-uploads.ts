import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { unlink } from 'node:fs/promises'
import sharp from 'sharp'
import { hashToken } from '../lib/auth'
import { openUpload } from '../lib/integrations/upload-request'
import { runFixture } from './check-integrations-care-fixture'

runFixture(async ({ user, coll, call, plant, prisma, auth, grants }) => {
  const create = () =>
    call('media.upload.request', { plantInstanceId: plant.id, idempotencyKey: randomUUID() })
  const status = (requestId: string, denied = false) =>
    call('media.upload.status', { requestId }, denied)
  const open = (id: string, owner = user) => prisma.$transaction((db) => openUpload(db, owner, id))
  const first = await create()
  const requestId = first.requestId
  assert.equal((await status(requestId)).status, 'waiting')
  assert.equal((await open(requestId)).plant.id, plant.id)
  await assert.rejects(open(requestId, { ...user, id: randomUUID() }))
  await call(
    'media.upload.request',
    { plantInstanceId: plant.id, idempotencyKey: randomUUID(), url: 'https://example.invalid' },
    true
  )
  const reduced = { ...grants }
  delete reduced['plants.instances.read']
  const permissions = (value: object) =>
    prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(value) },
    })
  await permissions(reduced)
  await assert.rejects(open(requestId))
  await status(requestId, true)
  await permissions(grants)
  await assert.rejects(
    prisma.$transaction((db) =>
      openUpload(db, user, requestId, {
        collectionId: coll.id,
        entityId: randomUUID(),
        photoId: randomUUID(),
      })
    )
  )
  await call('media.upload.withdraw', { requestId, idempotencyKey: randomUUID() })
  await assert.rejects(open(requestId))
  assert.equal((await status(requestId)).status, 'withdrawn')
  const expired = await create()
  await prisma.integrationMutationPreview.update({
    where: { id: expired.requestId },
    data: { expiresAt: new Date(0) },
  })
  await assert.rejects(open(expired.requestId))
  assert.equal((await status(expired.requestId)).status, 'expired')
  const link = await create()
  const id = link.requestId
  if (process.env.VIB_BROWSER === '1') {
    const { chromium } = await import('@playwright/test')
    const secret = randomUUID()
    await prisma.session.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(secret),
        expiresAt: new Date(Date.now() + 3600000),
        twoFactorVerifiedAt: new Date(),
      },
    })
    const browser = await chromium.launch({ channel: 'chrome', headless: true })
    try {
      const context = await browser.newContext()
      const origin = 'http://localhost:3105'
      await context.addCookies([{ name: 'axildb_session', value: secret, url: origin }])
      const page = await context.newPage()
      await page.goto(origin + new URL(link.uploadUrl).pathname)
      assert((await page.locator('body').innerText()).includes(plant.plantId))
      const upload = async (buffer: Buffer) => {
        await page.setInputFiles('[name=photo]', {
          name: 'synthetic.png',
          mimeType: 'image/png',
          buffer,
        })
        const sent = page.waitForResponse((r) => r.url() === origin + '/api/photos')
        await page.getByRole('button', { name: 'Upload photo' }).click()
        return (await sent).status()
      }
      assert.equal(await upload(Buffer.from('invalid')), 303)
      await page.waitForURL(/processing_failed/)
      assert.equal((await status(id)).status, 'waiting')
      assert.equal(
        await upload(
          await sharp({ create: { width: 48, height: 48, channels: 3, background: 'green' } })
            .png()
            .toBuffer()
        ),
        303
      )
    } finally {
      await browser.close()
    }
  } else {
    await prisma.$transaction(async (db) => {
      const photoId = randomUUID()
      await openUpload(db, user, id, { collectionId: coll.id, entityId: plant.id, photoId })
      await db.photo.create({
        data: {
          id: photoId,
          collectionId: coll.id,
          entityType: 'PLANT_INSTANCE',
          entityId: plant.id,
          uploadedByUserId: user.id,
          filename: 'fixture.jpg',
          path: '/uploads/fixture.jpg',
        },
      })
    })
  }
  const p = await prisma.photo.findFirstOrThrow({
    where: { entityId: plant.id, uploadedByUserId: user.id },
  })
  try {
    await assert.rejects(open(id))
    await call('media.upload.withdraw', { requestId: id, idempotencyKey: randomUUID() }, true)
    assert.deepEqual(await status(id), { status: 'processing', photoId: null })
    await prisma.photo.update({ where: { id: p.id }, data: { moderationStatus: 'APPROVED' } })
    assert.deepEqual(await status(id), { status: 'approved', photoId: p.id })
    await prisma.photo.update({
      where: { id: p.id },
      data: { moderationStatus: 'CENSORED', nsfwFlagged: true },
    })
    assert.deepEqual(await status(id), { status: 'unavailable', photoId: null })
  } finally {
    if (process.env.VIB_BROWSER === '1' && /^[0-9a-f-]+-synthetic\.jpg$/.test(p.filename))
      await unlink('public/uploads/' + p.filename)
  }
})
