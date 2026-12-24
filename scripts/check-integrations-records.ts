// Assessment probe. Only a disposable local fixture, never a production token.
import {reviewSpec} from '../lib/integrations/care-review-list'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { hashToken } from '../lib/auth'
import { prisma } from '../lib/prisma'
import { validateGrants } from '../lib/integrations/authorization'
import { operations } from '../lib/integrations/registry'
import { restRequest, mcpRequest } from './check-integrations-wire'

const url = new URL(process.env.DATABASE_URL || '')
assert.equal(url.host, '127.0.0.1:55445')
assert.equal(url.pathname, '/axildb_integrations')
const base = 'https://axildb.example.test'
process.env.NEXT_PUBLIC_APP_URL = base
// Each request is exercised twice in this isolated fixture. Default limits are tested in check-integrations-db.
process.env.AXILDB_INTEGRATION_RATE_LIMIT = '250'

async function assess() {
  const user = await prisma.user.create({
    data: {
      email: randomUUID() + '@example.test',
      passwordHash: 'disabled',
      twoFactor: { create: { enabledAt: new Date(), secretCiphertext: 'fixture' } },
    },
  })
  const coll = await prisma.collection.create({
    data: {
      name: 'Parity fixture',
      slug: randomUUID(),
      visibility: 'PRIVATE',
      memberships: { create: { userId: user.id, role: 'MANAGER', status: 'ACTIVE' } },
    },
  })
  const ids = operations.map((o) => o.id)
  const grants = validateGrants(
    Object.fromEntries(
      operations.map((o) => [
        o.id,
        [
          o.supportedScopes.includes('collection')
            ? { type: 'collection', ids: [coll.id] }
            : { type: 'self' },
        ],
      ])
    ),
    ids
  )
  const client = await prisma.integrationClient.create({
    data: {
      name: 'Disposable assessment',
      type: 'PERSONAL',
      maxPermissions: JSON.stringify(ids),
    },
  })
  const token = 'axil_' + randomUUID()
  const auth = await prisma.integrationAuthorization.create({
    data: {
      userId: user.id,
      clientId: client.id,
      grantsJson: JSON.stringify(grants),
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 600000),
    },
  })
  const sdk = new Client({ name: 'Parity', version: '1' })
  try {
    await prisma.integrationPolicy.upsert({
      where: { id: 'default' },
      create: { enabled: true },
      update: { enabled: true, disabledOperations: '[]' },
    })
    const headers = { authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
    await sdk.connect(
      new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
        requestInit: { headers },
        fetch: async (input, init) => mcpRequest(new Request(input, init)),
      })
    )
    const collectionId = coll.id
    const productTool = async (name: string, args: Record<string, unknown>) => {
      const reply = await sdk.callTool({ name, arguments: { collectionId, ...args } })
      assert(!reply.isError, JSON.stringify(reply.content))
      return reply.structuredContent as {
        id: string
        updatedAt: string
        fields: Record<string, string | null>
      }
    }
    const rate = { amount: '1/2', unit: 'tsp', waterVolume: '1', waterUnit: 'US gal' }
    const nutrient = await productTool('products_create', {
      kind: 'FERTILIZER',
      name: 'Trace test',
      idempotencyKey: randomUUID(),
      fields: { nitrogen: 0, silicon: '0.000000012345', manufacturerRate: rate, sourceName: 'Label' },
    })
    const ref = { kind: 'FERTILIZER', id: nutrient.id }
    const feed = await productTool('products_read', ref)
    assert.equal(feed.fields.silicon, '0.000000012345')
    assert.equal(feed.fields.nitrogen, '0')
    assert.equal(feed.fields.manufacturerFeedAmount, '1/2')
    await productTool('products_update', {
      ...ref,
      expectedUpdatedAt: feed.updatedAt,
      idempotencyKey: randomUUID(),
      fields: { silicon: null },
    })
    const nextFeed = await productTool('products_read', ref)
    assert.equal(nextFeed.fields.silicon, null)
    assert.equal(nextFeed.fields.nitrogen, '0')
    assert.equal(nextFeed.fields.sourceName, 'Label')
    assert.equal(nextFeed.fields.manufacturerFeedWaterUnit, 'US gal')
    const reason = 'Reconciled against original receipt'
    const exercised = new Set<string>()
    async function call(op: string, data: object, denied = false) {
      const body = op.startsWith('account.preferences.') ? { ...data } : { collectionId, ...data }
      const path = operations.find((o) => o.id === op)!.path.slice('/api/v1/'.length)
      const reply = await restRequest(
        new Request(base + '/api/v1/' + path, { method: 'POST', headers, body: JSON.stringify(body) }),
        path.split('/')
      )
      const json = await reply.json()
      const mcp = await sdk.callTool({ name: op.replaceAll('.', '_'), arguments: body })
      if (denied) {
        assert(
          [400, 403, 404, 409].includes(reply.status) && mcp.isError,
          op + ' should fail ' + JSON.stringify(json)
        )
      } else {
        assert.equal(reply.status, 200, op + JSON.stringify(json))
        assert(!mcp.isError, op + JSON.stringify(mcp.content))
        assert.deepEqual(mcp.structuredContent, json)
        exercised.add(op)
      }
      return json
    }
    const draft = (op: string, data: object, denied = false) =>
      call(op + '.preview', { reason, idempotencyKey: randomUUID(), ...data }, denied)
    const commit = (op: string, previewId: string, denied = false) =>
      call(op + '.commit', { previewId, idempotencyKey: randomUUID() }, denied)
    async function approve(id: string) {
      await prisma.integrationMutationPreview.update({ where: { id }, data: { approvedAt: new Date() } })
    }
    async function reviewed(op: string, input: object) {
      const { previewId } = await draft(op, input)
      await approve(previewId)
      return commit(op, previewId)
    }
    const defaults = await call('account.preferences.read', {})
    await reviewed('account.preferences.edit', {
      reason: 'Use the verified personal calendar',
      expectedUpdatedAt: defaults.updatedAt,
      changes: { timezone: 'Asia/Tokyo' },
    })
    assert.equal((await call('account.preferences.read', {})).timezone, 'Asia/Tokyo')
    const taxonomy = 'plants.taxonomy.edit'
    const def = await reviewed(taxonomy, {
      fields: { genus: 'Hoya', species: 'carnosa', addAliases: ['Wax flower'] },
    })
    const second = await reviewed(taxonomy, { fields: { genus: 'Hoya', species: 'pubicalyx' } })
    const row = (await call('plants.taxonomy.read', { exact: { genus: 'Hoya', species: 'carnosa' } }))
      .items[0]
    assert.deepEqual(row.aliases, ['Wax flower'])
    await reviewed(taxonomy, {
      target: { id: def.id, expectedUpdatedAt: row.updatedAt },
      fields: { description: 'A documented specimen' },
    })
    await draft(taxonomy, { fields: { genus: 'Hoya', species: 'CARNOSA' } }, true)
    const directory = 'botany.directory.edit'
    const source = await reviewed(directory, {
      entry: { kind: 'SOURCE', partyKind: 'PERSON', name: 'Supplier', sourceType: 'BREEDER' },
    })
    const seller = await reviewed(directory, {
      entry: { kind: 'SELLER', partyKind: 'ORGANIZATION', name: 'Market' },
    })
    const entry = (await call('botany.directory.read', { kind: 'SOURCE' })).items[0]
    assert.equal(entry.id, source.id)
    const purchase = 'botany.purchases.register'
    const line = {
      definitionId: def.id,
      quantity: 2,
      locationId: null,
      instanceType: 'MOTHER',
      unitPrice: '0',
      substrate: { mode: 'UNKNOWN' },
      sources: [{ sourceId: source.id, role: 'BREEDER', isPrimary: true }],
    }
    const other = await prisma.collection.create({
      data: { name: 'Private', visibility: 'PRIVATE', slug: randomUUID() },
    })
    const hidden = await prisma.source.create({
      data: {
        collectionId: other.id,
        kind: 'PERSON',
        name: 'Hidden',
        normalizedName: 'hidden',
        sourceType: 'BREEDER',
      },
    })
    const order = {
      currency: 'USD',
      sellerId: seller.id,
      acquisitionConfirmed: true,
      acquiredDate: '2024-01-20',
      lines: [line, { ...line, quantity: 1, unitPrice: null }],
    }
    await draft(
      purchase,
      { ...order, lines: [{ ...line, sources: [{ ...line.sources[0], sourceId: hidden.id }] }] },
      true
    )
    await draft(purchase, { ...order, acquisitionConfirmed: false }, true)
    await draft(purchase, { ...order, lines: [line, { ...line, quantity: 12 }] }, true)
    await draft(
      purchase,
      { ...order, lines: [{ ...line, sources: [...line.sources, ...line.sources] }] },
      true
    )
    const { previewId } = await draft(purchase, order)
    await commit(purchase, previewId, true)
    assert.equal(await prisma.plantInstance.count({ where: { collectionId } }), 0)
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
        await page.goto(origin + '/account/integrations/review/' + previewId)
        await page.check('[name=completed]')
        await page.check('[name=warnings]')
        const button = page.getByRole('button', { name: 'Approve changes' })
        await button.click()
        assert(await page.locator('[name=acquired]').evaluate((el) => el.matches(':invalid')))
        assert.equal(
          (await prisma.integrationMutationPreview.findUniqueOrThrow({ where: { id: previewId } }))
            .approvedAt,
          null
        )
        await page.check('[name=acquired]')
        await button.click()
        await page.waitForURL(/approved=1/)
        console.log('Browser approval required acquisition attestation')
      } finally {
        await browser.close()
      }
    } else await approve(previewId)
    const result = await commit(purchase, previewId)
    assert.equal(new Set(result.accessions.map((a: { plantId: string }) => a.plantId)).size, 3)
    assert.equal(await prisma.plantInstance.count({ where: { collectionId } }), 3)
    const lines = (await call('botany.purchases.read', { batchId: result.id })).items
    const free = lines.find((l: { quantity: number }) => l.quantity === 2)
    assert.equal(free.unitPrice, '0')
    assert.equal(lines.find((l: { quantity: number }) => l.quantity === 1).unitPrice, null)
    const correction = 'botany.purchases.correct'
    const price = { id: free.id, expectedUpdatedAt: free.updatedAt, fields: { unitPrice: '2.50' } }
    await draft(correction, { ...price, fields: { acquiredDate: '2024-02-20' } }, true)
    await reviewed(correction, price)
    assert.equal(await prisma.plantInstance.count({ where: { collectionId, purchasePrice: '2.50' } }), 2)
    await draft(correction, price, true)
    const purchaseLegacy = await prisma.plantAcquisitionRecord.create({
      data: {
        collectionId,
        plantDefinitionId: def.id,
        quantity: 1,
        vendor: 'Original vendor',
        acquiredAt: new Date('2024-03-30'),
      },
    })
    const specimen = await prisma.plantInstance.create({
      data: {
        collectionId,
        plantDefinitionId: def.id,
        plantId: 'LEGACY', instanceType: 'MOTHER',
        acquisitionDate: purchaseLegacy.acquiredAt,
        distributor: purchaseLegacy.vendor,
      },
    })
    await prisma.plantAcquisitionRecordInstance.create({
      data: { plantInstanceId: specimen.id, acquisitionRecordId: purchaseLegacy.id },
    })
    await prisma.provenanceReconciliationItem.create({
      data: {
        collectionId,
        entityType: 'PlantAcquisitionRecord',
        entityId: purchaseLegacy.id,
        legacyField: 'vendor',
        legacyValue: 'Original vendor',
      },
    })
    const pot = (await call('botany.purchases.pot.read', { plantInstanceId: specimen.id })).line
    await reviewed('botany.purchases.pot.edit', {
      plantInstanceId: specimen.id, id: pot.id, expectedVersion: pot.version, potSize: '6 cm',
    })
    const legacy = (await call('botany.purchases.read', { id: purchaseLegacy.id })).items[0]
    assert.equal(legacy.potSize, '6 cm')
    await reviewed(correction, {
      id: legacy.id,
      expectedUpdatedAt: legacy.updatedAt,
      fields: {
        vendorReview: {
          id: legacy.pendingVendor.id,
          expectedUpdatedAt: legacy.pendingVendor.updatedAt,
          decision: 'LINK',
        },
        commerce: { sellerId: seller.id },
      },
    })
    const linked = (await call('botany.purchases.read', { id: legacy.id })).items[0]
    assert.equal(linked.vendor, 'Original vendor')
    assert.equal(linked.sellerId, seller.id)
    assert.equal(linked.pendingVendor, null)
    const id = result.accessions[0].id
    const stamp = async () => ({
      id,
      expectedUpdatedAt: (await call('plants.metadata.read', { id })).items[0].updatedAt,
    })
    const edit = 'plants.metadata.edit'
    const update = { ...(await stamp()), fields: { stockNumber: '42' } }
    const stale = await draft(edit, update)
    await approve(stale.previewId)
    await reviewed(edit, update)
    await commit(edit, stale.previewId, true)
    const identify = { ...(await stamp()), definitionId: second.id, previousDefinitionId: def.id }
    const pending = await draft('plants.identity', identify)
    await approve(pending.previewId)
    const restore = async (values: object) =>
      prisma.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(values) },
      })
    await restore({ ...grants, 'care.schedule.read': undefined })
    await commit('plants.identity', pending.previewId, true)
    await restore(grants)
    await commit('plants.identity', pending.previewId)
    await reviewed('plants.code', await stamp())
    assert((await call('plants.metadata.read', { id })).items[0].plantId.startsWith('HOYPUB-'))
    const product = await prisma.treatmentProduct.create({ data: { collectionId, name: 'Test soap' } })
    const stock = async () => call('products.inventory.read', { id: product.id })
    await reviewed('products.inventory.edit', {
      id: product.id,
      expectedUpdatedAt: product.updatedAt.toISOString(),
      fields: { lotNumber: 'LOT-42', purchaseDate: '2024-05-01', expirationDate: '2027-05-01' },
    })
    assert.equal((await stock()).purchaseDate, '2024-05-01')
    const publicProduct = { kind: 'TREATMENT', id: product.id }
    await productTool('products_update', {
      ...publicProduct,
      idempotencyKey: randomUUID(),
      expectedUpdatedAt: (await stock()).updatedAt,
      fields: { form: 'Liquid', petSafety: 'UNKNOWN' },
    })
    const visible = await productTool('products_read', publicProduct)
    assert.equal(visible.fields.form, 'Liquid')
    assert(!JSON.stringify(visible).includes('LOT-42'))
    assert.equal((await stock()).lotNumber, 'LOT-42')
    await restore({ ...grants, 'products.inventory.read': undefined })
    await call('products.inventory.read', { id: product.id }, true)
    await restore(grants)
    const treatment = await prisma.treatmentDefinition.create({
      data: {
        collectionId,
        name: 'Soap mix',
        slug: 'soap',
        category: 'OTHER',
        products: { create: { collectionId, treatmentProductId: product.id, sortOrder: 0 } },
      },
    })
    const archive = {
      kind: 'TREATMENT',
      id: product.id,
      active: false,
      expectedUpdatedAt: (await stock()).updatedAt,
    }
    await draft('products.lifecycle', archive, true)
    await reviewed('recipes.treatment.lifecycle', {
      id: treatment.id,
      active: false,
      expectedUpdatedAt: treatment.updatedAt.toISOString(),
    })
    await reviewed('products.lifecycle', archive)
    await reviewed('products.lifecycle', {
      ...archive,
      active: true,
      expectedUpdatedAt: (await stock()).updatedAt,
    })
    assert.equal((await stock()).lotNumber, 'LOT-42')
    await reviewed('recipes.treatment.lifecycle', {
      id: treatment.id,
      active: true,
      expectedUpdatedAt: (
        await prisma.treatmentDefinition.findUniqueOrThrow({ where: { id: treatment.id } })
      ).updatedAt.toISOString(),
    })
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { collectionId, entityId: id, entityType: 'PLANT_INSTANCE', summary: 'plants.identity' },
    })
    const change = JSON.parse(audit.metadata!)
    assert.equal(change.before.definitionId, def.id)
    assert.equal(change.after.definitionId, second.id)
    assert.equal(change.reason, reason)
    assert.deepEqual(
      operations.filter((o) => o.handler.startsWith('record') && !o.id.startsWith('collection.') && !reviewSpec(o.id) &&
        // Dedicated fixtures assert every operation for linked identity, Watch and orders.
        !/^plants\.identity\.(details|profile|registration|reidentify)\./.test(o.id) &&
        !o.id.startsWith('account.preferences.watch.') &&
        !/^botany\.purchases\.(orders|questions)\./.test(o.id) && !exercised.has(o.id)).map((o) => o.id),
      []
    )
    console.log(
      'Checked REST and MCP for',
      exercised.size,
      'operations including replay, stale state and revoked dependencies'
    )
  } finally {
    await sdk.close()
    await prisma.integrationAuthorization.update({ where: { id: auth.id }, data: { revokedAt: new Date() } })
    await prisma.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } })
  }
}
assess()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
