import { treatmentEffectiveness, treatmentFinalOutcomes } from '../treatments'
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
export const observations = scope.extend({ locationId: id, ...page }).omit({ fingerprint: true })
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
  ...writeIdentity,
  description: z.string().trim().min(1).max(500).nullable().optional(),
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

const scheduleTarget = {
  target: z.enum(['DEFINITION', 'ACCESSION']),
  targetId: id,
  activity: z.enum([
    'WATERING',
    'FERTILIZING',
    'REPOTTING',
    'GENERAL_INSPECTION',
    'PEST_INSPECTION',
    'PRUNING',
  ]),
}
export const scheduleQuery = scope.extend(scheduleTarget)
export const scheduleChange = scheduleQuery.extend({
  initialDate:z.iso.date().nullable().optional(),
  ...writeIdentity,
  change: z.enum(['SET', 'CLEAR', 'DISABLE', 'NOT_APPLICABLE']),
  interval: interval.optional(),
  unit: unit.optional(),
})
const decision = z
  .object({ status: id, interval: z.number().nullable(), unit: id.nullable() })
  .strict()
const effective = decision.extend({
  source: z.string(),
  dueDate: z.string().nullable(),
  basis: z.string(),
})
export const scheduleResult = z
  .object({
    definitionId: id,
    activity: id,
    timezone: id,
    defaults: decision.nullable(),
    items: z.array(
      z
        .object({
          id,
          plantId: z.string(),
          override: decision.nullable(),
          effective,
        })
        .strict()
    ),
  })
  .strict()

export const plantQuery = scope
  .extend({
    genus: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[\p{L} -]+$/u),
    locationId: id,
    openIssues: z.boolean().optional(),
    history: z.object({
      event: z.enum(['WATERED', 'FERTILIZED', 'REPOTTED', 'PEST_CHECK', 'HEALTH_CHECK']),
      from: z.string().datetime({ offset: true }),
      until: z.string().datetime({ offset: true }),
      match: z.enum(['ANY', 'NONE']),
    }).strict().optional(),
    ...page,
    limit: z.number().int().min(1).max(10).default(10),
  })
  .omit({ fingerprint: true })
export const plantResults = z.object({
  total: z.number(),
  hasMore: z.boolean(),
  items: z.array(
    z.object({
      id,
      plantId: z.string(),
      definitionId: id,
      lastWatered: z.string().nullable(),
      watering: effective,
      openIssues: z.array(
        z.object({ id, title: z.string(), status: z.string() })
      ),
      moreIssues: z.boolean(),
    })
  ),
})
export const substrateList = scope.extend({
  offset: page.offset,
  limit: page.limit,
})
export const substrateResults = z.object({
  hasMore: z.boolean(),
  items: z.array(
    z.object({ id, name: z.string(), versionId: id, version: z.number() })
  ),
})
export const scaleMix = scope.extend({
  versionId: id,
  volume: z.number().positive().max(10000),
  unit: z.enum(['L', 'mL']),
})
export const scaledMix = z.object({
  versionId: id,
  volume: z.number(),
  unit: id,
  assumption: z.string(),
  components: z.array(
    z.object({
      name: z.string(),
      percent: z.number(),
      milliliters: z.number(),
      instructions: z.string().nullable(),
    })
  ),
})
export const reminderList = scope.extend({
  offset: page.offset,
  limit: page.limit,
})
export const reminderResults = z.object({
  hasMore: z.boolean(),
  items: z.array(
    z.object({
      id,
      title: z.string(),
      dueAt: z.string(),
      overdue: z.boolean(),
      paused: z.boolean(),
    })
  ),
})
export const wateringCorrection = scope.extend({
  ...writeIdentity,
  wateringEventId: id,
  plantInstanceId: id,
  correctedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().min(1).max(500),
})
export const reminderControl = scope.extend({
  ...writeIdentity,
  reminderId: id,
  control: z.enum(['PAUSE', 'RESUME', 'COMPLETE']),
})
export const reminderChange = scope.extend({
  ...writeIdentity,
  reminderAction: z.enum(['CREATE', 'RESCHEDULE']),
  reminderId: id.optional(),
  title: z.string().trim().min(1).max(160).optional(),
  dueAt: z.string().datetime({ offset: true }),
})
export const repot = scope.extend({
  ...writeIdentity,
  plantInstanceId: id,
  performedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  physicallyCompleted: z.literal(true),
  substrateRecipeVersionId: id,
  notes: z.string().trim().max(500).optional(),
})
export const substrateHistory = scope
  .extend({ plantInstanceId: id, ...page })
  .omit({ fingerprint: true })
export const substrateRecord = z.object({
  current: z
    .object({ mode: id, versionId: id.nullable(), since: z.string() })
    .nullable(),
  recommendations: z.array(
    z.object({ versionId: id, rank: z.number(), suitability: id })
  ),
  history: z.array(
    z.object({
      changedAt: z.string(),
      previousVersionId: id.nullable(),
      previousMode:id.nullable(),newMode:id,
      newVersionId: id.nullable(),
      eventId: id.nullable(),
    })
  ),
  hasMore: z.boolean(),
})

export const taskPage = scope.extend({ offset: page.offset, limit: page.limit })
export const taskResults = z.object({
  total: z.number(),
  hasMore: z.boolean(),
  timezone: id,
  items: z.array(
    z.object({
      key: z.string(),
      type: id,
      source: id,
      dueAt: z.string(),
      scheduledDate: z.string().nullable(),
      actionableToday: z.boolean(),
      schedulingConflict: z.boolean(),
      overdue: z.boolean(),
      plantInstanceId: id.nullable(),
      planId: id.nullable(),
      stepId: id.nullable(),
      reminderId: id.nullable(),
      title: z.string(),
    })
  ),
})
export const planControl = scope.extend({
  ...writeIdentity,
  planId: id,
  planAction: z.enum(['SKIP', 'CANCEL', 'FINISH']),
  reason: z.string().trim().min(1).max(500),
  stepId: id.optional(),
  outcome: z.enum(treatmentFinalOutcomes).optional(),
  effectiveness: z.enum(treatmentEffectiveness).optional(),
})
export const planDraft = scope.extend({
  revisionId: id,
  ...writeIdentity,
  plantInstanceId: id,
  treatmentDefinitionId: id,
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  repeatCount: z.number().int().min(0).max(24),
  repeatIntervalDays: z.number().int().min(1).max(365),
  followUpDays: z.number().int().min(1).max(365),
})
export const planQuery = scope.extend({ planId: id })
export const planResult = z.object({
  id,
  plantInstanceId: id,
  title: z.string(),
  status: id,
  steps: z.array(
    z.object({
      id,
      type: id,
      title: z.string(),
      status: id,
      scheduledAt: z.string(),
      completedAt: z.string().nullable(),
      applicationId: id.nullable(),
    })
  ),
})
const textField = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\u0000-\u001f\u202a-\u202e\u2066-\u2069]+$/u)
export const provisional = scope.extend({
  ...writeIdentity,
  provisionalTaxon: textField,
})
export const wishlist = scope.extend({
  ...writeIdentity,
  definitionId: id,
  wishlistStatus: z.enum([
    'RESEARCHING',
    'WISHLIST',
    'ACTIVELY_SEEKING',
    'ON_HOLD',
    'NO_LONGER_INTERESTED',
  ]),
})
export const newLocation = scope.extend({
  ...writeIdentity,
  locationTypeId: id,
  parentLocationId: id.optional(),
  name: textField,
})
export const acquisition = scope.extend({
  ...writeIdentity,
  definitionId: id,
  locationId: id,
  acquiredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  quantity: z.number().int().min(1).max(12),
  instanceType: z.enum(['MOTHER', 'ACQUIRED_PROPAGATION']),
  vendor: textField.optional(),
  label: textField.optional(),
})
export const acquisitionResult = committed.extend({
  accessions: z.array(z.object({ id, plantId: id })),
})
export const directoryQuery = scope.extend({
  offset: page.offset,
  limit: page.limit,
})
export const directory = z.object({
  hasMore: z.boolean(),
  items: z.array(z.object({ id, name: z.string(), status: z.string() })),
})
export const composite = scope.extend({
  ...writeIdentity,
  physicallyCompleted: z.literal(true),
  children: z
    .array(
      z
        .object({
          taskType: z.enum(['WATER', 'PRUNE', 'PEST_CHECK', 'HEALTH_CHECK']),
          plantInstanceIds: z.array(id).min(1).max(50),
          performedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          notes: z.string().trim().max(300).default(''),
        })
        .strict()
    )
    .min(2)
    .max(4),
})
export const compositeResult = committed.extend({
  children: z.array(z.object({ taskType: id, recordIds: z.array(id) })),
})

import { treatmentApplicationMethods } from '../treatments'
import { ingredientUnits, waterUnits } from '../recipe-scaling'
const positive = z.number().positive().max(1000000)
export const preparationValues = z
  .object({
    preparedAt: z.iso.datetime(),
    productId: id,
    productAmount: positive,
    productUnit: z.enum(ingredientUnits),
    preparedVolume: positive,
    volumeUnit: z.enum(waterUnits),
    applicationMethod: z.enum(treatmentApplicationMethods),
  })
  .strict()
export const preparation = scope.extend({
  ...writeIdentity,
  preparedAndApplied: z.literal(true),
  treatmentDefinitionId: id,
  appliedAt: z.iso.datetime(),
  mix: preparationValues,
  plantInstanceIds: z.array(id).min(1).max(100),
})
export const regimenPreparation = preparation.extend({
  applications: z.array(z.strictObject({
    individualVolumeMl: positive.optional(),
    plantInstanceId: id,
    enrollmentId: id,
    version: z.number().int().positive(),
    stepId: id,
  })).min(1).max(100),
})
export const preparationQuery = scope.extend({ preparationId: id })
export const preparationResult = z.object({
  preparationId: id,
  treatmentDefinitionId: id,
  mix: preparationValues,
  appliedAt: z.string(),
  applications: z.array(
    z.object({
      plantInstanceId: id,
      applicationId: id,
      individualVolumeMl: positive.nullable(),
    })
  ),
  remainingVolume: z.null(),
  discardedVolume: z.null(),
})
