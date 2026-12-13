'use client'
import { useState } from 'react'
import { issueCatalog } from '@/lib/issue-catalog'

export function Catalog({ existing }: { existing: string[] }) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  return (
    <fieldset>
      <legend>Report issues</legend>
      <label>
        Search symptoms, pests and causes
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <p aria-live="polite">
        {selected.length
          ? selected.join(' · ')
          : 'Select any that apply. Update existing issues in their history.'}
      </p>
      {selected.map((title) => (
        <input type="hidden" key={title} name="title" value={title} />
      ))}
      <div className="max-h-56 overflow-auto">
        {Object.entries(issueCatalog).map(([group, titles]) => {
          const matches = titles.filter((t) =>
            (group + ' ' + t).toLowerCase().includes(query.trim().toLowerCase())
          )
          return matches.length ? (
            <details key={group} open={!!query}>
              <summary>
                {group} · {matches.length}
              </summary>
              {matches.map((t) => (
                <label key={t}>
                  <input
                    type="checkbox"
                    disabled={existing.includes(t)}
                    checked={selected.includes(t)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, t]
                          : selected.filter((v) => v !== t)
                      )
                    }
                  />{' '}
                  {t}
                  {existing.includes(t) ? ' (active)' : ''}
                </label>
              ))}
            </details>
          ) : null
        })}
      </div>
      <label>
        Other concern
        <input name="custom" maxLength={120} />
      </label>
    </fieldset>
  )
}

export function Workload({
  health,
  pest,
  healthUnit,
  pestUnit,
  counts,
}: {
  health: number
  pest: number
  healthUnit: string
  pestUnit: string
  counts: number[]
}) {
  const days: Record<string, number> = {
    DAY: 1,
    WEEK: 7,
    MONTH: 365.25 / 12,
    YEAR: 365.25,
  }
  function estimate(h: number, hu: string, p: number, pu: string) {
    return (
      30 *
      (counts[0] / (h * days[hu]) + counts[1] / (p * days[pu]))
    ).toFixed(1)
  }
  const baseline = estimate(health, healthUnit, pest, pestUnit)
  const [next, setNext] = useState(baseline)
  return (
    <div
      onChange={(e) => {
        const data = new FormData(e.currentTarget.closest('form')!)
        setNext(
          estimate(
            Number(data.get('health')),
            String(data.get('healthUnit')),
            Number(data.get('pest')),
            String(data.get('pestUnit'))
          )
        )
      }}
    >
      {(['health', 'pest'] as const).map((k) => (
        <div className="fields" key={k}>
          <label>
            {k === 'health' ? 'Health' : 'Pest'} interval
            <input
              name={k}
              required
              type="number"
              min={1}
              max={3650}
              defaultValue={k === 'health' ? health : pest}
            />
          </label>
          <label>
            Unit
            <select
              name={k + 'Unit'}
              defaultValue={k === 'health' ? healthUnit : pestUnit}
            >
              {Object.keys(days).map((u) => (
                <option key={u} value={u}>
                  {u.toLowerCase()}s
                </option>
              ))}
            </select>
          </label>
        </div>
      ))}
      <p aria-live="polite">
        Estimated checks per 30 days · {baseline} → {next}. Excludes temporary
        monitoring and calendar shifts.
      </p>
    </div>
  )
}
