// Assessment probe. Only a disposable local fixture, never a production token.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { hashToken } from '../lib/auth'
import { prisma } from '../lib/prisma'
import { validateGrants } from '../lib/integrations/authorization'
import { operations } from '../lib/integrations/registry'
import { restRequest } from '../lib/integrations/rest'
import { mcpRequest } from '../lib/integrations/mcp'

const url = new URL(process.env.DATABASE_URL || '')
assert.equal(url.host, '127.0.0.1:55445')
assert.equal(url.pathname, '/axildb_integrations')
const base = 'https://axildb.example.test'
process.env.NEXT_PUBLIC_APP_URL = base
// Each request is exercised twice in this isolated fixture. Default limits are tested in check-integrations-db.
process.env.AXILDB_INTEGRATION_RATE_LIMIT = '750'

export async function fixture() {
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
    const collectionId = coll.id,
      connectionSdk = sdk
    const reason = 'Reviewed fixture record'
    const exercised = new Set<string>()
    async function call(op: string, data: object, denied = false) {
      const body = op.startsWith('account.preferences.') ? {...data} : { collectionId, ...data }
      const path = operations.find((o) => o.id === op)!.path.slice('/api/v1/'.length)
      const reply = await restRequest(
        new Request(base + '/api/v1/' + path, { method: 'POST', headers, body: JSON.stringify(body) }),
        path.split('/')
      )
      const json = await reply.json()
      const mcp = await connectionSdk.callTool({ name: op.replaceAll('.', '_'), arguments: body })
      if (denied) {
        assert(
          [400, 403, 404, 409, 422].includes(reply.status) && mcp.isError,
          op + ' should fail ' + JSON.stringify(json)
        )
      } else {
        assert.equal(reply.status, 200, op + JSON.stringify(json))
        assert(!mcp.isError, op + JSON.stringify(mcp.content))
        assert.deepEqual(mcp.structuredContent, json)
        if (typeof json.data === 'string' && json.sha256 && json.mimeType) {
          const part = (mcp.content as Array<{type:string;data?:string;resource?:{blob:string;uri:string}}>)[1]
          if(json.mimeType==='image/jpeg'){
            assert.equal(part.type,'image')
            assert.equal(part.data,json.data)
          }else{
            assert.equal(part.type,'resource')
            assert.equal(part.resource?.uri,'urn:sha256:'+json.sha256)
            assert.equal(part.resource?.blob,json.data)
          }
          assert.equal((await import('node:crypto')).createHash('sha256').update(Buffer.from(json.data,'base64')).digest('hex'),json.sha256)
        }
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

    const def = await prisma.plantDefinition.create({
      data: { collectionId, genus: 'Hoya', species: 'carnosa' },
    })
    const plant = await prisma.plantInstance.create({
      data: { collectionId, plantDefinitionId: def.id, plantId: randomUUID(), instanceType: 'MOTHER' },
    })
    return {
      user,
      coll,
      collectionId,
      auth,
      grants,
      def,
      plant,
      prisma,
      sdk,
      request: (path: string, init:RequestInit) => restRequest(new Request(base + '/api/v1/' + path, {...init,headers}),path.split('?')[0].split('/')),
      call,
      draft,
      approve,
      commit,
      reviewed,
      target,
      exercised,
      async close() {
        await sdk.close()
        await prisma.integrationAuthorization.update({
          where: { id: auth.id },
          data: { revokedAt: new Date() },
        })
        await prisma.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } })
      },
    }
  } catch (e) {
    await sdk.close()
    throw e
  }
}
export type Fixture = Awaited<ReturnType<typeof fixture>>
export function runFixture(test: (f: Fixture) => Promise<void>) {
  fixture()
    .then(async (f) => {
      try {
        await test(f)
        console.log('REST and MCP checks passed for', f.exercised.size, 'operations')
      } finally {
        await f.close()
      }
    })
    .catch((error) => {
      console.error(error)
      process.exitCode = 1
    })
    .finally(() => prisma.$disconnect())
}
