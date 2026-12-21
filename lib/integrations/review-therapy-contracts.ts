import { z } from 'zod'
import {
  treatmentDoseUnits,
  treatmentApplicationMethods,
  treatmentTargetAreas,
  treatmentEffectiveness,
  treatmentApplicationOutcomes,
  treatmentFinalOutcomes,
} from '../treatments'
import { preparationValues } from './audit-contracts'
import { type Spec, id, scope, target, lookup, change, patch, page, text } from './care-review-spec'

const str = z.string(),
  num = z.number(),
  bool = z.boolean(),
  s = str.nullable(),
  n = num.nullable()
const stamp = { id, updatedAt: str }
const amount = num.positive().max(1000000)
const allocation = {
  doseAmount: n,
  doseUnit: s,
  waterVolumeMl: n,
  strength: s,
  applicationMethod: s,
  targetArea: s,
}
const safety = z.object({
  minimumIntervalDays: n,
  requiresQuarantine: bool,
  petSafety: s,
  reentryIntervalHours: n,
  ventilationRequired: bool,
  indoorUseAllowed: bool.nullable(),
  outdoorApplicationPreferred: bool,
  keepAwayAquaticSystems: bool,
  temperatureMinC: n,
  temperatureMaxC: n,
  avoidBlooms: bool,
  avoidHeat: bool,
  avoidDirectLight: bool,
  ppeRequirements: z.array(str),
  safetyNotes: s,
  contraindications: s,
  precautions: s,
  incompatibilities: s,
  disposalNotes: s,
})
const ingredient = z.object({ id, name: str, amount: n, unit: s, concentration: s, updatedAt: str })
export const formulation = z.object({
  id,
  name: str,
  category: str,
  instructions: s,
  manufacturerDoseText: s,
  defaults: z.object(allocation),
  safety,
  updatedAt: str.optional(),
  maximumApplications: n.optional(),
  products: z.array(ingredient).optional(),
})
export const product = z.object({
  ...stamp,
  name: str,
  manufacturer: s,
  active: bool,
  activeIngredient: s,
  concentration: s,
  registrationNumber: s,
  form: s,
  labelUrl: s,
  safetyDataSheetUrl: s,
  petSafety: s,
  labelNotes: s,
})
export const safetyQuery = lookup.extend({ kind: z.enum(['RECIPE', 'PRODUCT']) })
const safetyResult = z.strictObject({
  recipe: formulation
    .extend({
      active: bool,
      conditions: z.array(z.object({ conditionType: str, suitability: str, notes: s })),
      cautions: z.array(z.object({ plantTagId: id, severity: str, warningText: str })),
    })
    .nullable(),
  products: z.array(product),
})
export const filters = scope.extend({
  ...page,
  id: id.optional(),
  plantInstanceId: id.optional(),
  treatmentDefinitionId: id.optional(),
  productId: id.optional(),
  from: z.iso.datetime().optional(),
  until: z.iso.datetime().optional(),
})
const list = (item: z.core.$ZodType) => z.strictObject({ hasMore: bool, items: z.array(item) })
export const batches = filters.extend({ limit: page.limit.removeDefault().max(10).default(5) })
const batchResult = list(
  z.strictObject({
    id,
    appliedAt: str,
    treatmentDefinitionId: id,
    validCount: num,
    voidCount: num,
    shared: z.object({ ...allocation, notes: s }).partial(),
    preparation: preparationValues.nullable(),
    applications: z.array(
      z.object({ id, plantInstanceId: id, voidedAt: s, individualVolumeMl: n, doseAmount: n })
    ),
  })
)
export const applications = filters.extend({
  batchId: id.optional(),
  planId: id.optional(),
  voided: bool.optional(),
  adverseReaction: bool.optional(),
})
const applicationResult = list(
  z.object({
    ...stamp,
    appliedAt: str,
    plantInstanceId: id,
    plantConditionId: s,
    treatmentPlanId: s,
    treatmentPlanStepId: s,
    batchId: s,
    treatmentDefinitionId: s,
    treatmentProductId: s,
    treatmentNameSnapshot: str,
    productNameSnapshot: s,
    instructionsSnapshot: s,
    safety: safety.partial().nullable(),
    formulation: formulation.nullable(),
    warnings: z.array(z.object({ severity: str, message: str })).nullable(),
    ...allocation,
    individualVolumeMl: n,
    notes: s,
    immediateResponse: s,
    adverseReaction: bool,
    adverseReactionNotes: s,
    correctedAt: s,
    correctionReason: s,
    voidedAt: s,
    voidReason: s,
    outcomes: z.array(
      z.object({
        id,
        observedAt: str,
        createdAt: str,
        effectiveness: str,
        outcome: str,
        conditionResponse: s,
        observedConditionSeverity: s,
        adverseEffects: s,
        notes: s,
      })
    ),
  })
)
export const plans = scope.extend({
  ...page,
  id: id.optional(),
  campaignId: id.optional(),
  plantInstanceId: id.optional(),
})
const planResult = list(
  z.object({
    ...stamp,
    plantInstanceId: id,
    plantConditionId: s,
    title: str,
    status: str,
    startedAt: str,
    completedAt: s,
    cancelledAt: s,
    finalOutcome: s,
    finalEffectiveness: s,
    finalNotes: s,
    finalOutcomeAmendmentReason: s,
    steps: z.array(
      z.object({
        ...stamp,
        stepType: str,
        title: str,
        instructions: s,
        status: str,
        required: bool,
        scheduledAt: str,
        completedAt: s,
        treatmentDefinitionId: s,
        applicationId: s,
        applicationVoidedAt: s,
      })
    ),
    enrollment: z
      .object({
        id,
        revisionId: id,
        campaignId: id,
        version: num,
        status: str,
        timezone: str,
        recipe: formulation,
        obligations: z.array(
          z.object({
            id,
            kind: str,
            status: str,
            required: bool,
            eligibleAt: str,
            dueAt: str,
            occurrence: num,
            actionKey: str,
          })
        ),
      })
      .nullable(),
  })
)

const quantities = {
  doseAmount: amount.nullable(),
  doseUnit: z.enum(treatmentDoseUnits).nullable(),
  waterVolumeMl: amount.nullable(),
  strength: text.max(160).nullable(),
  applicationMethod: z.enum(treatmentApplicationMethods).nullable(),
}
export const batch = change.extend({
  treatmentDefinitionId: id,
  productId: id.optional(),
  appliedAt: z.iso.datetime(),
  physicallyApplied: z.literal(true),
  ...quantities,
  applicationMethod: z.enum(treatmentApplicationMethods),
  targetArea: z.enum(treatmentTargetAreas).nullable(),
  notes: text.optional(),
  applications: z
    .array(
      z.strictObject({
        plantInstanceId: id,
        conditionId: id.nullable(),
        doseAmount: amount.optional(),
        individualVolumeMl: amount.optional(),
        notes: text.optional(),
      })
    )
    .min(1)
    .max(50),
})
export const stepApplication = batch.extend({
  plan: target,
  step: target,
  applications: batch.shape.applications.max(1),
})
const reason = text.max(1000)
export const outcome = patch.extend({
  observedAt: z.iso.datetime(),
  observed: z.literal(true),
  effectiveness: z.enum(treatmentEffectiveness),
  outcome: z.enum(treatmentApplicationOutcomes),
  observedConditionSeverity: text.max(40).optional(),
  conditionResponse: text.max(500).optional(),
  adverseEffects: reason.optional(),
  notes: text.optional(),
})
export const correction = patch.extend({
  reason,
  fields: z
    .strictObject({
      ...quantities,
      notes: text.nullable(),
      adverseReaction: bool,
      adverseReactionNotes: text.nullable(),
    })
    .partial(),
})
const enrollment = { enrollmentId: id, version: num.int().positive(), planId: id, reason }
export const dispute = patch.extend({ ...enrollment, stepId: id, recordedInError: z.literal(true) })
export const control = change.extend(enrollment)
export const evaluation = control.extend({
  taskId: id,
  answer: text.max(160),
  observedAt: z.iso.datetime(),
  observed: z.literal(true),
  notes: reason,
})
const ids = z.array(id).max(100)
export const enroll = change.extend({
  revisionId: id,
  campaignId: id.optional(),
  title: text.max(160),
  singlePlan: z.strictObject({ conditionId: id.optional(), description: text.optional() }).optional(),
  values: z.array(z.strictObject({ key: id, value: z.union([bool, num, str.max(2000)]) })).max(50),
  targets: z.discriminatedUnion('by', [
    z.strictObject({ by: z.literal('ACCESSION'), ids: ids.min(1) }),
    z.strictObject({ by: z.literal('LOCATION'), id, descendants: bool }),
    z.strictObject({ by: z.literal('DEFINITION'), id }),
    z.strictObject({ by: z.literal('TAG'), id }),
  ]),
  exclude: ids.default([]),
})
export const manual = z.enum(['PEST_CHECK', 'HEALTH_CHECK', 'NOTE', 'MANUAL_TASK', 'ASSESS_OUTCOME'])
export const stepEdit = patch.extend({
  step: target.optional(),
  stepType: manual,
  title: text.max(200),
  instructions: text.nullable(),
  scheduledDate: z.iso.date(),
  required: bool,
})
export const stepComplete = patch.extend({ step: target, physicallyCompleted: z.literal(true), notes: text })
export const amend = patch.extend({
  reason,
  finalOutcome: z.enum(treatmentFinalOutcomes),
  finalEffectiveness: z.enum(treatmentEffectiveness),
  finalNotes: text,
})

const catalog = [
  'products.read',
  'recipes.read',
  'collection.tags.read',
  'plants.definitions.read',
  'plants.taxonomy.read',
]
const history = [
  ...catalog,
  'treatments.safety.read',
  'plants.instances.read',
  'care.plans.read',
  'treatments.history.read',
  'health.conditions.read',
  'protocols.templates.read',
  'protocols.progress.read',
  'locations.read',
]
const evidence = [
  ...history,
  'treatments.preparation.read',
  'treatments.batches.read',
  'treatments.applications.read',
  'treatments.plans.read',
  'protocols.history.read',
]
const checks = ['health.quarantines.read', 'botany.blooms.read']
const settings = [
  'care.profiles.read',
  'care.inspections.read',
  'care.schedule.read',
  'substrates.list',
  'substrates.history.read',
]
const pair = (op: string) => [op + '.preview', op + '.commit']
const plan = 'treatment-plans',
  record = 'record-treatments',
  role = 'GARDENER',
  logger = 'LOGGER'
export const specs: Spec[] = [
  {
    id: 'treatments.safety.read',
    label: 'Read treatment formulation and label precautions',
    group: record,
    role: logger,
    input: safetyQuery,
    output: safetyResult,
    dependencies: catalog,
  },
  {
    id: 'treatments.batches.read',
    label: 'Reconcile shared treatment batches and valid applications',
    group: record,
    role: logger,
    input: batches,
    output: batchResult,
    dependencies: [...history, 'treatments.preparation.read'],
  },
  {
    id: 'treatments.applications.read',
    label: 'Read treatment snapshots, responses and disputed applications',
    group: record,
    role: logger,
    input: applications,
    output: applicationResult,
    dependencies: [...history, 'treatments.preparation.read', 'treatments.batches.read'],
  },
  {
    id: 'treatments.plans.read',
    label: 'Read treatment steps, enrollment versions and open obligations',
    group: plan,
    role: logger,
    input: plans,
    output: planResult,
    dependencies: history,
  },
  {
    id: 'treatments.batch',
    label: 'record reported standalone treatment allocations',
    group: record,
    role: logger,
    input: batch,
    dependencies: [...history, ...checks, ...pair('treatments.record'), 'treatments.batches.read'],
    confirm:
      'I confirm the treatment was applied to each listed plant. I confirm the listed measurements. Unlisted individual amounts remain unknown.',
  },
  {
    id: 'treatments.steps.apply',
    group: 'record-treatments',
    role,
    label: 'record a reported application for one due independent plan step',
    input: stepApplication,
    dependencies: [
      ...history,
      ...checks,
      ...pair('treatments.record'),
      ...pair('treatments.batch'),
      'treatments.batches.read',
      'treatments.plans.read',
    ],
    confirm:
      'I confirm the treatment was applied to this plant for the listed step at the reported time. Only the stated measurements are known.',
  },
  {
    id: 'treatments.outcome',
    label: 'record an observed treatment response',
    group: record,
    role: logger,
    input: outcome,
    dependencies: evidence,
    confirm: 'I confirm this response was observed for the listed application.',
  },
  {
    id: 'treatments.correct',
    label: 'correct a treatment application',
    group: record,
    role,
    input: correction,
    dependencies: evidence,
  },
  {
    id: 'treatments.void',
    label: 'void a regimen application recorded in error',
    group: record,
    role: 'MANAGER',
    input: dispute,
    dependencies: evidence,
    confirm: 'I confirm this application was recorded in error. Any shared preparation remains on record.',
  },
  {
    id: 'treatments.enroll',
    label: 'enroll selected accessions in a treatment regimen',
    group: plan,
    role,
    input: enroll,
    dependencies: [
      ...history,
      ...checks,
      ...settings,
      ...pair('protocols.enroll'),
      ...pair('care.plans'),
      'treatments.plans.read',
    ],
  },
  ...(['pause', 'resume', 'cancel'] as const).map(
    (op): Spec => ({
      id: 'treatments.' + op,
      label: op + ' a treatment regimen',
      group: plan,
      role: op === 'cancel' ? 'MANAGER' : role,
      input: control,
      dependencies: [...evidence, ...settings, ...pair('protocols.control'), ...pair('care.plans.control')],
    })
  ),
  {
    id: 'treatments.evaluate',
    label: 'record an observed regimen assessment',
    group: plan,
    role,
    input: evaluation,
    dependencies: [...evidence, ...settings, ...pair('protocols.evaluate')],
    confirm: 'I confirm the listed response was observed at the stated time.',
  },
  {
    id: 'treatments.steps.edit',
    label: 'add or update a manual treatment step',
    group: plan,
    role,
    input: stepEdit,
    dependencies: [...history, 'treatments.plans.read'],
  },
  {
    id: 'treatments.steps.complete',
    label: 'record a completed manual treatment step',
    group: plan,
    role: logger,
    input: stepComplete,
    dependencies: [...history, 'treatments.plans.read'],
    confirm: 'I confirm this manual step was completed.',
  },
  {
    id: 'treatments.plans.amend',
    label: 'amend a completed independent plan assessment',
    group: plan,
    role,
    input: amend,
    dependencies: [...history, 'treatments.plans.read'],
  },
]
