import { z } from 'zod'
import { substrateSuitabilities } from '../substrates'
import { scope, change, id, text, target } from './care-review-spec'

export const preferences = scope.extend({ plantDefinitionId: id })
const rank = z.number().int().min(1).max(10000)
const suitability = z.enum(substrateSuitabilities)
const notes = text.nullable().optional()
const fields = z.strictObject({ rank, suitability, notes })
const request = change.extend({ plantDefinitionId: id })
export const addPreference = request.extend({ versionId: id, ...fields.shape })
export const editPreference = request.extend({ ...target.shape, fields: fields.partial() })
export const removePreference = request.extend(target.shape)
export const acceptSuggestions = request.extend({
  suggestions: z
    .array(
      addPreference
        .pick({ versionId: true, rank: true, suitability: true, notes: true })
        .extend({ confidence: z.number().min(0).max(1).nullable() })
    )
    .min(1)
    .max(4)
    .describe(
      'Accept only these external suggestions after review. Adds new preferences and keeps existing preferences and assignments.'
    ),
})
export const preferencesResult = z.object({
  plantDefinitionId: id,
  workflowVersionId: id.nullable(),
  topRankTied: z.boolean(),
  items: z.array(
    z.object({
      id,
      updatedAt: z.iso.datetime(),
      rank: z.number().int(),
      suitability: z.string(),
      notes: z.string().nullable(),
      source: z.string(),
      confidence: z.number().nullable(),
      versionId: id,
      versionNumber: z.number().int(),
      familyId: id,
      name: z.string(),
      status: z.string(),
      current: z.boolean(),
    })
  ),
})
