import { z } from 'zod'
import { collectionOutput, definitionOutput, emptySchema, idSchema, instanceOutput, locationOutput, paged, querySchema, type ResourceScope } from './contracts'

export const handlerNames = ['info', 'me', 'collections', 'collection', 'locations', 'location', 'instances', 'instance', 'definitions', 'definition'] as const
export type Operation = {
  id: string; permission: string; displayName: string; description: string; category: string
  method: 'GET'; path: string; inputSchema: z.ZodType; outputSchema: z.ZodType
  supportedScopes: ResourceScope['type'][]; accessType: 'read'; riskLevel: 'low'
  defaultGrant: false; lifecycle: 'active'; introduced: string
  mcp: { enabled: boolean; toolName: string; annotations: { readOnlyHint: true; destructiveHint: false; idempotentHint: true; openWorldHint: false } }
  handler: typeof handlerNames[number]
}
const collectionQuery = querySchema.pick({ q: true, collectionId: true, offset: true, limit: true, sort: true })
const locationQuery = collectionQuery.extend({ locationId: querySchema.shape.locationId })
const definitionQuery = collectionQuery
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const
function operation(id: string, displayName: string, description: string, category: string, path: string, toolName: string, handler: Operation['handler'], inputSchema: z.ZodType, outputSchema: z.ZodType, supportedScopes: ResourceScope['type'][]): Operation {
  return { id, permission: id, displayName, description, category, method: 'GET', path: `/api/v1/${path}`, inputSchema, outputSchema, supportedScopes, accessType: 'read', riskLevel: 'low', defaultGrant: false, lifecycle: 'active', introduced: 'v1', mcp: { enabled: true, toolName, annotations }, handler }
}
export const operations: readonly Operation[] = [
  operation('site.info.read', 'View server information', 'View minimal API capabilities and documentation links.', 'Connection', 'info', 'get_server_info', 'info', emptySchema, z.object({ application: z.literal('AxilDB'), apiVersion: z.literal('v1'), documentation: z.string() }).strict(), ['self']),
  operation('account.profile.read', 'View account context', 'View the identifier of the authorizing account.', 'Account', 'me', 'get_current_user', 'me', emptySchema, z.object({ id: z.string() }).strict(), ['self']),
  operation('collections.list', 'List collections', 'List explicitly authorized collections that you can currently view.', 'Collections', 'collections', 'list_collections', 'collections', collectionQuery, paged(collectionOutput), ['site', 'collection']),
  operation('collections.read', 'View a collection', 'View details of an authorized collection.', 'Collections', 'collections/{id}', 'get_collection', 'collection', idSchema, collectionOutput, ['site', 'collection']),
  operation('locations.list', 'List locations', 'List locations within the selected resource scope.', 'Locations', 'locations', 'list_locations', 'locations', locationQuery, paged(locationOutput), ['site', 'collection', 'location']),
  operation('locations.read', 'View a location', 'View an authorized location without revealing excluded relatives.', 'Locations', 'locations/{id}', 'get_location', 'location', idSchema, locationOutput, ['site', 'collection', 'location']),
  operation('plants.instances.search', 'Search plant instances', 'Search accession identifiers within the selected scope.', 'Plant instances', 'plant-instances', 'search_plant_instances', 'instances', querySchema, paged(instanceOutput), ['site', 'collection', 'location', 'resource']),
  operation('plants.instances.read', 'View a plant instance', 'View accession details within the selected scope.', 'Plant instances', 'plant-instances/{id}', 'get_plant_instance', 'instance', idSchema, instanceOutput, ['site', 'collection', 'location', 'resource']),
  operation('plants.definitions.search', 'Search botanical definitions', 'Search botanical reference data or selected collection definitions.', 'Botanical definitions', 'plant-definitions', 'search_plant_definitions', 'definitions', definitionQuery, paged(definitionOutput), ['global', 'site', 'collection']),
  operation('plants.definitions.read', 'View a botanical definition', 'View botanical data without associated accessions or private acquisition information.', 'Botanical definitions', 'plant-definitions/{id}', 'get_plant_definition', 'definition', idSchema, definitionOutput, ['global', 'site', 'collection']),
]
export function validateRegistry(registry: readonly Operation[] = operations) {
  for (const key of ['id', 'permission'] as const) if (new Set(registry.map(o => o[key])).size !== registry.length) throw new Error(`Duplicate operation ${key}`)
  if (new Set(registry.map(o => o.mcp.toolName)).size !== registry.length) throw new Error('Duplicate MCP tool name')
  if (new Set(registry.map(op => `${op.method} ${op.path}`)).size !== registry.length) throw new Error('Duplicate API route')
  for (const op of registry) {
    if (!handlerNames.includes(op.handler)) throw new Error('Unknown operation handler')
    if (!/^[a-z][a-z0-9_]+$/.test(op.mcp.toolName)) throw new Error('Invalid MCP tool name')
    operationMetadata(op)
    if (!op.description || !op.displayName || !op.category || !/^[a-z][a-z.]+$/.test(op.permission) || !op.supportedScopes.length || op.defaultGrant !== false || !op.inputSchema || !op.outputSchema || !op.handler || !op.path.startsWith('/api/v1/') || op.method !== 'GET' || op.supportedScopes.some(s => !['site','collection','location','resource','self','global'].includes(s))) throw new Error(`Invalid operation ${op.id}`)
  }
}
validateRegistry()
export function operationMetadata(op: Operation) {
  const { inputSchema, outputSchema, ...metadata } = op
  return { ...metadata, inputSchema: z.toJSONSchema(inputSchema, { io: 'input' }), outputSchema: z.toJSONSchema(outputSchema) }
}
