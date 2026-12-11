import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { operations, validateRegistry, operationMetadata } from '../lib/integrations/registry'
import { permissionScopes, validateGrants, visibleCollections, type IntegrationContext } from '../lib/integrations/authorization'
import { IntegrationError, querySchema, resourceScopeSchema } from '../lib/integrations/contracts'
import { readBoundedJson, problem } from '../lib/integrations/security'
import { openApiDocument } from '../lib/integrations/openapi'
import { canViewCollection, type CollectionContext } from '../lib/collections'

async function main() {
  process.env.NEXT_PUBLIC_APP_URL = 'https://axildb.example.test'
  validateRegistry()
  assert.throws(() => validateRegistry([...operations, operations[0]]))
  for (const patch of [{ handler: 'missing' }, { description: '' }, { supportedScopes: ['unknown'] }, { inputSchema: undefined }, { defaultGrant: true }, { mcp: { ...operations[0].mcp, toolName: '$bad' } }]) {
    assert.throws(() => validateRegistry([{ ...operations[0], ...patch } as typeof operations[number]]))
  }
  assert.throws(() => validateRegistry([operations[0], { ...operations[1], path: operations[0].path }]))
  const context: IntegrationContext = { authorizationId: 'grant', clientId: 'client', user: { id: 'user', email: 'test@example.test', role: 'USER' }, grants: {}, maxPermissions: operations.map(op => op.permission), disabledOperations: [] }
  for (const op of operations) {
    assert.throws(() => permissionScopes(context, op), IntegrationError)
    assert.ok(['GET','POST'].includes(op.method))
    assert.equal(op.mcp.annotations.readOnlyHint, op.accessType === 'read')
    assert.equal(op.defaultGrant, false)
    assert.ok(openApiDocument().paths[op.path][op.method.toLowerCase()])
    assert.ok(operationMetadata(op).inputSchema)
    assert.ok(openApiDocument().paths[op.path])
    const scopes = [{ type: op.supportedScopes[0], ...(['location','collection','resource'].includes(op.supportedScopes[0]) ? { ids: ['target'] } : {}), ...(op.supportedScopes[0] === 'location' ? { includeDescendants: false } : {}) }]
    const grants = validateGrants({ [op.permission]: scopes }, context.maxPermissions)
    assert.ok(permissionScopes({ ...context, grants }, op))
    assert.throws(() => permissionScopes({ ...context, grants, maxPermissions: [] }, op))
    assert.throws(() => permissionScopes({ ...context, grants, disabledOperations: [op.id] }, op))
  }
  assert.throws(() => validateGrants({ 'future.write': [{ type: 'site' }] }, ['future.write']))
  assert.throws(() => validateGrants({ 'account.profile.read': [{ type: 'site' }] }, context.maxPermissions))
  assert.equal(querySchema.safeParse({ limit: 101 }).success, false)
  assert.equal(querySchema.safeParse({ offset: -1 }).success, false)
  assert.equal(querySchema.safeParse({ injected: 'x' }).success, false)
  assert.equal(resourceScopeSchema.safeParse({ type: 'collection', ids: [] }).success, false)
  assert.equal(resourceScopeSchema.safeParse({ type: 'site', ids: ['oops'] }).success, false)
  // The new query predicate and the existing UI rule agree on all role/visibility cases.
  for (const role of ['USER', 'SERVER_ADMIN']) for (const visibility of ['PUBLIC', 'PRIVATE']) for (const status of ['ACTIVE', 'ARCHIVED']) for (const memberRole of ['VIEWER','LOGGER','GARDENER','MANAGER','OWNER','ADMIN','invalid']) for (const memberStatus of ['ACTIVE','REMOVED']) {
    const user = { ...context.user, role }
    const allowed = canViewCollection(user, { collection: { visibility, status }, membership: { role: memberRole, status: memberStatus } } as CollectionContext)
    const expected = status !== 'ARCHIVED' && (role === 'SERVER_ADMIN' || visibility === 'PUBLIC' || memberStatus === 'ACTIVE' && memberRole !== 'invalid')
    assert.equal(allowed, expected)
    assert.ok(visibleCollections(user))
  }
  const response = problem(new Error('secret sql password'))
  assert.equal(response.status, 500); assert.ok(!(await response.text()).includes('secret'))
  await assert.rejects(readBoundedJson(new Request('https://example.test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })), (error: unknown) => error instanceof IntegrationError && error.status === 400)
  await assert.rejects(readBoundedJson(new Request('https://example.test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify('x'.repeat(70000)) })), (error: unknown) => error instanceof IntegrationError && error.status === 413)
  const routes = readdirSync('app/api/v1', { recursive: true }).filter(path => String(path).endsWith('route.ts'))
  assert.deepEqual(routes, ['[...operation]/route.ts'], 'Only registry dispatcher may expose external functional routes')
  assert.ok(readFileSync('app/api/v1/[...operation]/route.ts', 'utf8').includes('restRequest'))
  console.log(`Integration unit checks passed: ${operations.length} registry contracts, default deny, invalid scopes, validation, visibility parity, body limits and error sanitization.`)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
