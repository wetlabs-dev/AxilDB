// Complement the generated route inventory with reviewed semantic dispositions.
import './integration-coverage'
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { resolve, relative, dirname } from 'node:path'
import assert from 'node:assert/strict'
import { operations, operationMetadata } from '../lib/integrations/registry'
import { permissionGroups } from '../lib/integrations/permission-groups'

const dir = 'docs/integrations/coverage/'
const read = (path: string) => readFileSync(path, 'utf8')
const json = (path: string) => JSON.parse(read(dir + path + '.json'))
const baseline = json('baseline')
assert.match(baseline.source, /^[a-f0-9]{40}$/)
assert.match(baseline.reviewDate, /^\d{4}-\d{2}-\d{2}$/)
assert.equal(baseline.scope, 'capabilities/*.json')
assert.match(baseline.evidence, /^[a-z0-9-]+\.md$/)
const states = ['full', 'limited', 'partial', 'missing', 'unverified', 'excluded', 'na']
type Row = {
  appliesTo?: 'registered-writes'
  id: string
  domain: string
  name: string
  native: string[]
  operations: string[]
  coverage: string
  detail: string
  authority: string
  evidence: string[]
  backlog: string[]
}
const files = readdirSync(dir + 'capabilities')
  .filter((f) => f.endsWith('.json'))
  .sort()
const ops = operations.map(operationMetadata)
const ids = new Set(ops.map((o) => o.id))
const names = new Set<string>()
const source = new Map<string, string>()
const surfaces = new Set<string>(json('inventory').applicationSurfaces.map((s: { path: string }) => s.path))
const anchors = new Set<string>()
const all: Row[] = []
assert.deepEqual(files, permissionGroups.map((g) => g.id + '.json').sort())
function validate(row: Row, group: string) {
  assert.match(row.id, /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/)
  assert.equal(row.id.split('.')[0], group, row.id)
  assert(!names.has(row.id), 'Duplicate ' + row.id)
  assert(states.includes(row.coverage), 'Invalid classification ' + row.id)
  for (const value of [row.name, row.domain, row.detail, row.authority]) assert(value?.trim(), row.id)
  assert(row.native.length && row.evidence.length, row.id)
  for (const key of ['native', 'operations', 'backlog', 'evidence'] as const) {
    assert(Array.isArray(row[key]) && new Set(row[key]).size === row[key].length, row.id + ' ' + key)
  }
  for (const path of [...row.native, ...row.evidence]) {
    const [file, symbol] = path.split('#')
    assert(!relative(process.cwd(), resolve(file)).startsWith('..') && existsSync(file), path)
    if (symbol) {
      if (!source.has(file)) source.set(file, read(file))
      assert(source.get(file)?.includes(symbol), path)
    }
    anchors.add(file)
  }
  for (const op of row.operations) assert(ids.has(op), row.id + ' references ' + op)
  if (['missing', 'partial', 'unverified'].includes(row.coverage))
    assert(row.backlog.length, 'No finding ' + row.id)
  if (row.appliesTo !== undefined) {
    assert.equal(row.appliesTo, 'registered-writes')
    assert(
      !row.operations.length && row.evidence.includes('lib/integrations/mutations.ts#withReceipt'),
      row.id
    )
  } else if (['full', 'limited'].includes(row.coverage)) assert(row.operations.length, row.id)
  if (row.coverage === 'excluded') assert(row.detail.trim().length >= 30, 'Explain exclusion ' + row.id)
  names.add(row.id)
}
for (const file of files) {
  const rows: Row[] = json('capabilities/' + file.slice(0, -5))
  for (const r of rows) validate(r, file.slice(0, -5))
  all.push(...rows)
}
for (const [path, id] of Object.entries(json('surface-links'))) {
  assert(
    surfaces.has(path) && typeof id === 'string' && names.has(id),
    'Invalid surface link ' + path + ' ' + id
  )
  anchors.add(path)
}
for (const p of surfaces) assert(anchors.has(p), 'Review new surface ' + p)
for (const op of ops) {
  assert(
    all.some((r) => r.operations.includes(op.id)),
    'Unmapped operation ' + op.id
  )
  for (const dep of op.dependencies ?? []) assert(ids.has(dep), op.id + ' dependency ' + dep)
}
function counts(rows: Row[]) {
  const n = states.map((s) => rows.filter((r) => r.coverage === s).length)
  const applicable = rows.length - n[5] - n[6]
  const pct = (value: number) => (applicable ? ((100 * value) / applicable).toFixed(1) + '%' : '—')
  return [rows.length, applicable, ...n, pct(n[0]), pct(n[0] + n[1]), ...n.slice(2, 5).map(pct)].join(' | ')
}
const header = [
  '| Area | Total | Applicable | Full | Limited | Partial | Missing | Unverified | Excluded | N/A | Strict | Practical | Partial % | Missing % | Unverified % |',
  '|---' + '|---:'.repeat(14) + '|',
]
const group = (r: Row) => r.id.split('.')[0]
const summary = [
  '# Coverage counts',
  '',
  'Generated from the [reviewed capabilities](README.md) and the [registry inventory](inventory.json). Rates use the applicable column in each row. A cross-group task counts once under its primary group.',
  '',
  '## Capability coverage',
  '',
  ...header,
  '| All | ' + counts(all) + ' |',
]
for (const g of permissionGroups)
  summary.push(
    '| [' +
      g.label +
      '](capabilities/' +
      g.id +
      '.json) | ' +
      counts(all.filter((r) => group(r) === g.id)) +
      ' |'
  )
summary.push(
  '',
  '## Registered operations',
  '',
  '| Group | REST | MCP | Read | Write |',
  '|---|---:|---:|---:|---:|'
)
for (const g of [...permissionGroups, { id: '', label: 'All' }]) {
  const a = ops.filter((o) => !g.id || o.presentation.group === g.id)
  summary.push(
    '| ' +
      [
        g.label,
        a.length,
        a.filter((o) => o.mcp.enabled).length,
        a.filter((o) => o.accessType === 'read').length,
        a.filter((o) => o.accessType === 'write').length,
      ].join(' | ') +
      ' |'
  )
}
summary.push('', '## By domain', '', 'Each line belongs to the group in its first column.', '', ...header)
for (const g of permissionGroups) {
  const rows = all.filter((r) => group(r) === g.id)
  for (const d of [...new Set(rows.map((r) => r.domain))].sort()) {
    summary.push('| ' + g.label + ' · ' + d + ' | ' + counts(rows.filter((r) => r.domain === d)) + ' |')
  }
}
function generated(path: string, lines: string[]) {
  const output = lines.join('\n') + '\n'
  if (process.argv.includes('--write')) writeFileSync(dir + path, output)
  else assert(read(dir + path) === output, 'Stale ' + path + ' — regenerate with --write')
}
generated('metrics.md', summary)
const links = [
  '# Operation crosswalk',
  '',
  'Generated inverse index for [inventory.json](inventory.json). Join by exact ID for schemas, handlers, access type, permissions, dependencies, risk and lifecycle. Follow the capability IDs to native sources, domain services, tests and caveats. All rows pass through [service.ts](../../../lib/integrations/service.ts). See the [evidence log](validation.md) for actual execution coverage.',
]
for (const g of permissionGroups) {
  links.push(
    '',
    '## ' + g.label,
    '',
    '| Operation | REST | MCP | Related capabilities |',
    '|---|---|---|---|'
  )
  for (const op of ops.filter((o) => o.presentation.group === g.id)) {
    const refs = all
      .filter((r) => r.operations.includes(op.id))
      .map((r) => '[' + r.id + '](capabilities/' + group(r) + '.json)')
    links.push(
      '| ' +
        [op.id, op.method + ' ' + op.path, op.mcp.enabled ? op.mcp.toolName : '—', refs.join(', ')].join(
          ' | '
        ) +
        ' |'
    )
  }
}
generated('operations.md', links)
console.log(summary[8], surfaces.size, 'reviewed surfaces')
const journeyLines = [
  '# Permission planning by journey',
  '',
  'Exact operations named in [scenarios](scenarios.md) and their additional direct registry dependencies. This is a union across the alternatives described, not a minimum grant. Authorize only the selected branch. Also check role, scope, conditional sources, browser decisions and live records. A, S and T use different report kinds. S below assumes no photos. W–Z test restrictions.',
  '',
  '| Journey | Explicit operations | Additional reads or paired permissions |',
  '|---|---|---|',
]
const extras: Record<string, string[]> = {
  S: [
    'plants.definitions.read',
    'care.issues.read',
    'care.history.read',
    'treatments.history.read',
    'botany.provenance.read',
    'botany.lineage.read',
    'botany.propagations.read',
    'botany.blooms.read',
  ],
  T: ['plants.definitions.read', 'care.queue.read', 'locations.read'],
}
const paths = read(dir + 'scenarios.md')
  .split(/^## /m)
  .slice(1)
for (const block of paths) {
  const key = block[0]
  const entries = new Set(
    [...block.matchAll(/`([a-z][a-z.]+(?:\.\*)?)`/g)].flatMap((m) =>
      m[1].endsWith('.*') ? ['preview', 'commit'].map((suffix) => m[1].slice(0, -1) + suffix) : [m[1]]
    )
  )
  const deps = new Set(extras[key] ?? [])
  for (const d of deps) assert(ids.has(d), 'Invalid journey dependency ' + d)
  for (const op of entries) {
    const def = ops.find((r) => r.id === op)
    assert(def, 'Journey ' + key + ' invalid operation ' + op)
    for (const d of def.dependencies ?? []) deps.add(d)
  }
  journeyLines.push(
    '| ' +
      key +
      ' | ' +
      ([...entries].join(', ') || 'Synthetic only') +
      ' | ' +
      ([...deps]
        .filter((d) => !entries.has(d))
        .sort()
        .join(', ') || '—') +
      ' |'
  )
}
generated('journey-permissions.md', journeyLines)
const docs = [
  dir + 'journey-permissions.md',
  dir + 'README.md',
  dir + 'phase-vi-a-assessment.md',
  dir + baseline.evidence,
  dir + 'scenarios.md',
  dir + 'validation.md',
  dir + 'checklist.md',
  dir + 'metrics.md',
  dir + 'operations.md',
  ...[
    'gaps-collection',
    'gaps-health',
    'gaps-research',
    'phase-vi-b-backlog',
    'phase-vi-c-backlog',
    'phase-vi-d-certification',
  ].map((f) => dir + f + '.md'),
  ...readdirSync('docs/integrations')
    .filter((f) => f.endsWith('.md'))
    .map((f) => 'docs/integrations/' + f),
]
const findings = new Set<string>()
const mentions = new Set<string>()
for (const file of docs) {
  const body = read(file)
  if (dirname(file) === 'docs/integrations' && !body.startsWith('> **Historical evidence**')) {
    for (const m of body.matchAll(/`([a-z][a-z.]+\.[a-z.]+)`/g)) {
      if (m[1] === 'axildb.read' || m[1].endsWith('.ts')) continue
      assert(ids.has(m[1]), file + ' unknown operation ' + m[1])
    }
  }
  for (const m of body.matchAll(/\bB-[A-Z]+-\d+\b/g)) mentions.add(m[0])
  for (const m of body.matchAll(/^### ((?:B|C)-[A-Z0-9-]+) · P[0-4] · /gm)) {
    assert(!findings.has(m[1]), 'Duplicate finding ' + m[1])
    findings.add(m[1])
  }
  for (const m of body.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = m[1].split('#')[0]
    if (!target || /^(https?:|mailto:|\/)/.test(target)) continue
    assert(existsSync(resolve(dirname(file), decodeURIComponent(target))), file + ' broken link ' + target)
  }
}
for (const row of all) for (const key of row.backlog) assert(findings.has(key), 'Missing finding ' + key)
for (const key of mentions) assert(findings.has(key), 'Missing referenced finding ' + key)
for (const key of findings)
  if (key.startsWith('B-')) {
    assert(
      all.some((row) => row.backlog.includes(key)),
      'Unmapped finding ' + key
    )
  }
const guide = read(dir + 'README.md')
assert(guide.includes(baseline.source.slice(0, 7)), 'Review the source baseline')
assert(
  read(dir + baseline.evidence).includes('| All | ' + counts(all) + ' |'),
  'Reconcile current evidence totals with metrics.md'
)
assert(
  guide.includes(ops.length + ' registered operations') && guide.includes(all.length + ' capabilities'),
  'Stale guide totals'
)
const journeys = [...read(dir + 'scenarios.md').matchAll(/^## ([A-Z]) · /gm)].map((m) => m[1])
assert.equal(journeys.join(''), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')
console.log(
  all.length,
  'capabilities,',
  findings.size,
  'findings and',
  journeys.length,
  'journeys checked. Human review remains required.'
)
