import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { hashToken } from '../lib/auth'
import { runFixture } from './check-integrations-care-fixture'
import { chromium } from '@playwright/test'
import { unlink } from 'node:fs/promises'
import sharp from 'sharp'
runFixture(async ({ user, collectionId, coll, def, prisma: db, call, reviewed }) => {
  const type = await db.locationType.create({ data: { collectionId, name: 'Room', abbreviation: 'RM' } })
  const room = await db.location.create({
    data: { collectionId, name: 'Living room', code: 'LIVING', locationTypeId: type.id },
  })
  const a = await db.plantDefinition.update({
    where: { id: def.id },
    data: {
      genus: 'Peperomia',
      species: 'quadrangularis',
      acquisitionStatus: 'WISHLIST',
      acquisitionPriority: 5,
      idealPurchasePrice: '10',
      maximumPurchasePrice: '15',
      desiredLocationId: room.id,
      acquisitionInterestNotes: 'bookcase',
      desiredSpecimenSize: '4 inch',
      acquisitionResearchSummary: 'Peperomia summary',
    },
  })
  const b = await db.plantDefinition.create({
    data: { collectionId, genus: 'Sarcopyramis', species: 'sp.', acquisitionStatus: 'WISHLIST' },
  })
  const id = b.id
  const fields = {
    acquisitionStatus: 'ACTIVELY_SEEKING',
    acquisitionPriority: 5,
    idealPurchasePrice: '25',
    maximumPurchasePrice: '35',
    desiredSpecimenSize: 'Established rooted',
    acquisitionInterestNotes: 'Blue foliage',
  }
  await reviewed('collection.wishlist.edit', { id, expectedUpdatedAt: b.updatedAt.toISOString(), fields })
  const show = async (label: string) => {
    const x = await call('collection.wishlist.read', { id })
    const y = await db.plantDefinition.findUniqueOrThrow({ where: { id } })
    console.log(
      label,
      JSON.stringify([
        x.acquisitionStatus,
        x.idealPurchasePrice,
        x.maximumPurchasePrice,
        x.desiredSpecimenSize,
        x.acquisitionInterestNotes,
        x.desiredLocationId ? 'Living room' : null,
        y.acquisitionResearchSummary,
      ])
    )
    return x
  }
  const saved = await show('After reviewed integration commit')
  for (const [k, v] of Object.entries(fields)) assert.equal(saved[k], v)
  const secret = randomUUID()
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(secret),
      expiresAt: new Date(Date.now() + 3600000),
      twoFactorVerifiedAt: new Date(),
    },
  })
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true })
  const origin = 'http://localhost:3105',
    base = origin + '/c/' + coll.slug
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 970 } })
    await ctx.addCookies([{ name: 'axildb_session', value: secret, url: origin }])
    const p = await ctx.newPage()
    p.setDefaultTimeout(30000)
    p.on('dialog', async (dialog) => {
      console.log('Confirmed', dialog.type())
      await dialog.accept()
    })
    const url = base + '/acquisitions?definition='
    await p.goto(url + a.id)
    await p.waitForLoadState('networkidle')

    const form = p.locator('#intent form')
    const field = (key: string) => form.locator('[name=' + key + ']')
    const openIntent = async () => {
      if (!(await form.isVisible())) await p.locator('#intent > summary').click()
    }
    const submit = async () => {
      const posted = p.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().includes('/acquisitions')
      )
      await form.getByText('Save intent').click()
      assert.ok((await posted).status() < 400)
      await p.waitForLoadState('networkidle')
    }
    await openIntent()
    for (const [key, value] of Object.entries({
      desiredSpecimenSize: '4 inch',
      idealPurchasePrice: '10',
      maximumPurchasePrice: '15',
    })) {
      await field(key).fill('')
      await field(key).fill(value)
    }
    await p
      .locator('#targets a[href*="' + id + '"]')
      .first()
      .click()
    await p.waitForURL('**/*definition=' + id + '*')
    await openIntent()
    assert.equal(await field('plantDefinitionId').inputValue(), id)
    for (const [k, v] of Object.entries({ ...fields, desiredLocationId: '', acquisitionResearchSummary: '' }))
      assert.equal(await field(k).inputValue(), String(v), k)
    await field('acquisitionResearchSummary').fill('Unique to the second plant')
    await submit()
    await p.waitForURL('**/*saved=intent*')
    await p.goto(url + id)
    await openIntent()
    assert.equal(await field('acquisitionResearchSummary').inputValue(), 'Unique to the second plant')
    await field('acquisitionResearchSummary').fill('')
    await field('maximumPurchasePrice').fill('')
    await field('idealPurchasePrice').fill('0')
    await submit()
    await p.waitForURL('**/*saved=intent*')
    const empty = await show('After clearing')
    assert.equal(empty.idealPurchasePrice, '0')
    assert.equal(empty.maximumPurchasePrice, null)
    assert.equal(empty.acquisitionResearchSummary, null)
    const change = await db.auditLog.findFirstOrThrow({
      where: { entityId: id, collectionId, entityType: 'PLANT_DEFINITION' },
      orderBy: { createdAt: 'desc' },
    })
    const changes = JSON.parse(change.metadata!).changes
    assert.deepEqual(changes.maximumPurchasePrice, { before: '35', after: null })
    assert.deepEqual(changes.acquisitionResearchSummary, {
      before: 'Unique to the second plant',
      after: null,
    })
    await p.goto(url + id)
    await openIntent()
    await field('maximumPurchasePrice').fill('11')
    await reviewed('collection.wishlist.edit', { id, expectedUpdatedAt: empty.updatedAt, fields })
    await submit()
    await p.waitForURL('**/*error=stale*')
    assert.equal((await show('After stale submission')).maximumPurchasePrice, '35')
    await p.goto(base + '/plants/' + id + '/edit')
    const photo = p.locator('form[action="/api/photos"]').filter({ hasText: 'Upload type image' })
    await photo.locator('[name=photo]').setInputFiles({
      name: 'wish-synthetic.png',
      mimeType: 'image/png',
      buffer: await sharp({ create: { width: 36, height: 36, channels: 3, background: 'green' } })
        .png()
        .toBuffer(),
    })
    const before = await show('Before upload')
    const sent = p.waitForResponse((r) => r.url() === origin + '/api/photos')
    await photo.getByText('Upload type image').click()
    console.log('Upload', (await sent).status())
    const after = await show('After upload')
    assert.deepEqual(after, before)

    const endpoint = origin + '/api/exports/wishlist?collection=' + coll.slug
    const anonymous = await browser.newContext()
    const denied = await anonymous.request.get(endpoint + '&format=pdf')
    assert([401, 403, 404].includes(denied.status()))
    await anonymous.close()
    const selectedCsv = await ctx.request.get(endpoint + '&scope=selected&definition=' + id)
    assert.equal(selectedCsv.status(), 200)
    assert.match(await selectedCsv.text(), /Sarcopyramis/)
    assert.doesNotMatch(await selectedCsv.text(), /Peperomia/)
    const selectedPdf = await ctx.request.get(endpoint + '&format=pdf&q=Sarcopyramis')
    assert.equal(selectedPdf.status(), 200)
    assert.equal((await selectedPdf.body()).toString('ascii', 0, 4), '%PDF')
    assert.equal((await ctx.request.get(endpoint + '&scope=selected&definition=invalid')).status(), 409)
    const evidence = process.env.WISHLIST_EVIDENCE
    async function render(name: string, url: string) {
      await p.goto(url)
      await p.waitForLoadState('networkidle')
      await p.evaluate(() => window.scrollTo(0, 0))
      await p.waitForFunction(() => window.scrollY === 0)
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      console.log(name, 'horizontal overflow', overflow)
      if (evidence) await p.screenshot({ path: evidence + '/' + name + '.png' })
      assert(overflow <= 1)
    }
    await db.plantDefinition.createMany({
      data: Array.from({ length: 148 }, (_, i) => ({
        collectionId,
        genus: ['Hoya', 'Alocasia', 'Begonia', 'Calathea'][i % 4],
        species: 'sp.',
        cultivarName: 'Example ' + (i + 1),
        acquisitionPriority: 1 + (i % 4),
        acquisitionStatus: 'WISHLIST' as const,
        maximumPurchasePrice: i % 2 ? '20' : null,
      })),
    })
    await db.plantAcquisitionRecord.createMany({
      data: Array.from({ length: 120 }, (_, i) => ({
        collectionId,
        plantDefinitionId: a.id,
        quantity: 1 + (i % 3),
        vendor: 'Nursery ' + i,
        price: i % 2 ? '0' : null,
      })),
    })
    await db.acquisitionResearchEntry.createMany({
      data: Array.from({ length: 60 }, (_, i) => ({
        collectionId,
        plantDefinitionId: id,
        body: 'Test reference ' + i,
        title: 'Growth habit ' + i,
        occurredAt: new Date(),
      })),
    })
    const wishlist = base + '/wishlist'
    const card = p.locator('#wish-' + id)
    for (const [width, height, theme] of [
      [1440, 970, 'light'],
      [1024, 900, 'dark'],
      [768, 1024, 'light'],
      [360, 800, 'dark'],
      [390, 844, 'dark'],
    ] as const) {
      await p.setViewportSize({ width, height })
      await p.evaluate((value) => localStorage.setItem('axildb-theme', value), theme)
      if (width === 1440) {
        await p.goto(url + a.id)
        const assessment = p.locator('details > summary').filter({ hasText: 'Living room' }).first()
        await assessment.click()
        await assessment.evaluate((el) => el.scrollIntoView({ block: 'center' }))
        if (evidence) await p.screenshot({ path: evidence + '/assessment.png' })
      }
      await render('pipeline-' + width, url + id)
      assert.equal(await p.locator('#history').isVisible(), false)
      await render('catalog-' + width, wishlist)
      await card.getByText('Acquisition details').click()
      await p.locator('#target').waitFor()
      assert.equal(await field('plantDefinitionId').inputValue(), id)
      await p.getByText('View wishlist entry').click()
      await card.waitFor()
      await card.getByText('I got one!').click()
      await p.locator('#acquire form').waitFor()
      assert.equal(await p.locator('#acquire [name=plantDefinitionId]').inputValue(), id)
      await p.locator('#acquire').getByText('Cancel', { exact: true }).click()
      assert.equal(
        await db.plantAcquisitionRecord.count({ where: { collectionId, plantDefinitionId: id } }),
        0
      )
    }
    await p.goto(wishlist)
    await p.locator('input[name=q]').fill('Sarcopyramis')
    await p.getByRole('button', { name: 'Apply', exact: true }).click()
    await p.waitForURL('**/*q=Sarcopyramis*')
    await card.waitFor()
    assert.equal(await p.locator('#wish-' + a.id).count(), 0)
    await p.goto(wishlist)
    await p.getByRole('button', { name: 'Quick Add', exact: true }).click()
    const dialog = p.getByRole('dialog')
    await dialog.getByPlaceholder('Scientific, common or trade name').fill('Blue forest miniature')
    await dialog.getByPlaceholder('35.00').fill('28')
    if (evidence) await p.screenshot({ path: evidence + '/quick-add.png' })
    await dialog.getByText('Add manually').click()
    await dialog.getByRole('checkbox').check()
    if (evidence) await p.screenshot({ path: evidence + '/review.png' })
    await dialog.getByText('Confirm wishlist entry').click()
    await p.waitForURL('**/wishlist#wish-*')
    const added = await db.plantDefinition.findFirstOrThrow({
      where: { collectionId, provisionalTaxon: 'Blue forest miniature' },
    })
    assert.equal(added.maximumPurchasePrice?.toString(), '28')
    assert.equal(await db.plantInstance.count({ where: { collectionId, plantDefinitionId: added.id } }), 0)
    const research = await db.aiCuratorJob.create({
      data: {
        collectionId,
        targetEntityType: 'WISHLIST_REQUESTER',
        targetEntityId: user.id,
        jobType: 'WISHLIST_RESEARCH',
        dataHash: randomUUID(),
        reason: JSON.stringify({ name: 'Blue trading name', maximum: '35', minimum: 'LOGGER' }),
        phase: 'ENRICHMENT',
        targetField: 'wishlistQuickAdd',
        status: 'COMPLETED',
        completedAt: new Date(),
        expiresAt: new Date(Date.now() + 86400000),
        resultSummary: JSON.stringify({
          identity: 'Sarcopyramis sp.',
          alternatives: ['Unresolved trade plant'],
          aliases: [],
          confidence: 'ambiguous',
          guidance: 'Verify identification. Pet safety unknown.',
          sources: ['https://botanical.example.test/study'],
        }),
      },
    })
    await p.setViewportSize({ width: 1024, height: 960 })
    await p.goto(wishlist + '?draft=' + research.id)
    await dialog.getByText('Suggested identity · ambiguous').waitFor()
    assert.equal(await dialog.getByPlaceholder('35.00').inputValue(), '35')
    if (evidence) await p.screenshot({ path: evidence + '/mock-research.png' })
    await dialog
      .getByText('Sarcopyramis sp. · use provisional label')
      .first()
      .click({ timeout: 2000 })
      .catch(async () => dialog.getByRole('button', { name: /Sarcopyramis.*use provisional label/ }).click())
    assert.equal(
      await db.plantDefinition.count({ where: { collectionId, provisionalTaxon: 'Blue trading name' } }),
      0
    )
    const uploaded = await db.photo.findFirstOrThrow({ where: { entityId: id, collectionId } })
    if (/^[0-9a-f-]+-wish-synthetic\.jpg$/.test(uploaded.filename))
      await unlink('public/uploads/' + uploaded.filename)
    assert.deepEqual(await db.plantDefinition.findUniqueOrThrow({ where: { id: a.id } }), a)
  } finally {
    await browser.close()
  }
})
