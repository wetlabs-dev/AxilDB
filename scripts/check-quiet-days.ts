import assert from 'node:assert/strict'
import { reminderEligible, nextReminderAfter, reminderWindow } from '../lib/quiet-reminders'
import { syncDestination, scheduleReview } from '../lib/care-sync-review'
import { calendarSchedule, careForecast, type CalendarConfig, type QuietDate } from '../lib/care-calendar'
import { filterCareQueue, careQueueSummary } from '../lib/care-queue-view'
import type { CareQueueItem } from '../lib/care-queue'
import { dateInputValue, parseDateLocal } from '../lib/time'
import { visibleCareUnavailable } from '../lib/visible-care'

const timezone = 'America/New_York'
const day = (n: number) => parseDateLocal('2026-12-' + n, timezone)!
const rule = (id: string, n: number, locationId: string | null = 'office'): QuietDate => ({
  id,
  name: id,
  locationId,
  active: true,
  quietType: 'ONE_TIME',
  date: day(n),
  dayOfWeek: null,
  startDate: null,
  endDate: null,
})
const config: CalendarConfig = {
  timezone,
  rules: [],
  quietDays: [rule('Sunday', 20)],
  parents: { office: null, home: null, shelf: 'office', tray: 'shelf' },
}
const task = (key: string, locationId = 'office'): CareQueueItem => ({
  key,
  locationId,
  title: key,
  taskType: 'FERTILIZE',
  source: 'derived',
  manualSchedule: true,
  snoozedUntil: day(20),
  dueAt: day(20),
  cadenceDays: 28,
  reason: '',
  href: '/',
  priority: 0,
  overdueDays: 0,
})
const run = (items: CareQueueItem[], cfg = config) => calendarSchedule(items, cfg, day(20))
const office = [task('TRASIL'), task('AGL-PIN', 'tray')]
const result = run([...office, task('Home', 'home')])
for (const expected of office) {
  const item = result.find((i) => i.key === expected.key)!
  assert.equal(dateInputValue(item.dueAt, timezone), '2026-12-21')
  assert.equal(item.originalDueAt?.getTime(), day(20).getTime())
  assert.match(item.quietDayReason!, /snooz/i)
}
assert.deepEqual(
  filterCareQueue(result, 'today', day(20), timezone).map((i) => i.key),
  ['Home']
)

const nested = { ...config, quietDays: [...config.quietDays, rule('Shelf Monday', 21, 'shelf')] }
assert.deepEqual(
  run(office, nested)
    .map((i) => dateInputValue(i.dueAt, timezone))
    .sort(),
  ['2026-12-21', '2026-12-22']
)
assert.equal(
  run([office[1]], { ...nested, parents: { ...config.parents, shelf: 'home' } })[0].dueAt.getTime(),
  day(20).getTime()
)
assert.throws(() => run(office, { ...config, parents: { ...config.parents, office: 'tray' } }), /hierarchy/)
assert.throws(() => run(office, { ...config, parents: { office: null } }), /hierarchy/)
assert.equal(
  run([task('general', '')], { ...config, quietDays: [rule('Collection', 20, null)] })[0].dueAt.getTime(),
  day(21).getTime()
)
const closed = { ...config, quietDays: [20, 21, 22, 23].map((n) => rule('Closed ' + n, n)) }
assert.ok(run(office, closed).every((i) => i.schedulingConflict && i.dueAt.getTime() === day(20).getTime()))
const fixed: CareQueueItem[] = [
  { ...task('treatment'), taskType: 'TREATMENT', source: 'treatment-plan' },
  { ...task('quarantine'), taskType: 'QUARANTINE_REVIEW' },
  { ...task('review'), source: 'protocol' },
  { ...task('health'), taskType: 'HEALTH_CHECK', conditionId: 'issue' },
]
const conflicts = run(fixed)
assert.ok(conflicts.every((i) => i.schedulingConflict && visibleCareUnavailable(i, day(20))))
const [sunday] = careForecast(conflicts, config, day(20))
assert.equal(sunday.total, 0)
assert.equal(sunday.conflicts.length, 4)
const friday = { ...task('Friday'), dueAt: day(18), manualSchedule: false, snoozedUntil: null }
const held = run([friday])
assert.deepEqual(
  careForecast(held, config, day(20)).map((d) => d.total),
  [0, 1, 0, 0, 0, 0, 0]
)
assert.deepEqual(careQueueSummary(held, day(20), timezone), {
  today: 0,
  overdue: 1,
  health: 0,
  propagation: 0,
})
assert.equal(filterCareQueue(held, 'overdue', day(20), timezone)[0].dueAt.getTime(), day(18).getTime())
assert.ok(visibleCareUnavailable(held[0], day(20)))
assert.equal(careQueueSummary(calendarSchedule([friday], config, day(21)), day(21), timezone).today, 1)

const review = (calendar: CalendarConfig) =>
  scheduleReview(
    {
      calendar,
      collectionId: 'test',
      plants: [{ id: 'fern', currentLocationId: 'tray' }],
      items: [],
      plantIds: ['fern'],
      careTypes: ['FERTILIZE'],
      targetDueAt: day(20),
      timezone,
      createMissing: true,
      syncCadence: false,
      cadenceDays: 28,
    },
    []
  )
assert.notEqual(review(nested), review(config))
assert.notEqual(review(nested), review({ ...nested, parents: { ...nested.parents, shelf: 'home' } }))
assert.equal(syncDestination('tray', 'FERTILIZE', day(20), nested).dueAt.getTime(), day(22).getTime())
assert.ok(syncDestination('tray', 'FERTILIZE', day(20), closed).schedulingConflict)
assert.equal(
  reminderWindow(
    day(23),
    { disabled: false, updatedAt: day(18), nextDueAt: day(20), snoozedUntil: null },
    day(21)
  ).dueAt.getTime(),
  day(23).getTime()
)
const sundayNoon = new Date('2026-12-20T17:00:00Z')
assert.equal(reminderEligible(sundayNoon, 'office', config, sundayNoon), false)
assert.equal(reminderEligible(sundayNoon, 'home', config, sundayNoon), true)
assert.equal(reminderEligible(sundayNoon, 'office', config, new Date('2026-12-21T16:59:59Z')), false)
assert.equal(reminderEligible(sundayNoon, 'office', config, new Date('2026-12-21T17:00:00Z')), true)
assert.equal(
  nextReminderAfter(sundayNoon, 'FREQ=WEEKLY', timezone, day(21))?.toISOString(),
  '2026-12-27T17:00:00.000Z'
)
assert.equal(nextReminderAfter(sundayNoon, null, timezone, day(21)), null)
console.log(
  'Quiet Days passed. Two snoozed office fertilizer tasks, home control, nested closures, conflicts, overdue and timed reminders.'
)
