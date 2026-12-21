import { cadenceActivities } from '../care-cadences'
import { z } from 'zod'
import { change, scope, id, text, type Spec } from './care-review-spec'

export const audience = z.enum(['COLLECTION_MEMBER', 'STAFF', 'PUBLIC'])
const title = z.string().trim().min(1).max(160)
const eventKey = z.strictObject({ recordedAt: z.iso.datetime(), id })
export const feed = scope.extend({
  eventId: id.optional(),
  plantInstanceId: id.optional(),
  after: eventKey
    .optional()
    .describe('Continue after this recorded time and event ID, keeping all filters unchanged.'),
  limit: z.number().int().min(1).max(50).default(25),
})
const when = z.strictObject({
  date: z.iso.date().optional(),
  instant: z.iso.datetime({ offset: true }).optional(),
})
export const add = change.extend({
  plantInstanceId: id,
  visibility: audience,
  title,
  description: text,
  category: z.string().trim().min(1).max(80).default('observation'),
  context: text.optional(),
  observed: when.describe(
    'Supply exactly one local date or timestamp with offset for an observation that already happened.'
  ),
})
export const correct = change.extend({
  plantInstanceId: id,
  eventId: id,
  visibility: audience,
  correctedSummary: text.describe(
    'Amend an existing manual observation. Dates and audience remain unchanged.'
  ),
})
const nullable = z.string().nullable()
export const output = z.strictObject({
  items: z.array(
    eventKey.extend({
      eventType: z.string(),
      visibility: audience,
      plantInstanceId: nullable,
      reconstructed: z.boolean(),
      source: z.string(),
      occurredAt: nullable,
      localDate: nullable,
      precision: z.enum(['DATE', 'INSTANT', 'UNKNOWN']),
      superseded: z.boolean(),
      correctionOf: nullable,
      observation: z
        .strictObject({
          title: nullable,
          description: nullable,
          category: nullable,
          context: nullable,
          reason: nullable,
        })
        .nullable(),
    })
  ),
  hasMore: z.boolean(),
  next: eventKey.nullable(),
})
export const calibration = scope.extend({
  definitionId: id,
  activity: z.enum(cadenceActivities.map((c) => c.activity)),
})
export const evidence = calibration.extend({
  status: z.enum(['UNAVAILABLE', 'SUPPRESSED', 'TRUNCATED', 'AVAILABLE']),
  lastAssessedAt: z.iso.datetime().nullable(),
  observationBoundary: z.iso.datetime().nullable(),
  summary: z
    .strictObject({
      intervalCount: z.number(),
      contributingInstances: z.number(),
      spanDays: z.number(),
      meanDays: z.number().nullable(),
      medianDays: z.number().nullable(),
    })
    .nullable(),
})
const dependencies = ['plants.instances.read', 'collections.read']
const group = 'activity-and-history'
export const specs: Spec[] = [
  {
    id: 'activity.calibration.read',
    label: 'Read eligible care interval evidence without starting calibration',
    input: calibration,
    output: evidence,
    role: 'LOGGER',
    group,
    dependencies: [
      ...dependencies,
      'plants.definitions.read',
      'care.history.read',
      'care.schedule.read',
      'care.inspections.read',
    ],
  },
  {
    id: 'activity.events.read',
    label: 'Read collection activity and manual observations',
    input: feed,
    output,
    role: 'LOGGER',
    group,
    dependencies,
  },
  {
    id: 'activity.observations.add',
    label: 'a historical observation without completing care',
    input: add,
    confirm: 'I confirm this observation was made on the stated date.',
    role: 'GARDENER',
    group,
    dependencies: [...dependencies, 'activity.events.read'],
  },
  {
    id: 'activity.observations.correct',
    label: 'a correction to a manual observation',
    input: correct,
    role: 'MANAGER',
    group,
    dependencies: [...dependencies, 'activity.events.read'],
  },
]
