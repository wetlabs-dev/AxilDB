// Use only with the isolated integration fixture and a local server using the same database.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from '@playwright/test'
import { hashToken } from '../lib/auth'
import { runFixture } from './check-integrations-care-fixture'

runFixture(async ({ user, collectionId, coll, def, prisma: db, call }) => {
  const origin = 'http://localhost:3105'
  const path = origin + '/c/' + coll.slug + '/acquisitions'
  const url = path + '?definition=' + def.id
  const seller = await db.seller.create({
    data: {
      collectionId,
      name: 'Fixture Nursery',
      normalizedName: 'fixture nursery',
      experienceNotes: 'Do not serialize',
    },
  })
  const source = await db.source.create({
    data: { collectionId, name: 'Fixture Grower', normalizedName: 'fixture grower' },
  })
  const target = await db.plantDefinition.update({
    where: { id: def.id },
    data: {
      acquisitionStatus: 'ACTIVELY_SEEKING',
      maximumPurchasePrice: '35',
      desiredSpecimenSize: 'Established rooted',
    },
  })
  const other = await db.plantDefinition.create({
    data: { collectionId, genus: 'Alocasia', species: 'sp.', acquisitionStatus: 'WISHLIST' },
  })
  const base = { collectionId, plantDefinitionId: other.id, acquiredAt: new Date('2024-05-06T12:00Z') }
  await db.plantAcquisitionRecord.createMany({
    data: Array.from({ length: 75 }, () => ({ ...base, vendor: 'Test furnishing', price: '21.00' })),
  })
  const batch = await db.acquisitionBatch.create({
    data: { collectionId, idempotencyKey: randomUUID(), orderNumber: 'Fixture order', totalCost: '11.00' },
  })
  const recent = { ...base, acquiredAt: new Date('2024-07-01T12:00Z') }
  await db.plantAcquisitionRecord.createMany({
    data: [
      { ...recent, notes: 'Gift from neighbour', price: '0' },
      { ...recent, notes: 'Unknown unit price' },
      { ...recent, acquisitionBatchId: batch.id, quantity: 2, price: '4.00' },
      { ...recent, acquisitionBatchId: batch.id, plantDefinitionId: target.id, price: '3.00' },
    ],
  })
  const secret = randomUUID()
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(secret),
      expiresAt: new Date(Date.now() + 3600000),
      twoFactorVerifiedAt: new Date(),
    },
  })
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const ctx = await browser.newContext({ viewport: { width: 1420, height: 1024 } })
    await ctx.addCookies([{ name: 'axildb_session', value: secret, url: origin }])
    const p = await ctx.newPage()
    p.setDefaultTimeout(12000)
    const response = await p.goto(url)
    assert.equal(response?.status(), 200)
    await p.waitForLoadState('networkidle')
    assert(!(await response.text()).includes('Do not serialize'))
    assert.equal(await p.locator('#acquire[open]').count(), 0)
    assert.equal(await p.locator('#history').isVisible(), false)
    await p.locator('aside select[name=sort]').selectOption('name')
    await p.locator('#targets').getByText('Apply').click()
    await p.waitForURL('**/*sort=name*')
    await p.waitForLoadState('networkidle')
    assert.equal(await p.locator('#intent [name=plantDefinitionId]').inputValue(), target.id)
    await p.locator('#research summary').click()
    await p.locator('#research [name=body]').fill('Draft research')
    await p.locator('#research [name=urls]').fill('https://example.org/test')
    await p.locator('#research [name=sourceCitation]').fill('Source A')
    await p.locator('#research [type=submit]').click()
    await p.waitForURL('**/*saved=journal*')
    await p.locator('#journal article a[href="https://example.org/test"]').waitFor()
    const capture = async (name: string) => {
      if (process.env.AXIL_PIPELINE_VISUAL === '1')
        await p.screenshot({ path: '/tmp/wish-evidence/' + name + '.png' })
    }
    await p.setViewportSize({ width: 360, height: 800 })
    await p.locator('#journal article').first().scrollIntoViewIfNeeded()
    await capture('journal')
    await p.locator('#sighting summary').click()
    await p.locator('#sighting [name=observedPrice]').fill('12.34')
    await p.locator('#sighting [name=sellerId]').selectOption(seller.id)
    await p.locator('#sighting [name=availability]').selectOption('LIMITED')
    await p.locator('#sighting [name=condition]').fill('Healthy')
    await p.locator('#sighting [type=submit]').click()
    await p.waitForURL('**/*saved=sighting*')
    const sight = p.locator('#sightings article').first()
    assert.match(await sight.innerText(), /Healthy/)
    assert.match(await sight.innerText(), /Limited when seen/)
    await sight.scrollIntoViewIfNeeded()
    await capture('sighting')
    await sight.locator('a').click()
    await p.waitForURL('**/*action=acquire*')
    await p.waitForLoadState('networkidle')
    const form = p.locator('#acquire')
    const field = (name: string) => form.locator('[name=' + name + ']')
    for (const name of [
      'sellerId',
      'price',
      'acquiredAt',
      'quantity',
      'createInstances',
      'fulfillmentChoice',
    ])
      assert.equal(await field(name).inputValue(), '')
    assert.equal(await db.plantAcquisitionRecord.count({ where: { collectionId } }), 79)
    await field('sellerId').selectOption(seller.id)
    await field('price').fill('8.25')
    await field('acquiredAt').fill('2025-01-02')
    await field('quantity').fill('2')
    await form.getByText('Add source').click()
    await field('sourceId').selectOption(source.id)
    await field('createInstances').selectOption('1')
    await field('fulfillmentChoice').selectOption('FULFILLED')
    await form.evaluate((el) => el.scrollIntoView())
    await capture('mobile-acquisition')
    await field('confirmAcquisition').check()
    await form.locator('[type=submit]').click()
    await p.waitForURL('**/*saved=record*')
    await p.waitForLoadState('networkidle')
    assert.equal(await db.plantAcquisitionRecord.count({ where: { collectionId } }), 80)
    const actual = await db.plantAcquisitionRecord.findFirstOrThrow({
      where: { collectionId, plantDefinitionId: def.id, quantity: 2 },
      include: { sources: true, plantInstances: true },
    })
    assert.equal(actual.sellerId, seller.id)
    assert.equal(actual.sources[0].sourceId, source.id)
    assert.equal(actual.price?.toString(), '8.25')
    assert.equal(actual.plantInstances.length, 2)
    assert(actual.observationId)
    const read = await call('collection.wishlist.read', { id: def.id })
    assert.equal(read.acquisitionStatus, 'FULFILLED')
    assert.equal(read.research.length, 1)
    assert.equal(read.observations.length, 1)
    assert.equal(
      (await db.plantDefinition.findUniqueOrThrow({ where: { id: other.id } })).acquisitionStatus,
      'WISHLIST'
    )
    await p.getByText('Purchase history', { exact: true }).click()
    const history = p.locator('#history')
    assert.equal(await history.locator('details').count(), 8)
    const receipt = history.locator('details').first()
    await receipt.locator('summary').click()
    assert.equal(await receipt.locator('a[href$="/acquisition"]').count(), 2)
    assert.match(await receipt.innerText(), /Fixture Grower/)
    await receipt.evaluate((el) => el.scrollIntoView())
    await capture('mobile-history')
    await p.setViewportSize({ width: 1420, height: 1024 })
    const batchReceipt = history.locator('details').filter({ hasText: 'Fixture order' })
    assert.equal(await batchReceipt.count(), 1)
    assert.equal(await batchReceipt.locator('section').count(), 2)
    assert.equal(await batchReceipt.getByText('Recorded total').count(), 1)
    assert.match(
      await history
        .locator('details')
        .filter({ hasText: 'Gift from neighbour' })
        .locator('summary')
        .innerText(),
      /\$0.00/
    )
    assert.match(
      await history
        .locator('details')
        .filter({ hasText: 'Unknown unit price' })
        .locator('summary')
        .innerText(),
      /Price unknown/
    )
    await batchReceipt.locator('summary').click()
    if (process.env.AXIL_PIPELINE_VISUAL === '1') {
      await batchReceipt.locator('article').screenshot({ path: '/tmp/wish-evidence/pipeline-receipt.png' })
      await p.evaluate(() => window.scrollTo(0, 0))
      await p.screenshot({ path: '/tmp/wish-evidence/pipeline-overview.png' })
    }
    await p.setViewportSize({ width: 375, height: 780 })
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (process.env.AXIL_PIPELINE_VISUAL === '1') {
      await p.evaluate(() => window.scrollTo(0, 0))
      await p.screenshot({ path: '/tmp/wish-evidence/pipeline-mobile.png' })
    }
    await db.collection.update({
      where: { id: collectionId },
      data: { visibility: 'PUBLIC', acquisitionVisibility: 'PUBLIC' },
    })
    const anonymous = await browser.newPage()
    const anonResponse = await anonymous.goto(url)
    assert(
      !/Fixture Nursery|Fixture Grower|Gift from neighbour|Draft research/.test(await anonResponse!.text())
    )
    console.log(
      'Pipeline journal, sighting, acquisition, accession links, fulfillment, receipts, mobile and anonymous privacy passed.'
    )
  } finally {
    await browser.close()
  }
})
