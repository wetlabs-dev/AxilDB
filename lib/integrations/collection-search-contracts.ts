import { z } from 'zod'
import { plantInstanceTypes } from '../plant-instance-types'
import { scope, type Spec } from './care-review-spec'

export const searchOperation = 'collection.search'
export const accessionPermission = 'plants.instances.search'
export const kind = z.enum([
  'ACCESSION',
  'DEFINITION',
  'TREATMENT',
  'TREATMENT_PRODUCT',
  'FERTILIZER_RECIPE',
  'FERTILIZER_PRODUCT',
  'SUBSTRATE_RECIPE',
  'SUBSTRATE_COMPONENT',
])
export type Kind = z.infer<typeof kind>
const sources: Record<Kind, string[]> = {
  ACCESSION: [accessionPermission],
  DEFINITION: ['plants.definitions.search', 'plants.taxonomy.read'],
  TREATMENT: ['recipes.search'],
  TREATMENT_PRODUCT: ['products.search'],
  FERTILIZER_RECIPE: ['recipes.search'],
  FERTILIZER_PRODUCT: ['products.search'],
  SUBSTRATE_RECIPE: ['recipes.mix.list'],
  SUBSTRATE_COMPONENT: ['recipes.mix.components'],
}

// Keep the planner and reader aligned with each source operation’s own dependencies.
export function searchRequirements(
  kinds: Kind[],
  registry: readonly { id: string; dependencies?: string[] }[]
) {
  const required = new Set<string>()
  for (const id of kinds.flatMap((k) => sources[k])) {
    required.add(id)
    for (const dep of registry.find((op) => op.id === id)?.dependencies ?? []) required.add(dep)
  }
  return required
}

export const searchKinds = z
  .array(kind)
  .min(1)
  .max(kind.options.length)
  .refine((kinds) => new Set(kinds).size === kinds.length, 'Choose each kind once.')
  .describe('Choose distinct kinds in the desired result order. Each kind requires its source permissions.')
const cursor = z.string().min(1).max(1024)
const limit = z.number().int().min(1).max(50)
export const query = scope.extend({
  kinds: searchKinds,
  q: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^\u0000]+$/)
    .describe(
      'Literal substring. Select DEFINITION with ACCESSION to include matching local names and aliases.'
    ),
  status: z.enum(['ACTIVE', 'ARCHIVED', 'HISTORICAL_CONSTITUENT']).optional().describe('Accessions only.'),
  instanceType: z.enum(plantInstanceTypes).optional().describe('Accessions only.'),
  limit: limit.default(25),
  cursor: cursor
    .optional()
    .describe('Omit on the first page. Repeat nextCursor with the same selection and limit.'),
})
const hit = z.strictObject({
  kind,
  id: z.string(),
  label: z.string().describe('Display text only. Use kind and id for lookups.'),
  status: z.string().nullable().describe('Accession status, otherwise null.'),
})
export type Hit = z.infer<typeof hit>
const results = z.strictObject({
  items: z.array(hit).max(50),
  limit,
  hasMore: z.boolean(),
  nextCursor: cursor.nullable(),
})
export const specs: Spec[] = [
  {
    id: searchOperation,
    label: 'Search selected collection records by name or accession code',
    input: query,
    output: results,
    role: 'GARDENER',
    group: 'collection-discovery',
    dependencies: ['collections.read'],
  },
]
