import assert from 'node:assert/strict'
import { calendarDay } from '../lib/integrations/personal-day'
import { dateInputValue } from '../lib/time'

for (const [zone, localDate, hours] of [
  ['America/Santiago', '2026-09-05', 24],
  ['America/Santiago', '2026-09-06', 23],
  ['Africa/Cairo', '2026-04-24', 23],
  ['America/Havana', '2026-11-01', 25],
  ['Australia/Lord_Howe', '2026-10-04', 23.5],
  ['Asia/Kathmandu', '2026-12-31', 24],
  ['Pacific/Apia', '2011-12-29', 24], // Calendar jumped from December 29 to 31.
] as const) {
  const now = new Date(localDate + 'T12:00Z')
  const day = calendarDay(now, zone)
  const start = Date.parse(day.start)
  const end = Date.parse(day.endExclusive)
  assert.equal(day.localDate, localDate, zone)
  assert.equal(end - start, hours * 3600000, zone)
  assert.notEqual(dateInputValue(new Date(start - 1), zone), localDate, zone)
  assert.deepEqual(calendarDay(new Date(start), zone), day, zone)
  assert.deepEqual(calendarDay(new Date(end - 1), zone), day, zone)
  assert.notEqual(dateInputValue(new Date(end), zone), localDate, zone)
}
console.log('Personal calendar boundaries passed across midnight and fractional timezone transitions.')
