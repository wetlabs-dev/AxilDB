import type { CareQueueItem } from '@/lib/care-queue'
import { formatDateTime } from '@/lib/time'
import { formatTypography } from '@/lib/typography'

export function WorkflowTaskSummary({item, timezone}: {item: CareQueueItem; timezone?: string | null}) {
  const timing = item.workflowTiming
  if (!timing) return null
  return <div className="break-words text-sm">
    <p className="font-semibold">{timing.type} · {formatTypography(item.title)}</p>
    {timing.eligibleAt && <p>Eligible from <time dateTime={timing.eligibleAt}>
      {formatDateTime(timing.eligibleAt, timezone || undefined)}
    </time></p>}
  </div>
}
