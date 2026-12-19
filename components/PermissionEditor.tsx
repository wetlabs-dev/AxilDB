'use client'
import { useEffect, useMemo, useState, useRef, type ReactNode } from 'react'
import {
  KeyRound,
  Leaf,
  Sprout,
  HeartPulse,
  GitBranch,
  FlaskConical,
  ChartNoAxesCombined,
  Images,
  Workflow,
  ChevronDown,
  ChevronRight,
  Search,
} from 'lucide-react'
import { Button } from './ui'
import { ScopePicker, newScope } from './ScopePicker'
import { formatTypography as fmt } from '@/lib/typography'
import type { Grants, ResourceScope } from '@/lib/integrations/contracts'
import {
  matchingPermissions,
  applyPermissions,
  summary,
  changed,
  describe,
  scopeLabels,
  sections,
  type Entry,
  type Limits,
  type Strategy,
  type Mode,
} from '@/lib/integrations/permission-draft'
const icons: Record<string, typeof Leaf> = {
  core: KeyRound,
  collection: Leaf,
  care: Sprout,
  health: HeartPulse,
  lifecycle: GitBranch,
  recipes: FlaskConical,
  intelligence: ChartNoAxesCombined,
  media: Images,
  workflows: Workflow,
}
const input =
  'ax-control min-h-11 max-w-full min-w-0 rounded-md border px-2 text-sm'
const minor = 'text-sm text-[var(--ax-muted)]'
const row = 'flex flex-wrap items-center gap-2'
const action =
  'min-h-11 rounded-md border px-3 text-sm font-medium hover:bg-[var(--ax-primary-wash)] disabled:opacity-50'
function Act({
  children,
  run,
  disabled = false,
}: {
  children: ReactNode
  run: () => void
  disabled?: boolean
}) {
  return (
    <button type="button" className={action} disabled={disabled} onClick={run}>
      {children}
    </button>
  )
}
type Props = {
  operations: Entry[]
  initial: Grants
  value: Grants
  change: (next: Grants) => void
  limits?: Limits
  binary?: boolean
  busy: boolean
  save: () => void
  saveLabel: string
  reviewLabel?: string
  consent?: boolean
  context?: ReactNode
  disabled?: boolean
}
function Level({
  rows,
  value,
  limits,
  label,
  apply,
  expand,
}: {
  rows: Entry[]
  value: Grants
  limits: Limits
  label: string
  apply: (m: Mode) => void
  expand: () => void
}) {
  const info = summary(rows, value, limits)
  const mixed =
    rows.some((o) => !limits[o.id] && o.accessType === 'read') &&
    rows.some((o) => !limits[o.id] && o.accessType === 'write')
  return (
    <select
      aria-label={label + ' permission level'}
      className={input + ' w-40 font-medium'}
      value={info.mode}
      disabled={!info.available && !info.restricted}
      onChange={(e) =>
        e.target.value === 'custom' ? expand() : apply(e.target.value as Mode)
      }
    >
      {!info.available ? (
        <option value="unavailable" disabled>
          Unavailable
        </option>
      ) : (
        <option value="full">Full access</option>
      )}
      {mixed && <option value="read">Read only</option>}
      <option value="none">No access</option>
      <option value="custom">Custom</option>
    </select>
  )
}
function Rule({
  rule,
  label,
  types,
  change,
}: {
  rule: ResourceScope
  label: string
  types: ResourceScope['type'][]
  change: (s: ResourceScope) => void
}) {
  const [editing, show] = useState(!('ids' in rule && rule.ids.length))
  return (
    <div className="space-y-2">
      <select
        aria-label={label + ' resource access'}
        className={input + ' w-full'}
        value={rule.type}
        onChange={(e) =>
          change(newScope(e.target.value as ResourceScope['type']))
        }
      >
        {types.map((t) => (
          <option key={t} value={t}>
            {scopeLabels[t]}
          </option>
        ))}
      </select>
      {'ids' in rule && !editing && rule.ids.length ? (
        <Act run={() => show(true)}>Edit {rule.ids.length} selected</Act>
      ) : (
        <ScopePicker key={rule.type} scope={rule} onChange={change} />
      )}
    </div>
  )
}
function Access({
  rows,
  label,
  apply,
}: {
  rows: Entry[]
  label: string
  apply: (s: Strategy, grant: boolean) => void
}) {
  const types = [...new Set(rows.flatMap((o) => o.supportedScopes))]
  const [rule, set] = useState(
    newScope(types.includes('collection') ? 'collection' : types[0])
  )
  const [editing, show] = useState(false)
  const incomplete = 'ids' in rule && !rule.ids.length
  return (
    <details
      className="my-1 text-sm"
      onToggle={(e) => show(e.currentTarget.open)}
    >
      <summary className="min-h-11 py-3 font-medium">
        Resource access · {label}
      </summary>
      <div className="space-y-3 pb-3">
        <p>
          Replace individual limits on compatible permissions. Other permissions
          stay unchanged. All accessible collections includes future collections
          you can access.
        </p>
        {editing && (
          <Rule label={label} types={types} rule={rule} change={set} />
        )}
        <div className={row}>
          <Act disabled={incomplete} run={() => apply(rule, false)}>
            Apply to granted
          </Act>
          <Act disabled={incomplete} run={() => apply(rule, true)}>
            Grant with these limits
          </Act>
          <Act run={() => apply('wide', false)}>Widest for granted</Act>
          <Act run={() => apply('wide', true)}>Allow all at widest access</Act>
        </div>
      </div>
    </details>
  )
}
export function PermissionEditor({
  operations,
  initial,
  value,
  change,
  limits = {},
  binary = false,
  busy,
  save,
  saveLabel,
  reviewLabel = 'Review changes',
  consent,
  context,
  disabled = false,
}: Props) {
  const [search, find] = useState(''),
    [filter, setFilter] = useState('all'),
    [advanced, toggle] = useState(false),
    [selected, select] = useState<string[]>([]),
    [open, setOpen] = useState<string[]>([]),
    [review, setReview] = useState(false),
    [issues, setIssues] = useState<Limits>({}),
    [notice, setNotice] = useState(''),
    [retain, confirmLimits] = useState(false),
    [accept, confirmSharing] = useState(false)
  const anchor = useRef<HTMLHeadingElement>(null)
  const groups = useMemo(() => sections(operations), [operations])
  const dirty = (o: Entry) => changed(initial, value, o.permission)
  const changes = operations.filter(dirty)
  const invalid = operations.filter((o) =>
    value[o.permission]?.some((s) => 'ids' in s && !s.ids.length)
  )
  const sharing = changes.some(
    (o) =>
      o.id.startsWith('documents.share.') &&
      !o.id.endsWith('.revoke') &&
      value[o.permission]
  )
  const query = search.trim().toLowerCase()
  const searching = !!query || filter !== 'all'
  const visible = matchingPermissions(
    groups,
    query,
    filter,
    value,
    initial,
    limits
  )
  const matching = operations.filter((o) => visible.has(o.id)),
    chosen = operations.filter((o) => selected.includes(o.id))
  useEffect(() => {
    if (!changes.length) return
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [changes.length])
  function update(rows: Entry[], next: Grants, skipped: Limits = {}) {
    const remaining = { ...issues }
    for (const o of rows) delete remaining[o.permission]
    setIssues({ ...remaining, ...skipped })
    setNotice(
      rows.filter((o) => changed(value, next, o.permission)).length +
        ' changed in draft · ' +
        Object.keys(skipped).length +
        ' skipped'
    )
    change(next)
  }
  function apply(
    rows: Entry[],
    mode: Mode | 'scope',
    strategy: Strategy = 'keep'
  ) {
    const { next, skipped } = applyPermissions(
      rows,
      value,
      limits,
      mode,
      strategy,
      binary
    )
    update(rows, next, skipped)
  }
  function edit(o: Entry, scopes: ResourceScope[]) {
    const next = { ...value }
    if (scopes.length) next[o.permission] = scopes
    else delete next[o.permission]
    update([o], next)
  }
  function selectRows(rows: Entry[]) {
    select([...new Set([...selected, ...rows.map((r) => r.id)])])
  }
  function bulk(rows: Entry[], name: string) {
    return (
      <div className={row}>
        <span>
          {name} ({rows.length})
        </span>
        <Act disabled={!rows.length} run={() => apply(rows, 'full')}>
          Allow {name}
        </Act>
        <Act disabled={!rows.length} run={() => apply(rows, 'read')}>
          Read only · {name}
        </Act>
        <Act disabled={!rows.length} run={() => apply(rows, 'none')}>
          Revoke {name}
        </Act>
      </div>
    )
  }
  function page(next: boolean) {
    setReview(next)
    confirmSharing(false)
    confirmLimits(false)
    requestAnimationFrame(() => {
      anchor.current?.focus()
      anchor.current?.scrollIntoView({ block: 'center' })
    })
  }
  const skipped = Object.keys(issues).length
  const unresolved = operations.filter(
    (o) => issues[o.permission] && !limits[o.id] && value[o.permission]
  )
  const exceptions = skipped > 0 && (
    <details className="rounded-md bg-[var(--ax-warning-soft)] p-3 text-sm">
      <summary>{skipped} unchanged · review access limits</summary>
      {operations.map(
        (o) =>
          issues[o.permission] && (
            <p key={o.id}>
              {fmt(o.displayName)} — {issues[o.permission]}
            </p>
          )
      )}
    </details>
  )
  const describeRule = (o: Entry, v: Grants) =>
    binary
      ? v[o.permission]
        ? 'Allowed'
        : 'Denied'
      : describe(v[o.permission], true)
  return (
    <div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
      <h3 ref={anchor} tabIndex={-1} className="text-xl font-bold">
        {review ? 'Review access' : 'Permissions'}
      </h3>
      {review ? (
        <div className="space-y-3">
          {context}
          <p>
            {changes.filter((o) => !initial[o.permission]).length} added ·{' '}
            {changes.filter((o) => !value[o.permission]).length} removed ·{' '}
            {
              changes.filter(
                (o) => initial[o.permission] && value[o.permission]
              ).length
            }{' '}
            individual limits replaced
          </p>
          <p>
            {
              operations.filter(
                (o) => value[o.permission] && o.accessType === 'write'
              ).length
            }{' '}
            permissions can change records or request actions.{' '}
            {
              operations.filter((o) => value[o.permission] && o.confirmation)
                .length
            }{' '}
            require independent confirmation.
          </p>
          {!binary && (
            <p>
              All accessible collections includes future eligible collections.
              Only the permissions listed here are included. Access still
              depends on membership and role.
            </p>
          )}
          {exceptions}
          {groups.map((g) => {
            const rows = g.rows.filter(
              (o) => initial[o.permission] || value[o.permission]
            )
            if (!rows.length) return null
            const affected = rows.filter(dirty)
            return (
              <section
                key={g.id}
                className="space-y-1 rounded-md border p-3 text-sm"
              >
                <strong>{g.label}</strong> ·{' '}
                {rows.filter((o) => value[o.permission]).length} configured ·{' '}
                {affected.length} changed
                {!binary && <p>{summary(rows, value, limits).scope}</p>}
                {(['Added', 'Removed', 'Limits changed'] as const).map(
                  (kind) => {
                    const capabilities = g.caps.filter((c) =>
                      c.rows.some(
                        (o) =>
                          dirty(o) &&
                          (kind === 'Added'
                            ? !initial[o.permission]
                            : kind === 'Removed'
                            ? !value[o.permission]
                            : initial[o.permission] && value[o.permission])
                      )
                    )
                    return capabilities.length ? (
                      <p key={kind}>
                        {kind} · {capabilities.map((c) => c.label).join(', ')}
                      </p>
                    ) : null
                  }
                )}
                {rows.some((o) => value[o.permission] && limits[o.id]) && (
                  <p>
                    Some configured permissions are blocked. They may become
                    available if restrictions change.
                  </p>
                )}
                <details>
                  <summary className="min-h-11 py-3 font-medium">
                    Exact permissions ({rows.length})
                  </summary>
                  {rows.map((o) => (
                    <div key={o.id} className="border-t py-2 text-sm">
                      <strong>{fmt(o.displayName)}</strong> · {o.accessType} ·{' '}
                      {o.riskLevel}
                      {o.confirmation ? ' · Confirmation required' : ''}
                      <code className="block">{o.id}</code>
                      {dirty(o) && <span>{describeRule(o, initial)} → </span>}
                      {describeRule(o, value)} {limits[o.id]}
                    </div>
                  ))}
                </details>
              </section>
            )
          })}
          {changes.some(
            (o) => value[o.permission] && o.riskLevel !== 'low'
          ) && (
            <p>
              Includes consequential changes to records, groups of plants or
              collection structure. Check the affected permissions before
              saving.
            </p>
          )}
          {!!unresolved.length && (
            <label className="flex items-start gap-2 rounded border p-3">
              <input
                type="checkbox"
                checked={retain}
                onChange={(e) => confirmLimits(e.target.checked)}
              />
              Keep existing access for {unresolved.length} incompatible
              permissions. Their current limits may be broader than the
              requested access.
            </label>
          )}
          {sharing && (
            <label className="flex gap-2 rounded bg-[var(--ax-warning-soft)] p-3">
              <input
                type="checkbox"
                checked={accept}
                onChange={(e) => confirmSharing(e.target.checked)}
              />
              I explicitly include exhibit sharing. Shared documents can be
              visible outside this account.
            </label>
          )}
          <div className={row}>
            <Button
              type="button"
              disabled={
                busy ||
                disabled ||
                (sharing && !accept) ||
                (!!unresolved.length && !retain)
              }
              onClick={save}
            >
              {saveLabel}
            </Button>
            <Act disabled={busy} run={() => page(false)}>
              Edit selection
            </Act>
          </div>
        </div>
      ) : (
        <>
          <div className={row}>
            {consent &&
              !open.includes('core') &&
              !searching &&
              operations
                .filter((o) => o.id === 'account.profile.read')
                .map((o) => (
                  <label
                    key={o.id}
                    className="flex w-full items-center gap-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      aria-label={o.displayName}
                      checked={!!value[o.permission]}
                      onChange={(e) =>
                        apply([o], e.target.checked ? 'full' : 'none')
                      }
                    />
                    Share my AxilDB account identifier
                  </label>
                ))}
            <Act run={() => apply(operations, 'full')}>Allow all</Act>
            <Act run={() => apply(operations, 'read')}>Read only</Act>
            <Act run={() => apply(operations, 'none')}>Deny all</Act>
            <Act
              run={() => {
                change(initial)
                setIssues({})
                setNotice('Draft discarded')
              }}
            >
              Discard changes
            </Act>
          </div>
          <p className={minor}>
            Levels affect the whole group, even when filtered.{' '}
            {binary
              ? 'These settings set a ceiling. They do not grant access to an account.'
              : 'Existing limits stay in place. New permissions use the widest eligible access. Roles and approvals still apply.'}
          </p>
          {!binary && (
            <Access
              rows={operations}
              label="All groups"
              apply={(s, grant) =>
                apply(operations, grant ? 'full' : 'scope', s)
              }
            />
          )}
          <div className="grid grid-cols-2 items-center gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,13rem)_auto]">
            <label className="relative col-span-2 min-w-0 sm:col-span-1">
              <Search
                size={16}
                aria-hidden
                className="absolute left-3 top-3.5"
              />
              <input
                aria-label="Search permissions"
                className={input + ' w-full pl-9'}
                placeholder="Search permissions"
                type="search"
                value={search}
                onChange={(e) => find(e.target.value)}
              />
            </label>
            <select
              className={input}
              aria-label="Filter operations"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              {Object.entries({
                all: 'All permissions',
                read: 'Reads',
                write: 'Writes',
                approval: 'Confirmation required',
                granted: 'Granted',
                denied: 'Denied',
                changed: 'Pending changes',
                blocked: 'Restricted',
              }).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="min-h-11 text-sm underline"
              aria-expanded={advanced}
              onClick={() => toggle(!advanced)}
            >
              Advanced selection
            </button>
          </div>
          {advanced && (
            <div className="space-y-2 rounded-md border p-3 text-sm">
              <div className={row}>
                {(
                  [
                    ['Select all', operations],
                    ['Select filtered', matching],
                    [
                      'Select reads',
                      operations.filter((o) => o.accessType === 'read'),
                    ],
                  ] as [string, Entry[]][]
                ).map(([name, rows]) => (
                  <Act key={name} run={() => selectRows(rows)}>
                    {name} ({rows.length})
                  </Act>
                ))}
                <Act run={() => select([])}>Clear selection</Act>
              </div>
              <p>
                {selected.length} selected ·{' '}
                {selected.filter((id) => !visible.has(id)).length} hidden.
                Selection alone never changes access.
              </p>
              {bulk(chosen, 'selected')}
              {searching && bulk(matching, 'matching')}
              {!binary && chosen.length > 0 && (
                <>
                  <Act run={() => apply(chosen, 'full', 'wide')}>
                    Grant widest available scope
                  </Act>
                  <Access
                    label="Selected permissions"
                    rows={chosen}
                    apply={(s, grant) =>
                      apply(chosen, grant ? 'full' : 'scope', s)
                    }
                  />
                </>
              )}
              {!binary && (
                <Act
                  run={() =>
                    update(
                      operations,
                      applyPermissions(
                        operations.filter((o) =>
                          ['site.info.read', 'account.profile.read'].includes(
                            o.id
                          )
                        ),
                        {},
                        limits,
                        'full',
                        'wide'
                      ).next
                    )
                  }
                >
                  Minimal connection preset
                </Act>
              )}
            </div>
          )}
          <p role="status" className={minor}>
            {notice}
            {notice && searching ? ' · ' : ''}
            {searching && matching.length + ' matching permissions'}
          </p>
          {exceptions}
          {!matching.length && <p>No matching permissions.</p>}
          <div className="divide-y rounded-lg border">
            {groups.map((g) => {
              if (!g.rows.some((o) => visible.has(o.id))) return null
              const expanded = searching || open.includes(g.id),
                info = summary(g.rows, value, limits),
                Icon = icons[g.id]
              const expand = () => setOpen([...new Set([...open, g.id])])
              const restrictions = [
                ...new Set(
                  g.rows.flatMap((o) => (limits[o.id] ? [limits[o.id]] : []))
                ),
              ]
              return (
                <section key={g.id}>
                  <div className="flex flex-wrap items-center gap-2 px-3 py-2 sm:px-4">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-label={g.label}
                      className="flex min-h-11 min-w-0 flex-[1_1_22rem] items-start gap-3 py-1 text-left"
                      onClick={() => {
                        if (searching) {
                          find('')
                          setFilter('all')
                        }
                        if (expanded) setOpen(open.filter((k) => k !== g.id))
                        else expand()
                      }}
                    >
                      <Icon
                        size={20}
                        aria-hidden
                        className="mt-1 shrink-0 text-[var(--ax-primary)]"
                      />
                      <span className="min-w-0 flex-1">
                        <strong className="block font-semibold">
                          {g.label}
                        </strong>
                        <span className={'block ' + minor}>
                          {g.description}
                        </span>
                        <span className={'block ' + minor}>
                          {info.count} of {info.available} eligible
                          {!binary && info.scope ? ' · ' + info.scope : ''}
                          {g.rows.some(dirty) ? ' · Unsaved' : ''}
                        </span>
                        {restrictions.length > 0 && (
                          <span className="block text-sm">
                            {g.rows.length - info.available} unavailable ·{' '}
                            {restrictions.join(' · ')}
                            {info.restricted
                              ? ' · ' +
                                info.restricted +
                                ' configured but blocked'
                              : ''}
                          </span>
                        )}
                      </span>
                      {expanded ? (
                        <ChevronDown aria-hidden size={18} />
                      ) : (
                        <ChevronRight aria-hidden size={18} />
                      )}
                    </button>
                    <Level
                      label={g.label}
                      rows={g.rows}
                      value={value}
                      limits={limits}
                      apply={(m) => apply(g.rows, m)}
                      expand={expand}
                    />
                  </div>
                  {expanded && (
                    <div className="space-y-2 bg-[var(--ax-bg-soft)] px-3 pb-3 sm:px-5">
                      {advanced && (
                        <Act run={() => selectRows(g.rows)}>
                          Select entire group ({g.rows.length})
                        </Act>
                      )}
                      {!binary && (
                        <Access
                          label={g.label}
                          rows={g.rows}
                          apply={(s, grant) =>
                            apply(g.rows, grant ? 'full' : 'scope', s)
                          }
                        />
                      )}
                      {g.caps.map((c) => {
                        const rows = c.rows.filter((o) => visible.has(o.id))
                        if (!rows.length) return null
                        return (
                          <div key={c.id} className="border-t py-2">
                            <div className={row + ' justify-between'}>
                              <h4 className="font-semibold">{c.label}</h4>
                              {c.rows.length > 1 && (
                                <Level
                                  label={c.label}
                                  rows={c.rows}
                                  value={value}
                                  limits={limits}
                                  apply={(m) => apply(c.rows, m)}
                                  expand={() =>
                                    document
                                      .getElementById(g.id + c.id)
                                      ?.focus()
                                  }
                                />
                              )}
                            </div>
                            {rows.map((o, i) => {
                              const scopes = value[o.permission],
                                blocked = limits[o.id]
                              const missing = o.dependencies?.filter(
                                (id) => !value[id] || limits[id]
                              )
                              return (
                                <div
                                  key={o.id}
                                  className="my-2 rounded-md border bg-[var(--ax-surface)] p-3 text-sm"
                                >
                                  <div className={row}>
                                    {advanced && (
                                      <label>
                                        <input
                                          type="checkbox"
                                          aria-label={'Select ' + o.displayName}
                                          checked={selected.includes(o.id)}
                                          onChange={(e) =>
                                            e.target.checked
                                              ? selectRows([o])
                                              : select(
                                                  selected.filter(
                                                    (k) => k !== o.id
                                                  )
                                                )
                                          }
                                        />{' '}
                                        Select
                                      </label>
                                    )}
                                    <label className="flex min-h-11 items-center gap-2 font-medium">
                                      <input
                                        id={i === 0 ? g.id + c.id : undefined}
                                        type="checkbox"
                                        disabled={!!blocked && !scopes}
                                        checked={!!scopes}
                                        onChange={(e) =>
                                          edit(
                                            o,
                                            e.target.checked
                                              ? binary
                                                ? [{ type: 'self' }]
                                                : [
                                                    newScope(
                                                      o.supportedScopes.includes(
                                                        'collection'
                                                      )
                                                        ? 'collection'
                                                        : o.supportedScopes[0]
                                                    ),
                                                  ]
                                              : []
                                          )
                                        }
                                      />
                                      {fmt(o.displayName)}
                                    </label>
                                    {o.confirmation && (
                                      <span>Confirmation required</span>
                                    )}
                                    {dirty(o) && <span>Unsaved</span>}
                                  </div>
                                  {blocked && <p>Unavailable · {blocked}</p>}
                                  {!!missing?.length && scopes && (
                                    <p>
                                      Related permissions missing or restricted.
                                      Some actions may be unavailable.
                                    </p>
                                  )}
                                  <details>
                                    <summary className="min-h-11 py-2">
                                      Details
                                      {!binary && scopes
                                        ? ' · ' + describe(scopes)
                                        : ''}
                                    </summary>
                                    <p>{fmt(o.description)}</p>
                                    <code>{o.id}</code> · {o.accessType} ·{' '}
                                    {o.riskLevel} ·{' '}
                                    {o.confirmation
                                      ? 'Browser confirmation required'
                                      : 'No separate browser confirmation'}
                                    <p>Configured · {describeRule(o, value)}</p>
                                    <p>
                                      Effective access ·{' '}
                                      {!scopes
                                        ? 'Denied'
                                        : blocked ||
                                          (binary
                                            ? 'Permitted at this layer only'
                                            : 'Subject to current role, resource access and related permissions')}
                                    </p>
                                    {!binary && (
                                      <p>
                                        Supports{' '}
                                        {o.supportedScopes
                                          .map((t) => scopeLabels[t])
                                          .join(', ')}
                                      </p>
                                    )}
                                    {!!o.dependencies?.length && (
                                      <p>
                                        Related permissions ·{' '}
                                        {o.dependencies.join(', ')}
                                      </p>
                                    )}
                                  </details>
                                  {!binary && scopes && !blocked && (
                                    <div className="space-y-2">
                                      {scopes.map((s, j) => (
                                        <div key={j}>
                                          <Rule
                                            label={o.displayName}
                                            rule={s}
                                            types={o.supportedScopes}
                                            change={(r) =>
                                              edit(
                                                o,
                                                scopes.map((old, k) =>
                                                  k === j ? r : old
                                                )
                                              )
                                            }
                                          />
                                          {scopes.length > 1 && (
                                            <Act
                                              run={() =>
                                                edit(
                                                  o,
                                                  scopes.filter(
                                                    (_, k) => k !== j
                                                  )
                                                )
                                              }
                                            >
                                              Remove limit
                                            </Act>
                                          )}
                                        </div>
                                      ))}
                                      {o.supportedScopes.length > 1 &&
                                        scopes.length < 100 && (
                                          <Act
                                            run={() =>
                                              edit(o, [
                                                ...scopes,
                                                newScope('collection'),
                                              ])
                                            }
                                          >
                                            Add another access rule
                                          </Act>
                                        )}
                                    </div>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </section>
              )
            })}
          </div>
          {invalid.length > 0 && (
            <p role="alert">
              Choose resources or turn off{' '}
              {invalid.map((o) => o.displayName).join(', ')} before review.
            </p>
          )}
          <div
            className={
              'sticky bottom-0 z-10 flex items-center justify-between gap-2 border-t bg-[var(--ax-surface)] py-2'
            }
          >
            <span className="text-sm">
              {Object.keys(value).length} configured · {changes.length} pending
            </span>
            <Button
              type="button"
              disabled={busy || disabled || !!invalid.length}
              onClick={() => page(true)}
            >
              {reviewLabel}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
