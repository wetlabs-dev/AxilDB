import { fertilizer } from './fertilizer-measurements'
import { z } from 'zod'
import { change, id, page, scope, text, type Spec } from './care-review-spec'
import { schedulableCareTypes } from '../care-scheduling'
import { substrateModes } from '../substrates'
const str = z.string(),
  nullable = str.nullable(),
  bool = z.boolean(),
  number = z.number().int()
const key = str.min(1).max(250),
  occurrence = str.regex(/^[a-f0-9]{64}$/)
const ref = z.strictObject({ key, occurrence, plantInstanceId: id.nullable() })
const version = { calendarVersion: occurrence }
const paging = { total: number, nextOffset: number.nullable(), hasMore: bool }
const location = {
  locationId: id.optional(),
  includeNested: bool.default(false),
}
export const forecast = scope.extend({
  ...page,
  offset: number.min(0).max(1000000).default(0),
  plantInstanceId: id.optional(),
})
const forecastResult = z.strictObject({
  ...paging,
  ...version,
  timezone: str,
  today: str,
  items: z.array(
    z.strictObject({
      key: str,
      occurrence: nullable,
      plantInstanceId: nullable,
      locationId: nullable,
      taskType: str,
      source: str,
      title: str,
      reminderId: nullable,
      baseDate: str,
      dueDate: str,
      visitDate: nullable,
      notBeforeDate: nullable,
      eligibleAt: nullable,
      overdueDays: number,
      conflict: bool,
      quietToday: bool,
      projected: bool,
      canRecord: bool,
      shiftReason: nullable,
      fertilizerRecipeId: nullable,
    })
  ),
})
export const calendar = scope.extend(page)
const bounds = {
  maxShiftDaysBefore: number.min(0).max(14),
  maxShiftDaysAfter: number.min(0).max(14),
}
const shift = {
  careType: z.enum(schedulableCareTypes),
  defaultShiftDirection: z.enum(['EARLIER', 'LATER', 'SMART']),
  ...bounds,
  active: bool,
}
const calendarResult = z.strictObject({
  ...version,
  ...paging,
  timezone: str,
  rules: z.array(z.strictObject(shift)),
  items: z.array(
    z.strictObject({
      id,
      name: str,
      description: nullable,
      active: bool,
      locationId: nullable,
      timezone: str,
      quietType: str,
      date: nullable,
      startDate: nullable,
      endDate: nullable,
      dayOfWeek: number.nullable(),
    })
  ),
})
const create = {
  kind: z.literal('create'),
  id: id.optional(),
  name: id,
  description: text.optional(),
  locationId: id.optional(),
  active: bool,
}
const weekday = number.min(0).max(6)
export const edit = change.extend({
  ...version,
  draft: z.union([
    z.strictObject({
      ...create,
      quietType: z.literal('ONE_TIME'),
      date: z.iso.date(),
    }),
    z.strictObject({
      ...create,
      quietType: z.literal('DATE_RANGE'),
      startDate: z.iso.date(),
      endDate: z.iso.date(),
    }),
    z.strictObject({
      ...create,
      quietType: z.literal('WEEKLY_RECURRING'),
      dayOfWeek: weekday,
    }),
    z.strictObject({
      kind: z.literal('weekly'),
      locationId: id.optional(),
      weekdays: z.array(weekday).max(7),
    }),
    z.strictObject({ kind: z.literal('remove'), id }),
    z.strictObject({ kind: z.literal('rule'), ...shift }),
  ]),
})
const selection = { key: str.min(1).max(2000), token: occurrence }
const candidate = z
  .strictObject({
    date: str,
    exception: bool,
    earlyWatering: bool,
    distance: number,
  })
  .nullable()
const conflictResult = z.strictObject({
  ...version,
  ...paging,
  limited: bool,
  timezone: str,
  items: z.array(
    z.strictObject({
      ...selection,
      taskType: str,
      originalDate: str,
      supported: bool,
      projected: bool,
      previous: candidate,
      next: candidate,
    })
  ),
})
export const resolve = change.extend({
  ...version,
  selections: z
    .array(
      z.strictObject({ ...selection, direction: z.enum(['EARLIER', 'LATER']) })
    )
    .min(1)
    .max(200),
  confirmExceptions: bool,
  confirmEarlyWatering: bool,
})
export const snooze = change.extend({
  ...ref.shape,
  days: number.min(1).max(30),
})
export const sync = change.extend({
  ...location,
  entries: z.array(ref).min(1).max(500),
  targetDate: z.iso.date(),
  targetTime: str.regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  createMissing: bool,
})
const fields = {
  notes: text.optional(),
  fertilizer: fertilizer.optional(),
  substrate: z
    .strictObject({
      mode: z.enum(substrateModes),
      versionId: id.optional(),
      description: text.optional(),
      notes: text.optional(),
    })
    .optional(),
}
export const visible = change.extend({
  ...location,
  physicallyCompleted: z.literal(true),
  sharedNote: text.optional(),
  entries: z
    .array(ref.extend({ ...fields, skipReason: text.optional() }))
    .min(1)
    .max(100),
})
export const events = scope.extend({
  ...page,
  plantInstanceId: id,
  eventId: id.optional(),
})
const eventResult = z.strictObject({
  ...paging,
  items: z.array(
    z.strictObject({
      id,
      plantInstanceId: id,
      eventType: str,
      performedAt: str,
      recordedAt: str,
      actorId: nullable.describe('Collection membership ID, if still active.'),
      notes: nullable,
      fertilizerRecipeId: nullable,
      fertilizerStrength: nullable,
      fertilizerDose: nullable,
      fertilizerWaterVolume: nullable,
      photos: z.array(str),
      workflowEvidence: z.array(str),
      amendments: z.array(
        z.strictObject({
          actorId: nullable.describe(
            'Collection membership ID, if still active.'
          ),
          recordedAt: str,
          original: str,
          corrected: str,
          reason: str,
          timezone: str,
        })
      ),
    })
  ),
})
const queue = [
  'care.tasks.read',
  'care.queue.read',
  'care.reminders.list',
  'care.schedule.read',
  'plants.instances.read',
  'plants.definitions.read',
  'locations.read',
  'treatments.history.read',
  'recipes.read',
  'products.read',
  'care.issues.read',
  'care.inspections.read',
  'care.history.read',
  'care.plans.read',
  'botany.blooms.read',
  'protocols.progress.read',
  'protocols.templates.read',
]
const scoped = [...queue, 'care.forecast.read']
const quiet = [...scoped, 'care.calendar.read']
const logger = { role: 'LOGGER', group: 'care-settings-and-schedules' } as const
const manager = { ...logger, role: 'MANAGER' } as const
export const specs: Spec[] = [
  {
    ...logger,
    id: 'care.forecast.read',
    label: 'Read current care occurrences and seven days of projections',
    input: forecast,
    output: forecastResult,
    dependencies: queue,
    group: 'care-queue-and-history',
  },
  {
    ...logger,
    id: 'care.forecast.snooze',
    label: 'Defer a single current occurrence without recording care',
    input: snooze,
    dependencies: [
      ...scoped,
      'care.reminders.preview',
      'care.reminders.commit',
    ],
  },
  {
    ...logger,
    id: 'care.forecast.sync',
    label: 'Align exact next dates without changing cadence',
    input: sync,
    dependencies: scoped,
  },
  {
    ...manager,
    id: 'care.calendar.read',
    label: 'Read Quiet Days and shift settings',
    input: calendar,
    output: calendarResult,
    dependencies: ['locations.read'],
  },
  {
    ...manager,
    id: 'care.calendar.conflicts',
    label: 'Inspect Quiet Day conflicts and manual alternatives',
    input: calendar,
    output: conflictResult,
    dependencies: quiet,
  },
  {
    ...manager,
    id: 'care.calendar.change',
    label: 'Change Quiet Days or shift limits after impact review',
    input: edit,
    dependencies: quiet,
  },
  {
    ...manager,
    id: 'care.calendar.resolve',
    label: 'Resolve selected Quiet Day conflicts',
    input: resolve,
    dependencies: [...quiet, 'care.calendar.conflicts'],
  },
  {
    role: 'GARDENER',
    group: 'record-care',
    id: 'care.visible.record',
    label:
      'Record reported care for up to 100 exact occurrences with explicit skips',
    input: visible,
    dependencies: [
      ...scoped,
      'care.record.preview',
      'care.record.commit',
      'care.repot.preview',
      'care.repot.commit',
      'substrates.list',
      'substrates.scale',
      'substrates.history.read',
    ],
    confirm:
      'I confirm that all listed care except the explicit skips was physically completed today.',
  },
  {
    role: 'GARDENER',
    group: 'care-queue-and-history',
    id: 'care.events.read',
    label:
      'Read care events, recorded measurements, evidence and watering amendments',
    input: events,
    output: eventResult,
    dependencies: [
      'care.history.read',
      'plants.instances.read',
      'plants.definitions.read',
      'recipes.read',
      'products.read',
      'media.timeline.read',
      'media.events.read',
      'botany.blooms.read',
      'botany.propagations.read',
      'care.issues.read',
      'treatments.history.read',
      'protocols.history.read',
      'protocols.progress.read',
      'protocols.templates.read',
      'locations.read',
    ],
  },
]
