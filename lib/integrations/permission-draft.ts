import type { ResourceScope, Grants } from './contracts'
import type { Operation } from './registry'
import { permissionGroups } from './permission-groups'
export type Entry = Omit<Operation, 'inputSchema' | 'outputSchema'>
export type Mode = 'full' | 'read' | 'none'
export type Strategy = 'keep' | 'wide' | ResourceScope
export const scopeLabels = {
  site: 'All accessible collections',
  collection: 'Selected collections',
  location: 'Selected locations',
  resource: 'Selected plants',
  self: 'This account',
  global: 'Shared botanical references',
}
export function describe(scopes?: ResourceScope[], exact = false) {
  return (
    scopes
      ?.map(
        (s) =>
          scopeLabels[s.type] +
          ('ids' in s
            ? ' (' + (exact ? s.ids.join(', ') : s.ids.length) + ')'
            : '') +
          (s.type === 'location' && s.includeDescendants
            ? ' including descendants'
            : '')
      )
      .join(' · ') || 'No access'
  )
}
export const changed = (a: Grants, b: Grants, id: string) =>
  JSON.stringify(a[id]) !== JSON.stringify(b[id])
export function sections(rows: readonly Entry[], taxonomy = permissionGroups) {
  const index = new Map(rows.map((row) => [row.id, row]))
  return taxonomy
    .map((g) => {
      const caps = g.capabilities
        .map((c) => ({
          ...c,
          rows: c.ids.flatMap((id) => index.get(id) ?? []),
        }))
        .filter((c) => c.rows.length)
      return { ...g, caps, rows: caps.flatMap((c) => c.rows) }
    })
    .filter((g) => g.rows.length)
}
export type Limits = Record<string, string>
export function summary(rows: readonly Entry[], value: Grants, limits: Limits) {
  const eligible = rows.filter((r) => !limits[r.id])
  const granted = eligible.filter((r) => value[r.permission])
  const configured = rows.filter((r) => value[r.permission])
  const scopes = new Set(
    configured.map((r) => JSON.stringify(value[r.permission]))
  )
  const mode = !eligible.length
    ? 'unavailable'
    : !granted.length
    ? 'none'
    : granted.length === eligible.length
    ? 'full'
    : eligible.every(
        (o) => Boolean(value[o.permission]) === (o.accessType === 'read')
      )
    ? 'read'
    : 'custom'
  return {
    mode,
    available: eligible.length,
    count: granted.length,
    restricted: configured.length - granted.length,
    scope:
      scopes.size > 1
        ? 'Mixed resource access'
        : configured.length
        ? describe(value[configured[0].permission])
        : '',
  }
}
export function applyPermissions(
  rows: readonly Entry[],
  value: Grants,
  limits: Limits,
  mode: Mode | 'scope',
  strategy: Strategy,
  binary = false
) {
  const next = { ...value },
    skipped: Limits = {}
  for (const o of rows) {
    const k = o.permission
    if (mode === 'none' || (mode === 'read' && o.accessType === 'write')) {
      delete next[k]
      continue
    }
    if (mode === 'scope' && !value[k]) continue
    if (limits[o.id]) {
      skipped[k] = limits[o.id]
      continue
    }
    if (binary) {
      next[k] = [{ type: 'self' }]
      continue
    }
    if (strategy === 'keep' && next[k]) continue
    // Site includes validated shared definitions as well as visible collection data.
    const supported = o.supportedScopes
    const widest = supported.includes('site')
      ? 'site'
      : supported.length === 1 && ['self', 'global'].includes(supported[0])
      ? supported[0]
      : null
    const rule =
      typeof strategy === 'string'
        ? widest
          ? ({ type: widest } as ResourceScope)
          : null
        : strategy
    if (
      !rule ||
      !supported.includes(rule.type) ||
      ('ids' in rule && !rule.ids.length)
    ) {
      skipped[k] =
        'Choose a supported limit · ' +
        supported.map((t) => scopeLabels[t]).join(', ')
      continue
    }
    next[k] = [rule]
  }
  return { next, skipped }
}

export function matchingPermissions(
  groups: ReturnType<typeof sections>,
  query: string,
  filter: string,
  value: Grants,
  initial: Grants,
  limits: Limits
) {
  const visible = new Set<string>()
  for (const g of groups)
    for (const c of g.caps)
      for (const o of c.rows) {
        if (
          [
            g.label,
            g.description,
            c.label,
            o.displayName,
            o.category,
            o.description,
            o.id,
            o.mcp.toolName,
          ]
            .join(' ')
            .toLowerCase()
            .includes(query) &&
          (filter === 'all' ||
            filter === o.accessType ||
            (filter === 'approval' && o.confirmation) ||
            (filter === 'granted' && value[o.permission]) ||
            (filter === 'denied' && !value[o.permission]) ||
            (filter === 'changed' && changed(initial, value, o.permission)) ||
            (filter === 'blocked' && limits[o.id]))
        )
          visible.add(o.id)
      }
  return visible
}
