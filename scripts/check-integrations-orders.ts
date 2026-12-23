import { operations } from '../lib/integrations/registry'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { hashToken } from '../lib/auth'
import { runFixture } from './check-integrations-care-fixture'
import { opportunities, recordResults } from '../lib/wishlist-watch/listings'
import { adminSchema, eligible } from '../lib/wishlist-watch/domain'
import { template } from '../lib/wishlist-watch/worker'

runFixture(
  async ({
    user,
    coll,
    collectionId,
    def,
    auth,
    grants,
    prisma: db,
    draft,
    commit,
    approve,
    call,
    reviewed,
    target,
    exercised,
  }) => {
    const create = 'botany.purchases.orders.create',
      read = 'botany.purchases.orders.read',
      fix = 'botany.purchases.orders.correct'
    const resolve = 'botany.purchases.questions.resolve',
      questions = 'botany.purchases.questions.read'
    const seller = await reviewed('botany.directory.edit', {
      entry: { kind: 'SELLER', partyKind: 'ORGANIZATION', name: 'Market' },
    })
    const config = adminSchema.parse({ enabled: true, manual: true, budget: 10, allowTemporaryStorage: true })
    await db.aiCuratorSettings.upsert({
      where: { id: 'global' },
      create: { enabled: true, wishlistWatch: config },
      update: { enabled: true, wishlistWatch: config },
    })
    await db.collection.update({ where: { id: collectionId }, data: { aiCuratorEnabled: true } })
    const plant = await db.plantDefinition.update({
      where: { id: def.id },
      data: { acquisitionStatus: 'WISHLIST', acquisitionPriority: 5, maximumPurchasePrice: 35 },
    })
    const other = await db.plantDefinition.create({
      data: { collectionId, genus: 'Hoya', species: 'bella', acquisitionStatus: 'FULFILLED' },
    })
    const job = await db.watchJob.create({
      data: { collectionId, plantDefinitionId: def.id, state: 'COMPLETED', finishedAt: new Date() },
    })
    const url = 'https://garden.example.org/a'
    await db.$transaction((tx) =>
      recordResults(
        tx,
        plant,
        config,
        job.id,
        template(config),
        {
          id: 'resp_fixture',
          state: 'completed',
          opened: [url],
          sources: [],
          data: {
            target: '',
            broadPerformed: true,
            complete: true,
            listings: [
              {
                url,
                variant: '',
                title: 'Hoya carnosa',
                retailer: 'Market',
                price: '12',
                currency: 'USD',
                shipping: 'UNKNOWN',
                shippingCost: null,
                shippingCurrency: null,
                shippingTerms: null,
                match: 'EXACT',
                condition: 'ESTABLISHED',
                size: null,
                sizeMatches: null,
                stock: 'IN_STOCK',
                purchasable: true,
                excerpt: 'Hoya carnosa $12 available',
                evidence: 'PRODUCT',
                uncertainty: null,
              },
            ],
          },
        },
        new Date()
      )
    )
    const observation = await db.plantObservation.findFirstOrThrow({
      where: { collectionId, plantDefinitionId: def.id },
    })
    const offers = () => opportunities(db, user.id, collectionId, { delivery: true })
    assert.equal((await offers()).length, 1)
    const line = {
      definitionId: def.id,
      locationId: null,
      quantity: 1,
      instanceType: 'MOTHER',
      substrate: { mode: 'RECEIVED_SUBSTRATE' },
      potSize: '4 in',
      sources: [],
      unitPrice: '12.25',
      fulfillmentChoice: 'FULFILLED',
      observationId: observation.id,
    }
    const second = {
      ...line,
      definitionId: other.id,
      observationId: undefined,
      quantity: 2,
      unitPrice: '2.50',
      fulfillmentChoice: 'REPEAT_PURCHASE',
    }
    const order = {
      currency: 'USD',
      sellerId: seller.id,
      acquiredDate: '2025-03-09',
      acquisitionConfirmed: true,
      lines: [line, second],
      orderNumber: 'Order 17',
      subtotal: '17.25',
      shippingCost: '0',
      tax: '1',
      totalCost: '18.25',
      documents: [{ kind: 'RECEIPT', reference: 'Paper 17' }],
    }
    const change = (permission: string) =>
      db.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify({ ...grants, [permission]: undefined }) },
      })
    await draft(create, { ...order, totalCost: '18.24' }, true)
    await draft(create, { ...order, acquisitionConfirmed: false }, true)
    await draft(create, { ...order, lines: [line, { ...second, observationId: observation.id }] }, true)
    await draft(create, { ...order, lines: [line, { ...second, definitionId: def.id }] }, true)
    await change('collection.wishlist.fulfill.commit')
    await draft(create, order, true)
    await change('')
    const { previewId } = await draft(create, order)
    await commit(create, previewId, true)
    if (process.env.VIB_BROWSER === '1') {
      const { chromium } = await import('@playwright/test')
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
        const context = await browser.newContext()
        const origin = 'http://localhost:3105'
        await context.addCookies([{ name: 'axildb_session', value: secret, url: origin }])
        const page = await context.newPage()
        await page.goto(origin + '/account/integrations/review/' + previewId)
        await page.check('[name=completed]')
        await page.check('[name=warnings]')
        const button = page.getByRole('button', { name: 'Approve changes' })
        await button.click()
        assert(await page.locator('[name=acquired]').evaluate((el) => el.matches(':invalid')))
        assert(
          !(await db.integrationMutationPreview.findUniqueOrThrow({ where: { id: previewId } })).approvedAt
        )
        await page.check('[name=acquired]')
        await button.click()
        await page.waitForURL(/approved=1/)
        console.log('Order approval required explicit acquisition attestation')
      } finally {
        await browser.close()
      }
    } else await approve(previewId)
    const key = randomUUID()
    const saved = await call(create + '.commit', { previewId, idempotencyKey: key })
    assert.equal(saved.accessions.length, 3)
    if (process.env.VIB_BROWSER === '1') {
      const { chromium } = await import('@playwright/test')
      const browser = await chromium.launch({ channel: 'chrome', headless: true })
      try {
        for (const verified of [true, false]) {
          const secret = randomUUID()
          const context = await browser.newContext()
          const url = 'http://localhost:3105/c/' + coll.slug + '/acquisitions?history=1'
          await db.session.create({
            data: {
              userId: user.id,
              tokenHash: hashToken(secret),
              expiresAt: new Date(Date.now() + 60000),
              twoFactorVerifiedAt: verified ? new Date() : null,
            },
          })
          await context.addCookies([{ name: 'axildb_session', value: secret, url: 'http://localhost:3105' }])
          const page = await context.newPage()
          const response = await page.goto(url)
          assert.equal(response?.status(), 200)
          await page.locator('summary').filter({hasText:'View acquisition record'}).first().click()
          const body = await page.locator('body').innerText()
          assert(body.includes('Order 17'))
          assert.equal(body.includes('Paper 17'), verified)
          assert.equal((await response!.text()).includes('Paper 17'), verified)
          await context.close()
        }
        console.log('Manager receipt evidence requires verified MFA on the current browser session')
      } finally {
        await browser.close()
      }
    }
    assert.equal(
      await db.domainEvent.count({
        where: { collectionId, aggregateId: def.id, eventType: 'wishlist.fulfilled' },
      }),
      1
    )
    assert.equal(
      await db.domainEvent.count({
        where: { collectionId, aggregateId: other.id, eventType: 'wishlist.reactivated' },
      }),
      1
    )
    await change('collection.wishlist.fulfill.preview')
    await call(create + '.commit', { previewId, idempotencyKey: key }, true)
    await change('')
    assert.equal((await call(create + '.commit', { previewId, idempotencyKey: key })).id, saved.id)
    assert.equal(await db.acquisitionBatch.count({ where: { collectionId } }), 1)
    assert.equal((await offers()).length, 0)
    const after = await db.plantDefinition.findUniqueOrThrow({ where: { id: def.id } })
    assert(!eligible(after))
    assert.equal(after.maximumPurchasePrice?.toString(), '35')
    assert.equal(after.acquisitionStatus, 'FULFILLED')
    assert.equal(
      (await db.plantDefinition.findUniqueOrThrow({ where: { id: other.id } })).acquisitionStatus,
      'ACTIVELY_SEEKING'
    )
    await call(read, { collectionId: 'foreign', id: saved.id }, true)
    const fetchOrder = async () => (await call(read, { id: saved.id })).items[0]
    const before = await fetchOrder()
    assert.equal(before.documents[0].reference, 'Paper 17')
    assert.equal(before.totalCost, '18.25')
    assert.equal(before.shippingCost, '0')
    await draft(create, { ...order, lines: [{ ...line, fulfillmentChoice: 'KEEP_ACTIVE' }, second] }, true)
    const repeat = {
      ...order,
      orderNumber: null,
      documents: [],
      lines: [{ ...line, fulfillmentChoice: 'KEEP_ACTIVE' }, second],
    }
    await draft(create, repeat, true)
    await draft(create, { ...repeat, reviewedDuplicates: [saved.id] })
    const edit = {
      id: saved.id,
      expectedUpdatedAt: before.updatedAt,
      fields: {
        acquiredDate: '2025-03-08',
        commerce: { sellerId: null },
        prices: [
          {
            id: before.lines.find((r: { definitionId: string }) => r.definitionId === def.id).id,
            unitPrice: '10',
          },
        ],
        charges: { subtotal: '15', shippingCost: '1', tax: '1', totalCost: '17' },
        documents: [{ kind: 'INVOICE', reference: 'Invoice 17' }],
      },
    }
    const stale = await draft(fix, edit)
    await approve(stale.previewId)
    await db.plantInstance.update({
      where: { id: saved.accessions[0].id },
      data: { acquisitionLabel: 'Changed after approval' },
    })
    await commit(fix, stale.previewId, true)
    assert.deepEqual(await fetchOrder(), before)
    await reviewed(fix, edit)
    const corrected = await fetchOrder()
    assert.equal(corrected.documents.length, 2)
    assert.equal(corrected.totalCost, '17')
    assert.equal(corrected.sellerId, null)
    assert.equal(corrected.acquiredDate, '2025-03-08')
    assert.equal(
      await db.plantInstance.count({
        where: { collectionId, distributor: null, purchasePrice: { not: null } },
      }),
      3
    )
    assert.equal(
      (
        await db.plantInstance.findUniqueOrThrow({ where: { id: saved.accessions[0].id } })
      ).purchasePrice?.toString(),
      '10'
    )
    assert.deepEqual(await db.plantObservation.findUnique({ where: { id: observation.id } }), observation)
    await draft(fix, edit, true)
    const legacy = await db.plantObservation.create({
      data: { collectionId, plantDefinitionId: def.id, vendor: 'Old text' },
    })
    for (const o of [legacy, observation]) {
      const question = await db.provenanceReconciliationItem.create({
        data: {
          collectionId,
          entityId: o.id,
          entityType: 'PlantObservation',
          legacyField: 'vendor',
          legacyValue: o.vendor!,
        },
      })
      assert.equal((await call(questions, { id: question.id })).items[0].legacyValue, o.vendor)
      const link = { ...target(question), decision: 'LINK', commerce: { sellerId: seller.id } }
      if (o === observation) {
        await draft(resolve, link, true)
        await reviewed(resolve, { ...target(question), decision: 'DISMISS' })
      } else {
        await change('botany.purchases.orders.read')
        await draft(resolve, link, true)
        await change('')
        await reviewed(resolve, link)
      }
      assert.equal((await db.plantObservation.findUniqueOrThrow({ where: { id: o.id } })).vendor, o.vendor)
      await draft(resolve, link, true)
    }
    assert.equal((await call(questions, {})).items.length, 0)
    assert.equal(
      (await db.plantObservation.findUniqueOrThrow({ where: { id: legacy.id } })).sellerId,
      seller.id
    )
    const source = await reviewed('botany.directory.edit', {
      entry: { kind: 'SOURCE', name: 'Verified origin', partyKind: 'ORGANIZATION', sourceType: 'NURSERY' },
    })
    const plantId = saved.accessions[0].id
    await db.plantInstance.update({ where: { id: plantId }, data: { source: 'Local grower' } })
    const q = await db.provenanceReconciliationItem.create({
      data: {
        collectionId,
        entityId: plantId,
        entityType: 'PlantInstance',
        legacyField: 'source',
        legacyValue: 'Local grower',
      },
    })
    const sourceLink = { ...target(q), decision: 'LINK', sourceId: source.id }
    await db.plantInstance.update({ where: { id: plantId }, data: { source: 'Updated grower' } })
    await draft(resolve, sourceLink, true)
    await db.plantInstance.update({ where: { id: plantId }, data: { source: q.legacyValue } })
    await reviewed(resolve, sourceLink)
    assert.equal(await db.acquisitionSource.count({ where: { collectionId, sourceId: source.id } }), 1)
    assert.equal(
      (await call(read, { acquiredDate: '2025-03-08', definitionId: def.id })).items[0].id,
      saved.id
    )
    const many = {
      ...order,
      acquiredDate: '2025-03-01',
      lines: [{ ...second, quantity: 50, unitPrice: null, fulfillmentChoice: 'KEEP_ACTIVE' }],
      orderNumber: 'Bulk buyer',
      subtotal: null,
      totalCost: null,
      tax: null,
      documents: [],
    }
    await draft(create, { ...many, lines: [...many.lines, second] }, true)
    await draft(
      create,
      { ...many, documents: [{ kind: 'RECEIPT', reference: 'https://private.example' }] },
      true
    )
    const bulk = await reviewed(create, many)
    assert.equal(bulk.accessions.length, 50)
    assert.equal(new Set(bulk.accessions.map((a: { plantId: string }) => a.plantId)).size, 50)
    assert.equal((await call(read, { id: bulk.id })).items[0].lines[0].unitPrice, null)
    const expected = operations
      .filter((o) => /^botany\.purchases\.(orders|questions)\./.test(o.id))
      .map((o) => o.id)
    assert.deepEqual(
      [...exercised].filter((id) => id.startsWith('botany.purchases.')).sort(),
      expected.sort()
    )
    console.log('Order totals, review, Watch suppression, replay, provenance and shared correction passed')
  }
)
