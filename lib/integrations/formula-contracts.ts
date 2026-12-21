import { z } from 'zod'
import { fertilizerApplicationMethods } from '../fertilizers'
import { recipeLifecycleStates } from '../recipe-availability'
import { ingredient, water, writeIdentity } from './workflow-contracts'
import { lookup } from './record-contracts'

const name = z.string().trim().min(1).max(160)
const text = z.string().trim().min(1).max(4000).nullable()
const changes = z.strictObject({
  name: name.optional(),
  description: text.optional(),
  declaredNpk: text.optional(),
  calculatedNpk: text.optional(),
  applicationMethod: z.enum(fertilizerApplicationMethods.map(([key]) => key)).optional(),
  dilutionInstructions: text.optional(),
  dose: z
    .strictObject({ amount: name, unit: name })
    .nullable()
    .optional()
    .describe('The exact dose and unit written on the recipe. Null clears both.'),
  referenceWater: water.nullable().optional(),
  strengthLabel: text.optional(),
  frequencyDays: z.number().int().min(1).max(365).nullable().optional(),
  frequencyNotes: text.optional(),
  seasonalNotes: text.optional(),
  safetyNotes: text.optional(),
  notes: text.optional(),
  ingredients: z
    .array(ingredient.pick({ productId: true, amount: true, unit: true }).extend({ notes: text.optional() }))
    .max(20)
    .optional()
    .describe(
      'Replace in this order. Retained products keep omitted notes. Only drafts may use an empty list.'
    ),
})
const edit = z.strictObject({
  collectionId: lookup.shape.collectionId,
  reason: z.string().trim().min(1).max(500),
  ...writeIdentity,
})
export const formulaRead = lookup
export const formulaCreate = edit.extend({ fields: changes.extend({ name }) })
export const formulaDeactivate = edit.extend({ id: lookup.shape.id, expectedUpdatedAt: z.iso.datetime() })
export const formulaPatch = formulaDeactivate.extend({
  fields: changes.extend({
    ingredientNotes: z
      .array(z.strictObject({ productId: lookup.shape.id, notes: text }))
      .min(1)
      .max(20)
      .optional()
      .describe('Edit existing notes by product ID without replacing ingredients. Null clears a note.'),
  }),
})

// Keep text quantities verbatim, even for legacy records with incomplete or ambiguous units.
const stored = z.string().nullable()
export const formulaResult = lookup.extend({
  updatedAt: z.iso.datetime(),
  name: z.string(),
  active: z.boolean(),
  draft: z.boolean(),
  lifecycleStatus: z.enum(recipeLifecycleStates),
  archivedAt: stored,
  labelVerified: z.literal(false),
  description: stored,
  declaredNpk: stored,
  calculatedNpk: stored,
  applicationMethod: z.string(),
  dilutionInstructions: stored,
  doseAmount: stored,
  doseUnit: stored,
  waterVolume: stored,
  waterVolumeUnit: stored,
  strengthLabel: stored,
  frequencyDays: z.number().int().nullable(),
  frequencyNotes: stored,
  seasonalNotes: stored,
  safetyNotes: stored,
  notes: stored,
  ingredients: z.array(
    z.strictObject({
      productId: z.string(),
      name: z.string(),
      active: z.boolean(),
      amount: stored,
      unit: stored,
      notes: stored,
    })
  ),
})
