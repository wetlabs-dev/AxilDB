// Consume only logs of successful synthetic test processes. Never publish raw output.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

const registry = JSON.parse(readFileSync('docs/integrations/coverage/inventory.json', 'utf8'))
const expected = new Set(registry.operations.map((o) => o.id))
const rows = new Map()
const times = { REST: [], MCP: [] }
for (const file of process.argv.slice(2)) {
  const suite = basename(file, '.log')
  assert.match(suite, /^[a-z0-9-]+$/)
  const log = readFileSync(file, 'utf8')
  const invalid = suite.endsWith('-invalid')
  if (invalid)
    assert(log.includes('Invalid inputs rejected on both transports for ' + expected.size + ' operations'))
  for (const line of log.split('\n')) {
    if (!line.startsWith('WIRE ')) continue
    const [, transport, id, outcome, ms, bytes, request] = line.split(' ')
    assert(transport === 'MCP' || transport === 'REST')
    assert(expected.has(id), id)
    assert.match(request, /^[a-f0-9]{8}$/)
    assert(+ms >= 0 && +ms <= 30000 && +bytes > 0)
    if (invalid) assert.equal(outcome, 'error')
    else if (outcome !== 'ok') continue
    else times[transport].push([+ms, +bytes])
    const row = rows.get(id) ?? {}
    const key = (invalid ? 'invalid' : 'success') + transport
    row[key] ??= [suite, request]
    rows.set(id, row)
  }
}
const missing = []
for (const id of expected) {
  for (const field of ['successREST', 'successMCP', 'invalidREST', 'invalidMCP'])
    if (!rows.get(id)?.[field]) missing.push([id, field])
}
assert.deepEqual(missing, [])
for (const [name, samples] of Object.entries(times)) {
  const series = samples.map((s) => s[0]).sort((a, b) => a - b)
  const p95 = series[Math.ceil(series.length * 0.95) - 1]
  assert(p95 <= 2000)
  console.error({
    name,
    count: series.length,
    p50: series[Math.ceil(series.length * 0.5) - 1],
    p95,
    maxBytes: Math.max(...samples.map((s) => s[1])),
  })
}
console.log(
  'operation,REST suite,REST request prefix,MCP suite,MCP request prefix,invalid REST prefix,invalid MCP prefix'
)
for (const id of Array.from(expected).sort()) {
  const row = rows.get(id)
  console.log([id, ...row.successREST, ...row.successMCP, row.invalidREST[1], row.invalidMCP[1]].join(','))
}
