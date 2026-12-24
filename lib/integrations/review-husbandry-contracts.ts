import type { OperationSchema } from './care-review-spec'
import { z } from 'zod'
import { scope, change, lookup, patch, id, text, page, target, type Spec } from './care-review-spec'
import { scheduleQuery, scheduleResult } from './audit-contracts'
import { husbandryFieldNames, environmentalHusbandryFields } from '../husbandry'
const str = z.string(),
  nullable = str.nullable(),
  num = z.number(),
  bool = z.boolean(),
  date = z.iso.date()
const stamp = { id, updatedAt: str }
export const impact = scheduleQuery.extend({ ...page, fingerprint: id.optional() })
const impactResult = scheduleResult.extend({
  fingerprint: id,
  total: num,
  hasMore: bool,
  items: z.array(
    scheduleResult.shape.items.element.extend({
      manual: z
        .strictObject({
          initialAnchorAt: nullable,
          nextDueAt: nullable,
          snoozedUntil: nullable,
          disabled: bool,
          cadenceOverrideDays: num.nullable(),
        })
        .nullable(),
      temporary: z.array(
        z.strictObject({
          enrollmentId: id,
          dimension: str,
          startsAt: str,
          interval: num.nullable(),
          unit: nullable,
        })
      ),
      conflictingContributions: bool,
      permanent: z.strictObject({ source: str, status: str, interval: num.nullable(), unit: nullable }),
      watches: z.array(z.strictObject({ id, interval: num, unit: str, startsAt: str, endsAt: nullable })),
      fertilizerPaused: bool,
      activeWatches: num,
    })
  ),
})
export const fields = [...husbandryFieldNames, ...environmentalHusbandryFields] as const
const entry = z.strictObject({ field: z.enum(fields), value: z.union([text, num, bool]).nullable() })
const edits = z.array(entry).min(1).max(fields.length)
const layer = z
  .strictObject({
    ...stamp,
    values: z.array(entry.extend({ value: z.union([str, num, bool]).nullable() })),
    recipeId: nullable,
    paused: bool,
    cadenceDays: num.nullable(),
  })
  .nullable()
export const guideQuery = scope.extend({ definitionId: id, plantInstanceId: id.optional() })
const guideResult = z.strictObject({
  definitionId: id,
  sourceId: nullable,
  local: layer,
  linked: layer,
  override: layer,
  assignment: z.strictObject({ recipeId: nullable, paused: bool, source: str, cadenceDays: num.nullable() }),
})
export const guidePatch = patch.extend({ edits })
export const link = patch.extend({ sourceId: id })
export const recipe = patch.extend({ recipeId: id.nullable() })
export const pause = patch.extend({ paused: bool, clearLegacyInterval: bool.optional() })
export const reminderPage = scope.extend({ ...page, id: id.optional() })
const reminderResult = z.strictObject({
  hasMore: bool,
  items: z.array(
    z.strictObject({
      ...stamp,
      title: str,
      category: str,
      plantInstanceId: nullable,
      dueAt: str,
      nextSendAt: nullable,
      rrule: nullable,
      status: str,
    })
  ),
})
const delivery = z.strictObject({
  hasMore: bool,
  items: z.array(z.strictObject({ status: str, sentAt: nullable, createdAt: str })),
})
export const reminder = change.extend({
  title: str.trim().min(1).max(200),
  body: text.optional(),
  category: z.enum(['GENERAL', 'PLANT_CHECK_IN', 'BLOOM_CYCLE', 'PROPAGATION_FOLLOW_UP']),
  plantInstanceId: id.optional(),
  dueAt: z.iso.datetime(),
  rrule: z.enum(['FREQ=DAILY', 'FREQ=WEEKLY', 'FREQ=MONTHLY', 'FREQ=YEARLY']).optional(),
})
export const control = patch.extend({ action: z.enum(['PAUSE', 'RESUME', 'CANCEL', 'COMPLETE']) })
const time = str.regex(/^([01]\d|2[0-3]):[0-5]\d$/)
export const preferences = z.strictObject({
  generalReminders: bool,
  plantCheckInReminders: bool,
  bloomCycleReminders: bool,
  propagationFollowUps: bool,
  followNotifications: bool,
  collectionUpdateDigestEmailEnabled: bool,
  careQueueDigestEmailEnabled: bool,
  generalRemindersPushEnabled: bool,
  plantCheckInRemindersPushEnabled: bool,
  bloomCycleRemindersPushEnabled: bool,
  propagationFollowUpsPushEnabled: bool,
  followNotificationsPushEnabled: bool,
  collectionUpdateDigestPushEnabled: bool,
  careQueueDigestPushEnabled: bool,
  careQueueDigestSendTime: time,
  quietHoursStart: time.nullable(),
  quietHoursEnd: time.nullable(),
})
export const prefChange = change.extend({ settings: preferences.partial() })
const topic = z.enum(['ROUTINE', 'TREATMENT', 'MONITORING', 'WORKFLOW'])
const occurrenceId = z.string().regex(/^[a-f0-9]{64}$/)
const channels = z.strictObject({ email: bool, push: bool })
export const attentionQuery = scope.extend({ ...page, topic: topic.optional() })
export const deliveryChange = change.extend({
  topic,
  channel: z.enum(['email', 'push']),
  enabled: bool,
  occurrenceId: occurrenceId
    .optional()
    .describe('One exact queue occurrence from attention.read. Omit only for a collection topic.'),
})
const attentionResult = z.strictObject({
  timezone: str,
  digest: channels.extend({ sendTime: time.nullable(), quietHours: bool }),
  topics: z.array(channels.extend({ topic, pending: num, due: num })),
  total: num,
  hasMore: bool,
  items: z
    .array(
      z.strictObject({
        occurrenceId,
        topic,
        key: str,
        type: str,
        plantInstanceId: id.nullable(),
        dueAt: z.iso.datetime(),
        overdue: bool,
        status: z.enum(['CONFLICT', 'QUIET', 'DUE', 'UPCOMING']),
        occurrence: channels,
        included: channels.describe(
          'Passes schedule and digest filters. Delivery still requires a verified channel and an unclaimed send window.'
        ),
      })
    )
    .max(100),
})
export const notificationQuery = scope.extend({ plantInstanceId: id.optional() })
const settings = z.strictObject({ settings: preferences.nullable(), following: bool.nullable() })
export const follow = change.extend({ plantInstanceId: id, following: bool })
const windowResult = z.strictObject({
  primary: nullable,
  alternate: nullable,
  windows: z.array(
    z.strictObject({
      ...stamp,
      name: str,
      startMonth: num,
      startDay: num,
      endMonth: num,
      endDay: num,
      isActive: bool,
    })
  ),
  queue: z.array(z.strictObject({ ...stamp, windowId: id, year: num })),
})
export const windows = patch.extend({ primary: id.nullable(), alternate: id.nullable() })
export const plan = patch.extend({
  action: z.enum(['QUEUE', 'RESCHEDULE', 'CANCEL']),
  windowId: id.optional(),
  year: num.int().min(2000).max(9999).optional(),
  queueItem: target.optional(),
  notes: text.optional(),
})
const substrate = {
  mode: z.enum(['RECIPE', 'RECEIVED_SUBSTRATE', 'CUSTOM_UNKNOWN', 'NO_SUBSTRATE', 'UNKNOWN']),
  recipeVersionId: id.optional(),
  description: text.optional(),
  notes: text.optional(),
}
export const assign = patch.extend({ ...substrate, effectiveDate: date })
export const repots = change.extend({
  ...substrate,
  plants: z.array(target).min(1).max(50),
  performedDate: date,
})
const plants = ['plants.instances.read', 'plants.definitions.read'],
  guides = [...plants, 'recipes.read', 'products.read', 'care.schedule.read'],
  guideEdit = [...guides, 'care.guidance.read'],
  personal = [...plants, 'care.reminders.list'],
  media = [...plants, 'substrates.list', 'substrates.history.read', 'care.history.read']
const care = 'care-settings-and-schedules',
  rem = 'reminders',
  rep = 'repotting-and-substrate-history'
const g = 'GARDENER',
  m = 'MANAGER',
  l = 'LOGGER'
function spec(
  group: Spec['group'],
  role: Spec['role'],
  id: string,
  label: string,
  dependencies: string[],
  input: OperationSchema,
  output?: OperationSchema,
  confirm?: string
): Spec {
  return { group, role, id, label, dependencies, input, output, confirm }
}
const attentionGrants = [
  'care.notifications.read',
  'care.tasks.read',
  'care.queue.read',
  'care.schedule.read',
  'care.reminders.list',
  'care.history.read',
  'care.plans.read',
  'treatments.history.read',
  'botany.blooms.read',
  'health.quarantines.read',
  'recipes.read',
  'products.read',
  'protocols.progress.read',
  'protocols.templates.read',
  'protocols.insights.read',
  'care.inspections.read',
  'care.issues.read',
  'plants.instances.read',
  'plants.definitions.read',
  'locations.read',
]
export const specs: Spec[] = [
  spec(
    rem,
    g,
    'care.notifications.attention.read',
    'Review pending care, treatment, monitoring and Workflow items and your personal digest filters',
    attentionGrants,
    attentionQuery,
    attentionResult
  ),
  spec(
    rem,
    g,
    'care.notifications.delivery',
    'your digest inclusion for a topic or one exact occurrence in this collection',
    [...attentionGrants, 'care.notifications.attention.read'],
    deliveryChange
  ),
  spec(
    care,
    g,
    'care.cadence.impact',
    'Explain effective care and temporary rules by page',
    [
      ...guides,
      'care.history.read',
      'care.inspections.read',
      'care.profiles.read',
      'protocols.progress.read',
      'protocols.templates.read',
      'locations.read',
      'care.issues.read',
    ],
    impact,
    impactResult
  ),
  spec(
    care,
    g,
    'care.guidance.read',
    'Compare local, linked and accession growing guidance',
    guides,
    guideQuery,
    guideResult
  ),
  spec(care, g, 'care.guidance.edit', 'local definition growing guidance', guideEdit, guidePatch),
  spec(care, g, 'care.guidance.override', 'accession growing guidance', guideEdit, guidePatch),
  spec(
    care,
    m,
    'care.guidance.retire',
    'retirement of one accession override and its recipe assignment',
    guideEdit,
    patch
  ),
  spec(care, m, 'care.guidance.link', 'link to another local definition’s guidance', guideEdit, link),
  spec(care, m, 'care.guidance.fork', 'independent copy of linked growing guidance', guideEdit, patch),
  spec(care, m, 'care.guidance.restore', 'restoration of preserved independent guidance', guideEdit, patch),
  spec(care, m, 'care.fertilizer.default', 'definition fertilizer assignment or clearing', guideEdit, recipe),
  spec(
    care,
    m,
    'care.fertilizer.shared',
    'pause or resume a definition’s fertilizer schedule',
    guideEdit,
    pause
  ),
  spec(
    care,
    g,
    'care.fertilizer.pause',
    'pause or resume accession fertilizer inheritance',
    guideEdit,
    pause
  ),
  spec(
    rem,
    l,
    'care.personal.read',
    'Browse your collection reminders and status',
    personal,
    reminderPage,
    reminderResult
  ),
  spec(
    rem,
    l,
    'care.personal.history',
    'Check your reminder delivery history',
    [...personal, 'care.personal.read'],
    lookup.extend(page),
    delivery
  ),
  spec(rem, l, 'care.personal.create', 'a personal reminder with optional recurrence', personal, reminder),
  spec(
    rem,
    l,
    'care.personal.control',
    'pause, resume, complete or cancel your reminder',
    [...personal, 'care.personal.read'],
    control
  ),
  spec(
    rem,
    l,
    'care.notifications.read',
    'Check account reminder preferences and plant following',
    plants,
    notificationQuery,
    settings
  ),
  spec(
    rem,
    l,
    'care.notifications.edit',
    'account-wide reminder and digest preferences',
    [...plants, 'care.notifications.read'],
    prefChange
  ),
  spec(
    rem,
    l,
    'care.notifications.follow',
    'following or unfollowing one accession',
    [...plants, 'care.notifications.read'],
    follow
  ),
  spec(
    rep,
    l,
    'care.repot.windows',
    'Inspect repotting windows and queued assessments for a plant',
    media,
    lookup,
    windowResult
  ),
  spec(
    rep,
    g,
    'care.repot.defaults',
    'primary and alternate window assignment for a definition',
    [...media, 'care.repot.windows'],
    windows
  ),
  spec(
    rep,
    l,
    'care.repot.queue',
    'schedule, move or cancel a queued repotting assessment',
    [...media, 'care.repot.windows'],
    plan
  ),
  spec(
    rep,
    l,
    'care.repot.report',
    'reported repotting for the exact listed plants',
    [...media, 'care.repot.windows'],
    repots,
    undefined,
    'I confirm that every listed plant was repotted on the reported date using the stated substrate.'
  ),
  spec(
    rep,
    l,
    'care.substrate.assign',
    'a substrate record effective on a stated date without repotting',
    media,
    assign,
    undefined,
    'I confirm the stated substrate information is accurate for the effective date. This does not record repotting.'
  ),
]
