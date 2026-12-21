import { calendarDayIndexInTimeZone, dateInputValue, endOfDayInTimeZone, startOfDayInTimeZone } from '../time'

// Some zones skip midnight or repeat it. Verify the native boundary against
// adjacent calendar dates and fall back to the first representable instant.
export function calendarDay(now: Date, timezone: string) {
  const index = (ms: number) => calendarDayIndexInTimeZone(new Date(ms), timezone)
  const today = index(now.getTime())
  const boundary = (candidate: number, target: number) => {
    if (index(candidate - 1) < target && index(candidate) >= target) return candidate
    const radius = 48 * 60 * 60 * 1000
    let low = candidate - radius
    let high = candidate + radius
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2)
      if (index(mid) < target) low = mid
      else high = mid
    }
    return high
  }
  const start = boundary(startOfDayInTimeZone(now, timezone).getTime(), today)
  const end = boundary(endOfDayInTimeZone(now, timezone).getTime() + 1, today + 1)
  return {
    localDate: dateInputValue(now, timezone),
    start: new Date(start).toISOString(),
    endExclusive: new Date(end).toISOString(),
  }
}
