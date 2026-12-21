import {fertilizer} from './fertilizer-measurements'
import { recipeLifecycleStates } from '@/lib/recipe-availability'
import { z } from 'zod'
import { waterUnits, ingredientUnits } from '@/lib/recipe-scaling'
import { treatmentPetSafety, treatmentCategories, treatmentApplicationMethods, treatmentDoseUnits } from '@/lib/treatments'
import { paged } from './contracts'
const id = z.string().min(1).max(100)
const prose = z.string().trim().max(4000)
const quantity = z.number().positive().max(1000000)
export const kind = z.enum(['FERTILIZER','TREATMENT'])
export const water = z.object({ amount: quantity, unit: z.enum(waterUnits) }).strict()
export const ingredient = z.object({ productId: id, amount: quantity.min(0.00000001), unit: z.enum(ingredientUnits), notes: prose.nullable().optional(), productRole: prose.nullable().optional().describe('Preserve existing roles. Use reviewed formulation edits to change them.') }).strict()
export const catalogQuery = z.object({ collectionId: id, kind, q: z.string().trim().max(200).optional(), offset: z.coerce.number().int().min(0).max(10000).default(0), limit: z.coerce.number().int().min(1).max(100).default(25) }).strict()
export const catalogId = z.object({ collectionId: id, kind, id }).strict()
export const writeIdentity = { idempotencyKey: z.string().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/) }
const percentage=z.union([z.number().min(0).max(100),z.string().regex(/^(?:100(?:\.0{1,12})?|(?:0|[1-9]\d?)(?:\.\d{1,12})?)$/)])
  .nullable().optional().describe('Label percentage from 0 to 100. Omit to retain, null to clear.')
const rate=z.string().trim().min(1).max(80)
const fertilizerFields = z.object({ brand: z.string().max(160).optional(), productType: z.enum(['LIQUID','GRANULAR','SLOW_RELEASE','ORGANIC','MICRONUTRIENT','SUPPLEMENT','OTHER']).default('OTHER'), nitrogen:percentage, phosphorus:percentage, potassium:percentage,
  calcium:percentage, magnesium:percentage, sulfur:percentage, iron:percentage, manganese:percentage,
  zinc:percentage, copper:percentage, boron:percentage, molybdenum:percentage, chlorine:percentage,
  nickel:percentage, silicon:percentage,
  manufacturerRate:z.object({amount:rate,unit:rate,waterVolume:rate,waterUnit:rate}).strict().nullable().optional()
    .describe('Exact printed label quantities and units. Never infer a feeding rate. Null clears the four fields.'),
  manufacturerFeedNotes:prose.nullable().optional(), guaranteedAnalysisNotes: prose.optional(), concentrationNotes: prose.optional(), defaultDilution: prose.optional(), sourceUrl: z.url().max(1000).regex(/^https?:\/\//).optional(), sourceName: z.string().max(160).optional(), notes: prose.optional() }).strict()
const treatmentFields = z.object({ manufacturer: z.string().max(160).optional(), productType: z.string().max(120).optional(), activeIngredient: z.string().max(300).optional(), concentration: z.string().max(120).optional(), registrationNumber: z.string().max(120).optional(), form: z.string().max(80).optional(), petSafety:z.enum(treatmentPetSafety).nullable().optional(), labelUrl: z.url().max(1000).regex(/^https?:\/\//).optional(), safetyDataSheetUrl: z.url().max(1000).regex(/^https?:\/\//).optional(), websiteUrl: z.url().max(1000).regex(/^https?:\/\//).optional(), labelNotes: prose.optional(), notes: prose.optional() }).strict()
export const productCreate = z.discriminatedUnion('kind', [z.object({ collectionId: id, kind: z.literal('FERTILIZER'), name: z.string().trim().min(1).max(160), fields: fertilizerFields, ...writeIdentity }).strict(), z.object({ collectionId: id, kind: z.literal('TREATMENT'), name: z.string().trim().min(1).max(160), fields: treatmentFields, ...writeIdentity }).strict()])
export const recipeCreate = z.object({ collectionId: id, kind, name: z.string().trim().min(1).max(160), description: prose.optional(), ingredients: z.array(ingredient).min(1).max(20), referenceWater: water, instructions: prose.optional(), safetyNotes: prose.optional(), sourceUrls: z.array(z.url().max(1000).regex(/^https?:\/\//)).max(10).default([]), category: z.enum(treatmentCategories).default('OTHER'), applicationMethod: z.string().max(80).optional(), minimumIntervalDays: z.number().int().min(1).max(365).optional(), maximumApplications: z.number().int().min(1).max(10000).optional(), ...writeIdentity }).strict()
export const recipeScale = catalogId.extend({ targetWater: water })
export const productOutput = z.object({ id, collectionId: id, kind, name: z.string(), manufacturer: z.string().nullable(), active: z.boolean(), updatedAt: z.string(), fields: z.record(z.string(), z.union([z.string(),z.number(),z.boolean(),z.null()])) }).strict()
export const recipeOutput = z.object({ id, collectionId: id, kind, name: z.string(), description: z.string().nullable(), active: z.boolean(), draft: z.boolean(), lifecycleStatus: z.enum(recipeLifecycleStates), archivedAt: z.string().nullable(), supersededById: id.nullable(), updatedAt: z.string(), referenceWater: water.nullable(), ingredients: z.array(z.object({ productId: id, name: z.string(), amount: z.number().nullable(), unit: z.string().nullable(), active: z.boolean(), notes:z.string().nullable().optional(), role:z.string().nullable().optional() }).strict()), instructions: z.string().nullable(), safetyNotes: z.string().nullable(), category:z.string().optional(), sourceUrls:z.array(z.string()).optional(), labelVerified: z.literal(false) }).strict()
export const catalogProducts = paged(productOutput)
export const catalogRecipes = paged(recipeOutput)
export const mutationOutput = z.object({ status: z.literal('completed'), id, collectionId: id, kind }).strict()
export const validationOutput = z.object({ structurallyValid: z.boolean(), labelVerified: z.literal(false), issues: z.array(z.string()), warnings: z.array(z.string()) }).strict()
export const scalingOutput = z.object({ recipeId: id, targetWater: water, ingredients: z.array(z.object({ productId: id, amount: z.string(), unit: z.string() }).strict()), labelVerified: z.literal(false), warnings: z.array(z.string()) }).strict()
export const activityQuery = z.object({ collectionId: id, plantInstanceId: id.optional(), offset: z.coerce.number().int().min(0).max(10000).default(0), limit: z.coerce.number().int().min(1).max(100).default(25) }).strict()
export const historyQuery = activityQuery.extend({
  cursor: z.string().min(1).max(1024).optional().describe('Send start to opt in. Then repeat nextCursor with identical filters and limit, without an offset.'),
})
const continuation = z.strictObject({kind:z.literal('history-v1'), nextCursor:z.string().nullable()}).optional()
export const careTask = z.enum(['WATER','FERTILIZE','PRUNE','PEST_CHECK','HEALTH_CHECK'])
export const carePreview = z.object({ collectionId: id, plantInstanceIds: z.array(id).min(1).max(50), taskType: careTask, performedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), mode: z.enum(['PROACTIVE','SCHEDULED']), occurrences: z.array(z.object({ plantInstanceId: id, key: z.string().max(250), occurrence: z.string().length(64) }).strict()).max(50).default([]), fertilizerRecipeId: id.optional(), fertilizer: fertilizer.optional().describe('Reported measurements for one fertilized plant. Omit unknown values.'), notes: prose.default(''), ...writeIdentity }).strict()
export const treatmentPreview = z.object({ collectionId: id, plantInstanceIds: z.array(id).min(1).max(50), treatmentDefinitionId: id, appliedAt: z.iso.datetime(), doseAmount: quantity, doseUnit: z.enum(treatmentDoseUnits), waterVolumeMl: quantity, applicationMethod: z.enum(treatmentApplicationMethods), notes: prose.default(''), ...writeIdentity }).strict()
export const previewOutput = z.object({ status: z.literal('confirmation_required'), previewId: id, approvalUrl: z.url(), expiresAt: z.string(), targets: z.array(z.object({ id, plantId: z.string() }).strict()), summary:z.array(z.string()).optional(), warnings: z.array(z.string()) }).strict()
export const commitInput = z.object({ previewId: id, ...writeIdentity }).strict()
export const commitOutput = z.object({ status: z.literal('completed'), previewId: id, completed: z.number().int(), alreadyCompleted: z.number().int(), recordIds: z.array(id) }).strict()
export const careHistoryOutput = paged(z.object({ id, plantInstanceId: id, eventType: z.string(), performedAt: z.string(), notes: z.string().nullable() }).strict()).extend({continuation})
export const treatmentHistoryOutput = paged(z.object({ id, plantInstanceId: id, appliedAt: z.string(), treatmentName: z.string(), productName: z.string().nullable(), doseAmount: z.number().nullable(), doseUnit: z.string().nullable(), waterVolumeMl: z.number().nullable(), notes: z.string().nullable() }).strict()).extend({continuation})
export const careQueueOutput = z.object({ items: z.array(z.object({ key: z.string(), occurrence: z.string(), plantInstanceId: id, taskType: careTask, dueAt: z.string(), scheduledDate: z.string().nullable(), actionableToday:z.boolean(), schedulingConflict:z.boolean(), reason: z.string().nullable() }).strict()), timezone: z.string(), limitedToSupportedPlantTasks: z.literal(true) }).strict()
export const productUpdate = z.discriminatedUnion('kind', [
  z.object({ collectionId:id,kind:z.literal('FERTILIZER'),id,expectedUpdatedAt:z.iso.datetime(),name:z.string().trim().min(1).max(160).optional(),fields:fertilizerFields.partial().extend({productType:fertilizerFields.shape.productType.removeDefault().optional()}),...writeIdentity }).strict(),
  z.object({ collectionId:id,kind:z.literal('TREATMENT'),id,expectedUpdatedAt:z.iso.datetime(),name:z.string().trim().min(1).max(160).optional(),fields:treatmentFields.partial(),...writeIdentity }).strict(),
])
// A default inside optional() is still applied by Zod. Updates must retain absence.
export const recipeUpdate = recipeCreate.extend({
  id, expectedUpdatedAt:z.iso.datetime(),
  category:recipeCreate.shape.category.removeDefault().optional(),
  sourceUrls:recipeCreate.shape.sourceUrls.removeDefault().optional(),
  confirmClearSources:z.literal(true).optional().describe('Manager confirmation to clear all treatment sources with an explicit empty list.'),
})
