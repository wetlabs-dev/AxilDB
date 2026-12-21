import { z } from 'zod'
import { writeIdentity } from './workflow-contracts'

const id = z.string().min(1).max(100)
const date = z.string().datetime()
const base = z.object({ collectionId: id, plantInstanceId: id }).strict()
const pagination = {
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
}
export const history = base.extend(pagination)
export const accession = base
export const accessionOutput = z
  .object({
    id,
    plantId: z.string(),
    instanceType: z.string(),
    status: z.string(),
    plantDefinitionId: id,
    acquisitionDate: date.nullable(),
    propagationDate: date.nullable(),
    propagationEstablishedAt: date.nullable(),
    sownAt: date.nullable(),
    germinatedAt: date.nullable(),
    cormStartedAt: date.nullable(),
    deflaskedAt: date.nullable(),
    establishedAt: date.nullable(),
    archiveDate: date.nullable(),

    updatedAt: date,
  })
  .strict()
export const lineage = base.extend({
  direction: z.enum(['ancestors', 'descendants', 'both']).default('both'),
  depth: z.coerce.number().int().min(1).max(6).default(2),
})
const edge = z
  .object({
    parentId: id,
    childId: id,
    eventId: id,
    role: z.string(),
    method: z.string(),
    date,
  })
  .strict()
export const graph = z
  .object({
    rootId: id,
    nodes: z.array(
      z
        .object({
          id,
          plantId: z.string(),
          status: z.string(),
          distance: z.number(),
        })
        .strict()
    ),
    edges: z.array(edge),
    truncated: z.boolean(),
  })
  .strict()
function page<T extends z.core.$ZodType>(schema: T) {
  return z
    .object({
      items: z.array(schema),
      offset: z.number(),
      limit: z.number(),
      hasMore: z.boolean(),
    })
    .strict()
}
export const propagation = z
  .object({
    id,
    method: z.string(),
    date,
    successStatus: z.string(),
    updatedAt: date,
    parents: z.array(
      z
        .object({ id, parentPlantInstanceId: id, parentRole: z.string() })
        .strict()
    ),
    children: z.array(z.object({ childPlantInstanceId: id }).strict()),
  })
  .strict()
export const events = page(propagation)
export const bloom = z
  .object({
    id,
    plantInstanceId: id,
    bloomStartDate: date,
    peakBloomDate: date.nullable(),
    bloomEndDate: date.nullable(),
    flowerCount: z.number().nullable(),
    firstBloom: z.boolean(),
    updatedAt: date,
  })
  .strict()
export const blooms = page(bloom)
export const sports = z
  .object({
    sportStatus: z.string(),
    isSportCandidate: z.boolean(),
    observations: page(
      z
        .object({
          id,
          propagationEventId: id,
          propagatedTrue: z.boolean(),
          generationNumber: z.number(),
          createdAt: date,
        })
        .strict()
    ),
  })
  .strict()
const physical = {
  ...writeIdentity,
  reportedByUser: z.literal(true),
  occurredAt: date,
}
export const start = base.extend({
  notes: z.string().trim().min(1).max(2000).optional(),
  ...physical,
  firstBloom: z.boolean().default(false),
  flowerCount: z.number().int().min(0).max(100000).optional(),
})
export const update = base.extend({
  notes: z.string().trim().min(1).max(2000).optional(),
  ...physical,
  bloomId: id,
  expectedUpdatedAt: date,
  stage: z.enum(['PEAK', 'CLOSE']),
  flowerCount: z.number().int().min(0).max(100000).optional(),
})
export const propagate = base.extend({
  ...physical,
  method: z.enum([
    'LEAF',
    'CUTTING',
    'RHIZOME_SPLIT',
    'DIVISION',
    'SEED',
    'CORM',
    'TISSUE_CULTURE',
    'RUNNER',
  ]),
  childCount: z.number().int().min(1).max(50),
  childDefinitionId: id,
  pollenParentId: id.optional(),
  unknownPollen: z.literal(true).optional(),
  selfPollination: z.boolean().optional(),
  locationId: id.optional(),
})
export const propagationResult = z
  .object({
    status: z.literal('completed'),
    eventId: id,
    children: z.array(z.object({ id, plantId: z.string() }).strict()),
    previewId: id,
  })
  .strict()
export const outcome = base.extend({
  ...writeIdentity,
  reportedByUser: z.literal(true),
  eventId: id,
  expectedUpdatedAt: date,
  outcome: z.enum(['SUCCESS', 'PARTIAL', 'FAILED']),
})
export const outcomeResult = z
  .object({ id, successStatus: z.string(), updatedAt: date })
  .strict()
export const repair = z
  .object({
    collectionId: id,
    eventId: id,
    linkId: id,
    originalParentId: id,
    replacementParentId: id,
    reason: z.string().trim().min(3).max(500),
    ...writeIdentity,
  })
  .strict()
export const milestone = base.extend({
  notes: z.string().trim().min(1).max(2000).optional(),
  ...physical,
  expectedUpdatedAt: date,
  stage: z.enum(['GERMINATED', 'ESTABLISHED']),
  newType: z.enum(['MOTHER', 'PROPAGATION']).optional(),
})
export const milestoneResult = z
  .object({
    id,
    instanceType: z.string(),
    germinatedAt: date.nullable(),
    establishedAt: date.nullable(),
    updatedAt: date,
  })
  .strict()
export const stability = base.extend({
  notes: z.string().trim().min(1).max(2000).optional(),
  ...writeIdentity,
  reportedByUser: z.literal(true),
  propagationEventId: id,
  generationNumber: z.number().int().min(1).max(1000),
  propagatedTrue: z.boolean(),
})
export const stabilityResult = z
  .object({
    id,
    plantInstanceId: id,
    propagationEventId: id,
    generationNumber: z.number(),
    propagatedTrue: z.boolean(),
    createdAt: date,
  })
  .strict()
export const registration = z
  .object({ collectionId: id, definitionId: id })
  .strict()
export const registrationResult = z
  .object({
    id,
    cultivarName: z.string().nullable(),
    cultivarRegistrationNumber: z.string().nullable(),
    registrationRequired: z.boolean().nullable(),
    registrationStatus: z.string().nullable(),
    registrationDate: date.nullable(),
    registrationApplicationDate: date.nullable(),
    taxonomicAuthority: z
      .object({
        id,
        name: z.string(),
        abbreviation: z.string().nullable(),
        authorityType: z.string(),
      })
      .strict()
      .nullable(),
  })
  .strict()
export const promote = base.extend({
  ...writeIdentity,
  cultivarName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\u0000-\u001f<>]+$/),
})
export const retire = base.extend({
  ...physical,
  reason: z.enum(['DIED', 'LOST', 'RETIRED']),
  expectedUpdatedAt: date,
})
export const provenance = base
export const provenanceResult = z
  .object({
    id,
    source: z.string().nullable(),
    stockNumber: z.string().nullable(),
    acquisitionLabel: z.string().nullable(),
    acquisitionDate: date.nullable(),
    acquisitions: z.array(
      z.object({ id, acquiredAt: date, plantDefinitionId: id }).strict()
    ),
  })
  .strict()
export const suspect = base.extend({
  ...writeIdentity,
  reportedByUser: z.literal(true),
  observation: z.string().trim().min(1).max(1500),
})
export const suspectResult = z
  .object({ id, sportStatus: z.literal('SUSPECTED') })
  .strict()
export const bloomQuery = history.extend({
  bloomId: id.optional(),
  state: z.enum(['OPEN', 'CLOSED']).optional(),
  from: date.optional(),
  through: date.optional(),
})
