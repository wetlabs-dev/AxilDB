import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { grantedTools } from '../lib/integrations/mcp'
import { operations, operationMetadata } from '../lib/integrations/registry'
import { validateGrants, type IntegrationContext } from '../lib/integrations/authorization'
import { openApiDocument } from '../lib/integrations/openapi'

// Ignore presentation annotations only on schemas. Property names such as
// "title" and "description" are part of the wire contract.
type Schema = {
  properties?: Record<string, Schema>
  oneOf?: Schema[]
  required?: string[]
  pattern?: string
  default?: unknown
  const?: string
}
function shape(value: unknown, map = false): unknown {
  if (Array.isArray(value)) return value.map((x) => shape(x))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .filter(([k]) => map || !['$schema', 'description', 'title'].includes(k))
      .map(([k, v]) => [k, shape(v, !map && ['properties', '$defs', 'patternProperties'].includes(k))])
  )
}
function discovery(id: string, input: Schema) {
  const schema = structuredClone(input)
  if (id === 'care.accessions.query') {
    const genus = schema.properties!.genus
    assert.equal(genus.pattern, String.raw`^[\p{L} -]+$`)
    delete genus.pattern
  }
  if (id === 'products.create' || id === 'products.update') {
    const branches = schema.oneOf!
    if (id === 'products.create') {
      const productType = branches[0].properties!.fields.properties!.productType
      assert.equal(productType.default, 'OTHER')
      delete productType.default // applied only after the product kind is validated
    }
    const kinds = branches.map((x) => x.properties!.kind.const)
    assert.deepEqual(kinds, ['FERTILIZER', 'TREATMENT'])
    const common = branches.map(({ properties, ...rest }) => {
      const { kind: _kind, fields: _fields, ...shared } = properties!
      return { ...rest, properties: shared }
    })
    assert.deepEqual(shape(common[0]), shape(common[1]))
    return {
      ...common[0],
      properties: {
        ...common[0].properties,
        kind: { type: 'string', enum: kinds },
        fields: { anyOf: branches.map((x) => x.properties!.fields) },
      },
    }
  }
  return schema
}
async function main() {
  process.env.NEXT_PUBLIC_APP_URL = 'https://axildb.example.test'
  const ids = operations.map((o) => o.id)
  const context: IntegrationContext = {
    authorizationId: 'test',
    clientId: 'fixture',
    user: { id: 'fixture', email: 'test@example.test', role: 'USER' },
    maxPermissions: ids,
    disabledOperations: [],
    grants: {},
  }
  assert.equal([...grantedTools(context)].length, 0)
  context.grants = validateGrants(
    Object.fromEntries(
      operations.map((o) => [
        o.id,
        [
          o.supportedScopes.includes('collection')
            ? { type: 'collection', ids: ['fixture'] }
            : { type: 'self' },
        ],
      ])
    ),
    ids
  )
  const server = new McpServer({ name: 'compatibility', version: '1' })
  const client = new Client({ name: 'compatibility', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  try {
    for (const { op, config } of grantedTools(context))
      server.registerTool(op.mcp.toolName, config, async () => {
        throw Error('Discovery only')
      })
    await server.connect(a)
    await client.connect(b)
    const tools = (await client.listTools()).tools
    assert.equal(tools.length, ids.length)
    const doc = openApiDocument()
    const snapshot: { sha256: string; operation: string }[] = []
    for (const op of operations) {
      const tool = tools.find((t) => t.name === op.mcp.toolName)!
      const meta = operationMetadata(op)
      assert.equal(op.defaultGrant, false)
      assert.deepEqual(
        shape(tool.inputSchema),
        shape(discovery(op.id, meta.inputSchema as Schema)),
        op.id + ' SDK input'
      )
      assert.deepEqual(shape(tool.outputSchema), shape(meta.outputSchema), op.id + ' SDK output')
      const route = doc.paths[op.path][op.method.toLowerCase()] as {
        operationId: string
        parameters: unknown
        requestBody?: unknown
        responses: Record<string, unknown>
      }
      assert.equal(route.operationId, op.id)
      const wire = shape([
        op.permission,
        op.method,
        op.path,
        op.mcp.toolName,
        op.accessType,
        op.confirmation,
        op.supportedScopes,
        route.parameters,
        route.requestBody,
        route.responses['200'],
        tool.inputSchema,
        tool.outputSchema,
      ])
      snapshot.push({
        sha256: createHash('sha256').update(JSON.stringify(wire)).digest('hex'),
        operation: op.id,
      })
    }
    const dir = 'docs/integrations/coverage/'
    const file = dir + 'compatibility.json'
    const baseline = JSON.parse(readFileSync(dir + 'vi-c-released.json', 'utf8')) as Record<string, string>
    const migration = readFileSync(dir + 'compatibility.md', 'utf8')
    for (const id of ids) assert(Object.hasOwn(baseline, id), 'Append the new release identity for ' + id)
    for (const [id, identity] of Object.entries(baseline)) {
      const op = operations.find((x) => x.id === id)
      if (!op || identity !== [op.permission, op.method, op.path, op.mcp.toolName].join(' ')) {
        const notice = migration.split('## Migration · ' + id + '\n')[1]?.split('\n## ')[0]
        assert(
          notice?.includes('Replacement') &&
            notice.includes('Existing grants') &&
            notice.includes('Transition date'),
          'Missing migration notice for ' + id
        )
        const [permission, , , name] = identity.split(' ')
        assert(
          !operations.some((x) => x.id !== id && (x.permission === permission || x.mcp.toolName === name)),
          'Retired permission or tool reused: ' + id
        )
      }
    }
    snapshot.sort((a, b) => (a.operation < b.operation ? -1 : a.operation > b.operation ? 1 : 0))
    if (process.argv.includes('--snapshot')) writeFileSync(file, JSON.stringify(snapshot, null, 2) + '\n')
    assert.deepEqual(
      snapshot,
      JSON.parse(readFileSync(file, 'utf8')),
      'Review the changed wire contracts before refreshing the snapshot'
    )
    console.log(
      'SDK nested schemas, REST snapshot and released identities passed for',
      tools.length,
      'tools.'
    )
  } finally {
    await client.close()
    await server.close()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
