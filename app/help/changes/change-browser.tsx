'use client'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { ArrowLeft, ArrowRight, Leaf, Search, Sprout } from 'lucide-react'
import { editions } from '@/lib/change-log'
import archive from './archive.json'

const entries = [...editions, ...archive]
const dateFormat = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})
const label = (date: string) => dateFormat.format(new Date(date + 'T00:00:00Z'))
const index = entries.map((e) =>
  [e.title, label(e.date), e.date, ...e.notes, ...e.revisions].join(' ').toLowerCase()
)

export function ChangeBrowser() {
  const params = useSearchParams()
  const requested = params.get('release')
  const at = entries.findIndex((e) => e.id === requested)
  const selected = Math.max(0, at)
  const entry = entries[selected]
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const matches = entries.filter((_, i) => index[i].includes(query))
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = list.current
    const item = box?.querySelector<HTMLElement>('[aria-current]')
    if (!box || !item) return
    const offset = item.getBoundingClientRect().top - box.getBoundingClientRect().top
    if (offset < 0 || offset + item.offsetHeight > box.clientHeight) box.scrollTop += offset
  }, [selected, query])
  function choose(i: number) {
    if (i === selected) return
    window.history.pushState(null, '', '?release=' + entries[i].id)
  }
  const nav =
    'inline-flex items-center gap-1 rounded-lg p-2 text-sm font-semibold text-[var(--ax-primary)] hover:bg-[var(--ax-primary-wash)] disabled:opacity-40'
  return (
    <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(15rem,19rem)_minmax(0,1fr)]">
      <nav
        aria-label="Updates"
        className="overflow-hidden rounded-2xl border border-[var(--ax-border)] bg-[var(--ax-surface)] shadow-sm"
      >
        <label className="m-3 flex items-center gap-2 rounded-lg border border-[var(--ax-border-strong)] px-3 py-2 focus-within:ring-2">
          <Search size={18} aria-hidden />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            type="search"
            aria-label="Search updates"
            placeholder="Feature, date or revision"
            className="min-w-0 flex-1 bg-transparent text-base outline-none"
          />
        </label>
        <div
          ref={list}
          className="max-h-44 overflow-y-auto border-t border-[var(--ax-border)] lg:max-h-[62vh]"
        >
          {matches.map((e) => (
            <button
              type="button"
              key={e.id}
              aria-current={entry.id === e.id ? 'page' : undefined}
              onClick={() => choose(entries.indexOf(e))}
              className={
                'block w-full border-b border-[var(--ax-border)] px-4 py-3 text-left focus-visible:outline-offset-[-3px] ' +
                (entry.id === e.id
                  ? 'bg-[var(--ax-primary-soft)] shadow-[inset_4px_0_var(--ax-primary)]'
                  : 'hover:bg-[var(--ax-primary-wash)]')
              }
            >
              <span className="block text-xs font-medium text-[var(--ax-muted-strong)]">
                {e === entries[0] ? 'Latest · ' : ''}
                {label(e.date)}
              </span>
              <span className="mt-1 block font-semibold leading-snug">{e.title}</span>
            </button>
          ))}
          {!matches.length && (
            <p className="p-4">
              No updates match.{' '}
              <button className="underline" onClick={() => setSearch('')}>
                Clear search
              </button>
            </p>
          )}
        </div>
      </nav>
      <article
        aria-live="polite"
        className="min-w-0 overflow-hidden rounded-2xl border border-[var(--ax-border)] bg-[var(--ax-surface)] shadow-sm"
      >
        {requested && at < 0 && <p className="p-4">That update couldn’t be found. Showing the latest one.</p>}
        <header className="relative overflow-hidden bg-[var(--ax-primary-wash)] p-5 sm:p-8">
          <Sprout
            aria-hidden
            size={170}
            strokeWidth={1}
            className="pointer-events-none absolute -bottom-9 -right-6 -rotate-12 text-[var(--ax-primary)] opacity-10"
          />
          <p className="text-sm font-semibold text-[var(--ax-primary-strong)]">
            {selected === 0 ? 'Latest update' : entry.revisions.length ? 'From the archive' : 'Update'} ·{' '}
            <time dateTime={entry.date}>{label(entry.date)}</time>
          </p>
          <h2 className="relative mt-2 font-serif text-3xl font-semibold">{entry.title}</h2>
        </header>
        <div className="space-y-6 p-5 sm:p-8">
          <ul className="space-y-5">
            {entry.notes.map((note) => (
              <li className="flex gap-3 leading-relaxed" key={note}>
                <Leaf aria-hidden size={19} className="mt-1 shrink-0 text-[var(--ax-primary)]" />
                <span>{note}</span>
              </li>
            ))}
          </ul>
          {entry.revisions.length > 0 && (
            <details key={entry.id} className="text-sm text-[var(--ax-muted)]">
              <summary className="cursor-pointer font-semibold">
                {entry.revisions.length} {entry.revisions.length === 1 ? 'revision' : 'revisions'} on main
              </summary>
              <p className="my-3">
                Archive entries group changes by the day they were written. Installation dates may differ.
              </p>
              <div className="flex flex-wrap gap-2">
                {entry.revisions.map((r) => (
                  <code
                    key={r}
                    className={
                      'rounded px-2 py-1 ' +
                      (query && r.includes(query)
                        ? 'bg-[var(--ax-primary-soft)]'
                        : 'bg-[var(--ax-surface-muted)]')
                    }
                  >
                    {r}
                  </code>
                ))}
              </div>
            </details>
          )}
          <div className="flex justify-between border-t border-[var(--ax-border)] pt-3">
            <button className={nav} disabled={selected === 0} onClick={() => choose(selected - 1)}>
              <ArrowLeft size={16} />
              Newer
            </button>
            <button
              className={nav}
              disabled={selected === entries.length - 1}
              onClick={() => choose(selected + 1)}
            >
              Older
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      </article>
    </div>
  )
}
