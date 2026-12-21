import { z } from 'zod'
import { id, scope, change, type Spec } from './care-review-spec'
import { binary, details, eventRef, target } from './media-contracts'

const kind = z.enum(['PLANT_INSTANCE', 'BLOOM_EVENT', 'PLANT_DEFINITION'])
const owner = { entityType: kind, entityId: id }
const exact = { ...owner, photoId: id }
const limit = z.number().int().min(1).max(30).default(15)
export const find = scope.extend({
  entityType: kind.optional(),
  entityId: id.optional(),
  plantInstanceId: id.optional(),
  ownUploadsOnly: z.boolean().default(false),
  archive: z.enum(['active', 'archived', 'both']).default('active'),
  order: z.enum(['newest', 'oldest', 'accession']).default('newest'),
  cursor: z.string().max(180).optional(),
  limit,
})
export const image = scope.extend({
  ...exact,
  size: z.enum(['thumbnail', 'review', 'detail']).default('review'),
})
const pct = z.number().min(0).max(100)
const frame = z.strictObject({
  cropX: pct.nullable(),
  cropY: pct.nullable(),
  cropWidth: pct.nullable(),
  cropHeight: pct.nullable(),
  focalX: pct.nullable(),
  focalY: pct.nullable(),
})
const stamp = {
  caption: z.string().nullable(),
  source: z.string().nullable(),
  framing: frame,
  isCover: z.boolean(),
  isType: z.boolean(),
}
const gallery = z.strictObject({
  items: z.array(
    z.strictObject({
      ...exact,
      ...stamp,
      plantInstanceId: id.nullable(),
      plantId: z.string().nullable(),
      plantDefinitionId: id,
      uploadedAt: z.iso.datetime(),
      archived: z.boolean(),
      ownUpload: z.boolean(),
      version: z.string(),
    })
  ),
  nextCursor: z.string().nullable(),
})
export const history = scope.extend({ ...exact, beforeId: id.optional(), limit })
const values = z.strictObject({ ...stamp, details }).partial()
export const revision = z.strictObject({
  before: values,
  after: values,
  reason: z.string(),
  entityType: kind,
  entityId: id,
})
const log = z.strictObject({
  items: z.array(
    revision.extend({
      revisionId: id,
      recordedAt: z.iso.datetime(),
      byCurrentUser: z.boolean(),
      action: z.enum(['CAPTION', 'METADATA', 'FRAMING', 'TYPE']),
    })
  ),
  nextBeforeId: id.nullable(),
})
const source = z.enum(['EXPLICIT', 'BLOOM_UPLOAD', 'ISSUE_OBSERVATION', 'WORKFLOW', 'SUGGESTION'])
export const evidence = target.extend({
  source,
  offset: z.number().int().min(0).max(50000).default(0),
  limit,
})
const evidencePage = z.strictObject({
  items: z.array(
    z.strictObject({
      source,
      sourceId: id,
      photoId: id.nullable(),
      event: eventRef.nullable(),
      obligationId: id.nullable(),
      validity: z.enum(['CURRENT', 'VOIDED', 'UNAVAILABLE', 'ARCHIVED', 'INVALIDATED', 'UNCONFIRMED']),
    })
  ),
  truncated: z.boolean(),
  nextOffset: z.number().nullable(),
})
const expectedVersion = z.string().length(64)
export const framing = change.extend({ ...exact, expectedVersion, framing: frame })
export const typeChoice = change.extend({ plantInstanceId: id, photoId: id, expectedVersion })
const read = { role: 'GARDENER', group: 'photos-and-timelines' } as const
const edit = { role: 'GARDENER', group: 'captions-and-visual-evidence' } as const
const sources = [
  'plants.instances.read',
  'plants.definitions.read',
  'botany.blooms.read',
  'media.timeline.read',
]
const catalog = [...sources, 'gallery.search']
const links = [
  ...catalog,
  'media.details.read',
  'media.events.read',
  'botany.propagations.read',
  'care.issues.read',
  'care.history.read',
  'treatments.history.read',
  'protocols.progress.read',
  'protocols.templates.read',
  'protocols.history.read',
]
export const specs: Spec[] = [
  {
    ...read,
    id: 'gallery.search',
    label:
      'Browse approved specimen, bloom and definition photos by upload or accession. To filter by entity ID, include its type. Archive refers to documentation.',
    input: find,
    output: gallery,
    dependencies: sources,
  },
  {
    ...read,
    id: 'gallery.image.read',
    label: 'Retrieve a bounded JPEG derivative of a current approved gallery item using its exact owner',
    input: image,
    output: binary,
    dependencies: [...catalog, 'media.image.read'],
  },
  {
    ...read,
    id: 'gallery.history.read',
    label:
      'Review integration revisions of approved photo metadata, including archived documentation. Revision dates reflect record changes.',
    input: history,
    output: log,
    dependencies: links,
  },
  {
    ...read,
    id: 'gallery.evidence.read',
    label:
      'Page one source of accession photo links. Follow nextOffset even for empty pages. Suggestions are unconfirmed. Links can overlap.',
    input: evidence,
    output: evidencePage,
    dependencies: [
      ...links,
      'media.suggestions.read',
      'media.image.read',
      'health.observations.read',
      'care.plans.read',
      'workflows.evidence.read',
      'locations.read',
      'recipes.read',
      'products.read',
    ],
  },
  {
    ...edit,
    id: 'gallery.framing.edit',
    label:
      'set the photo crop and focal point in percentages. Supply all coordinates, using null for an unset crop or focal pair. Includes other contributors’ photos.',
    input: framing,
    dependencies: catalog,
  },
  {
    ...edit,
    id: 'gallery.type.choose',
    label:
      'choose an approved specimen photo as the type photo across sibling accessions, including other contributors’ photos. Definition files and covers stay unchanged.',
    input: typeChoice,
    dependencies: catalog,
  },
]
