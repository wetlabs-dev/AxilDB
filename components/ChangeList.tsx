import { ExternalLink } from 'lucide-react'
import type { Change, Category } from '@/lib/change-log'

const colors: Record<Category, string> = {
  'New feature': '#278353',
  'Feature upgrade': '#2877ac',
  'Bug fix': '#c1652a',
  Administration: '#8152a1',
  'Security hardening': '#bd4467',
  Performance: '#17847d',
  Documentation: '#97700d',
}
export function ChangeList({
  notes,
  compact = false,
  query = '',
}: {
  notes: Change[]
  compact?: boolean
  query?: string
}) {
  return (
    <ul className={compact ? 'my-3 space-y-3' : 'space-y-6'}>
      {notes.map(({ category, title, description, commits }) => (
        <li key={title} className="flex items-start gap-3">
          <span aria-hidden="true" className="mt-2 h-2 w-2 shrink-0 rounded-full bg-[var(--ax-primary)]" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h3 className={compact ? 'font-semibold' : 'text-lg font-semibold leading-snug'}>{title}</h3>
              <span
                className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-semibold"
                style={{
                  backgroundColor: 'color-mix(in srgb, ' + colors[category] + ' 10%, var(--ax-surface))',
                  borderColor: 'color-mix(in srgb, ' + colors[category] + ' 45%, var(--ax-border))',
                }}
              >
                <span
                  aria-hidden
                  className="size-2 rounded-full"
                  style={{ backgroundColor: colors[category] }}
                />
                {category}
              </span>
            </div>
            <p
              className={
                'mt-1 max-w-prose text-[var(--ax-muted-strong)] ' +
                (compact ? 'text-sm leading-snug' : 'leading-relaxed')
              }
            >
              {description}
            </p>
            {!compact && commits.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--ax-muted)]">
                <span>GitHub</span>
                {commits.map((sha) => (
                  <a
                    key={sha}
                    className={
                      'inline-flex items-center gap-1 py-1 font-mono font-semibold text-[var(--ax-primary)] underline underline-offset-2 ' +
                      (query && sha.includes(query) ? 'bg-[var(--ax-primary-soft)]' : '')
                    }
                    href={'https://github.com/wetlabs-dev/AxilDB/commit/' + sha}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={'View commit ' + sha.slice(0, 12) + ' on GitHub in a new tab'}
                  >
                    {sha.slice(0, 12)}
                    <ExternalLink size={12} aria-hidden />
                  </a>
                ))}
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}
