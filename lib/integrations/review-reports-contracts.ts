import type { OperationSchema } from './care-review-spec'
import { z } from 'zod'
import { careTaskTypes } from '../care-task-types'
import { treatmentApplicationOutcomes, treatmentFinalOutcomes } from '../treatments'
import { id, scope, type Spec } from './care-review-spec'

const str = z.string(),
  count = z.number().int().nonnegative(),
  fingerprint = str.regex(/^[a-f0-9]{64}$/)
const selection = scope.extend({
  offset: count.max(50000).default(0),
  limit: count.min(1).max(50).default(25),
  fingerprint: fingerprint
    .optional()
    .describe('Repeat the member fingerprint for all subsequent pages of the same group.'),
  reportFingerprint: fingerprint.optional().describe('Optional fingerprint of the originating aggregate.'),
})
const summaryGroup = z.strictObject({ kind: z.enum(['active', 'represented']) })
const patternGroup = z.strictObject({ kind: z.literal('location'), locationId: id })
const acquisitionGroup = z.strictObject({ kind: z.enum(['wishlist', 'missingSource']) })
const workloadGroup = z.strictObject({
  kind: z.enum([
    'overdue',
    'today',
    'upcoming',
    'conflict',
    'sessions',
    'withoutRecipe',
    'overflow',
    ...careTaskTypes,
  ]),
})
const simulationGroup = z.strictObject({
  kind: z.enum(['health', 'pest', 'pairs', 'watches', 'unscheduled']),
  scenario: z.enum(['current', 'proposed']),
})
const eventKey = str.min(1).max(250)
const historyGroup = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('blooms') }),
  z.strictObject({ kind: z.literal('propagation'), method: eventKey, status: eventKey }),
  z.strictObject({ kind: z.literal('issues'), category: eventKey, status: eventKey }),
  z.strictObject({
    kind: z.literal('treatment'),
    effectiveness: eventKey.optional(),
    treatmentId: id.optional(),
    planStatus: z.enum(['ACTIVE', 'PAUSED', 'BLOCKED', 'REVIEW', 'COMPLETED', 'CANCELLED']).optional(),
    finalOutcome: z.enum(treatmentFinalOutcomes).optional(),
    outcome: z.enum(treatmentApplicationOutcomes).optional(),
    observedFrom: z.iso.datetime({ offset: true }).optional(),
    observedBefore: z.iso.datetime({ offset: true }).optional(),
  }),
])
export const group = z.union([
  summaryGroup,
  patternGroup,
  acquisitionGroup,
  workloadGroup,
  simulationGroup,
  historyGroup,
])
export const summary = selection.extend({ group: summaryGroup })
export const patterns = selection.extend({ group: patternGroup })
export const acquisitions = selection.extend({ group: acquisitionGroup })
export const history = selection.extend({ group: historyGroup })
export const workload = selection.extend({
  group: workloadGroup,
  capacity: count.min(1).max(500).default(10),
  includeWorkflows: z
    .boolean()
    .default(false)
    .describe('Include separate and coordinated Workflow obligations in addition to the ordinary workload.'),
})
export const inspections = selection.extend({ group: simulationGroup, profileId: id.optional() })

const base = z.strictObject({
  fingerprint,
  reportFingerprint: fingerprint,
  count,
  sample: count,
  population: count,
  truncated: z.boolean(),
  sampleDefinition: str,
  distinctPlants: count.nullable(),
  hasMore: z.boolean(),
  nextOffset: count.nullable(),
})
const included = z.boolean().describe('This sample member contributes one to the numerator.')
const result = (group: OperationSchema, row: OperationSchema) => base.extend({ group, items: z.array(row).max(50) })
const record = z.strictObject({ id, included })
const instance = record.extend({ plantInstanceId: id })
const event = record.extend({ plantInstanceId: id.nullable(), date: z.iso.datetime() })
const treatment = event.extend({
  applicationId: id,
  treatmentId: id.nullable(),
  appliedAt: z.iso.datetime(),
  planId: id.nullable(),
  enrollmentId: id.nullable(),
  planStatus: str.nullable(),
  finalOutcome: str.nullable(),
  effectiveness: str,
  outcome: str,
  correctedAt: z.iso.datetime().nullable(),
})
const checks = record.extend({
  id: str,
  plantInstanceId: id,
  activity: str.nullable(),
  healthDate: str.nullable(),
  pestDate: str.nullable(),
})
const task = record.extend({
  id: str,
  plantInstanceId: id.nullable(),
  taskType: z.enum(careTaskTypes),
  dueDate: str,
  sessionId: str.nullable(),
  enrollmentIds: z.array(id).max(50),
})
const calendar = { timezone: str, assessmentDate: z.iso.date() }
const plants = ['plants.instances.read', 'plants.definitions.read']
const workflows = ['protocols.progress.read', 'protocols.templates.read']
const checksRead = ['care.inspections.read', 'care.profiles.read']
const therapy = ['treatments.history.read', 'care.plans.read', 'treatments.plans.read']
function members(
  name: string,
  label: string,
  input: OperationSchema,
  output: OperationSchema,
  dependencies: string[] = []
): Spec {
  return {
    id: 'intelligence.' + name + '.members',
    role: 'GARDENER',
    group: 'collection-analysis',
    label,
    input,
    output,
    dependencies: ['intelligence.' + name + '.read', ...plants, ...dependencies],
  }
}
export const specs: Spec[] = [
  members(
    'summary',
    'Trace active accessions and represented definitions',
    summary,
    result(summaryGroup, record)
  ),
  members('patterns', 'Trace open issues by current location', patterns, result(patternGroup, instance), [
    'locations.read',
    'care.issues.read',
  ]),
  members(
    'acquisitions',
    'Trace wishlist overlaps and acquisition source gaps',
    acquisitions,
    result(acquisitionGroup, record),
    ['botany.provenance.read', 'botany.wishlist.list', 'botany.purchases.read']
  ),
  members(
    'workload',
    'Trace open tasks, sessions and capacity with optional Workflow obligations',
    workload,
    result(workloadGroup, task).extend({ ...calendar, capacity: count, includeWorkflows: z.boolean() }),
    [
      ...workflows,
      ...checksRead,
      ...therapy,
      'care.queue.read',
      'care.tasks.read',
      'care.reminders.list',
      'care.configuration.recipe.read',
      'care.issues.read',
      'health.conditions.read',
      'health.quarantines.read',
      'botany.blooms.read',
      'workflows.obligations.read',
    ]
  ),
  members(
    'inspections',
    'Trace current and proposed inspection intervals',
    inspections,
    result(simulationGroup, checks).extend({ ...calendar, profileId: id.nullable() }),
    [...checksRead, ...workflows]
  ),
  members(
    'history',
    'Trace historical events and visible outcomes on nonvoid treatment applications',
    history,
    result(historyGroup, z.union([event, treatment])).extend({ distinctApplications: count.nullable() }),
    [
      ...workflows,
      ...therapy,
      'treatments.applications.read',
      'botany.blooms.read',
      'botany.propagations.read',
      'care.issues.read',
    ]
  ),
]
