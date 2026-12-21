import assert from 'node:assert/strict'
import { operations } from '../lib/integrations/registry'
import { readBoundedJson } from '../lib/integrations/security'
import { runFixture } from './check-integrations-care-fixture'

runFixture(async ({ request, sdk }) => {
  // Only this disposable fixture needs more than a thousand requests in a minute.
  process.env.AXILDB_INTEGRATION_RATE_LIMIT = '5000'
  process.env.AXILDB_INTEGRATION_USER_RATE_LIMIT = '5000'
  process.env.AXILDB_INTEGRATION_CLIENT_RATE_LIMIT = '5000'
  const bad = { unexpected: 'fixture' }
  for (let i = 0; i < operations.length; i += 3) {
    await Promise.all(
      operations.slice(i, i + 3).map(async (op) => {
        const path = op.path.slice('/api/v1/'.length).replace('{id}', 'fixture')
        const get = op.method === 'GET'
        const response = await request(path + (get ? '?unexpected=fixture' : ''), {
          method: op.method,
          body: get ? undefined : JSON.stringify(bad),
        })
        assert.equal(response.status, 400, op.id)
        assert.equal((await response.json()).title, 'invalid_input', op.id)
        const tool = await sdk.callTool({ name: op.mcp.toolName, arguments: bad })
        assert.equal(tool.isError, true, op.id)
        const error = (tool.content as { type: string; text: string }[])[0]
        assert.equal(error.type, 'text', op.id)
        assert(error.text.includes('Invalid arguments for tool ' + op.mcp.toolName), op.id + ' ' + error.text.slice(0, 110))
        assert.equal(tool.structuredContent, undefined, op.id)
      })
    )
  }
  const malformed = String.raw`{"changes":[{"amount":2,"\u0061mount":3}]}`
  const post = (s: string) =>
    new Request('https://axildb.example.test/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: s,
    })
  await assert.rejects(readBoundedJson(post(malformed)), { code: 'invalid_json' })
  const badBytes = new Request(post('{}'), { body: new Uint8Array([34, 255, 34]) })
  await assert.rejects(readBoundedJson(badBytes), { code: 'invalid_json' })
  const valid = { text: 'a "quote" {}', lines: [{ zero: 0 }, { zero: null }] }
  assert.deepEqual(await readBoundedJson(post(JSON.stringify(valid))), valid)
  const path = 'account/permissions/explain'
  assert.equal((await request(path, { method: 'POST', body: malformed })).status, 400)
  for (const idempotencyKey of [null, 0, false, '']) {
    const response = await request(path, {
      method: 'POST',
      body: JSON.stringify({ idempotencyKey }),
      headers: { 'Idempotency-Key': 'other-fixture-value' },
    })
    assert.equal((await response.json()).title, 'idempotency_key_mismatch')
  }
  const stalled = new Request(post('{}'), { body: new ReadableStream(), duplex: 'half' } as RequestInit)
  await assert.rejects(readBoundedJson(stalled), { code: 'request_timeout' })
  console.log('Invalid inputs rejected on both transports for', operations.length, 'operations')
})
