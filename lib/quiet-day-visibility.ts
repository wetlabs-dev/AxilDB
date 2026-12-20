import { dateInputValue } from '@/lib/time'

/** Presentation only: retain historical rules and durable care shifts in storage. */
export function isUpcomingQuietDay(rule: { quietType: string; date?: Date | string | null; endDate?: Date | string | null }, now: Date, timezone: string) {
  if (rule.quietType === 'WEEKLY_RECURRING') return true
  const end = rule.quietType === 'DATE_RANGE' ? rule.endDate : rule.date
  // Incomplete rules remain visible for correction rather than disappearing silently.
  if (!end) return true
  const date = new Date(end)
  if (!Number.isFinite(date.getTime())) return true
  return dateInputValue(date, timezone) >= dateInputValue(now, timezone)
}

export type LocationParents = Record<string, string | null>
export function locationParents(rows: { id: string; parentLocationId?: string | null }[]): LocationParents {
  return Object.fromEntries(rows.map(row => [row.id, row.parentLocationId ?? null]))
}

// Only traverse the loaded collection. A broken chain cannot prove a day is open.
export function quietScope(locationId?: string | null, parents?: LocationParents) {
  const ids = new Set<string>()
  let id = locationId
  while (id) {
    if (ids.has(id) || (parents && !Object.hasOwn(parents, id))) throw new Error('Review the location hierarchy before scheduling care.')
    ids.add(id)
    id = parents?.[id]
  }
  return ids
}
