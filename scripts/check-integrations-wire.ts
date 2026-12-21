// Local certification transport. Never forward a fixture credential to a supplied URL.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { POST as mcp } from '../app/mcp/route'
import { GET as rest } from '../app/api/v1/[...operation]/route'
import { restRequest as directRest } from '../lib/integrations/rest'
import { mcpRequest as directMcp } from '../lib/integrations/mcp'
import { operations } from '../lib/integrations/registry'

const enabled = process.env.AXILDB_CERTIFY_HTTP === '1'
const base = 'https://axildb.example.test'
let listening: Promise<string> | undefined
async function listen() {
  const db = new URL(process.env.DATABASE_URL!)
  assert.equal(db.host, '127.0.0.1:55445')
  assert(['/axildb_integrations', '/after_protocols'].includes(db.pathname))
  const server = createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = []
      for await (const b of req) chunks.push(b)
      const url = new URL(req.url!, base)
      assert.equal(url.origin, base)
      const headers = new Headers()
      for (const [key, value] of Object.entries(req.headers)) if (value) headers.set(key, String(value))
      headers.set('host', url.host)
      const request = new Request(url, {
        method: req.method,
        headers,
        body: chunks.length ? new Uint8Array(Buffer.concat(chunks)) : undefined,
      })
      const operation = url.pathname.slice('/api/v1/'.length).split('/').map(decodeURIComponent)
      const reply =
        url.pathname === '/mcp'
          ? await mcp(request)
          : await rest(request, { params: Promise.resolve({ operation }) })
      res.writeHead(reply.status, Object.fromEntries(reply.headers))
      res.end(Buffer.from(await reply.arrayBuffer()))
    } catch {
      res.destroy()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  server.unref()
  const address = server.address()
  assert(address && typeof address !== 'string')
  return 'http://127.0.0.1:' + address.port
}
async function send(req: Request) {
  const url = new URL(req.url)
  assert.equal(url.origin, base)
  const origin = await (listening ??= listen())
  const start = performance.now()
  const response = await fetch(origin + url.pathname + url.search, {
    method: req.method,
    headers: req.headers,
    body: req.body ? await req.arrayBuffer() : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  })
  const bytes = await response.arrayBuffer()
  const duration = Math.ceil(performance.now() - start)
  const result = new Response(bytes.byteLength ? bytes : null, {
    status: response.status,
    headers: response.headers,
  })
  const record = (channel: string, id: string, ok: boolean) => {
    console.log(
      'WIRE',
      channel,
      id,
      ok ? 'ok' : 'error',
      duration,
      bytes.byteLength,
      response.headers.get('x-request-id')?.slice(0, 8)
    )
  }
  return { result, record }
}
export async function mcpRequest(req: Request) {
  if (!enabled) return directMcp(req)
  const copy = req.clone()
  const { result, record } = await send(req)
  const call = await copy.json().catch(() => null)
  const op = operations.find((o) => o.mcp.toolName === call?.params?.name)
  if (op && call.method === 'tools/call') {
    const rpc = await result.clone().json()
    record('MCP', op.id, result.ok && !!rpc.result && !rpc.result.isError && !rpc.error)
  }
  return result
}
const paired = new Set<string>()
export async function restRequest(req: Request, segments: string[]) {
  if (!enabled) return directRest(req, segments)
  const copy = req.clone()
  const { result, record } = await send(req)
  const op = operations.find((o) => {
    const parts = o.path.split('/').slice(3)
    return (
      o.method === req.method &&
      parts.length === segments.length &&
      parts.every((v, i) => v === '{id}' || v === segments[i])
    )
  })
  if (!op) return result
  record('REST', op.id, result.ok)
  // Earlier one-sided fixtures can opt into SDK comparison on the first
  // success per operation. Writes must reuse the same idempotency key.
  if (process.env.AXILDB_CERTIFY_PAIR === '1' && result.ok && !paired.has(op.id)) {
    const args = {
      ...(copy.body ? await copy.json() : {}),
      ...Object.fromEntries(new URL(copy.url).searchParams),
    }
    const index = op.path.split('/').slice(3).indexOf('{id}')
    if (index >= 0) args.id = segments[index]
    if (copy.headers.has('idempotency-key')) args.idempotencyKey = copy.headers.get('idempotency-key')
    if (op.accessType === 'write' && !args.idempotencyKey) return result
    paired.add(op.id)
    const sdk = new Client({ name: 'Synthetic parity', version: '1' })
    try {
      await sdk.connect(
        new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
          requestInit: { headers: { authorization: copy.headers.get('authorization')! } },
          fetch: async (input, init) => mcpRequest(new Request(input, init)),
        })
      )
      const reply = await sdk.callTool({ name: op.mcp.toolName, arguments: args })
      assert(!reply.isError, op.id)
      const native = await result.clone().json()
      if (['protocols.campaigns.read', 'protocols.insights.read'].includes(op.id)) {
        const { asOf, ...snapshot } = native
        const { asOf: stamp, ...mirror } = reply.structuredContent as Record<string, unknown>
        assert(Number.isFinite(Date.parse(asOf)) && typeof stamp === 'string' && Number.isFinite(Date.parse(stamp)))
        assert.deepEqual(mirror, snapshot, op.id)
      } else if (op.id === 'documents.report.generate' && native.mimeType === 'application/pdf') {
        // Generated PDFs stamp creation time and a per-document ID.
        const report = (file: unknown) => {
          const { data, sha256, bytes, mimeType } = file as typeof native
          const raw = Buffer.from(data, 'base64')
          assert.equal(raw.length, bytes)
          assert.equal(mimeType, 'application/pdf')
          assert.equal(createHash('sha256').update(raw).digest('hex'), sha256)
          assert.equal(raw.subarray(0, 4).toString(), '%PDF')
          return raw
            .toString('latin1')
            .replace(/D:\d{14}/g, 'D:time')
            .replace(/\/ID\s*\[<[\da-f]+>\s*<[\da-f]+>\]/gi, '/ID')
        }
        assert.equal(report(reply.structuredContent), report(native), op.id)
      } else assert.deepEqual(reply.structuredContent, native, op.id)
    } finally {
      await sdk.close()
    }
  }
  return result
}
