import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { prisma } from '../lib/prisma'
import { hashToken } from '../lib/auth'
import { operations } from '../lib/integrations/registry'
import { restRequest } from '../lib/integrations/rest'
import { mcpRequest } from '../lib/integrations/mcp'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const url = new URL(process.env.DATABASE_URL || '')
assert(
  ['localhost', '127.0.0.1'].includes(url.hostname) &&
    url.port === '55445' &&
    url.pathname === '/axildb_integrations',
  'Disposable test database required'
)
process.env.NEXT_PUBLIC_APP_URL = 'https://axildb.example.test'
for (const key of [
  'AXILDB_INTEGRATION_RATE_LIMIT',
  'AXILDB_INTEGRATION_USER_RATE_LIMIT',
  'AXILDB_INTEGRATION_CLIENT_RATE_LIMIT',
  'AXILDB_INTEGRATION_INCOMING_RATE_LIMIT',
])
  process.env[key] = '100000'
const base = process.env.NEXT_PUBLIC_APP_URL
async function main() {
  const suffix = randomUUID(),
    token = `axil_${randomUUID()}`
  const user = await prisma.user.create({
    data: {
      email: `workflow-${suffix}@example.test`,
      passwordHash: 'not-a-password',
      twoFactor: {
        create: { secretCiphertext: 'test-only', enabledAt: new Date() },
      },
      emailPreference: { create: { timezone: 'America/New_York' } },
    },
  })
  const collection = await prisma.collection.create({
    data: {
      name: 'Workflow test',
      slug: `workflow-${suffix}`,
      visibility: 'PRIVATE',
      memberships: {
        create: { userId: user.id, role: 'GARDENER', status: 'ACTIVE' },
      },
    },
  })
  const other = await prisma.collection.create({
    data: { name: 'Denied', slug: `denied-${suffix}`, visibility: 'PRIVATE' },
  })
  const client = await prisma.integrationClient.create({
    data: {
      name: 'Workflow fixture',
      type: 'PERSONAL',
      maxPermissions: JSON.stringify(operations.map((o) => o.id)),
    },
  })
  const grants = Object.fromEntries(
    operations.map((o) => [
      o.id,
      [
        o.supportedScopes.includes('collection')
          ? { type: 'collection', ids: [collection.id] }
          : { type: 'self' },
      ],
    ])
  )
  const auth = await prisma.integrationAuthorization.create({
    data: {
      userId: user.id,
      clientId: client.id,
      tokenHash: hashToken(token),
      grantsJson: JSON.stringify(grants),
      expiresAt: new Date(Date.now() + 86400000),
    },
  })
  const call = async (
    path: string,
    body?: unknown,
    bearer: string | null = token
  ) => {
    const res = await restRequest(
      new Request(`${base}/api/v1/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
          'Content-Type': 'application/json',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      path.split('?')[0].split('/')
    )
    return { status: res.status, data: await res.json() }
  }
  const check = async (path: string, body: unknown, status = 200) => {
    const result = await call(path, body)
    assert.equal(result.status, status, JSON.stringify(result))
    return result.data
  }
  const approve = async (id: string) =>
    prisma.integrationMutationPreview.update({
      where: { id },
      data: { approvedAt: new Date() },
    })
  const setGrants = async (value: unknown) =>
    prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(value) },
    })
  try {
    await prisma.integrationPolicy.upsert({
      where: { id: 'default' },
      create: { enabled: true },
      update: { enabled: true, disabledOperations: '[]' },
    })
    const type = await prisma.locationType.create({
      data: { collectionId: collection.id, name: 'Room', abbreviation: 'RM' },
    })
    const source = await prisma.location.create({
      data: {
        collectionId: collection.id,
        locationTypeId: type.id,
        name: 'Source',
        code: 'SOURCE',
      },
    })
    const destination = await prisma.location.create({
      data: {
        collectionId: collection.id,
        locationTypeId: type.id,
        name: 'Destination',
        code: 'DEST',
      },
    })
    const definition = await prisma.plantDefinition.create({
      data: { collectionId: collection.id, genus: 'Hoya', species: 'test' },
    })
    const plants = []
    for (let i = 0; i < 3; i++)
      plants.push(
        await prisma.plantInstance.create({
          data: {
            collectionId: collection.id,
            plantId: `REL-${i}`,
            plantDefinitionId: definition.id,
            currentLocationId: source.id,
            instanceType: 'ACQUIRED',
            status: 'ACTIVE',
          },
        })
      )
    const sdk = new Client({ name: 'relational-tests', version: '1' }),
      transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
        fetch: async (input, init) => mcpRequest(new Request(input, init)),
      })
    await sdk.connect(transport)
    const baseInput = {
      collectionId: collection.id,
      plantInstanceId: plants[0].id,
    }
    const query = new URLSearchParams(baseInput).toString()
    const physical = {
      ...baseInput,
      occurredAt: '2025-02-01T00:00:00.000Z',
      reportedByUser: true,
      idempotencyKey: randomUUID(),
    }
    const start = 'botany/blooms/start'
    await check(start, { ...physical, reportedByUser: false }, 400)
    await check(start, { ...physical, collectionId: other.id }, 404)
    const first = await check(start, physical)
    assert.deepEqual(
      (await sdk.callTool({ name: 'botany_blooms_start', arguments: physical }))
        .structuredContent,
      first
    )
    const second = await check(start, {
      ...physical,
      idempotencyKey: randomUUID(),
    })
    assert.notEqual(first.id, second.id)
    assert.equal(
      (await check('botany/blooms/read?' + query, undefined)).items.length,
      2
    )
    const change = {
      ...physical,
      idempotencyKey: randomUUID(),
      bloomId: first.id,
      expectedUpdatedAt: first.updatedAt,
      stage: 'PEAK',
      flowerCount: 3,
    }
    await check(
      'botany/blooms/update',
      { ...change, occurredAt: '2024-01-01T00:00:00.000Z' },
      409
    )
    const peak = await check('botany/blooms/update', change)
    await check(
      'botany/blooms/update',
      { ...change, stage: 'CLOSE', idempotencyKey: randomUUID() },
      409
    )
    await check('botany/blooms/update', {
      ...change,
      stage: 'CLOSE',
      expectedUpdatedAt: peak.updatedAt,
      idempotencyKey: randomUUID(),
    })
    const preview = 'botany/propagations/preview',
      commit = 'botany/propagations/commit'
    const crossing = {
      ...physical,
      idempotencyKey: randomUUID(),
      childCount: 2,
      method: 'SEED',
      pollenParentId: plants[1].id,
      childDefinitionId: definition.id,
      locationId: destination.id,
    }
    await check(preview, { ...crossing, method: 'CUTTING' }, 400)
    await check(preview, { ...crossing, pollenParentId: plants[0].id }, 400)
    await check(preview, { ...crossing, locationId: 'missing' }, 404)
    const stale = await check(preview, {
      ...crossing,
      idempotencyKey: randomUUID(),
    })
    await approve(stale.previewId)
    await prisma.plantInstance.update({
      where: { id: plants[1].id },
      data: { plantId: 'UPDATED' },
    })
    await check(
      commit,
      { previewId: stale.previewId, idempotencyKey: randomUUID() },
      409
    )
    const plan = await check(preview, crossing)
    const key = { previewId: plan.previewId, idempotencyKey: randomUUID() }
    await check(commit, key, 409)
    await approve(plan.previewId)
    const reduced = { ...grants }
    delete reduced['locations.read']
    await setGrants(reduced)
    await check(commit, key, 403)
    await setGrants(grants)
    const [a, b] = await Promise.all([check(commit, key), check(commit, key)])
    assert.deepEqual(a, b)
    assert.equal(
      new Set(a.children.map((p: { plantId: string }) => p.plantId)).size,
      2
    )
    const child = { ...baseInput, plantInstanceId: a.children[0].id }
    const graph = await check(
      'botany/lineage/read?' + new URLSearchParams(child),
      undefined
    )
    assert.equal(graph.nodes.length, 3)
    assert.deepEqual(graph.edges.map((e: { role: string }) => e.role).sort(), [
      'POLLEN_PARENT',
      'SEED_PARENT',
    ])
    assert.deepEqual(
      (await sdk.callTool({ name: 'botany_lineage_read', arguments: child }))
        .structuredContent,
      graph
    )
    const history = await check('botany/propagations/read?' + query, undefined)
    await check('botany/propagations/outcome', {
      ...baseInput,
      eventId: a.eventId,
      expectedUpdatedAt: history.items[0].updatedAt,
      reportedByUser: true,
      outcome: 'FAILED',
      idempotencyKey: randomUUID(),
    })
    assert.equal(
      (
        await check(
          'botany/accessions/read?' + new URLSearchParams(child),
          undefined
        )
      ).status,
      'ACTIVE'
    )
    await check('botany/sports/read?' + query, undefined)
    const germinate = {
      ...child,
      stage: 'GERMINATED',
      reportedByUser: true,
      occurredAt: '2025-03-01T00:00:00.000Z',
      idempotencyKey: randomUUID(),
      expectedUpdatedAt: (
        await check(
          'botany/accessions/read?' + new URLSearchParams(child),
          undefined
        )
      ).updatedAt,
    }
    const germinated = await check('botany/accessions/milestone', germinate)
    const established = await check('botany/accessions/milestone', {
      ...germinate,
      stage: 'ESTABLISHED',
      newType: 'PROPAGATION',
      expectedUpdatedAt: germinated.updatedAt,
      idempotencyKey: randomUUID(),
    })
    assert.equal(established.instanceType, 'PROPAGATION')
    const link = history.items[0].parents.find(
      (p: { parentRole: string }) => p.parentRole === 'POLLEN_PARENT'
    )
    const fix = {
      collectionId: collection.id,
      eventId: a.eventId,
      linkId: link.id,
      originalParentId: plants[1].id,
      replacementParentId: plants[2].id,
      reason: 'Verified paper record',
      idempotencyKey: randomUUID(),
    }
    await check(
      'botany/parentage/preview',
      { ...fix, replacementParentId: child.plantInstanceId },
      409
    )
    const [changeA, changeB] = await Promise.all([
      check('botany/parentage/preview', fix),
      check('botany/parentage/preview', {
        ...fix,
        idempotencyKey: randomUUID(),
      }),
    ])
    await approve(changeA.previewId)
    await approve(changeB.previewId)
    const fixes = await Promise.all(
      [changeA, changeB].map((row) =>
        call('botany/parentage/commit', {
          previewId: row.previewId,
          idempotencyKey: randomUUID(),
        })
      )
    )
    assert.equal(
      fixes.filter((r) => r.status === 200).length,
      1,
      JSON.stringify(fixes)
    )
    assert.equal(
      await prisma.auditLog.count({
        where: { collectionId: collection.id, entityId: a.eventId, action: 'CORRECT_PARENTAGE' },
      }),
      1
    )
    await check(
      'botany/definitions/registration?' +
        new URLSearchParams({
          collectionId: collection.id,
          definitionId: definition.id,
        }),
      undefined
    )
    await check('botany/sports/report', {
      ...baseInput,
      observation: 'Reported leaf variation',
      reportedByUser: true,
      idempotencyKey: randomUUID(),
    })
    assert.equal(
      (await check('botany/blooms/read?' + query + '&state=OPEN', undefined))
        .items.length,
      1
    )
    const clone = await check(preview, {
      ...physical,
      method: 'CUTTING',
      childCount: 1,
      childDefinitionId: definition.id,
      idempotencyKey: randomUUID(),
    })
    await approve(clone.previewId)
    const created = await check(commit, {
      previewId: clone.previewId,
      idempotencyKey: randomUUID(),
    })
    await check('botany/sports/observe', {
      ...baseInput,
      propagationEventId: created.eventId,
      reportedByUser: true,
      propagatedTrue: true,
      generationNumber: 3,
      idempotencyKey: randomUUID(),
    })
    assert.equal(
      (await check('botany/sports/read?' + query, undefined)).sportStatus,
      'SUSPECTED'
    )
    const promotion = await check('botany/cultivars/preview', {
      ...baseInput,
      cultivarName: 'Fixture Epiphyte',
      idempotencyKey: randomUUID(),
    })
    const approvePromotion = {
      previewId: promotion.previewId,
      idempotencyKey: randomUUID(),
    }
    await check('botany/cultivars/commit', approvePromotion, 409)
    await approve(promotion.previewId)
    const result = await check('botany/cultivars/commit', approvePromotion)
    const registration = await check(
      'botany/definitions/registration?' +
        new URLSearchParams({
          collectionId: collection.id,
          definitionId: result.ids[1],
        }),
      undefined
    )
    assert.equal(registration.registrationStatus, null)
    assert.equal(registration.cultivarName, 'Fixture Epiphyte')
    for (const option of [
      { unknownPollen: true, pollenParentId: undefined },
      { selfPollination: true, pollenParentId: plants[0].id },
    ]) {
      const plan = await check(preview, {
        ...crossing,
        ...option,
        childCount: 1,
        idempotencyKey: randomUUID(),
      })
      await approve(plan.previewId)
      const creation = await check(commit, {
        previewId: plan.previewId,
        idempotencyKey: randomUUID(),
      })
      const parentage = await prisma.parentageLink.findMany({
        where: { propagationEventId: creation.eventId },
      })
      assert.equal(parentage.length, option.unknownPollen ? 1 : 2)
    }
    const retirement = 'botany/retirement/preview'
    const target = { ...baseInput, plantInstanceId: plants[2].id }
    const info = await check(
      'botany/accessions/read?' + new URLSearchParams(target),
      undefined
    )
    await check(
      'botany/provenance/read?' + new URLSearchParams(target),
      undefined
    )
    await check(
      retirement,
      {
        ...physical,
        expectedUpdatedAt: info.updatedAt,
        reason: 'LOST',
        idempotencyKey: randomUUID(),
      },
      409
    )
    const archive = await check(retirement, {
      ...target,
      expectedUpdatedAt: info.updatedAt,
      reason: 'LOST',
      reportedByUser: true,
      occurredAt: '2025-03-01T00:00:00.000Z',
      idempotencyKey: randomUUID(),
    })
    await approve(archive.previewId)
    await check('botany/retirement/commit', {
      previewId: archive.previewId,
      idempotencyKey: randomUUID(),
    })
    const archivedGraph = await check(
      'botany/lineage/read?' + new URLSearchParams(child),
      undefined
    )
    assert.equal(
      archivedGraph.nodes.find(
        (p: { id: string }) => p.id === target.plantInstanceId
      ).status,
      'ARCHIVED'
    )
    await sdk.close()
    console.log(
      'Botanical lifecycle, approval, idempotency, cross-scope denial and MCP parity passed.'
    )
  } finally {
    await prisma.integrationMutationReceipt.deleteMany({
      where: { authorizationId: auth.id },
    })
    await prisma.integrationMutationPreview.deleteMany({
      where: { authorizationId: auth.id },
    })
    await prisma.integrationClient.delete({ where: { id: client.id } })
    await prisma.user.update({
      where: { id: user.id },
      data: { disabledAt: new Date() },
    })
  }
}
main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
