import { z } from 'zod'
import { scope } from './intelligence-contracts'
import { writeIdentity } from './workflow-contracts'
const id = z.string().min(1).max(100)
const page = {
  offset: z.coerce.number().int().min(0).max(5000).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(25),
  fingerprint: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
}
export const drill = scope.extend({
  ...page,
  metric: z.enum([
    'temperature',
    'humidity',
    'profile',
    'fertilizer',
    'configuration',
    'issues',
    'placement',
    'repotting',
    'sports',
  ]),
  result: z.enum(['all', 'affected', 'excluded', 'matched']).default('all'),
})
const range = z.array(z.number().nullable())
const settings = z
  .object({
    activity: id,
    status: id,
    source: z.string(),
    interval: z.number().nullable(),
    unit: id.nullable(),
  })
  .strict()
export const details = z
  .object({
    fingerprint: id,
    total: z.number(),
    hasMore: z.boolean(),
    items: z.array(
      z
        .object({
          id,
          genus: z.string().nullable(),
          species: z.string().nullable(),
          cultivarName: z.string().nullable(),
          plantId: z.string(),
          definitionId: id,
          locationId: id.nullable(),
          result: id,
          reason: z.string(),
          required: range,
          observed: range,
          sources: z.array(z.string()),
          cadences: z.array(settings),
          profileId: id.nullable(),
          recipeId: id.nullable(),
          paused: z.boolean(),
        })
        .strict()
    ),
  })
  .strict()
export const observations = scope.extend({ locationId: id, ...page })
export const observe = scope.extend({
  locationId: id,
  pest: z.string().trim().min(1).max(100),
  observedAt: z.string().datetime({ offset: true }),
  evidence: z.string().trim().min(1).max(500),
  observed: z.literal(true),
  ...writeIdentity,
})
export const observed = z
  .object({
    id,
    locationId: id,
    pest: z.string(),
    observedAt: z.string(),
    evidence: z.string(),
  })
  .strict()
export const records = z
  .object({ items: z.array(observed), hasMore: z.boolean() })
  .strict()
const interval = z.number().int().min(1).max(3650)
const unit = z.enum(['DAY', 'WEEK', 'MONTH', 'YEAR'])
const activity = z.enum(['GENERAL_INSPECTION', 'PEST_INSPECTION'])
const shared = { ...writeIdentity, recommendationId: id.optional() }
export const profile = scope.extend({
  ...shared,
  profileId: id.optional(),
  name: z.string().trim().min(1).max(100),
  health: interval,
  healthUnit: unit,
  pest: interval,
  pestUnit: unit,
  coordinate: z.boolean(),
  archived: z.boolean(),
})
export const override = scope.extend({
  ...shared,
  plantInstanceId: id,
  activity,
  change: z.enum(['CLEAR', 'SET']),
  interval: interval.optional(),
  unit: unit.optional(),
})
export const stop = scope.extend({
  ...shared,
  plantInstanceId: id,
  watchId: id,
})
const rangeChange = {
  ...shared,
  dimension: z.enum(['humidity', 'temperature']),
  min: z.number().min(-90).max(100),
  max: z.number().min(-90).max(100),
  evidence: z.string().trim().min(3).max(500),
}
export const location = scope.extend({ ...rangeChange, locationId: id })
export const guide = scope.extend({ ...rangeChange, definitionId: id })
export const researchJob = scope.extend({
  ...shared,
  definitionId: id,
  kind: z.literal('MISSING_CADENCES'),
})
export const commit = scope.extend({ previewId: id, ...writeIdentity })
export const preview = z
  .object({
    previewId: id,
    status: z.literal('confirmation_required'),
    approvalUrl: z.string(),
    expiresAt: z.string(),
    summary: z.array(z.string()),
    warnings: z.array(z.string()),
  })
  .strict()
export const committed = z
  .object({ id, previewId: id, status: z.literal('committed') })
  .strict()

export const sourceQuery = scope.extend(page)
export const missing = z
  .object({
    fingerprint: id,
    total: z.number(),
    hasMore: z.boolean(),
    items: z.array(
      z.object({ id, definitionId: id, plantInstanceIds: z.array(id) }).strict()
    ),
  })
  .strict()
