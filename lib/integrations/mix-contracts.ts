import { z } from 'zod'
import {
  substrateComponentCategories,
  substrateLongevities,
  substrateOrganicities,
  substratePhTendencies,
  substrateQualitativeValues,
} from '../substrates'
import { substrateDisplayPatterns } from '../substrate-visuals'
import { writeIdentity } from './workflow-contracts'

const id = z.string().trim().min(1).max(100)
const name = z.string().trim().min(1).max(160)
const prose = z.string().trim().min(1).max(2000).nullable().optional()
const text = z.string().nullable()
const scope = z.strictObject({ collectionId: id })
const paging = scope.extend({
  offset: z.number().int().min(0).max(10000).default(0),
  limit: z.number().int().min(1).max(50).default(25),
})
const request = scope.extend({ ...writeIdentity, reason: z.string().trim().min(1).max(500) })
const target = request.extend({ id, expectedUpdatedAt: z.iso.datetime() })
const quality = z.enum(substrateQualitativeValues).nullable().optional()
const fields = z.strictObject({
  name,
  category: z.enum(substrateComponentCategories).optional(),
  organicity: z.enum(substrateOrganicities).optional(),
  description: prose,
  particleSize: prose,
  waterRetention: quality,
  aeration: quality,
  drainage: quality,
  cationExchangeCapacity: quality,
  longevity: z.enum(substrateLongevities).nullable().optional(),
  phTendency: z.enum(substratePhTendencies).nullable().optional(),
  renewable: z.boolean().nullable().optional(),
  notes: prose,
  displayColor: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .optional(),
  displayPattern: z.enum(substrateDisplayPatterns).optional(),
  shortLabel: z.string().trim().min(1).max(40).optional(),
  visualFamily: z
    .string()
    .trim()
    .regex(/^[A-Z0-9_ -]{1,40}$/)
    .optional(),
})
export const mixComponentCreate = request.extend({ fields })
export const mixComponentEdit = target.extend({ fields: fields.partial() })
export const mixComponentStatus = target.extend({ active: z.boolean() })
export const mixComponents = paging.extend({ id: id.optional(), active: z.boolean().optional() })
const component = z.strictObject({
  id,
  name: z.string(),
  category: z.string(),
  organicity: z.string(),
  description: text,
  particleSize: text,
  waterRetention: text,
  aeration: text,
  drainage: text,
  cationExchangeCapacity: text,
  longevity: text,
  phTendency: text,
  renewable: z.boolean().nullable(),
  notes: text,
  displayColor: text,
  displayPattern: text,
  shortLabel: text,
  visualFamily: text,
  active: z.boolean(),
  archivedAt: text,
  updatedAt: z.string(),
})
export const mixComponentPage = z.strictObject({ hasMore: z.boolean(), items: z.array(component) })

const family = z.strictObject({ name, description: prose, intendedUse: prose })
const ingredients = z
  .array(
    z.strictObject({
      substrateComponentId: id,
      percentByVolume: z.number().min(0.001).max(100).multipleOf(0.001),
      notes: prose,
    })
  )
  .min(1)
  .max(50)
  .describe(
    'Ordered composition totaling 100% by volume. Retain notes by component ID when omitted. Null clears a note.'
  )
export const mixCreate = request.extend({
  fields: family,
  components: ingredients,
  notes: prose,
  changeSummary: prose,
})
export const mixEdit = target.extend({ fields: family.partial() })
export const mixLifecycle = target
const revision = z.string().regex(/^[0-9a-f]{64}$/)
const selected = request.extend({
  versionId: id,
  expectedRevision: revision.describe('Use the revision from recipes.mix.read for the selected version.'),
})
export const mixRevise = selected.extend({ changeSummary: prose })
export const mixDraft = selected.extend({
  components: ingredients.optional(),
  notes: prose,
  changeSummary: prose,
})
export const mixActivate = selected
export const mixList = paging.extend({ familyId: id.optional() })
export const mixRead = scope.extend({ versionId: id })
const item = z.strictObject({
  id,
  versionNumber: z.number().int(),
  status: z.string(),
  totalPercent: z.number(),
  changeSummary: text,
  createdAt: z.string(),
  supersededAt: text,
  family: z.strictObject({
    id,
    name: z.string(),
    description: text,
    intendedUse: text,
    updatedAt: z.string(),
    archivedAt: text,
    activeVersionId: text,
  }),
})
export const mixPage = z.strictObject({ hasMore: z.boolean(), items: z.array(item) })
export const mixDetail = item.extend({
  revision,
  notes: text,
  components: z.array(
    z.strictObject({
      substrateComponentId: id,
      name: z.string(),
      active: z.boolean(),
      percentByVolume: z.number(),
      notes: text,
    })
  ),
})
