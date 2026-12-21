import { z } from 'zod'
import { issueInput, observation } from '../issue-contracts'
import { quarantineChecklistItems } from '../locations'
import {
  change,
  id,
  lookup,
  page,
  scope,
  target,
  text,
  type Spec,
} from './care-review-spec'

const str = z.string(),
  nullable = str.nullable()
const actor = z.enum(['self', 'other', 'unknown'])
const plant = scope.extend({ plantInstanceId: id })
export const history = plant.extend(page)
const paged = (item: z.core.$ZodType) =>
  z.strictObject({ items: z.array(item), hasMore: z.boolean() })
export const observations = plant.extend({
  issueId: id,
  after: id.optional(),
  limit: page.limit,
})
const observationPage = z.strictObject({
  nextCursor: nullable,
  items: z.array(
    observation
      .extend({
        id,
        observedAt: str,
        recordedAt: str,
        status: str,
        actor,
        photoId: nullable,
        treatmentId: nullable,
        eventIds: z.array(id),
        linksUnavailable: z.boolean(),
      })
      .strict()
  ),
})
export const session = change.extend({
  plantInstanceId: id,
  observedOn: z.iso.date(),
  checks: z.array(z.enum(['HEALTH_CHECK', 'PEST_CHECK'])).max(2),
  careNotes: text.optional(),
  issues: z
    .array(issueInput.omit({ collectionId: true, plantInstanceId: true }))
    .max(15),
  photoId: id
    .optional()
    .describe('Approved photo of this plant. Requires media.timeline.read.'),
  treatmentId: id
    .optional()
    .describe('Visible plan for this plant. Requires care.plans.read.'),
  eventId: id.optional(),
  performed: z
    .literal(true)
    .describe(
      'The user explicitly reported the listed checks and observations.'
    ),
})
export const assignment = scope.extend({
  definitionId: id,
  plantInstanceId: id.optional(),
})
const profile = z.strictObject({
  profileId: nullable,
  assignedAt: nullable,
  updatedAt: str,
})
const assignments = z.strictObject({
  combined: z.boolean(),
  definition: profile,
  plant: profile.nullable(),
  activePlants: z.number(),
  inheritingPlants: z.number(),
})
const watch = z.strictObject({
  id,
  activity: str,
  interval: z.number(),
  unit: str,
  startsAt: str,
  endsAt: nullable,
  reviewAt: nullable,
  endedAt: nullable,
  reason: str,
  issueId: nullable,
})
export const combine = change.extend({
  previous: z.boolean(),
  combined: z.boolean(),
})
export const definition = change.extend({
  ...target.shape,
  previousProfileId: id.nullable(),
  profileId: id.nullable(),
})
const version = {
  id,
  updatedAt: str,
  createdAt: str,
  notes: nullable,
  status: str,
  actor,
}
const conditionRow = z.strictObject({
  ...version,
  category: str,
  severity: str,
  observedAt: str,
  followUpAt: nullable,
  resolvedAt: nullable,
})
const isolationRow = z.strictObject({
  ...version,
  riskLevel: str,
  reason: str,
  startDate: str,
  targetReleaseDate: str,
  quarantineLocationId: nullable,
  releasedAt: nullable,
  cancelledAt: nullable,
  endActor: actor,
  checklist: z
    .array(z.strictObject({ label: str, done: z.boolean() }))
    .nullable(),
})
const severity = z.enum(['LOW', 'MODERATE', 'HIGH', 'CRITICAL'])
const category = z.enum([
  'WILTING',
  'YELLOWING_LEAVES',
  'CRISPY_LEAVES',
  'PESTS',
  'DISEASE',
  'ROOT_ISSUE',
  'SUNBURN',
  'NUTRIENT_ISSUE',
  'MECHANICAL_DAMAGE',
  'OTHER',
])
const status = z.enum(['OPEN', 'IMPROVING'])
const fields = {
  severity: severity.optional(),
  notes: text.nullable().optional(),
  followUpOn: z.iso.date().nullable().optional(),
  status: status.optional(),
}
export const condition = change.extend({
  plantInstanceId: id,
  reported: z.literal(true),
  record: z.discriminatedUnion('action', [
    z.strictObject({
      ...fields,
      action: z.literal('CREATE'),
      category,
      severity,
      observedOn: z.iso.date(),
      status,
    }),
    target.extend({ ...fields, action: z.literal('REVIEW') }),
    target.extend({ action: z.literal('RESOLVE'), notes: fields.notes }),
    target.extend({ ...fields, action: z.literal('REOPEN'), status }),
  ]),
})
const riskLevel = z.enum(['UNKNOWN', 'LOW', 'MEDIUM', 'HIGH'])
const isolation = {
  notes: fields.notes,
  completed: z
    .array(z.enum(quarantineChecklistItems))
    .max(quarantineChecklistItems.length)
    .optional(),
}
export const quarantine = change.extend({
  plantInstanceId: id,
  record: z.discriminatedUnion('action', [
    z.strictObject({
      ...isolation,
      action: z.literal('START'),
      reported: z.literal(true),
      startOn: z.iso.date(),
      targetReleaseOn: z.iso.date(),
      riskLevel,
      quarantineReason: text,
      quarantineLocationId: id.optional(),
    }),
    target.extend({
      ...isolation,
      action: z.literal('UPDATE'),
      targetReleaseOn: z.iso.date().optional(),
      riskLevel: riskLevel.optional(),
      quarantineReason: text.optional(),
    }),
    target.extend({
      ...isolation,
      action: z.literal('RELEASE'),
      reported: z.literal(true),
      endedOn: z.iso.date(),
    }),
    target.extend({
      action: z.literal('CANCEL'),
      endedOn: z.iso.date(),
      notes: fields.notes,
    }),
  ]),
})
export const transitions = history.extend({
  kind: z.enum(['CONDITION', 'QUARANTINE']),
  recordId: id,
})
const transition = z.strictObject({
  id,
  actor,
  eventType: str,
  occurredAt: str,
  recordedAt: str,
  status: nullable,
  severity: nullable,
  riskLevel: nullable,
  followUpAt: nullable,
  targetReleaseDate: nullable,
  quarantineReason: nullable,
  previousQuarantineReason: nullable,
  previousRiskLevel: nullable,
  previousTargetReleaseDate: nullable,
  previousSeverity: nullable,
  previousStatus: nullable,
  previousFollowUpAt: nullable,
  snapshotAvailable: z.boolean(),
})
const plants = ['plants.instances.read']
const profiles = [
  ...plants,
  'plants.definitions.read',
  'care.profiles.read',
  'care.inspections.read',
]
const issues = [...plants, 'care.issues.read']
const inspections = { group: 'inspections', role: 'GARDENER' } as const
const health = { group: 'issues-and-pests', role: 'GARDENER' } as const
const conditions = { ...health, role: 'LOGGER' } as const
export const specs: Spec[] = [
  {
    ...health,
    id: 'health.observations.read',
    label: 'Read issue observations and accessible evidence by cursor',
    input: observations,
    output: observationPage,
    dependencies: [
      ...issues,
      'care.history.read',
      'media.timeline.read',
      'care.plans.read',
    ],
  },
  {
    ...inspections,
    id: 'health.session',
    label: 'Record reported inspection checks and issue observations',
    input: session,
    dependencies: [
      ...issues,
      'care.history.read',
      'care.record.preview',
      'care.record.commit',
      'care.issues.observe',
    ],
    confirm:
      'I confirm that the listed checks were performed and the supplied observations were reported for this plant on the stated date.',
  },
  {
    ...inspections,
    id: 'health.assignments.read',
    label: 'Read definition and plant inspection assignments',
    input: assignment,
    output: assignments,
    dependencies: profiles,
  },
  {
    ...inspections,
    id: 'health.watches.read',
    label: 'List monitoring periods and linked reasons',
    input: history,
    output: paged(watch),
    dependencies: [...issues, 'care.inspections.read'],
  },
  {
    ...inspections,
    id: 'health.profile.read',
    label: 'Count inspection profile assignments and affected plants',
    input: lookup,
    output: z.strictObject({
      definitions: z.number(),
      assigned: z.number(),
      affected: z.number(),
      version: z.number(),
    }),
    dependencies: profiles,
  },
  {
    ...inspections,
    id: 'health.starters',
    label: 'Install missing starter inspection profiles',
    input: change,
    dependencies: [
      'care.profiles.read',
      'intelligence.profiles.preview',
      'intelligence.profiles.commit',
    ],
  },
  {
    ...inspections,
    id: 'health.combine',
    label: 'Change the collection preference for combined checks',
    input: combine,
    dependencies: profiles,
  },
  {
    ...inspections,
    id: 'health.definition',
    label: 'Assign or clear a definition inspection profile',
    input: definition,
    dependencies: [
      ...profiles,
      'care.inspections.assign.preview',
      'care.inspections.assign.commit',
    ],
  },
  {
    ...conditions,
    id: 'health.conditions.read',
    label: 'List plant conditions and follow-up dates',
    input: history,
    output: paged(conditionRow),
    dependencies: plants,
  },
  {
    ...conditions,
    id: 'health.condition',
    label: 'Record a reported condition or a change in its status',
    input: condition,
    dependencies: [...plants, 'health.conditions.read'],
    confirm:
      'I confirm the reported condition details and status for this plant.',
  },
  {
    ...health,
    id: 'health.quarantines.read',
    label: 'List quarantine records and release history',
    input: history,
    output: paged(isolationRow),
    dependencies: [...plants, 'locations.read'],
  },
  {
    ...health,
    id: 'health.quarantine',
    label: 'Record a quarantine change without moving the plant',
    input: quarantine,
    dependencies: [...plants, 'locations.read', 'health.quarantines.read'],
    confirm: (input) => {
      const parsed = quarantine.safeParse(input)
      if (!parsed.success) return 'Review the reported quarantine action.'
      const { record } = parsed.data
      return record.action === 'START' ||
        record.action === 'RELEASE' ||
        ('completed' in record && record.completed !== undefined)
        ? 'I confirm the reported quarantine action and any checklist observations supplied for this plant.'
        : null
    },
  },
  {
    ...health,
    id: 'health.transitions.read',
    label: 'Read recorded condition or quarantine transitions',
    input: transitions,
    output: paged(transition),
    dependencies: [
      ...plants,
      'locations.read',
      'health.conditions.read',
      'health.quarantines.read',
    ],
  },
]
