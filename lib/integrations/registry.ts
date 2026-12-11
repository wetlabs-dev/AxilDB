import * as workflow from './workflow-contracts'
import { z } from 'zod'
import { collectionOutput, definitionOutput, emptySchema, idSchema, instanceOutput, locationOutput, paged, querySchema, type ResourceScope } from './contracts'

export const handlerNames = ['info', 'me', 'collections', 'collection', 'locations', 'location', 'instances', 'instance', 'definitions', 'definition', 'products', 'product', 'productCreate', 'productUpdate', 'recipes', 'recipe', 'recipeCreate', 'recipeUpdate', 'recipeValidate', 'recipeScale', 'careHistory', 'treatmentHistory', 'careQueue', 'carePreview', 'treatmentPreview', 'careCommit', 'treatmentCommit'] as const
export type Operation = {
  id: string; permission: string; displayName: string; description: string; category: string
  method: 'GET' | 'POST'; path: string; inputSchema: z.ZodType; outputSchema: z.ZodType
  supportedScopes: ResourceScope['type'][]; accessType: 'read' | 'write'; riskLevel: 'low' | 'structural' | 'bulk'; confirmation?: 'axildb'; dependencies?: string[]
  defaultGrant: false; lifecycle: 'active'; introduced: string
  mcp: { enabled: boolean; toolName: string; annotations: { readOnlyHint: boolean; destructiveHint: false; idempotentHint: true; openWorldHint: false } }
  handler: typeof handlerNames[number]
}
const collectionQuery = querySchema.pick({ q: true, collectionId: true, offset: true, limit: true, sort: true })
const locationQuery = collectionQuery.extend({ locationId: querySchema.shape.locationId })
const definitionQuery = collectionQuery
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const
function operation(id: string, displayName: string, description: string, category: string, path: string, toolName: string, handler: Operation['handler'], inputSchema: z.ZodType, outputSchema: z.ZodType, supportedScopes: ResourceScope['type'][]): Operation {
  return { id, permission: id, displayName, description, category, method: 'GET', path: `/api/v1/${path}`, inputSchema, outputSchema, supportedScopes, accessType: 'read', riskLevel: 'low', defaultGrant: false, lifecycle: 'active', introduced: 'v1', mcp: { enabled: true, toolName, annotations }, handler }
}
function workflowOperation(id: string, displayName: string, description: string, path: string, handler: Operation['handler'], inputSchema: z.ZodType, outputSchema: z.ZodType, options: { post?: boolean; write?: boolean; bulk?: boolean; scopes?: ResourceScope['type'][]; dependencies?: string[] } = {}): Operation {
  return { ...operation(id, displayName, description, id.startsWith('products.') ? 'Products' : id.startsWith('recipes.') ? 'Recipes' : id.startsWith('care.') ? 'Care' : 'Treatments', path, id.replaceAll('.', '_'), handler, inputSchema, outputSchema, options.scopes ?? ['site','collection']), method: options.post ? 'POST' : 'GET', introduced: 'v2', accessType: options.write ? 'write' : 'read', riskLevel: options.bulk ? 'bulk' : options.write ? 'structural' : 'low', dependencies: options.dependencies ?? [], ...(options.bulk ? { confirmation: 'axildb' as const } : {}), mcp: { enabled: true, toolName: id.replaceAll('.', '_'), annotations: { ...annotations, readOnlyHint: !options.write } } }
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
  workflowOperation('products.search', 'Search products', 'Search fertilizer or treatment products in an explicitly authorized collection.', 'products', 'products', workflow.catalogQuery, workflow.catalogProducts, {}),
  workflowOperation('products.read', 'View a product', 'Read structured product data and provenance; source URLs are never fetched.', 'products/{id}', 'product', workflow.catalogId, workflow.productOutput, {}),
  workflowOperation('products.update', 'Update a product', 'Update explicitly supplied fields with an expected version. Requires Gardener role; existing recorded snapshots remain unchanged.', 'products/{id}/update', 'productUpdate', workflow.productUpdate, workflow.mutationOutput, { post: true, write: true, dependencies: ['products.read'] }),
  workflowOperation('products.create', 'Create a product', 'Create a structured product using the web application service. Duplicate candidates are rejected; label verification is never inferred. Requires Gardener role and an idempotency key.', 'products', 'productCreate', workflow.productCreate, workflow.mutationOutput, { post: true, write: true }),
  workflowOperation('recipes.search', 'Search recipes', 'Search fertilizer recipes or treatment definitions in an authorized collection.', 'recipes', 'recipes', workflow.catalogQuery, workflow.catalogRecipes, {}),
  workflowOperation('recipes.read', 'View a recipe', 'Read a recipe and its ingredient quantities. Requires product read access in the same collection.', 'recipes/{id}', 'recipe', workflow.catalogId, workflow.recipeOutput, { dependencies: ['products.read'] }),
  workflowOperation('recipes.update', 'Update a recipe', 'Replace the structured recipe formulation with an expected version. Preserves recorded application snapshots. Requires Gardener role and related read access.', 'recipes/{id}/update', 'recipeUpdate', workflow.recipeUpdate, workflow.mutationOutput, { post: true, write: true, dependencies: ['recipes.read','products.read'] }),
  workflowOperation('recipes.create', 'Create a recipe', 'Create a usable recipe from existing products and an explicit reference water volume. Requires Gardener role. Structural validation does not verify label safety.', 'recipes', 'recipeCreate', workflow.recipeCreate, workflow.mutationOutput, { post: true, write: true, dependencies: ['products.read'] }),
  workflowOperation('recipes.validate', 'Validate a recipe', 'Check structural completeness and explicit units without changing data or validating pesticide label rates.', 'recipes/{id}/validate', 'recipeValidate', workflow.catalogId, workflow.validationOutput, { dependencies: ['products.read'] }),
  workflowOperation('recipes.scale', 'Scale a recipe', 'Deterministically scale ingredient amounts for an explicit water volume. US and imperial gallons are distinct. Does not record an application or verify label safety.', 'recipes/{id}/scale', 'recipeScale', workflow.recipeScale, workflow.scalingOutput, { post: true, dependencies: ['products.read'] }),
  workflowOperation('care.history.read', 'View care history', 'Read recorded care for authorized plants; does not expose linked records.', 'care/history', 'careHistory', workflow.activityQuery, workflow.careHistoryOutput, { scopes: ['site','collection','location','resource'] }),
  workflowOperation('treatments.history.read', 'View treatment history', 'Read factual treatment application snapshots for authorized plants.', 'treatments/history', 'treatmentHistory', workflow.activityQuery, workflow.treatmentHistoryOutput, { scopes: ['site','collection','location','resource'] }),
  workflowOperation('care.queue.read', 'View routine care queue', 'Read canonical routine plant tasks and exact occurrence identifiers. Excludes reminders, conditions, repotting and unsupported task types.', 'care/queue', 'careQueue', workflow.activityQuery, workflow.careQueueOutput, { scopes: ['site','collection','location','resource'] }),
  workflowOperation('care.record.preview', 'Preview care recording', 'Review 1–50 explicitly selected plants for reported completed care. Scheduled completion requires current occurrence identifiers. Open approvalUrl in AxilDB; a tool cannot approve.', 'care/record/preview', 'carePreview', workflow.carePreview, workflow.previewOutput, { post: true, write: true, bulk: true, scopes: ['site','collection','location','resource'], dependencies: ['care.record.commit'] }),
  workflowOperation('care.record.commit', 'Commit approved care', 'Record the exact human-approved care preview atomically. Reject expired, changed or unauthorized targets. Never infer physical completion from a plan.', 'care/record/commit', 'careCommit', workflow.commitInput, workflow.commitOutput, { post: true, write: true, bulk: true, scopes: ['site','collection','location','resource'] }),
  workflowOperation('treatments.record.preview', 'Preview treatment recording', 'Review 1–50 explicitly selected plants and factual quantities. Requires recipe and product read access. Blocks safety conflicts; never invents label rates or schedules follow-ups.', 'treatments/record/preview', 'treatmentPreview', workflow.treatmentPreview, workflow.previewOutput, { post: true, write: true, bulk: true, scopes: ['site','collection','location','resource'], dependencies: ['treatments.record.commit','recipes.read','products.read'] }),
  workflowOperation('treatments.record.commit', 'Commit approved treatment', 'Record the exact human-approved treatment batch atomically, retaining recipe snapshots. Does not create or complete treatment plan steps.', 'treatments/record/commit', 'treatmentCommit', workflow.commitInput, workflow.commitOutput, { post: true, write: true, bulk: true, scopes: ['site','collection','location','resource'], dependencies: ['recipes.read','products.read'] }),
]
export function validateRegistry(registry: readonly Operation[] = operations) {
  for (const key of ['id', 'permission'] as const) if (new Set(registry.map(o => o[key])).size !== registry.length) throw new Error(`Duplicate operation ${key}`)
  if (new Set(registry.map(o => o.mcp.toolName)).size !== registry.length) throw new Error('Duplicate MCP tool name')
  if (new Set(registry.map(op => `${op.method} ${op.path}`)).size !== registry.length) throw new Error('Duplicate API route')
  for (const op of registry) {
    if (!handlerNames.includes(op.handler)) throw new Error('Unknown operation handler')
    if (!/^[a-z][a-z0-9_]+$/.test(op.mcp.toolName)) throw new Error('Invalid MCP tool name')
    if (op.accessType === 'write' && (op.method !== 'POST' || op.mcp.annotations.readOnlyHint)) throw new Error('Unsafe write metadata')
    if (op.accessType === 'read' && !op.mcp.annotations.readOnlyHint) throw new Error('Inconsistent read metadata')
    if (op.riskLevel === 'bulk' && op.confirmation !== 'axildb') throw new Error('Missing human approval policy')
    if (op.dependencies?.some(id => !registry.some(other => other.id === id))) throw new Error('Unknown operation dependency')
    operationMetadata(op)
    if (!op.description || !op.displayName || !op.category || !/^[a-z][a-z.]+$/.test(op.permission) || !op.supportedScopes.length || op.defaultGrant !== false || !op.inputSchema || !op.outputSchema || !op.handler || !op.path.startsWith('/api/v1/') || !['GET','POST'].includes(op.method) || op.supportedScopes.some(s => !['site','collection','location','resource','self','global'].includes(s))) throw new Error(`Invalid operation ${op.id}`)
  }
}
validateRegistry()
export function operationMetadata(op: Operation) {
  const { inputSchema, outputSchema, ...metadata } = op
  return { ...metadata, inputSchema: z.toJSONSchema(inputSchema, { io: 'input' }), outputSchema: z.toJSONSchema(outputSchema) }
}
