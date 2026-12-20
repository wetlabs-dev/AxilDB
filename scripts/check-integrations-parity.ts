// Assessment probe. Only a disposable local fixture, never a production token.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { hashToken } from '../lib/auth'
import { prisma } from '../lib/prisma'
import { permissionScopes, validateGrants } from '../lib/integrations/authorization'
import { grouping, validateGroups } from '../lib/integrations/permission-groups'
import { operations } from '../lib/integrations/registry'
import { restRequest } from '../lib/integrations/rest'
import { mcpRequest } from '../lib/integrations/mcp'
import { recipeOutput } from '../lib/integrations/workflow-contracts'
import { labelFormatOptions } from '../lib/plant-labels'

const url = new URL(process.env.DATABASE_URL || '')
assert.equal(url.host, '127.0.0.1:55445')
assert.equal(url.pathname, '/axildb_integrations')
const base = 'https://axildb.example.test'
process.env.NEXT_PUBLIC_APP_URL = base

type Shape = { properties?: Record<string, unknown>; oneOf?: Shape[]; anyOf?: Shape[]; allOf?: Shape[] }
function keys(s: Shape | undefined): string[] {
  return [
    ...new Set([
      ...Object.keys(s?.properties || {}),
      ...[...(s?.oneOf || []), ...(s?.anyOf || []), ...(s?.allOf || [])].flatMap(keys),
    ]),
  ].sort()
}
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
    const tools = (await sdk.listTools()).tools
    const spec = await (
      await restRequest(new Request(base + '/api/v1/openapi.json', { headers }), ['openapi.json'])
    ).json()
    assert.equal(tools.length, ids.length)
    assert.equal(Object.values(spec.paths).flatMap((p) => Object.keys(p as object)).length, ids.length)
    const findings: string[] = []
    for (const op of operations) {
      const doc = spec.paths[op.path][op.method.toLowerCase()]
      assert.equal(doc.operationId, op.id)
      assert.equal(doc['x-axildb-permission'], op.permission)
      assert.deepEqual(doc['x-axildb-dependencies'], op.dependencies || [])
      const path = op.path.replace('{id}', 'fixture').split('/')
      const first = operations.find((o) => {
        const parts = o.path.split('/')
        return (
          o.method === op.method &&
          parts.length === path.length &&
          parts.every((p, i) => p === '{id}' || p === path[i])
        )
      })
      assert.equal(first?.id, op.id)
      const tool = tools.find((t) => t.name === op.mcp.toolName)!
      assert.equal(tool.title, op.displayName)
      const body = doc.requestBody?.content['application/json'].schema
      const fields = [...keys(body), ...doc.parameters.map((p: { name: string }) => p.name)]
      if (fields.sort().join() !== keys(tool.inputSchema).join()) {
        console.warn('Discovery fields', op.id, fields.join(','), 'vs MCP', keys(tool.inputSchema))
        findings.push(op.id)
      }
      assert.deepEqual(
        keys(doc.responses['200'].content['application/json'].schema),
        keys(tool.outputSchema),
        op.id
      )
    }
    console.log('Checked route selection, discovery, top-level fields and permissions', tools.length)
    const original = operations.find((o) => o.id === 'site.info.read')!
    const id = 'synthetic.future.read'
    const future = {
      ...original,
      id,
      permission: id,
      mcp: { ...original.mcp, toolName: 'synthetic_future_read' },
    }
    assert.throws(() => validateGroups([...operations, future]))
    assert.throws(() => grouping(id))
    const ctx = {
      user,
      authorizationId: auth.id,
      clientId: client.id,
      grants,
      maxPermissions: ids,
      disabledOperations: [],
    }
    assert.throws(() => permissionScopes(ctx, future))
    assert.throws(() => permissionScopes({ ...ctx, maxPermissions: [...ids, id] }, future))
    console.log('Synthetic permission remains denied even after increasing the client ceiling')
    const operation = operations.find((o) => o.id === 'documents.templates.read')!
    const input = { collectionId: coll.id }
    const res = await restRequest(
      new Request(base + operation.path, { method: 'POST', headers, body: JSON.stringify(input) }),
      operation.path.slice('/api/v1/'.length).split('/')
    )
    const result = await sdk.callTool({ name: operation.mcp.toolName, arguments: input })
    assert.equal(res.status,200)
    assert.equal(Boolean(result.isError),false)
    const options={items:labelFormatOptions.map(({value:format,label})=>({format,label}))}
    assert.deepEqual(await res.json(),options)
    assert.deepEqual(result.structuredContent,options)
    assert.deepEqual(operations.find(o=>o.id==='recipes.search')?.dependencies,['products.read'])
    console.log('REST and MCP label formats match all native options')
    const create = {
      collectionId: coll.id,
      kind: 'TREATMENT',
      name: 'Synthetic product',
      fields: { manufacturer: 'Fixture' },
      idempotencyKey: randomUUID(),
    }
    async function post(path: string, data: object) {
      const reply = await restRequest(
        new Request(base + '/api/v1/' + path, { method: 'POST', headers, body: JSON.stringify(data) }),
        path.split('/')
      )
      const json = await reply.json()
      assert.equal(reply.status, 200, JSON.stringify(json))
      return json
    }
    const feed={...create,kind:'FERTILIZER',name:'Synthetic fertilizer',
      fields:{productType:'LIQUID',nitrogen:0},idempotencyKey:randomUUID()}
    const fertilizer=await sdk.callTool({name:'products_create',arguments:feed})
    assert.deepEqual(fertilizer.structuredContent,await post('products',feed))
    const feedId=(fertilizer.structuredContent as {id:string}).id
    const readFeed=()=>prisma.fertilizerProduct.findUniqueOrThrow({where:{id:feedId}})
    const patch={collectionId:coll.id,kind:feed.kind,id:feedId,fields:{brand:'New brand'},
      expectedUpdatedAt:(await readFeed()).updatedAt.toISOString(),idempotencyKey:randomUUID()}
    assert(!(await sdk.callTool({name:'products_update',arguments:patch})).isError)
    assert.equal((await readFeed()).productType,'LIQUID')
    for(const invalid of [{...create,fields:feed.fields},{...feed,fields:create.fields},
      {...create,unexpected:true},{...create,name:undefined}]){
      assert((await sdk.callTool({name:'products_create',arguments:{...invalid,idempotencyKey:randomUUID()}})).isError)
    }
    const made = await post('products', create)
    const replay = await sdk.callTool({ name: 'products_create', arguments: create })
    console.log('SDK explicit product create replay', replay.isError ? 'failed' : 'completed')
    assert.deepEqual(replay.structuredContent, made)
    const product = await prisma.treatmentProduct.findUniqueOrThrow({ where: { id: made.id } })
    const edit = {
      ...create,
      name: 'Updated product',
      expectedUpdatedAt: product.updatedAt.toISOString(),
      idempotencyKey: randomUUID(),
    }
    const saved = await post('products/' + made.id + '/update', edit)
    assert.deepEqual(
      (await sdk.callTool({ name: 'products_update', arguments: { ...edit, id: made.id } }))
        .structuredContent,
      saved
    )
    const recipe = {
      collectionId: coll.id,
      name: 'Synthetic recipe',
      kind: 'TREATMENT',
      ingredients: [{ productId: made.id, unit: 'ML', amount: 1 }],
      referenceWater: { amount: 1000, unit: 'ML' },
    }
    const { id: recipeId } = await post('recipes', {
      ...recipe,
      category: 'MECHANICAL',
      sourceUrls: ['https://example.test/source'],
      idempotencyKey: randomUUID(),
    })
    const read = () =>
      prisma.treatmentDefinition.findUniqueOrThrow({
        where: { id: recipeId },
        select: { updatedAt: true, category: true, sourceUrlsJson: true },
      })
    const second=await post('products',{...create,name:'Second ingredient',idempotencyKey:randomUUID()})
    const existing=await prisma.treatmentDefinition.update({
      where:{id:recipeId},data:{avoidHeat:true,safetyNotes:'Retain',minimumIntervalDays:4,
        products:{updateMany:{where:{treatmentProductId:made.id},data:{role:'Primary',notes:'Native notes'}}}},
    })
    const before=await read()
    assert.equal(before.category,'MECHANICAL')
    assert.deepEqual(before.sourceUrlsJson,['https://example.test/source'])
    const path='recipes/'+recipeId+'/update'
    const editRecipe={...recipe,ingredients:[{productId:second.id,unit:'ML',amount:1},...recipe.ingredients],
      name:'Updated recipe',expectedUpdatedAt:existing.updatedAt.toISOString(),idempotencyKey:randomUUID()}
    const recorded=await post(path,editRecipe)
    assert.deepEqual((await sdk.callTool({name:'recipes_update',arguments:{...editRecipe,id:recipeId}})).structuredContent,recorded)
    const after=await read()
    assert.equal(after.category,before.category)
    assert.deepEqual(after.sourceUrlsJson,before.sourceUrlsJson)
    const args={kind:'TREATMENT',collectionId:coll.id,id:recipeId}
    const lookup=async()=>recipeOutput.parse((await sdk.callTool({name:'recipes_read',arguments:args})).structuredContent)
    assert.deepEqual((await lookup())?.sourceUrls,before.sourceUrlsJson)
    assert.equal((await lookup())?.category,'MECHANICAL')
    const links=()=>prisma.treatmentDefinitionProduct.findMany({where:{treatmentDefinitionId:recipeId},
      orderBy:{sortOrder:'asc'},select:{treatmentProductId:true,role:true,notes:true}})
    assert.deepEqual(await links(),[
      {treatmentProductId:second.id,role:null,notes:null},
      {treatmentProductId:made.id,role:'Primary',notes:'Native notes'},
    ])
    const changed={...editRecipe,ingredients:[...editRecipe.ingredients].reverse(),
      expectedUpdatedAt:after.updatedAt.toISOString(),category:'OTHER',sourceUrls:['https://example.test/revised'],idempotencyKey:randomUUID()}
    const revised=await sdk.callTool({name:'recipes_update',arguments:{...changed,id:recipeId}})
    assert(!revised.isError,JSON.stringify(revised))
    assert.equal((await lookup())?.category,'OTHER')
    assert.deepEqual((await lookup())?.sourceUrls,changed.sourceUrls)
    assert.equal((await links())[0].role,'Primary')
    const clear={...recipe,ingredients:[{...recipe.ingredients[0],notes:''}],sourceUrls:[],
      expectedUpdatedAt:(await read()).updatedAt.toISOString(),idempotencyKey:randomUUID()}
    assert((await sdk.callTool({name:'recipes_update',arguments:{...clear,id:recipeId}})).isError)
    assert.deepEqual((await read()).sourceUrlsJson,changed.sourceUrls)
    const role=async(role:string)=>prisma.collectionMembership.updateMany({where:{collectionId:coll.id,userId:user.id},data:{role}})
    await role('GARDENER')
    assert((await sdk.callTool({name:'recipes_update',arguments:{...clear,id:recipeId,confirmClearSources:true,idempotencyKey:randomUUID()}})).isError)
    assert.deepEqual((await read()).sourceUrlsJson,changed.sourceUrls)
    await role('MANAGER')
    await post(path,{...clear,confirmClearSources:true,idempotencyKey:randomUUID()})
    assert.deepEqual((await read()).sourceUrlsJson,[])
    assert.deepEqual(await links(),[{treatmentProductId:made.id,role:'Primary',notes:null}])
    const native=await prisma.treatmentDefinition.findUniqueOrThrow({where:{id:recipeId}})
    assert(native.avoidHeat && native.minimumIntervalDays===4 && native.safetyNotes==='Retain')
    const denied={...grants}
    delete denied['products.read']
    await prisma.integrationAuthorization.update({where:{id:auth.id},data:{grantsJson:JSON.stringify(denied)}})
    for(const [name,input] of [['recipes_search',{collectionId:coll.id,kind:'TREATMENT'}],['recipes_read',args],['recipes_scale',{...args,targetWater:recipe.referenceWater}]] as const){
      const result=await sdk.callTool({name,arguments:input})
      assert(result.isError&&!JSON.stringify(result).includes('Synthetic product'))
    }
    console.log('Omission, explicit changes, clearing, recipe readback, ingredient order and same-key replay passed')
    console.log('Open differences', findings.sort())
    assert.deepEqual(findings, [])
  } finally {
    await sdk.close()
    // Keep records and receipt evidence in the disposable database until teardown.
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
