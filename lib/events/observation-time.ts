import { formatDate, formatDateTime } from '../time'

/** A date-only observation stays on its recorded day, even for viewers in other zones. */
export function eventTime(row: { eventType: string; metadataJson: unknown; occurredAt: Date }) {
  const metadata = row.metadataJson as { dateOnly?: unknown; localDate?: unknown } | null
  if (row.eventType === 'plant.historical_observation_added' && metadata?.dateOnly === true) {
    const date = metadata.localDate
    return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? formatDate(date + 'T12:00:00Z', 'UTC') + ' · Date only'
      : formatDate(row.occurredAt) + ' · Approximate date'
  }
  return formatDateTime(row.occurredAt)
}
