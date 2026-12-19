import assert from 'node:assert/strict'
import { operations } from '../lib/integrations/registry'
import {
  grouping,
  permissionGroups,
  validateGroups,
} from '../lib/integrations/permission-groups'
import {
  applyPermissions,
  changed,
  matchingPermissions,
  sections,
  summary,
} from '../lib/integrations/permission-draft'
import { validateGrants } from '../lib/integrations/authorization'
import type { Grants } from '../lib/integrations/contracts'
const groups = sections(operations)
validateGroups(operations)
assert.equal(groups.length, 9)
assert.deepEqual(
  groups.flatMap((g) => g.rows.map((o) => o.id)).sort(),
  operations.map((o) => o.id).sort()
)
assert.throws(() => validateGroups([...operations, operations[0]]))
assert.throws(() => grouping('future.operation'))
assert.throws(() => validateGroups(operations.slice(1)))
const all = applyPermissions(operations, {}, {}, 'full', 'wide')
assert.deepEqual(all.skipped, {})
assert.equal(Object.keys(all.next).length, operations.length)
validateGrants(
  all.next,
  operations.map((o) => o.permission)
)
const reads = applyPermissions(operations, all.next, {}, 'read', 'keep')
for (const o of operations) {
  assert.equal(o.defaultGrant, false)
  assert.equal(!!reads.next[o.permission], o.accessType === 'read')
  assert.ok(grouping(o.id).capability)
}
for (const g of groups) {
  assert.match(g.id, /^[a-z][a-z0-9-]*$/)
  assert(g.label && g.description)
  for (const cap of g.caps) {
    assert.match(cap.id, /^[a-z][a-z0-9-]*$/)
    assert(cap.label)
  }
  console.log(
    g.label,
    g.rows.length,
    g.rows.filter((o) => o.accessType === 'read').length,
    'reads'
  )
  assert.equal(summary(g.rows, all.next, {}).mode, 'full')
  const rest = applyPermissions(g.rows, all.next, {}, 'none', 'keep').next
  assert.equal(summary(g.rows, rest, {}).mode, 'none')
  assert.equal(Object.keys(rest).length, operations.length - g.rows.length)
  const restored = applyPermissions(g.rows, rest, {}, 'full', 'keep').next
  assert.deepEqual(restored, all.next)
}
const media = groups.find((g) => g.id === 'media')!
const exception = applyPermissions(
  media.rows.filter((o) => o.id === 'documents.share.commit'),
  all.next,
  {},
  'none',
  'keep'
)
assert.equal(summary(media.rows, exception.next, {}).mode, 'custom')
assert.equal(
  operations.filter((o) => changed(all.next, exception.next, o.permission))
    .length,
  1
)
const subset = applyPermissions(operations, all.next, {}, 'scope', {
  type: 'collection',
  ids: ['c'],
})
for (const o of operations) {
  const supported = o.supportedScopes.includes('collection')
  assert.equal(!!subset.skipped[o.permission], !supported)
  assert.deepEqual(
    subset.next[o.permission],
    supported ? [{ type: 'collection', ids: ['c'] }] : all.next[o.permission]
  )
}
const mixed = {
  ...subset.next,
  'care.history.read': [{ type: 'site' }],
} satisfies Grants
assert.equal(
  summary(groups.find((g) => g.id === 'care')!.rows, mixed, {}).scope,
  'Mixed resource access'
)
assert.deepEqual(
  applyPermissions(operations, mixed, {}, 'full', 'keep').next,
  mixed
)
const limits = { 'care.history.read': 'Client limit' }
assert.ok(
  !applyPermissions(operations, {}, limits, 'full', 'wide').next[
    'care.history.read'
  ]
)
assert.equal(summary(operations, mixed, limits).restricted, 1)
const future = {
  ...media.rows[0],
  id: 'future.operation',
  permission: 'future.operation',
}
assert.equal(summary([...media.rows, future], all.next, {}).mode, 'custom')
for (const size of [250, 500]) {
  const many = Array.from({ length: size }, (_, i) => ({
    ...operations[i % operations.length],
    id: 'test.' + i,
    permission: 'test.' + i,
  }))
  const catalog = permissionGroups.map((g, i) => ({
    ...g,
    capabilities: [
      {
        id: 'example',
        label: 'Example',
        ids: many.filter((_, j) => j % groups.length === i).map((o) => o.id),
      },
    ],
  }))
  const start = performance.now()
  for (let i = 0; i < 100; i++) {
    const tree = sections(many, catalog)
    const visible = matchingPermissions(tree, 'test.19', 'all', {}, {}, {})
    assert.equal(visible.size, 11)
    const selection = applyPermissions(
      many.filter((o) => visible.has(o.id)),
      {},
      {},
      'full',
      'wide'
    ).next
    assert.equal(
      matchingPermissions(tree, '', 'changed', selection, {}, {}).size,
      11
    )
    const grant = applyPermissions(many, selection, {}, 'full', 'keep').next
    assert.equal(summary(many, grant, {}).count, size)
    assert.equal(
      many.filter((o) => changed(selection, grant, o.id)).length,
      size - 11
    )
  }
  console.log(
    size +
      '-operation grouping, search, bulk selection, summary and diff, mean ms',
    ((performance.now() - start) / 100).toFixed(2)
  )
}
// A ceiling excludes writes even when the whole group is selected.
const lifecycle = groups.find((g) => g.id === 'lifecycle')!.rows
const ceiling = Object.fromEntries(
  lifecycle
    .filter((o) => o.accessType === 'write')
    .map((o) => [o.id, 'Client limit'])
)
const scoped = applyPermissions(lifecycle, {}, ceiling, 'full', 'wide')
assert.deepEqual(scoped.skipped, ceiling)
assert.deepEqual(
  scoped.next,
  applyPermissions(lifecycle, {}, {}, 'read', 'wide').next
)
const health = groups.find((g) => g.id === 'health')!.rows
const policy = Object.fromEntries(health.map((o) => [o.id, 'Site policy']))
assert.equal(summary(health, all.next, policy).mode, 'unavailable')
assert.equal(summary(health, all.next, policy).restricted, health.length)
assert.deepEqual(applyPermissions(health, {}, policy, 'full', 'wide').next, {})
const healthDraft = applyPermissions(health, {}, {}, 'full', {
  type: 'location',
  ids: ['room'],
  includeDescendants: false,
})
for (const o of health) {
  if (o.supportedScopes.includes('location'))
    assert.equal(healthDraft.next[o.permission][0].type, 'location')
  else {
    assert(healthDraft.skipped[o.permission])
    assert(!healthDraft.next[o.permission])
  }
}
const care = groups.find((g) => g.id === 'care')!.rows
const narrow = care.find(
  (o) =>
    o.supportedScopes.includes('resource') ||
    o.supportedScopes.includes('location')
)!
assert(narrow)
const individual = applyPermissions(
  [narrow],
  subset.next,
  {},
  'scope',
  narrow.supportedScopes.includes('resource')
    ? { type: 'resource', ids: ['plant'] }
    : { type: 'location', ids: ['room'], includeDescendants: false }
)
assert.equal(summary(care, individual.next, {}).scope, 'Mixed resource access')
assert.equal(
  operations.filter((o) => changed(subset.next, individual.next, o.permission))
    .length,
  1
)
