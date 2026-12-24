import React from 'react'
import Link from 'next/link'
import { ChevronDown, ClipboardCheck } from 'lucide-react'
import { DashboardMetric } from './DashboardMetric'
import { summarizeReviewQueues, type OpenReviewItem } from '@/lib/dashboard-reviews'

const reviewLink = 'flex min-h-11 items-center justify-between gap-3 py-2 text-sm underline focus-visible:ring-2 focus-visible:ring-[var(--ax-focus)]'

function reviewLabel(item: OpenReviewItem) {
  return item.count === null
    ? `Open ${item.label}, count unavailable`
    : `${item.label}: review ${item.count} pending item${item.count === 1 ? '' : 's'}`
}

export function OpenReviewItems({ items }: { items: OpenReviewItem[] }) {
  const summary = summarizeReviewQueues(items)
  const tile = <DashboardMetric label={summary.unavailable ? 'Open reviews (partial)' : 'Open reviews'}
    value={summary.unavailable ? summary.count ? `${summary.count}+` : '—' : summary.count}
    color="amber" icon={ClipboardCheck} />
  if (!summary.items.length) return <div id="open-review-items">{tile}</div>

  const count = summary.unavailable
    ? summary.count ? `${summary.count} known item${summary.count === 1 ? '' : 's'} waiting for a decision.` : 'Count unavailable'
    : `${summary.count} item${summary.count === 1 ? '' : 's'} waiting for a decision.`
  const single = summary.items.length === 1 && !summary.unavailable ? summary.items[0] : null

  if (single) return (
    <div id="open-review-items" className="contents">
      <Link className="group focus-visible:ring-2" aria-label={`Open reviews · ${reviewLabel(single)}`} href={single.href}>
        {tile}
        <span className="sr-only">{count} {single.label}</span>
      </Link>
    </div>
  )
  return (
    <div id="open-review-items" className="contents">
      <details className="group contents [&[open]::details-content]:contents">
        <summary className="relative cursor-pointer list-none rounded-lg">
          {tile}
          <ChevronDown aria-hidden="true" className="absolute bottom-1 right-1 h-4 w-4 transition group-open:rotate-180" />
          <span className="sr-only">{count} {summary.queues}{summary.unavailable ? '+' : ''} queue{summary.queues === 1 && !summary.unavailable ? '' : 's'}</span>
        </summary>
        <div className="order-last col-span-full rounded-lg border border-[var(--ax-border)] bg-[var(--ax-surface)] px-4 py-2">
          {summary.unavailable && <p role="status" className="text-sm text-[var(--ax-muted)]">Some review counts are temporarily unavailable.</p>}
          <ul className="divide-y divide-[var(--ax-border)]">
            {summary.items.map(item => (
              <li key={item.label}><Link className={reviewLink} aria-label={reviewLabel(item)} href={item.href}>
                <span className="min-w-0 break-words">{item.label}</span>
                <span className="shrink-0 tabular-nums">{item.count ?? 'Unavailable'}</span>
              </Link></li>
            ))}
          </ul>
        </div>
      </details>
    </div>
  )
}
