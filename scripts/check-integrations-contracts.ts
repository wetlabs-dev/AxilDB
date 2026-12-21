import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'
import { operations } from '../lib/integrations/registry'
import { IntegrationError } from '../lib/integrations/contracts'
import { problem } from '../lib/integrations/security'
import { quantityEvidence, exactSelection } from '../lib/integrations/care-evidence'
import { openApiDocument } from '../lib/integrations/openapi'

runFixture(async ({ user, collectionId, plant, def, auth, grants, prisma: db, sdk, request, call }) => {
  const unused = await db.fertilizerRecipe.create({data:{collectionId,name:'Retirement sample',draft:true,active:false}})
  for (const [name,path,args] of [
    ['products.search','products',{kind:'FERTILIZER'}],
    ['intelligence.sources.read','intelligence/sources/read',{}],
    ['recipes.archive','recipes/'+unused.id+'/archive',{expectedUpdatedAt:unused.updatedAt.toISOString(),idempotencyKey:randomUUID()}],
  ] as const) {
    const post = name==='recipes.archive'
    const body={ collectionId,...args }
    const result=await request(path+(post?'':'?'+new URLSearchParams(body)),post?{method:'POST',body:JSON.stringify(body)}:{method:'GET'})
    assert.equal(result.status,200,name)
    const tool=operations.find(op=>op.id===name)!
    const answer=await sdk.callTool({name:tool.mcp.toolName,arguments:post?{...body,id:unused.id}:body})
    assert.deepEqual(answer.structuredContent,await result.json(),name)
  }
  assert((await db.fertilizerRecipe.findUniqueOrThrow({where:{id:unused.id}})).archivedAt)
  assert.equal(quantityEvidence(0, 'ML'), '0 mL')
  assert.equal(quantityEvidence(null, 'ML'), 'unknown')
  assert.throws(
    () =>
      exactSelection(
        ['a', 'b'],
        [
          { id: 'a', plantId: 'A' },
          { id: 'a', plantId: 'A' },
        ]
      ),
    IntegrationError
  )
  const docs = openApiDocument()
  for (const op of operations) {
    assert.equal(new Set(op.dependencies).size, op.dependencies?.length ?? 0, op.id)
    const spec = docs.paths[op.path][op.method.toLowerCase()] as {
      responses: Record<string, unknown>
      'x-axildb-guide': { effect: string; fields: string[]; order: string }
    }
    assert(spec.responses['410'])
    const guide = spec['x-axildb-guide']
    assert(guide.effect)
    if (guide.fields.includes('offset')) assert(!guide.order.startsWith('Operation specific'), op.id)
  }
  for (const [status, code, retry] of [
    [429, 'rate_limited', 'wait_then_repeat_exact_request'],
    [409, 'stale_preview', 'reread_and_review'],
    [403, 'operation_denied', 'check_access_and_selection'],
    [503, 'server_busy', 'backoff_then_repeat_exact_request'],
  ] as const) {
    const result = problem(new IntegrationError(status, code))
    assert.equal((await result.json()).retry, retry)
    if (status === 429) assert.equal(result.headers.get('Retry-After'), '60')
  }
  const change = (grantsJson: object) =>
    db.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(grantsJson) },
    })
  const plan = 'account.permissions.explain'
  const narrow = {
    [plan]: grants[plan],
    'plants.instances.search': [{ type: 'resource', ids: [plant.id] }],
  }
  await change(narrow)
  const simple = await call(plan, { operation: 'search_plant_instances' })
  assert.equal(simple.requirements[0].state, 'target_check')
  assert(!JSON.stringify(simple).includes(plant.id))
  assert.match(simple.guide.selection, /codes/)
  const search = await sdk.callTool({ name: simple.tool, arguments: { q: plant.plantId } })
  const hits = search.structuredContent as {
    items: {
      id: string
      currentLocationId: string | null
      collectionId: string | null
      plantDefinitionId: string | null
    }[]
  }
  assert.equal(hits.items.length, 1)
  assert.equal(hits.items[0].id, plant.id)
  assert.equal(hits.items[0].collectionId, null)
  assert.equal(hits.items[0].plantDefinitionId, null)
  const broad = await call(plan, { operation: 'care.accessions.query' })
  assert(broad.missing.includes('plants.instances.read'))
  assert(broad.missing.includes('care.history.read'))
  assert.match(broad.guide.selection, /Active plants/)
  const ids = [collectionId, randomUUID()]
  const plans = await Promise.all(
    ids.map((id) => call(plan, { collectionId: id, operation: 'care.accessions.query' }))
  )
  assert.deepEqual(plans[0], plans[1])
  const report = await call(plan, {
    operation: 'documents.report.generate',
    report: { kind: 'dossier', includePhotos: true, includeSourceIds: true },
  })
  for (const key of [
    'media.details.read',
    'media.image.read',
    'media.events.read',
    'documents.report.preview',
  ])
    assert(report.missing.includes(key))
  const without = await call(plan, { operation: 'documents.report.generate', report: { kind: 'dossier' } })
  assert(!without.missing.includes('media.image.read'))
  const session = await call(plan, { operation: 'health.session.preview', photo: true, treatment: true })
  for (const key of ['media.timeline.read', 'care.plans.read', 'health.session.commit'])
    assert(session.missing.includes(key))
  await call(plan, { operation: 'documents.report.preview' }, true)
  await call(plan, { operation: 'care.accessions.query', photo: true }, true)
  await change(grants)
  for (const [operation, source] of [
    ['gallery.framing.edit.preview', 'gallery.search'],
    ['care.calendar.change.preview', 'care.calendar.read'],
    ['products.update', 'updatedAt'],
    ['botany.purchases.pot.edit.preview', 'botany.purchases.pot.read'],
  ]) {
    const explanation = await call(plan, { operation })
    assert(
      explanation.guide.conditional.some((s: string) => s.includes(source)),
      operation
    )
  }
  const other = await call(plan, { operation: 'care.accessions.query', collectionId: randomUUID() })
  assert(other.missing.includes('care.accessions.query'))
  const full = await call(plan, { operation: 'care.accessions.query' })
  assert.deepEqual(full.missing, [])
  const when = new Date('2026-11-01T05:30:00.000Z')
  const row = { plantInstanceId: plant.id, collectionId }
  const second = await db.plantInstance.create({
    data: { collectionId, plantDefinitionId: def.id, plantId: randomUUID(), instanceType: 'MOTHER' },
  })
  const start = randomUUID()
  const entries = ['a', 'b', 'c'].map((s) => ({ ...row, id: start + s }))
  await db.plantCareEvent.createMany({
    data: entries.map((e) => ({ ...e, eventType: 'WATER', performedAt: when })),
  })
  await db.treatmentApplication.createMany({
    data: entries.map((e) => ({ ...e, treatmentNameSnapshot: 'Fixture', appliedAt: when })),
  })
  async function both(op: string, body: Record<string, unknown>, status = 200) {
    const entry = operations.find((o) => o.id === op)!
    const url = entry.path.slice(8)
    const post = entry.method === 'POST'
    const response = await request(
      url + (post ? '' : '?' + new URLSearchParams(body as Record<string, string>)),
      { method: entry.method, ...(post ? { body: JSON.stringify(body) } : {}) }
    )
    const result = await response.json()
    assert.equal(response.status, status, JSON.stringify(result))
    const tool = await sdk.callTool({ name: entry.mcp.toolName, arguments: body })
    if (status === 200) assert.deepEqual(tool.structuredContent, result)
    else {
      assert(tool.isError)
      const detail = JSON.parse((tool.content as { text: string }[])[0].text)
      assert.equal(detail.error, result.title)
      assert.equal(detail.status, result.status)
      assert.equal(detail.stage, result.stage)
      assert.equal(detail.retry, result.retry)
      assert.equal(response.headers.get('x-request-id'), result.requestId)
      assert(detail.requestId && detail.requestId !== result.requestId)
    }
    return result
  }
  const care = 'care.history.read',
    therapy = 'treatments.history.read'
  const opts = { collectionId, limit: 2, plantInstanceId: plant.id }
  for (const op of [care, therapy]) {
    const old = await both(op, opts)
    assert.deepEqual(Object.keys(old).sort(), ['hasMore', 'items', 'limit', 'offset'])
    const first = await both(op, { ...opts, cursor: 'start' })
    assert.deepEqual(first.items, old.items)
    assert.deepEqual(
      first.items.map((r: { id: string }) => r.id),
      [start + 'a', start + 'b']
    )
    const cursor = first.continuation.nextCursor
    assert(cursor)
    if (op === care)
      await db.plantCareEvent.create({
        data: { ...row, eventType: 'WATER', performedAt: new Date(when.getTime() + 1) },
      })
    const last = await both(op, { ...opts, cursor })
    assert.deepEqual(
      last.items.map((r: { id: string }) => r.id),
      [start + 'c']
    )
    assert.equal(last.continuation.nextCursor, null)
    assert.equal(last.offset, 2)
    const empty = await both(op, { ...opts, plantInstanceId: second.id, cursor: 'start' })
    assert.deepEqual(empty.items, [])
    assert.equal(empty.continuation.nextCursor, null)
    await both(op, { ...opts, cursor, offset: 2 }, 400)
    await both(op, { ...opts, cursor: 'invalid' }, 400)
    await both(op, { ...opts, cursor, plantInstanceId: second.id }, 409)
    await both(op === care ? therapy : care, { ...opts, cursor }, 409)
    await change({ ...grants, [op]: [{ type: 'resource', ids: [second.id] }] })
    const lost = await both(op, { ...opts, cursor }, 409)
    assert.equal(lost.retry, 'restart_query')
    assert.deepEqual((await both(op, { ...opts, cursor: 'start' })).items, [])
    await change(grants)
    if (op === therapy) {
      await db.treatmentApplication.update({
        where: { id: start + 'b' },
        data: { voidedAt: new Date(), voidedByUserId: user.id, voidReason: 'Fixture correction' },
      })
      await both(op, { ...opts, cursor }, 409)
    }
  }
  const type = await db.locationType.create({ data: { collectionId, name: 'Room', abbreviation: 'RM' } })
  assert.equal((await call('locations.types.list',{})).items[0].id,type.id)
  const location = await db.location.create({
    data: { collectionId, locationTypeId: type.id, name: 'Fixture', code: 'ROOM' },
  })
  await db.plantInstance.update({ where: { id: plant.id }, data: { currentLocationId: location.id } })
  await change({ ...grants, [care]: [{ type: 'location', ids: [location.id], includeDescendants: false }] })
  const moving = await both(care, { ...opts, cursor: 'start' })
  await db.plantInstance.update({ where: { id: plant.id }, data: { currentLocationId: null } })
  await both(care, { ...opts, cursor: moving.continuation.nextCursor }, 409)
  assert.deepEqual((await both(care, opts)).items, [])
  await change(grants)
  const create = {
    collectionId,
    kind: 'TREATMENT',
    name: 'Fixture',
    fields: { manufacturer: 'Example', activeIngredient: 'Fixture' },
    idempotencyKey: randomUUID(),
  }
  const operation = 'products.create'
  await both(operation, create)
  const where = { authorizationId: auth.id, operation, key: create.idempotencyKey }
  assert.equal(
    (
      await db.integrationMutationReceipt.updateMany({
        where,
        data: { result: { status: 'receipt_expired' } },
      })
    ).count,
    1
  )
  const expired = await both(operation, create, 410)
  assert.equal(expired.retry, 'reconcile_before_new_request')
  await both(operation, { ...create, name: 'Changed' }, 409)
  assert.equal(await db.integrationMutationReceipt.count({ where }), 1)
  await change({ [plan]: grants[plan] })
  assert.equal((await request('care/history?collectionId=' + collectionId, { method: 'GET' })).status, 403)
  await change({})
  assert.equal(
    (
      await request('account/permissions/explain', {
        method: 'POST',
        body: JSON.stringify({ operation: 'site.info.read' }),
      })
    ).status,
    403
  )
  await assert.rejects(
    sdk.callTool({ name: 'account_permissions_explain', arguments: { operation: 'site.info.read' } }),
    { code: -32601 }
  )
  console.log(
    'Scoped plans, tied UTC dates, page changes, lost access, 410 tombstones and error parity passed.'
  )
})
