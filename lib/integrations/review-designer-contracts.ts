import { z } from 'zod'
import { editorDraftSchema } from '../protocols/definition'
import { referenceKinds } from '../protocols/reference-options'
import { change, id, lookup, page, scope, type Spec } from './care-review-spec'

const version = z.number().int().positive()
const kind = z.enum(['BOTANICAL', 'TREATMENT'])
const header = z.strictObject({
  id,
  version,
  kind,
  name: z.string(),
  published: version.nullable(),
  archived: z.boolean(),
  updatedAt: z.iso.datetime(),
})
export const list = scope.extend({ ...page, archived: z.boolean().default(false), kind: kind.optional() })
export const detail = lookup
export const references = scope.extend({
  kind: z.enum(referenceKinds),
  search: z.string().trim().max(160).optional(),
  page: z.number().int().min(0).max(500).default(0),
})
export const projection = lookup.extend({
  version,
  start: z.iso.datetime(),
  accession: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .optional()
    .describe('Active accession code for care and safety checks'),
  draft: editorDraftSchema.optional().describe('Optional unsaved replacement to test at this draft version'),
  values: z
    .array(z.strictObject({ key: id, value: z.union([z.boolean(), z.number(), z.string().max(2000)]) }))
    .max(50)
    .default([]),
})
const schedule = z.strictObject({
  projected: z.literal(true),
  subject: z.string(),
  resolved: z.array(z.string()),
  warnings: z.array(z.string()),
  values: projection.shape.values,
  earliestCompletion: z.string(),
  timeZone: z.string(),
  stages: z.array(
    z.strictObject({
      key: id,
      title: z.string(),
      entry: z.string(),
      earliestExit: z.string(),
      care: z.array(
        z.strictObject({
          dimension: id,
          start: id,
          days: z.number().optional(),
          text: z.string().optional(),
          reference: id.optional(),
        })
      ),
      milestones: z.array(z.strictObject({ key: id, title: z.string(), dates: z.array(z.string()) })),
      branches: z.array(z.strictObject({ label: z.string(), to: id })).optional(),
      next: id.optional(),
    })
  ),
})
export const create = change.extend({ draft: editorDraftSchema })
export const save = create.extend({ id, version })
export const recipe = change.extend({ recipeId: id })
const designer = { role: 'MANAGER', group: 'protocol-definitions' } as const
const catalog = ['locations.read', 'care.profiles.read', 'substrates.list', 'recipes.read', 'products.read']
const library = [...catalog, 'plants.definitions.read', 'plants.instances.read', 'protocols.templates.read']
const draftReads = [...library, 'workflows.drafts.list', 'workflows.references.read']
const editor = [
  ...draftReads,
  'workflows.drafts.read',
  'protocols.progress.read',
  'treatments.history.read',
  'protocols.edit.preview',
  'protocols.edit.commit',
]
export const specs: Spec[] = [
  {
    ...designer,
    id: 'workflows.drafts.list',
    label: 'List editable Workflow versions or archived protocols separately from published revisions',
    input: list,
    output: z.strictObject({ hasMore: z.boolean(), items: z.array(header) }),
    dependencies: library,
  },
  {
    ...designer,
    id: 'workflows.references.read',
    label:
      'Find available Workflow locations, inspection profiles, treatment recipes or active substrate versions',
    input: references,
    output: z.strictObject({ more: z.boolean(), items: z.array(z.strictObject({ id, name: z.string() })) }),
    dependencies: catalog,
  },
  {
    ...designer,
    id: 'workflows.drafts.read',
    label: 'Read one Workflow draft or archive with editable version and publication readiness',
    input: detail,
    output: header.extend({ draft: editorDraftSchema, publishable: z.boolean() }),
    dependencies: draftReads,
  },
  {
    ...designer,
    id: 'workflows.simulate',
    label:
      'Project earliest dates and possible branches for a saved Workflow draft with immediate responses, without enrollment',
    input: projection,
    output: schedule,
    dependencies: [
      ...draftReads,
      'workflows.drafts.read',
      'protocols.progress.read',
      'treatments.history.read',
      'botany.blooms.read',
      'care.issues.read',
      'care.plans.read',
      'care.history.read',
      'substrates.history.read',
      'care.schedule.read',
      'care.inspections.read',
      'health.quarantines.read',
      'health.conditions.read',
      'collection.tags.read',
      'plants.taxonomy.read',
      'treatments.safety.read',
    ],
  },
  {
    ...designer,
    id: 'workflows.drafts.create',
    label: 'create an unpublished Workflow draft with typed stages and parameters',
    input: create,
    dependencies: editor,
  },
  {
    ...designer,
    id: 'workflows.drafts.save',
    label: 'replace a complete editable Workflow draft at its current version without publishing',
    input: save,
    dependencies: editor,
  },
  {
    ...designer,
    id: 'workflows.drafts.recipe',
    label: 'create an unpublished treatment Workflow draft from a current treatment recipe',
    input: recipe,
    dependencies: editor,
  },
]
