'use client'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { ArrowLeft, ArrowRight, Search, Sprout } from 'lucide-react'
import { ChangeList } from '@/components/ChangeList'
import { editions, categories, type Edition } from '@/lib/change-log'
import archive from './archive.json'

const entries = [...editions, ...(archive as Edition[])]
const dateFormat = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})
const label = (date: string) => dateFormat.format(new Date(date + 'T00:00:00Z'))
const index = entries.map((e) => ({
  header: [e.title, label(e.date), e.date].join(' ').toLowerCase(),
  notes: e.notes.map((n) => [n.category, n.title, n.description, ...n.commits].join(' ').toLowerCase()),
}))

export function ChangeBrowser() {
  const params = useSearchParams()
  const requested = params.get('release')
  const at = entries.findIndex((e) => e.id === requested)
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const query = search.trim().toLowerCase()
  const matches = entries
    .map((e, i) => ({
      ...e,
      i,
      notes: e.notes.filter(
        (n, j) =>
          (!category || n.category === category) &&
          (index[i].header.includes(query) || index[i].notes[j].includes(query))
      ),
    }))
    .filter((e) => e.notes.length)
  const pos = Math.max(
    0,
    matches.findIndex((e) => e.i === at)
  )
  const entry = matches[pos]
  const selected = entry?.i
  function clear() {
    setCategory('')
    setSearch('')
  }
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = list.current
    const item = box?.querySelector<HTMLElement>('[aria-current]')
    if (!box || !item) return
    const offset = item.getBoundingClientRect().top - box.getBoundingClientRect().top
    if (offset < 0 || offset + item.offsetHeight > box.clientHeight) box.scrollTop += offset
  }, [selected, query, category])
  const panel = useRef<HTMLElement>(null)
  function choose(i: number) {
    if (panel.current && panel.current.getBoundingClientRect().top < 0)
      panel.current.scrollIntoView({ block: 'start' })
    if (i === at) return
    window.history.pushState(null, '', '?release=' + entries[i].id)
  }
  const nav =
    'inline-flex items-center gap-1 rounded-lg p-2 text-sm font-semibold text-[var(--ax-primary)] hover:bg-[var(--ax-primary-wash)] disabled:opacity-40'
  return (
    <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(15rem,19rem)_minmax(0,1fr)]">
      <nav
        aria-label="Updates"
        className="lg:sticky lg:top-6 overflow-hidden rounded-2xl border border-[var(--ax-border)] bg-[var(--ax-surface)] shadow-sm"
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
        <div className="mx-3 mb-3">
          <select
            aria-label="Change category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full rounded-lg border border-[var(--ax-border-strong)] bg-[var(--ax-surface)] px-2 py-2 text-sm"
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        <div
          ref={list}
          className="max-h-44 overflow-y-auto border-t border-[var(--ax-border)] lg:max-h-[62vh]"
        >
          {matches.map((e) => (
            <button
              type="button"
              key={e.id}
              aria-current={entry.id === e.id ? 'page' : undefined}
              onClick={() => choose(e.i)}
              className={
                'block w-full border-b border-[var(--ax-border)] px-4 py-3 text-left focus-visible:outline-offset-[-3px] ' +
                (entry.id === e.id
                  ? 'bg-[var(--ax-primary-soft)] shadow-[inset_4px_0_var(--ax-primary)]'
                  : 'hover:bg-[var(--ax-primary-wash)]')
              }
            >
              <span className="block text-xs font-medium text-[var(--ax-muted-strong)]">
                {e.i === 0 ? 'Latest · ' : ''}
                {label(e.date)}
              </span>
              <span className="mt-1 block font-semibold leading-snug">{e.title}</span>
            </button>
          ))}
          {!matches.length && (
            <p className="p-4">
              No updates match.{' '}
              <button className="underline" onClick={clear}>
                Clear search
              </button>
            </p>
          )}
        </div>
      </nav>
      {entry && (
        <article
          ref={panel}
          aria-live="polite"
          className="scroll-mt-20 min-w-0 overflow-hidden rounded-2xl border border-[var(--ax-border)] bg-[var(--ax-surface)] shadow-sm"
        >
          {requested && at < 0 && (
            <p className="p-4">That update couldn’t be found. Showing the latest one.</p>
          )}
          <header className="relative overflow-hidden bg-[var(--ax-primary-wash)] p-5 sm:p-8">
            <Sprout
              aria-hidden
              size={170}
              strokeWidth={1}
              className="pointer-events-none absolute -bottom-9 -right-6 -rotate-12 text-[var(--ax-primary)] opacity-10"
            />
            <p className="text-sm font-semibold text-[var(--ax-primary-strong)]">
              {selected === 0 ? 'Latest update' : selected >= editions.length ? 'From the archive' : 'Update'}{' '}
              · <time dateTime={entry.date}>{label(entry.date)}</time>
            </p>
            <h2 className="relative mt-2 font-serif text-3xl font-semibold">{entry.title}</h2>
          </header>
          <div className="space-y-6 p-5 sm:p-8">
            {selected >= editions.length && (
              <p className="text-sm text-[var(--ax-muted)]">
                Grouped by the date of work on main. Installation dates may differ.
              </p>
            )}
            {(query || category) && (
              <button onClick={clear} className="text-sm font-semibold underline">
                Clear filters
              </button>
            )}
            <ChangeList notes={entry.notes} query={query} />
            <div className="flex justify-between border-t border-[var(--ax-border)] pt-3">
              <button className={nav} disabled={pos === 0} onClick={() => choose(matches[pos - 1].i)}>
                <ArrowLeft size={16} />
                Newer
              </button>
              <button
                className={nav}
                disabled={pos === matches.length - 1}
                onClick={() => choose(matches[pos + 1].i)}
              >
                Older
                <ArrowRight size={16} />
              </button>
            </div>
          </div>
        </article>
      )}
    </div>
  )
}
