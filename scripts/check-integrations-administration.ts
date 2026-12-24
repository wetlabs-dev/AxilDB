// Assessment probe. Only a disposable local fixture, never a production token.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { hashToken } from '../lib/auth'
import { prisma } from '../lib/prisma'
import { validateGrants } from '../lib/integrations/authorization'
import { operations } from '../lib/integrations/registry'
import { fixture as watchFixture } from './check-integrations-care-fixture'
import { checkWatch } from './check-integrations-watch-fixture'
import { restRequest, mcpRequest } from './check-integrations-wire'

const url = new URL(process.env.DATABASE_URL || '')
assert.equal(url.host, '127.0.0.1:55445')
assert.equal(url.pathname, '/axildb_integrations')
const base = 'https://axildb.example.test'
process.env.NEXT_PUBLIC_APP_URL = base
// Each request is exercised twice in this isolated fixture. Default limits are tested in check-integrations-db.
process.env.AXILDB_INTEGRATION_RATE_LIMIT = '750'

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
    let collectionId = coll.id,
      connectionSdk = sdk
    const reason = 'Reconciled against original receipt'
    const exercised = new Set<string>()
    async function call(op: string, data: object, denied = false) {
      const body = { collectionId, ...data }
      const path = operations.find((o) => o.id === op)!.path.slice('/api/v1/'.length)
      const reply = await restRequest(
        new Request(base + '/api/v1/' + path, { method: 'POST', headers, body: JSON.stringify(body) }),
        path.split('/')
      )
      const json = await reply.json()
      const mcp = await connectionSdk.callTool({ name: op.replaceAll('.', '_'), arguments: body })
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
    const target = (row: { id: string; updatedAt: Date }) => ({
      id: row.id,
      expectedUpdatedAt: row.updatedAt.toISOString(),
    })
    const profile = await call('collection.profile.read', {})
    const edit = 'collection.profile.edit'
    const change = {
      id: collectionId,
      expectedUpdatedAt: profile.updatedAt,
      fields: { description: 'Trial' },
    }
    await draft(edit, { ...change, fields: { slug: 'unsafe' } }, true)
    const stale = await draft(edit, change)
    await commit(edit, stale.previewId, true)
    await reviewed(edit, change)
    await approve(stale.previewId)
    await commit(edit, stale.previewId, true)
    const makeDef = (species: string) =>
      prisma.plantDefinition.create({ data: { collectionId, genus: 'Hoya', species } })
    const def = await makeDef('carnosa')
    const search = await call('collection.search', { q: 'Hoya', kinds: ['DEFINITION'] })
    assert.deepEqual(search.items.map((item: { id: string }) => item.id), [def.id])
    const plant = (plantDefinitionId = def.id, currentLocationId: string | null = null) =>
      prisma.plantInstance.create({
        data: {
          collectionId,
          plantDefinitionId,
          currentLocationId,
          plantId: randomUUID(),
          instanceType: 'MOTHER',
        },
      })
    const primary = await plant(),
      other = await plant()
    const note = await reviewed('collection.notes.add', { ...target(primary), note: 'Test text' })
    const read = await call('collection.notes.read', { id: primary.id })
    assert.equal(read.items[0].note, 'Test text')
    await reviewed('collection.notes.retract', {
      id: note.id,
      expectedUpdatedAt: read.items[0].updatedAt,
      plantInstanceId: primary.id,
    })
    const archived = await prisma.plantInstance.update({
      where: { id: (await plant()).id },
      data: { status: 'ARCHIVED', archiveDate: new Date(), archiveReason: 'test' },
    })
    await call('collection.archive.read', { id: archived.id })
    await reviewed('collection.archive.edit', { ...target(archived), archiveReason: 'Correction' })
    const archive = await call('collection.archive.read', { id: archived.id })
    await reviewed('collection.archive.restore', { id: archive.id, expectedUpdatedAt: archive.updatedAt })
    await draft('collection.archive.restore', target(primary), true)
    const merge = 'collection.accessions.merge'
    const combo = {
      survivor: target(primary),
      constituents: [target(other)],
      physicallyCombined: true,
      mergeReason: 'OTHER',
      mergeDate: '2025-01-01',
    }
    await draft(merge, { ...combo, physicallyCombined: false }, true)
    const preview = await draft(merge, combo)
    await approve(preview.previewId)
    const adjustment = await prisma.note.create({
      data: { collectionId, entityType: 'PLANT_INSTANCE', entityId: primary.id, note: 'Added after review' },
    })
    await commit(merge, preview.previewId, true)
    assert.equal(await prisma.plantInstanceMerge.count({ where: { collectionId } }), 0)
    assert(adjustment.id)
    const { previewId } = await draft(merge, combo)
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
        assert(await page.locator('[name=reported]').evaluate((el) => el.matches(':invalid')))
        assert.equal(
          (await prisma.integrationMutationPreview.findUniqueOrThrow({ where: { id: previewId } }))
            .approvedAt,
          null
        )
        await page.check('[name=reported]')
        await button.click()
        await page.waitForURL(/approved=1/)
        console.log('Browser approval required separate specimen attestation')
      } finally {
        await browser.close()
      }
    } else await approve(previewId)
    await commit(merge, previewId)
    assert.equal(
      (await prisma.plantInstance.findUniqueOrThrow({ where: { collectionId, id: other.id } })).status,
      'HISTORICAL_CONSTITUENT'
    )
    const source = await makeDef('minor'),
      destination = await makeDef('major'),
      linked = await plant(source.id)
    const ids = { source: target(source), destination: target(destination) }
    const cadence = await prisma.plantDefinitionCareCadence.create({
      data: { plantDefinitionId: source.id, activity: 'WATERING', interval: 10, unit: 'DAY' },
    })
    const conflict = await prisma.plantDefinitionCareCadence.create({
      data: { plantDefinitionId: destination.id, activity: 'WATERING', interval: 5, unit: 'DAY' },
    })
    await draft('collection.definitions.merge', ids, true)
    await prisma.plantDefinitionCareCadence.delete({ where: { id: conflict.id } })
    const missing = { ...grants }
    delete missing['care.history.read']
    await prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(missing) },
    })
    await draft('collection.definitions.merge', ids, true)
    await prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(grants) },
    })
    await reviewed('collection.definitions.merge', ids)
    assert.equal(
      (await prisma.plantDefinitionCareCadence.findUniqueOrThrow({ where: { id: cadence.id } }))
        .plantDefinitionId,
      destination.id
    )
    assert.equal(
      (await prisma.plantInstance.findUniqueOrThrow({ where: { collectionId, id: linked.id } })).plantDefinitionId,
      destination.id
    )
    const type = await reviewed('collection.locations.types', { name: 'Area', abbreviation: 'AR' })
    const place = (code: string, parentLocationId: string | null = null) =>
      prisma.location.create({
        data: { collectionId, code, name: code, parentLocationId, locationTypeId: type.id },
      })
    const top = await place('TOP'),
      child = await place('CHILD', top.id),
      dest = await place('OTHER')
    await call('collection.locations.read', {})
    const loc = 'collection.locations.edit'
    await draft(loc, { ...target(top), fields: { parentLocationId: child.id } }, true)
    const relocate = { ...target(child), fields: { parentLocationId: dest.id, regenerateCode: true } }
    await prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: {
        grantsJson: JSON.stringify({
          ...grants,
          'plants.instances.read': [
            ...grants['plants.instances.read'],
            { type: 'location', ids: [top.id], includeDescendants: true },
          ],
        }),
      },
    })
    await draft(loc, relocate, true)
    await prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(grants) },
    })
    await reviewed(loc, relocate)
    const climate = { ...target(top), temperatureUnit: 'FAHRENHEIT', lightUnit: 'LUX' }
    await draft('collection.locations.climate', { ...climate, fields: { temperatureMax: 200 } }, true)
    await reviewed('collection.locations.climate', {
      ...climate,
      fields: { temperatureMin: 32, lightMin: 100, humidityMinPercent: 0 },
    })
    assert.equal(
      (await prisma.locationEnvironmentProfile.findUniqueOrThrow({ where: { locationId: top.id } }))
        .temperatureMinC,
      0
    )
    await call('collection.locations.compare', { locationId: top.id, kind: 'DEFINITION', id: def.id })
    const positioned = await plant(def.id, top.id)
    await draft(loc, { ...target(top), fields: { status: 'ARCHIVED' } }, true)
    await reviewed('collection.movement.unassign', {
      ...target(positioned),
      fromLocationId: top.id,
      removedFromLocation: true,
    })
    assert.equal(
      (await call('collection.movement.history', { id: positioned.id })).items[0].toLocationId,
      null
    )
    const tag = async (name: string) => {
      const { id } = await reviewed('collection.tags.edit', { name })
      return prisma.plantTag.findUniqueOrThrow({ where: { id } })
    }
    const green = await tag('Green'),
      leaf = await tag('Leaf')
    await reviewed('collection.tags.assign', { ...target(def), tagIds: [green.id] })
    await draft('collection.tags.assign', { ...target(def), tagIds: [] }, true)
    await reviewed('collection.tags.merge', { source: target(green), destination: target(leaf) })
    assert.deepEqual((await call('collection.tags.read', { definitionId: def.id })).assigned, [leaf.id])
    await call('collection.definitions.readiness', { id: def.id })
    await reviewed('collection.definitions.copy', {
      ...target(def),
      genus: 'Hoya',
      species: 'bella',
      hybridNotation: null,
      cultivarName: null,
    })
    const body = await reviewed('collection.authorities.edit', {
      name: 'Local registry',
      authorityType: 'REGISTRY',
      addRules: [{ rank: 'GENUS', taxonName: 'Hoya', priority: 1 }],
      addPublications: [{ name: 'Journal', url: null }],
    })
    await call('collection.authorities.read', {})
    await reviewed('collection.authorities.match', {
      ...target(def),
      selection: { mode: 'MANUAL', authorityId: body.id },
      registrationPublicationReference: 'page 12',
    })
    const globalDef = await prisma.plantDefinition.create({
      data: { isValidated: true, genus: 'Fixture', species: randomUUID() },
    })
    try {
      await draft('collection.definitions.submit', { ...target(globalDef), kind: 'DISPUTE' }, true)
      const grantKey = 'plants.definitions.read'
      await prisma.integrationAuthorization.update({
        where: { id: auth.id },
        data: {
          grantsJson: JSON.stringify({ ...grants, [grantKey]: [...grants[grantKey], { type: 'global' }] }),
        },
      })
      const detail = await sdk.callTool({ name: 'get_plant_definition', arguments: { id: globalDef.id } })
      assert.equal((detail.structuredContent as {updatedAt:string}).updatedAt, globalDef.updatedAt.toISOString())
      await reviewed('collection.definitions.submit', { ...target(globalDef), kind: 'DISPUTE' })
      await prisma.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(grants) },
      })
    } finally {
      await prisma.plantDefinition.delete({ where: { id: globalDef.id } })
    }
    const submit = await makeDef('pubicalyx')
    await reviewed('collection.definitions.submit', { ...target(submit), kind: 'NOMINATE' })
    await draft('collection.definitions.submit', { ...target(submit), kind: 'NOMINATE' }, true)
    const distributor = await reviewed('collection.directory.edit', {
      name: 'Shop',
      entry: { kind: 'DISTRIBUTOR', partyKind: 'ORGANIZATION', distributorType: 'MARKETPLACE' },
    })
    const shop = await prisma.distributor.findUniqueOrThrow({ where: { id: distributor.id } })
    await reviewed('collection.directory.status', { ...target(shop), kind: 'DISTRIBUTOR', active: false })
    await reviewed('collection.directory.status', {
      ...target(await prisma.distributor.findUniqueOrThrow({ where: { id: shop.id } })),
      kind: 'DISTRIBUTOR',
      active: true,
    })
    // This isolated database has no worker. Queue a real request but never call a provider.
    const settings = await prisma.aiCuratorSettings.findUnique({ where:{id:'global'} })
    const provider = process.env.OPENAI_API_KEY
    try {
      process.env.OPENAI_API_KEY = 'fixture'
      await prisma.collection.update({ where:{id:collectionId}, data:{aiFeaturesEnabled:true,aiCuratorEnabled:true} })
      await prisma.aiCuratorSettings.upsert({ where:{id:'global'}, create:{id:'global', enabled:true,deferredCurator:true}, update:{enabled:true,deferredCurator:true,model:'gpt-6-luna'} })
      const draftOp = 'collection.wishlist.draft'
      const input = { name:'Synthetic blue', maximum:'35', consentToResearch:true }
      await draft(draftOp, { ...input, consentToResearch:false }, true)
      delete process.env.OPENAI_API_KEY
      await draft(draftOp, input, true)
      process.env.OPENAI_API_KEY = 'fixture'
      const request = await draft(draftOp, input)
      await commit(draftOp, request.previewId, true)
      await approve(request.previewId)
      const {id} = await commit(draftOp, request.previewId)
      assert.equal((await reviewed(draftOp, input)).id, id)
      const result = await call(draftOp + '.read', {id})
      assert.equal(result.status,'QUEUED')
      assert.equal(result.proposal,null)
      const proposal = { identity:'Candidate', alternatives:['A','B'], aliases:[], confidence:'ambiguous', guidance:'Unverified', sources:['https://example.test/fixture'] }
      await prisma.aiCuratorJob.update({ where:{id},data:{status:'COMPLETED',completedAt:new Date(),resultSummary:JSON.stringify(proposal)} })
      assert.deepEqual((await call(draftOp + '.read',{id})).proposal,proposal)
      await prisma.aiCuratorJob.update({ where:{id},data:{targetEntityId:'different-owner'} })
      await call(draftOp + '.read', {id}, true)
      assert.equal(await prisma.plantDefinition.count({where:{collectionId, provisionalTaxon:input.name}}),0)
    } finally {
      if (provider === undefined) delete process.env.OPENAI_API_KEY
      else process.env.OPENAI_API_KEY = provider
      if (settings) await prisma.aiCuratorSettings.update({ where:{id:'global'}, data:{enabled:settings.enabled,deferredCurator:settings.deferredCurator,model:settings.model} })
      else await prisma.aiCuratorSettings.deleteMany({where:{id:'global'}})
    }
    const wish = await makeDef('nova')
    const seller = await prisma.seller.create({
      data: { collectionId, name: 'Seller', normalizedName: 'seller', kind: 'PERSON' },
    })
    const channel = await reviewed('collection.directory.edit', {
      name: 'Market stall',
      entry: { kind: 'STOREFRONT', sellerId: seller.id, distributorId: shop.id, storefrontType: 'OTHER' },
    })
    await reviewed('collection.wishlist.edit', {
      ...target(wish),
      fields: {
        acquisitionStatus: 'WISHLIST',
        idealPurchasePrice: '0',
        maximumPurchasePrice: '10',
        acquisitionResearchSummary: 'Provisional identification',
        preferredSellers: [{ sellerId: seller.id, sellerStorefrontId: channel.id }],
      },
    })
    const wanted = await call('collection.wishlist.read', { id: wish.id })
    assert.equal(wanted.idealPurchasePrice, '0')
    assert.equal(wanted.acquisitionResearchSummary, 'Provisional identification')
    const clear = { id: wish.id, expectedUpdatedAt: wanted.updatedAt, fields: { acquisitionResearchSummary: null } }
    await draft('collection.wishlist.edit', clear, true)
    await reviewed('collection.wishlist.edit', { ...clear, confirmClear: true })
    await draft('collection.wishlist.edit', { ...clear, confirmClear: true }, true)
    const cleared = await call('collection.wishlist.read', { id: wish.id })
    assert.equal(cleared.acquisitionResearchSummary, null)
    assert.equal(cleared.maximumPurchasePrice, '10')
    assert.deepEqual(cleared.preferredSellers, wanted.preferredSellers)
    const intentAudit = await prisma.auditLog.findFirstOrThrow({
      where: { collectionId, entityId: wish.id, entityType: 'PLANT_DEFINITION', action:'UPDATE' },
      orderBy: { createdAt:'desc' },
    })
    assert.deepEqual(JSON.parse(intentAudit.metadata!).changes, { acquisitionResearchSummary: { before:'Provisional identification', after:null } })
    const item = { id: wish.id, expectedUpdatedAt: cleared.updatedAt }
    await reviewed('collection.wishlist.research', {
      ...item,
      date: '2025-01-01',
      entry: { kind: 'RESEARCH', title: 'Reference', body: 'test', urls: ['https://example.test'] },
    })
    await reviewed('collection.wishlist.research', {
      ...item,
      date: '2025-01-01',
      entry: { kind: 'OBSERVATION', vendor: 'Shop', observedPrice: '5', currency: 'USD', observed: true },
    })
    const purchase = await prisma.plantAcquisitionRecord.create({
      data: {
        collectionId,
        plantDefinitionId: wish.id,
        plantInstances: { create: { plantInstanceId: (await plant(wish.id)).id } },
      },
    })
    await reviewed('collection.wishlist.fulfill', { ...item, purchase: target(purchase) })
    const vendor = (name: string) =>
      prisma.source.create({
        data: { collectionId, name, normalizedName: name, kind: 'PERSON', sourceType: 'BREEDER' },
      })
    const old = await vendor('First'),
      kept = await vendor('Second')
    const link = await prisma.acquisitionSource.create({
      data: {
        collectionId,
        acquisitionRecordId: purchase.id,
        sourceId: old.id,
        role: 'BREEDER',
        isPrimary: true,
      },
    })
    await reviewed('collection.directory.merge', {
      kind: 'SOURCE',
      source: target(old),
      destination: target(kept),
    })
    const newLink = await prisma.acquisitionSource.findUniqueOrThrow({ where: { id: link.id } })
    assert(newLink.isPrimary && newLink.sourceId === kept.id)
    const recipient = await prisma.user.create({
      data: {
        email: randomUUID() + '@example.test',
        passwordHash: 'disabled',
        twoFactor: { create: { enabledAt: new Date(), secretCiphertext: 'fixture' } },
      },
    })
    const partner = await prisma.collection.create({
      data: {
        name: 'Destination',
        slug: randomUUID(),
        visibility: 'PRIVATE',
        memberships: {
          create: [
            { userId: recipient.id, role: 'GARDENER', status: 'ACTIVE' },
            { userId: user.id, role: 'MANAGER', status: 'ACTIVE' },
          ],
        },
      },
    })
    const pair = await prisma.collectionTransferConnection.create({
      data: {
        sourceCollectionId: coll.id,
        targetCollectionId: partner.id,
        status: 'ACTIVE',
        requestedById: user.id,
        respondedById: recipient.id,
      },
    })
    const offer = 'collection.transfer.offer',
      respond = 'collection.transfer.respond'
    const packet = { ...target(await plant()), connectionId: pair.id }
    const request = async () => {
      const { id } = await reviewed(offer, packet)
      return target(await prisma.plantTransferRequest.findUniqueOrThrow({ where: { id } }))
    }
    await call('collection.transfer.history', { direction: 'OUTGOING' })
    await reviewed('collection.transfer.withdraw', await request())
    const outgoing = await request()
    const token2 = 'axil_' + randomUUID()
    const targetPermissions = JSON.stringify(grants).replaceAll(coll.id, partner.id)
    const authorization = await prisma.integrationAuthorization.create({
      data: {
        userId: recipient.id,
        clientId: client.id,
        grantsJson: targetPermissions,
        tokenHash: hashToken(token2),
        expiresAt: new Date(Date.now() + 600000),
      },
    })
    const receiver = new Client({ name: 'Recipient', version: '1' })
    await receiver.connect(
      new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
        requestInit: { headers: { ...headers, authorization: 'Bearer ' + token2 } },
        fetch: async (input, init) => mcpRequest(new Request(input, init)),
      })
    )
    try {
      collectionId = partner.id
      await prisma.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: targetPermissions },
      })
      await draft(respond, { ...outgoing, decision: 'ACCEPT' }, true)
      await prisma.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(grants) },
      })
      headers.authorization = 'Bearer ' + token2
      connectionSdk = receiver
      const accept = { ...outgoing, decision: 'ACCEPT' }
      const awaiting = await draft(respond, accept)
      await approve(awaiting.previewId)
      await prisma.collectionTransferConnection.update({
        where: { id: pair.id },
        data: { status: 'BLOCKED' },
      })
      await commit(respond, awaiting.previewId, true)
      await prisma.collectionTransferConnection.update({ where: { id: pair.id }, data: { status: 'ACTIVE' } })
      await reviewed(respond, { ...outgoing, decision: 'DECLINE' })
      headers.authorization = 'Bearer ' + token
      connectionSdk = sdk
      collectionId = coll.id
      const next = await request()
      headers.authorization = 'Bearer ' + token2
      connectionSdk = receiver
      collectionId = partner.id
      await reviewed(respond, { ...next, decision: 'ACCEPT' })
      await draft(respond, { ...next, decision: 'ACCEPT' }, true)
      assert.equal(await prisma.plantInstance.count({ where: { collectionId: partner.id } }), 1)
      assert.equal(
        (await prisma.plantInstance.findUniqueOrThrow({ where: { collectionId: coll.id, id: packet.id } })).status,
        'ARCHIVED'
      )
    } finally {
      await receiver.close()
      await prisma.integrationAuthorization.update({
        where: { id: authorization.id },
        data: { revokedAt: new Date() },
      })
    }
    // Run the scoped Watch fixture too. All collection operations must be exercised.
    const watch = await watchFixture()
    try {
      await checkWatch(watch)
      for (const id of watch.exercised) exercised.add(id)
    } finally {
      await watch.close()
    }
    assert.deepEqual(
      operations.filter((o) => o.id.startsWith('collection.') && !exercised.has(o.id)).map((o) => o.id),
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
