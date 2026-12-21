import { z } from 'zod'
import { change, id, lookup, patch } from './care-review-spec'
import { ingredientUnits } from '../recipe-scaling'
import {
  treatmentApplicationMethods,
  treatmentCategories,
  treatmentConditionTypes,
  treatmentDoseUnits,
  treatmentPetSafety,
  treatmentSuitability,
  treatmentTargetAreas,
} from '../treatments'
import { temperatureUnits } from '../units/types'

const prose = z.string().trim().min(1).max(4000)
const amount = z.number().positive().max(1000000)
const interval = z.int().min(1).max(365)
const temperature = z.strictObject({ value: z.number(), unit: z.enum(temperatureUnits) })
const condition = z.strictObject({
  conditionType: z.enum(treatmentConditionTypes),
  suitability: z.enum(treatmentSuitability),
  notes: prose.nullable().optional(),
})
const caution = z.strictObject({
  plantTagId: id,
  severity: z.enum(['WARNING', 'BLOCKING']),
  warningText: prose,
})
const ingredient = z.strictObject({
  productId: id,
  amount: amount.nullable(),
  unit: z.enum(ingredientUnits).nullable(),
  role: prose.max(120).nullable().optional(),
  notes: prose.nullable().optional(),
})
const name = prose.max(160)
const category = z.enum(treatmentCategories)
const fields = z
  .strictObject({
    name,
    category,
    description: prose.nullable(),
    targetSummary: prose.nullable(),
    targetArea: z.enum(treatmentTargetAreas).nullable(),
    instructions: prose.nullable(),
    manufacturerDoseText: prose.nullable(),
    defaultDoseAmount: amount.nullable(),
    defaultDoseUnit: z.enum(treatmentDoseUnits).nullable(),
    defaultWaterVolumeMl: amount.nullable(),
    defaultStrength: prose.max(160).nullable(),
    applicationMethod: z.enum(treatmentApplicationMethods).nullable(),
    minimumIntervalDays: z.int().min(0).max(365).nullable(),
    defaultRepeatCount: z.int().min(0).max(24).nullable(),
    defaultRepeatIntervalDays: interval.nullable(),
    defaultFollowUpDays: interval.nullable(),
    maximumApplications: z.int().min(1).max(100).nullable(),
    petSafety: z.enum(treatmentPetSafety).nullable(),
    requiresQuarantine: z.boolean(),
    reentryIntervalHours: z.int().min(0).max(720).nullable(),
    ventilationRequired: z.boolean(),
    indoorUseAllowed: z.boolean().nullable(),
    outdoorApplicationPreferred: z.boolean(),
    keepAwayAquaticSystems: z.boolean(),
    temperatureMin: temperature.nullable(),
    temperatureMax: temperature.nullable(),
    avoidBlooms: z.boolean(),
    avoidHeat: z.boolean(),
    avoidDirectLight: z.boolean(),
    ppeRequirements: z
      .array(z.enum(['GLOVES', 'EYE_PROTECTION', 'RESPIRATOR', 'PROTECTIVE_CLOTHING']))
      .max(4),
    safetyNotes: prose.nullable(),
    contraindications: prose.nullable(),
    incompatibilities: prose.nullable(),
    precautions: prose.nullable(),
    disposalNotes: prose.nullable(),
    sourceUrls: z
      .array(
        z
          .url()
          .max(1000)
          .regex(/^https?:\/\//)
      )
      .max(10),
    conditions: z.array(condition).max(treatmentConditionTypes.length),
    cautions: z.array(caution).max(50),
    ingredients: z.array(ingredient).max(20),
  })
  .partial()

export const safetyLookup = lookup
export const safetyCreate = change.extend({ fields: fields.extend({ name, category }) })
export const safetyEdit = patch.extend({
  fields: fields.describe(
    'Omit to retain. Null clears a nullable field. A supplied list replaces the entire list. Use explicit temperature units.'
  ),
  confirmClearSources: z.literal(true).optional().describe('Manager confirmation to remove all sources.'),
})
export const safetyStarters = change
const str = z.string(),
  s = str.nullable(),
  n = z.number().nullable(),
  b = z.boolean()
export const safetyResult = z.strictObject({
  id,
  collectionId: id,
  updatedAt: str,
  active: b,
  archivedAt: s,
  labelVerified: z.literal(false),
  name: str,
  category: str,
  description: s,
  targetSummary: s,
  targetArea: s,
  instructions: s,
  manufacturerDoseText: s,
  defaultDoseAmount: n,
  defaultDoseUnit: s,
  defaultWaterVolumeMl: n,
  defaultWaterVolumeUnit: s,
  defaultStrength: s,
  applicationMethod: s,
  minimumIntervalDays: n,
  defaultRepeatCount: n,
  defaultRepeatIntervalDays: n,
  defaultFollowUpDays: n,
  maximumApplications: n,
  petSafety: s,
  requiresQuarantine: b,
  reentryIntervalHours: n,
  ventilationRequired: b,
  indoorUseAllowed: b.nullable(),
  outdoorApplicationPreferred: b,
  keepAwayAquaticSystems: b,
  temperatureMinC: n,
  temperatureMaxC: n,
  avoidBlooms: b,
  avoidHeat: b,
  avoidDirectLight: b,
  ppeRequirements: z.array(str),
  safetyNotes: s,
  contraindications: s,
  incompatibilities: s,
  precautions: s,
  disposalNotes: s,
  sourceUrls: z.array(str),
  conditions: z.array(z.strictObject({ conditionType: str, suitability: str, notes: s })),
  cautions: z.array(
    z.strictObject({ plantTagId: id, name: str, active: b, severity: str, warningText: str })
  ),
  ingredients: z.array(
    z.strictObject({ productId: id, name: str, active: b, amount: n, unit: s, role: s, notes: s })
  ),
})
