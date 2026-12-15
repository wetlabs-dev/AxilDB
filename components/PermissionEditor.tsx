'use client'
import { useEffect, useState } from 'react'
import type { Grants, ResourceScope } from '@/lib/integrations/contracts'
import type { operationMetadata } from '@/lib/integrations/registry'
import { newScope, ScopePicker, scopeLabels } from './IntegrationsPanel'
type Entry = ReturnType<typeof operationMetadata>
type Kind = ResourceScope['type']
const styles = 'rounded border px-3 py-2 text-sm'
const widest: Kind[] = ['site', 'global', 'self']
export function PermissionEditor({
  operations,
  initial,
  value,
  change,
  blocked = [],
  binary = false,
}: {
  operations: Entry[]
  initial: Grants
  value: Grants
  change: (next: Grants) => void
  blocked?: string[]
  binary?: boolean
}) {
  const [bulk,setBulk]=useState(false)
  const [search, find] = useState(''),
    [filter, setFilter] = useState('all'),
    [selected, select] = useState<string[]>([]),
    [scope, setScope] = useState<ResourceScope>(newScope('collection')),
    [notice, setNotice] = useState('')
  const dirty = (id: string) =>
    JSON.stringify(initial[id]) !== JSON.stringify(value[id])
  const changes = operations.filter((o) => dirty(o.id))
  const filtered = operations.filter(
    (o) =>
      [o.displayName, o.category, o.description, o.id, o.mcp.toolName]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase()) &&
      (filter === 'all' ||
        filter === o.accessType ||
        (filter === 'approval' && o.confirmation) ||
        (filter === 'granted' && value[o.id]) ||
        (filter === 'denied' && !value[o.id]) ||
        (filter === 'changed' && dirty(o.id)) ||
        (filter === 'blocked' && blocked.includes(o.id)))
  )
  useEffect(() => {
    if (!changes.length) return
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [changes.length])
  function update(id: string, scopes?: ResourceScope[]) {
    const next = { ...value }
    if (scopes?.length) next[id] = scopes
    else delete next[id]
    change(next)
  }
  function apply(mode: 'remove' | 'wide' | 'specific') {
    const next = { ...value },
      skipped: string[] = []
    for (const op of operations.filter((o) => selected.includes(o.id))) {
      if (mode === 'remove') {
        delete next[op.id]
        continue
      }
      const type =
        mode === 'specific'
          ? scope.type
          : widest.find((t) => op.supportedScopes.includes(t))
      if (
        !binary &&
        (blocked.includes(op.id) || !type || !op.supportedScopes.includes(type))
      ) {
        skipped.push(op.id)
        continue
      }
      next[op.id] = [
        binary
          ? { type: 'self' }
          : mode === 'specific'
          ? scope
          : newScope(type!),
      ]
    }
    change(next)
    setNotice(
      selected.length -
        skipped.length +
        ' applied to draft.' +
        (skipped.length
          ? ' Unchanged because blocked or incompatible · ' + skipped.join(', ')
          : '')
    )
  }
  function selection(rows: Entry[], add: boolean) {
    const ids = rows.map((o) => o.id)
    select(
      add
        ? [...new Set([...selected, ...ids])]
        : selected.filter((id) => !ids.includes(id))
    )
  }
  const describe = (scopes?: ResourceScope[]) =>
    !scopes
      ? 'Off'
      : binary
      ? 'On'
      : scopes
          .map(
            (s) =>
              scopeLabels[s.type] +
              ('ids' in s ? ' · ' + s.ids.join(', ') : '') +
              (s.type === 'location' && s.includeDescendants
                ? ' with descendants'
                : '')
          )
          .join(' / ')
  return (
    <div className="my-4 min-w-0 space-y-3 break-words">
      <div className="sticky top-[4.25rem] md:top-0 z-10 flex flex-wrap items-center gap-2 rounded border bg-[Canvas] p-2 text-[CanvasText]">
        <input
          aria-label="Search permissions"
          placeholder="Search permissions"
          className={styles + ' min-w-0 flex-1'}
          value={search}
          onChange={(e) => find(e.target.value)}
        />
        <select
          className={styles}
          aria-label="Filter operations"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          {[
            'all',
            'read',
            'write',
            'approval',
            'granted',
            'denied',
            'changed',
            'blocked',
          ].map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
        <span className="text-sm" role="status">
          {selected.length} selected · {changes.length} changes
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['Select all', operations],
            ['Select filtered', filtered],
            ['Select reads', operations.filter((o) => o.accessType === 'read')],
          ] as [string, Entry[]][]
        ).map(([label, rows]) => (
          <button
            key={label}
            type="button"
            className={styles}
            onClick={() => select(rows.map((o) => o.id))}
          >
            {label} ({rows.length})
          </button>
        ))}
        <button type="button" className={styles} onClick={() => select([])}>
          Clear selection
        </button>
      </div>
      <p className="text-sm">
        Selection alone makes no changes. Actions affect all selected rows,
        including{' '}
        {selected.filter((id) => !filtered.some((o) => o.id === id)).length}{' '}
        hidden by filters.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={styles}
          disabled={!selected.length}
          onClick={() => apply('wide')}
        >
          {binary ? 'Allow selected' : 'Grant widest available scope'}
        </button>
        <button
          type="button"
          className={styles}
          disabled={!selected.length}
          onClick={() => apply('remove')}
        >
          Revoke selected
        </button>
        <button
          type="button"
          className={styles}
          onClick={() => {
            change(initial)
            setNotice('Draft reset.')
          }}
        >
          Discard changes
        </button>
      </div>
      {!binary && (
        <details onToggle={e=>setBulk(e.currentTarget.open)}>
          <summary>Assign a specific scope</summary>
          <select
            aria-label="Bulk resource scope"
            className={styles + ' w-full'}
            value={scope.type}
            onChange={(e) => setScope(newScope(e.target.value as Kind))}
          >
            {Object.entries(scopeLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          {bulk&&<ScopePicker key={scope.type} scope={scope} onChange={setScope} />}
          <button
            type="button"
            className={styles}
            disabled={!selected.length || ('ids' in scope && !scope.ids.length)}
            onClick={() => apply('specific')}
          >
            Replace selected scopes
          </button>
        </details>
      )}
      <p role="status">{notice}</p>
      {changes.length > 0 && (
        <details open>
          <summary>Review pending changes ({changes.length})</summary>
          <ul className="max-h-56 overflow-auto text-sm">
            {changes.map((o) => (
              <li key={o.id} className="border-b py-2">
                {o.displayName} · {describe(initial[o.id])} →{' '}
                {describe(value[o.id])}
                {o.confirmation ? ' · Browser approval required' : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
      {[...new Set(filtered.map((o) => o.category))].map((category) => {
        const rows = filtered.filter((o) => o.category === category)
        return (
          <details key={category} open className="rounded border p-3">
            <summary className="cursor-pointer font-semibold">
              {category} · {rows.length}
            </summary>
            <button
              type="button"
              className={styles}
              onClick={() => selection(rows, true)}
            >
              Select category
            </button>{' '}
            <button
              type="button"
              className={styles}
              onClick={() => selection(rows, false)}
            >
              Clear category
            </button>
            {rows.map((op) => {
              const scopes = value[op.id],
                missing = op.dependencies?.filter(
                  (id) => !value[id] || blocked.includes(id)
                )
              return (
                <div key={op.id} className="my-2 space-y-1 border-t pt-2">
                  <div className="flex flex-wrap items-start gap-3">
                    <label>
                      <input
                        type="checkbox"
                        checked={selected.includes(op.id)}
                        onChange={(e) => selection([op], e.target.checked)}
                      />{' '}
                      Select <span className="sr-only">{op.displayName}</span>
                    </label>
                    <label className="font-semibold">
                      <input
                        type="checkbox"
                        checked={!!scopes}
                        disabled={!scopes && !binary && blocked.includes(op.id)}
                        onChange={(e) =>
                          update(
                            op.id,
                            e.target.checked
                              ? [
                                  binary
                                    ? { type: 'self' }
                                    : newScope(
                                        op.supportedScopes.includes(
                                          'collection'
                                        )
                                          ? 'collection'
                                          : op.supportedScopes[0]
                                      ),
                                ]
                              : undefined
                          )
                        }
                      />{' '}
                      {op.displayName}
                    </label>
                  </div>
                  <p className="text-sm">
                    {op.accessType} · {op.riskLevel} risk{' '}
                    {op.confirmation ? ' · Requires browser approval' : ''}{' '}
                    {blocked.includes(op.id) ? ' · Blocked by policy' : ''}
                  </p>
                  {scopes && !!missing?.length && (
                    <p className="text-sm">
                      Missing dependencies · {missing.join(', ')}
                    </p>
                  )}
                  <details>
                    <summary className="text-sm">
                      {binary ? op.id : describe(scopes)}
                    </summary>
                    <p>{op.description}</p>
                    <code>{op.id}</code>
                  </details>
                  {!binary && scopes && (
                    <details
                      open={scopes.some((s) => 'ids' in s && !s.ids.length)}
                    >
                      <summary>Edit scopes</summary>
                      {scopes.map((s, i) => (
                        <div key={i} className="space-y-2 py-2">
                          <select
                            className={styles + ' w-full'}
                            aria-label="Resource scope"
                            value={s.type}
                            onChange={(e) =>
                              update(
                                op.id,
                                scopes.map((v, j) =>
                                  j === i ? newScope(e.target.value as Kind) : v
                                )
                              )
                            }
                          >
                            {op.supportedScopes.map((t) => (
                              <option key={t} value={t}>
                                {scopeLabels[t]}
                              </option>
                            ))}
                          </select>
                          {'ids' in s && (
                            <ResourceChooser key={s.type} scope={s} onChange={v=>update(op.id,scopes.map((x,j)=>i===j?v:x))}/>
                          )}
                          <button
                            className={styles}
                            type="button"
                            onClick={() =>
                              update(
                                op.id,
                                scopes.filter((_, j) => j !== i)
                              )
                            }
                          >
                            Remove scope
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        className={styles}
                        onClick={() =>
                          update(op.id, [
                            ...scopes,
                            newScope(
                              op.supportedScopes.includes('collection')
                                ? 'collection'
                                : op.supportedScopes[0]
                            ),
                          ])
                        }
                      >
                        Add resource scope
                      </button>
                    </details>
                  )}
                </div>
              )
            })}
          </details>
        )
      })}
    </div>
  )
}

function ResourceChooser({scope,onChange}:{scope:Extract<ResourceScope,{ids:string[]}>;onChange:(value:ResourceScope)=>void}){
 const [open,set]=useState(!scope.ids.length)
 return <details open={open} onToggle={e=>set(e.currentTarget.open)}><summary>Choose resources</summary>{open&&<ScopePicker scope={scope} onChange={onChange}/>}</details>
}
