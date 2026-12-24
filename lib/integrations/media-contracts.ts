import { z } from 'zod'
import { writeIdentity } from './workflow-contracts'
const id = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-zA-Z0-9_-]+$/)
export const scope = z.strictObject({ collectionId: id })
export const target = scope.extend({ plantInstanceId: id })
const paging = {
  offset: z.number().int().min(0).max(10000).default(0),
  limit: z.number().int().min(1).max(40).default(20),
}
export const timeline = target.extend({
  ...paging,
  captionContains: z.string().trim().min(1).max(100).optional(),
  from: z.iso.datetime().optional(),
  until: z.iso.datetime().optional(),
  order: z.enum(['asc', 'desc']).default('asc'),
})
export const image = target.extend({
  photoId: id,
  size: z.enum(['thumbnail', 'review', 'detail']).default('review'),
})
export const binary = z.strictObject({
  mimeType: z.enum(['image/jpeg', 'application/pdf', 'text/csv']),
  sha256: z.string(),
  bytes: z.number(),
  data: z.string(),
})
export const photos = z.strictObject({
  items: z.array(
    z.strictObject({
      id,
      uploadedAt: z.string(),
      caption: z.string().nullable(),
      cover: z.boolean(),
      entityType: z.string(),
      entityId: id,
    })
  ),
  more: z.boolean(),
  uploadPage: z.string(),
})
export const audit = scope.extend({
  ...paging,
  missingOnly: z.boolean().default(false),
})
export const gaps = z.strictObject({
  items: z.array(
    z.strictObject({
      id,
      plantId: z.string(),
      hasPhoto: z.boolean(),
      issuesWithoutEvidence: z.array(id),
      issuesTruncated: z.boolean(),
    })
  ),
  nextOffset: z.number().nullable(),
})
const text = z.string().trim().min(1).max(800)
export const observation = target.extend({
  ...writeIdentity,
  photoIds: z.array(id).min(1).max(4),
  issueId: id.optional(),
  propagationId: id.optional(),
  finding: text,
  uncertainty: text,
  recommendation: text,
})
export const saved = z.strictObject({ id })
export const observations = z.strictObject({
  items: z.array(
    z.strictObject({
      id,
      photoIds: z.array(id),
      issueId: id.optional(),
      propagationId: id.optional(),
      finding: text,
      uncertainty: text,
      recommendation: text,
      createdAt: z.string(),
    })
  ),
})
export const caption = target.extend({
  ...writeIdentity,
  reason: text.optional(),
  photoId: id,
  expectedCaption: z.string().nullable(),
  caption: text.nullable(),
})
export const formats = ['fixed', 'sheet', 'brother-dk-2210'] as const
export const templates = z.strictObject({
  items: z.array(z.strictObject({ format: z.string(), label: z.string() })),
})
export const report = scope.extend({
  historyLimit: z.number().int().min(1).max(100).default(20),
  since: z.iso.datetime().optional(),
  until: z.iso.datetime().optional(),
  depth: z.number().int().min(1).max(6).default(3),
  fields: z
    .array(z.enum(['accession', 'name', 'status', 'type']))
    .min(1)
    .max(4)
    .default(['accession', 'name', 'status']),
  plantInstanceIds: z.array(id).max(20).default([]),
  recordIds: z.array(id).min(1).max(20).optional().describe('Exact definition IDs for plant-definitions or wishlist, acquisition IDs for acquisition-provenance, recipe version IDs for substrate-recipes, or application IDs for treatments. Use plantInstanceIds for plant-substrates.'),
  includeFinancial: z.boolean().optional(),
  includeSourceIds: z.boolean().optional().describe('Also print source references on historical reports.'),
  sort: z.enum(['plant-id', 'added-newest', 'added-oldest']).optional(),
  kind: z.enum([
    'plant-definitions',
    'acquisition-provenance',
    'plant-substrates',
    'substrate-recipes',
    'treatments',
    'wishlist',
    'labels',
    'inventory',
    'dossier',
    'propagation',
    'lineage',
    'sitter',
    'exhibit',
    'health',
    'care',
  ]),
  format: z.enum(formats).default('fixed'),
  orientation: z.enum(['portrait', 'landscape']).optional(),
  from: z.iso.date().optional(),
  through: z.iso.date().optional(),
  locationIds: z.array(id).max(20).optional(),
  excludeTasks: z.array(z.string().min(1).max(80)).max(30).default([]),
  includePhotos: z.boolean().default(false),
})
export const generate = report.extend({ previewHash: z.string().length(64) })
export const manifestEntry = z.strictObject({
  pathHash: z.string().length(64).optional(),
  kind: z.string(),
  plantInstanceId: id.optional(),
  sourceId: id.optional(),
  at: z.string().optional(),
  correctedAt: z.string().nullable().optional(),
  fromId: id.optional(),
  toId: id.optional(),
  linkedKind: z.string().optional(),
  linkedId: id.optional(),
  truncated: z.boolean().optional(),
})
export const preview = z.strictObject({
  manifest: z.array(manifestEntry).optional(),
  columns: z.array(z.string()).optional(),
  previewHash: z.string(),
  lines: z.array(z.string()),
  photoIds: z.array(id),
  mimeType: z.string(),
})
export const share = scope.extend({
  ...writeIdentity,
  plantInstanceIds: z.array(id).min(1).max(20),
  hours: z.number().int().min(1).max(24),
})
export const decision = scope.extend({ ...writeIdentity, previewId: id })
export const reviewed = z.strictObject({
  previewId: id,
  approvalUrl: z.string(),
  expiresAt: z.string(),
})

export const compare = target.extend({ photoIds: z.array(id).min(2).max(4) })
export const eventRef = z.strictObject({
  kind: z.enum(['issue', 'care', 'treatment', 'bloom', 'propagation']),
  id,
})
export const details = z.strictObject({
  capturedAt: z.iso.datetime().nullable().optional(),
  category: text.nullable().optional(),
  alt: text.nullable().optional(),
  attribution: text.nullable().optional(),
  description: text.nullable().optional(),
  archived: z.boolean().optional(),
  event: eventRef.nullable().optional(),
})
export const metadata = target.extend({
  ...writeIdentity,
  reason: text.optional(),
  edits: z
    .array(
      z.strictObject({
        photoId: id,
        caption: text.nullable().optional(),
        source: z.string().trim().min(1).max(500).nullable().optional(),
        cover: z.literal(true).optional(),
        plantInstanceId: id.optional(),
        details: details.optional(),
      })
    )
    .min(1)
    .max(12),
})

export const uploadBloomTarget = target.extend({ bloomEventId: id })
export const uploadDefinitionTarget = scope.extend({ plantDefinitionId: id })
export const uploadRequest = target.extend({ ...writeIdentity })
export const uploadBloom = uploadBloomTarget.extend({ ...writeIdentity })
export const uploadDefinition = uploadDefinitionTarget.extend({ ...writeIdentity })
export const uploadQuery = scope.extend({ requestId: id })
export const uploadCancel = uploadQuery.extend({ ...writeIdentity })
export const uploadLink = z.strictObject({ requestId: id, uploadUrl: z.string(), expiresAt: z.iso.datetime() })
export const uploadState = z.strictObject({
  status: z.enum(['waiting', 'expired', 'withdrawn', 'processing', 'unavailable', 'approved']),
  photoId: id.nullable(),
})
export const queue = generate.extend({ ...writeIdentity, predecessorId: id.optional() })
export const job = scope.extend({ artifactId: id })
export const cancel = job.extend({ ...writeIdentity })
export const jobStatus = z.strictObject({
  options: report,
  predecessorId: id.nullable(),
  failure: z.string().nullable(),
  mimeType: z.string().nullable(),
  manifest: z.array(manifestEntry),
  columns: z.array(z.string()),
  id,
  kind: z.string(),
  status: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
  sha256: z.string().nullable(),
  bytes: z.number().nullable(),
  previewHash: z.string(),
  plantInstanceIds: z.array(id),
})
export const libraryQuery = scope.extend({ cursor: id.optional(), limit: z.number().int().min(1).max(20).default(20) })
export const library = z.strictObject({ items: z.array(jobStatus), nextCursor: id.nullable() })
export const discovery = scope.extend({
  ...paging,
  captionContains: z.string().max(100).optional(),
  plantInstanceId: id.optional(),
  from: z.iso.datetime().optional(),
  until: z.iso.datetime().optional(),
})
export const catalog = z.strictObject({
  items: z.array(
    z.strictObject({
      id,
      plantInstanceId: id,
      caption: z.string().nullable(),
      uploadedAt: z.string(),
      captureSource: z.string(),
      capturedAt: z.string().nullable(),
    })
  ),
  more: z.boolean(),
})

export const eventQuery = target.extend({ event: eventRef, ...paging })
export const info = target.extend({ photoId: id })
export const detailOutput = z.strictObject({
  details,
  captureSource: z.string(),
  uploadedAt: z.string(),
  analysis: z
    .strictObject({
      model: z.string(),
      confidence: z.number(),
      primarySubject: z.string().nullable(),
      usableForIdentification: z.boolean(),
    })
    .nullable(),
})
