import { calendarDayIndexInTimeZone } from '../time'

export function applicationDelay(dueAt: Date, appliedAt: Date, timezone: string) {
  return Math.max(0, calendarDayIndexInTimeZone(appliedAt, timezone) - calendarDayIndexInTimeZone(dueAt, timezone))
}

// The product safety check uses elapsed 24-hour periods, even across a clock change.
export function applicationEligibility(projected: Date, appliedAt: Date, minimumDays: number) {
  if (!Number.isSafeInteger(minimumDays) || minimumDays < 1) throw Error('Review the minimum application interval.')
  return new Date(Math.max(+projected, +appliedAt + minimumDays * 86400000))
}
