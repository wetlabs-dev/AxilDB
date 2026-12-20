import { group } from './review-reports-contracts'
import { z } from 'zod'
import { writeIdentity } from './workflow-contracts'
const id = z.string().min(1).max(100)
export const scope = z.object({ collectionId: id }).strict()
export const simulation = scope.extend({ profileId: id.optional() })
export const scenario = scope.extend({
  capacity: z.coerce.number().int().min(1).max(500).default(10),
})
export const metric = z
  .object({
    key: z.string().optional(),
    group: group.optional(),
    measure: z.string(),
    count: z.number(),
    sample: z.number(),
    interpretation: z.string(),
  })
  .strict()
export const report = z
  .object({
    metrics: z.array(metric),
    truncated: z.boolean().optional(),
    limitations: z.array(z.string()),
    fingerprint: z.string(),
  })
  .strict()
export const jobs = z
  .object({
    jobs: z.array(
      z
        .object({
          id,
          status: z.string(),
          definitionId: id.nullable(),
          reasonCode: z.string().nullable(),
          proposals: z.array(
            z
              .object({
                id,
                activity: z.string(),
                interval: z.number().nullable(),
                unit: z.string().nullable(),
                status: z.string(),
                applicability: z.string(),
                confidence: z.string(),
                rationale: z.string(),
                sources: z.array(z.string()),
              })
              .strict()
          ),
          kind: z.string(),
          attempts: z.number(),
          maxAttempts: z.number(),
          retryAt: z.string().nullable(),
          reason: z.string().nullable(),
          updatedAt: z.string(),
        })
        .strict()
    ),
    pendingSuggestions: z.number(),
  })
  .strict()
const text = z.string().trim().min(3).max(500)
export const proposal = z
  .object({
    cadence: z
      .object({
        activity: z.enum(['GENERAL_INSPECTION', 'PEST_INSPECTION']),
        interval: z.number().int().min(1).max(3650),
        unit: z.enum(['DAY', 'WEEK', 'MONTH', 'YEAR']),
      })
      .strict()
      .optional(),
    topic: z.enum(['CARE', 'HEALTH', 'ENVIRONMENT', 'BOTANY', 'RESEARCH']),
    definitionId: id,
    title: z.string().trim().min(3).max(100),
    reason: text,
    evidence: text,
    confidence: z.number().min(0).max(1),
    source: z
      .string()
      .max(400)
      .url()
      .regex(/^https:\/\/[^@/?#\s]+(?:[/?#]|$)/)
      .optional(),
  })
  .strict()
export const submit = scope.extend({ ...proposal.shape, ...writeIdentity })
export const research = scope.extend({
  definitionId: id,
  question: z.enum(['IDENTITY', 'HUSBANDRY', 'PROPAGATION', 'HABITAT']),
  evidence: text,
  ...writeIdentity,
})
export const result = z
  .object({
    id,
    status: z.string(),
    duplicate: z.boolean(),
    possibleConflict: z.boolean(),
  })
  .strict()
export const browse = scope.extend({
  offset: z.coerce.number().int().min(0).max(10000).default(0),
})
export const attribution = z
  .object({
    authorizationId: id,
    evidence: text,
    source: z.string().nullable(),
  })
  .strict()
export const inbox = z
  .object({
    items: z.array(
      proposal.extend({
        id,
        status: z.string(),
        updatedAt: z.string(),
        origin: z.string(),
        corroboration: z.array(text),
        implementation: z.string().nullable(),
        outcome: z.string().nullable(),
      })
    ),
    hasMore: z.boolean(),
  })
  .strict()
export const configure = scope.extend({
  enabled: z.boolean(),
  threshold: z.number().int().min(1).max(10000),
  ...writeIdentity,
})
export const run = scope.extend({ ...writeIdentity })
export const monitor = z
  .object({
    enabled: z.boolean(),
    threshold: z.number(),
    lastRun: z.string().nullable(),
    changed: z.boolean(),
    alerts: z.array(metric),
  })
  .strict()
