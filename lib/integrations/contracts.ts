import { z } from 'zod'

export const scopeTypes = ['site', 'collection', 'location', 'resource', 'self', 'global'] as const
export const resourceScopeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('site') }).strict(),
  z.object({ type: z.literal('self') }).strict(),
  z.object({ type: z.literal('global') }).strict(),
  z.object({ type: z.literal('collection'), ids: z.array(z.string().min(1).max(100)).min(1).max(100) }).strict(),
  z.object({ type: z.literal('location'), ids: z.array(z.string().min(1).max(100)).min(1).max(100), includeDescendants: z.boolean().default(false) }).strict(),
  z.object({ type: z.literal('resource'), ids: z.array(z.string().min(1).max(100)).min(1).max(100) }).strict(),
])
export type ResourceScope = z.infer<typeof resourceScopeSchema>
export const grantsSchema = z.record(z.string().min(1).max(100), z.array(resourceScopeSchema).min(1).max(100))
export type Grants = z.infer<typeof grantsSchema>
export const querySchema = z.object({
  q: z.string().trim().max(200).optional(),
  collectionId: z.string().min(1).max(100).optional(),
  locationId: z.string().min(1).max(100).optional(),
  plantDefinitionId: z.string().min(1).max(100).optional(),
  status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  sort: z.enum(['id', 'name']).default('id'),
}).strict()
export type Query = z.infer<typeof querySchema>
export const idSchema = z.object({ id: z.string().min(1).max(100) }).strict()
export const emptySchema = z.object({}).strict()

export class IntegrationError extends Error {
  constructor(public status: number, public code: string) { super(code) }
}
export const fail = (status: number, code: string): never => { throw new IntegrationError(status, code) }

export const collectionOutput = z.object({ id: z.string(), name: z.string(), slug: z.string(), visibility: z.string(), description: z.string().nullable() }).strict()
export const locationOutput = z.object({ id: z.string(), name: z.string(), code: z.string(), collectionId: z.string().nullable(), parentLocationId: z.string().nullable() }).strict()
export const definitionOutput = z.object({ id: z.string(), genus: z.string(), species: z.string().nullable(), hybridNotation: z.string().nullable(), cultivarName: z.string().nullable(), authority: z.string().nullable(), description: z.string().nullable() }).strict()
export const instanceOutput = z.object({ id: z.string(), plantId: z.string(), instanceType: z.string(), status: z.string(), collectionId: z.string().nullable(), plantDefinitionId: z.string().nullable(), currentLocationId: z.string().nullable(), acquisitionDate: z.string().nullable(), url: z.string().nullable() }).strict()
export const paged = <T extends z.core.$ZodType>(item: T) => z.object({ items: z.array(item), offset: z.number().int(), limit: z.number().int(), hasMore: z.boolean() }).strict()
