import { z } from 'zod'
const id = z.string().min(1).max(100)
export const statuses = [
  'Open',
  'Monitoring',
  'Resolved',
  'Dismissed',
  'Recurring',
] as const
export const severities = [
  'Unspecified',
  'Minor',
  'Moderate',
  'Severe',
  'Critical',
] as const
export const trends = [
  'Unknown',
  'Stable',
  'Improving',
  'Worsening',
  'Persistent',
] as const
export const certainties = [
  'Observed symptom',
  'Suspected',
  'Probable',
  'Confirmed',
  'Ruled out',
] as const
export const observation = z.object({
  severity: z.enum(severities),
  trend: z.enum(trends),
  certainty: z.enum(certainties),
  structures: z.string().max(300).optional(),
  extent: z.string().max(300).optional(),
  evidence: z.string().max(1000).optional(),
  notes: z.string().max(4000).optional(),
})
export const issueInput = observation
  .extend({
    collectionId: id,
    plantInstanceId: id,
    title: z.string().trim().min(1).max(120),
    issueId: id.optional(),
    version: z.number().int().positive().optional(),
    status: z.enum(statuses),
  })
  .strict()
export const issueQuery = z
  .object({
    collectionId: id,
    plantInstanceId: id.optional(),
    offset: z.coerce.number().int().min(0).max(100000).default(0),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict()
export const issueResult = z.object({ id, version: z.number().int() }).strict()
export const issuesOutput = z
  .object({
    items: z.array(
      issueResult.extend({
        plantInstanceId: id,
        title: z.string(),
        category: z.string(),
        status: z.enum(statuses),
        observations: z.array(
          observation
            .extend({ id, observedAt: z.string(), status: z.enum(statuses) })
            .strict()
        ),
      })
    ),
    hasMore: z.boolean(),
  })
  .strict()
export const inspectionQuery = z
  .object({ collectionId: id, plantInstanceId: id })
  .strict()
export const monitoringInput = inspectionQuery.extend({
  activity: z.enum(['GENERAL_INSPECTION', 'PEST_INSPECTION', 'BOTH']),
  interval: z.number().int().min(1).max(3650),
  unit: z.enum(['DAY', 'WEEK', 'MONTH', 'YEAR']),
  reason: z.string().trim().min(1).max(500),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime().optional(),
  reviewAt: z.string().datetime().optional(),
  issueId: id.optional(),
})
export const monitoringResult = z.object({ id }).strict()
export const inspectionOutput = z
  .object({
    schedules: z.array(
      z
        .object({
          activity: z.string(),
          source: z.string(),
          interval: z.number().nullable(),
          unit: z.string().nullable(),
        })
        .strict()
    ),
    monitoring: z.array(
      z
        .object({
          id,
          activity: z.string(),
          interval: z.number(),
          unit: z.string(),
          startsAt: z.string(),
          endsAt: z.string().nullable(),
          reviewAt: z.string().nullable(),
        })
        .strict()
    ),
  })
  .strict()

export const profileQuery = issueQuery.omit({plantInstanceId:true})
export const profileOutput = z.object({
  items:z.array(z.object({
    id,name:z.string(),description:z.string().nullable(),starter:z.string().nullable(),health:z.number(),healthUnit:z.string(),pest:z.number(),pestUnit:z.string(),
    version:z.number(),archived:z.boolean(),coordinate:z.boolean(),
  }).strict()),hasMore:z.boolean(),
}).strict()
