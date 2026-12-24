import React from 'react'
import Link from 'next/link'
import { Card } from '@/components/ui'
import { summarizeReviewQueues, type OpenReviewItem } from '@/lib/dashboard-reviews'

const reviewLink = 'flex min-h-11 items-center justify-between gap-3 py-2 text-sm underline focus-visible:ring-2 focus-visible:ring-[var(--ax-focus)]'

function reviewLabel(item: OpenReviewItem) {
  return item.count === null
    ? `Open ${item.label}, count unavailable`
    : `${item.label}: review ${item.count} pending item${item.count === 1 ? '' : 's'}`
}

export function OpenReviewItems({ items }: { items: OpenReviewItem[] }) {
  const summary = summarizeReviewQueues(items)
  if (!summary.items.length) return null

  const count = summary.unavailable
    ? summary.count ? `${summary.count} known item${summary.count === 1 ? '' : 's'} waiting for a decision.` : 'Count unavailable'
    : `${summary.count} item${summary.count === 1 ? '' : 's'} waiting for a decision.`
  const single = summary.items.length === 1 && !summary.unavailable ? summary.items[0] : null

  return (
    <Card id="open-review-items">
      <h3 className="font-serif text-xl font-semibold">Open reviews{summary.unavailable ? ' (partial)' : ''}</h3>
      {single ? (
        <>
          <p className="mt-1 text-sm">{count}</p>
          <Link className={reviewLink} aria-label={reviewLabel(single)} href={single.href}>{single.label}</Link>
        </>
      ) : (
        <details>
          <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2 py-2 text-sm">
            <span>{count}</span>
            <span className="underline">{summary.queues}{summary.unavailable ? '+' : ''} queue{summary.queues === 1 && !summary.unavailable ? '' : 's'}</span>
          </summary>
          {summary.unavailable && <p role="status" className="text-sm text-[var(--ax-muted)]">Some review counts are temporarily unavailable.</p>}
          <ul className="divide-y divide-[var(--ax-border)]">
            {summary.items.map(item => (
              <li key={item.label}><Link className={reviewLink} aria-label={reviewLabel(item)} href={item.href}>
                <span className="min-w-0 break-words">{item.label}</span>
                <span className="shrink-0 tabular-nums">{item.count ?? 'Unavailable'}</span>
              </Link></li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  )
}
