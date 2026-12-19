'use client'
import { useEffect, useState } from 'react'
import type { ResourceScope } from '@/lib/integrations/contracts'
import { Field } from '@/components/ui'
import { formatTypography } from '@/lib/typography'
export function ScopePicker({
  scope,
  onChange,
}: {
  scope: ResourceScope
  onChange: (scope: ResourceScope) => void
}) {
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<
    { id: string; name: string; collection?: { name: string } }[]
  >([])
  const scopeType = scope.type
  useEffect(() => {
    if (!['collection', 'location', 'resource'].includes(scopeType)) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setFailed(false)
      fetch(
        `/api/integrations/manage?kind=${scopeType}&q=${encodeURIComponent(
          query
        )}`,
        { signal: controller.signal }
      )
        .then((r) => {
          if (!r.ok) throw Error()
          return r.json()
        })
        .then((result) => setItems(result.items || []))
        .catch(() => {
          if (!controller.signal.aborted) setFailed(true)
        })
    }, 200)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [scopeType, query])
  if (!('ids' in scope)) return null
  return (
    <div className="space-y-2">
      <Field
        label="Search eligible resources"
        value={query}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
          setQuery(e.target.value)
        }
      />
      <div className="max-h-44 overflow-y-auto rounded border p-2">
        {items.map((item) => (
          <label key={item.id} className="flex items-start gap-2 py-1 text-sm">
            <input
              type="checkbox"
              disabled={scope.ids.length >= 100 && !scope.ids.includes(item.id)}
              checked={scope.ids.includes(item.id)}
              onChange={(e) =>
                onChange({
                  ...scope,
                  ids: e.target.checked
                    ? [...scope.ids, item.id]
                    : scope.ids.filter((id) => id !== item.id),
                })
              }
            />
            <span>
              {formatTypography(item.name)}
              {item.collection
                ? ` · ${formatTypography(item.collection.name)}`
                : ''}
            </span>
          </label>
        ))}
        {failed ? (
          <p role="alert">Unable to load resources. Try searching again.</p>
        ) : (
          !items.length && <p className="text-sm">No matching resources.</p>
        )}
      </div>
      <p className="text-sm">
        {scope.ids.length} of 100 selected. Search results show up to 100
        matches.
      </p>
      {scope.ids
        .filter((id) => !items.some((item) => item.id === id))
        .map((id) => (
          <label key={id} className="flex gap-2 break-all text-sm">
            <input
              type="checkbox"
              checked
              onChange={() =>
                onChange({
                  ...scope,
                  ids: scope.ids.filter((value) => value !== id),
                })
              }
            />
            <code>{id}</code>
          </label>
        ))}
      {scope.type === 'location' && (
        <label className="flex gap-2 text-sm">
          <input
            type="checkbox"
            checked={scope.includeDescendants}
            onChange={(e) =>
              onChange({ ...scope, includeDescendants: e.target.checked })
            }
          />
          Include descendant locations
        </label>
      )}
    </div>
  )
}
export function newScope(type: ResourceScope['type']): ResourceScope {
  return type === 'location'
    ? { type, ids: [], includeDescendants: false }
    : type === 'collection' || type === 'resource'
    ? { type, ids: [] }
    : { type }
}
