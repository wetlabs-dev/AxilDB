import type { Prisma } from '@prisma/client'
import type { AuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { grantsSchema, fail, type Grants, type ResourceScope } from './contracts'
import { operations, type Operation } from './registry'

export type IntegrationContext = { requestId?: string; authorizationId: string; clientId: string; user: AuthUser; grants: Grants; maxPermissions: string[]; disabledOperations: string[] }

export { visibleCollectionWhere as visibleCollections } from '@/lib/collection-visibility'
import { visibleCollectionWhere as visibleCollections } from '@/lib/collection-visibility'

export function permissionScopes(context: IntegrationContext, op: Operation): ResourceScope[] {
  if (context.disabledOperations.includes(op.id) || !context.maxPermissions.includes(op.permission)) return fail(403, 'operation_denied')
  const scopes = context.grants[op.permission]
  if (!scopes?.length || scopes.some(scope => !op.supportedScopes.includes(scope.type))) return fail(403, 'operation_denied')
  return scopes
}
export function validateGrants(value: unknown, maximum: string[]): Grants {
  const parsed = grantsSchema.safeParse(value)
  if (!parsed.success) return fail(400, 'invalid_grants')
  for (const [permission, scopes] of Object.entries(parsed.data)) {
    const op = operations.find(entry => entry.permission === permission)
    if (!op || !maximum.includes(permission) || scopes.some(scope => !op.supportedScopes.includes(scope.type))) return fail(400, 'invalid_grants')
  }
  return parsed.data
}

/** Resolve descendants in bounded breadth-first batches; never traverse another collection. */
export async function locationIds(user: AuthUser, scopes: ResourceScope[], db: Prisma.TransactionClient = prisma) {
  const selected = scopes.filter(s => s.type === 'location')
  const ids = new Set<string>()
  for (const scope of selected) {
    const roots = await db.location.findMany({ where: { id: { in: scope.ids }, collection: visibleCollections(user) }, select: { id: true, collectionId: true } })
    roots.forEach(row => ids.add(row.id))
    if (!scope.includeDescendants) continue
    let frontier = roots.map(row => row.id)
    const collections = [...new Set(roots.map(row => row.collectionId))]
    for (let depth = 0; frontier.length; depth++) {
      if (depth >= 32 || ids.size > 5000) return fail(422, 'scope_too_large')
      const rows = await db.location.findMany({ where: { collectionId: { in: collections }, parentLocationId: { in: frontier } }, select: { id: true }, take: 5001 })
      frontier = rows.filter(row => !ids.has(row.id)).map(row => row.id)
      frontier.forEach(id => ids.add(id))
    }
  }
  if (ids.size > 5000) return fail(422, 'scope_too_large')
  return db.location.findMany({ where: { id: { in: [...ids] }, collection: visibleCollections(user) }, select: { id: true, collectionId: true } })
}
export async function resourceWhere(context: IntegrationContext, op: Operation, db: Prisma.TransactionClient = prisma) {
  const scopes = permissionScopes(context, op)
  const visible = visibleCollections(context.user)
  const locations = await locationIds(context.user, scopes, db)
  const collectionIds = scopes.flatMap(s => s.type === 'collection' ? s.ids : [])
  const site = scopes.some(s => s.type === 'site')
  const collection: Prisma.CollectionWhereInput = { AND: [visible, site ? {} : { id: { in: collectionIds } }] }
  const location: Prisma.LocationWhereInput = { collection: visible, ...(site ? {} : { OR: [{ collectionId: { in: collectionIds } }, { id: { in: locations.map(row => row.id) } }] }) }
  const instance: Prisma.PlantInstanceWhereInput = { collection: visible, ...(site ? {} : { OR: [
    { collectionId: { in: collectionIds } },
    // Location and accession collection must agree, including malformed legacy data.
    { OR: locations.map(row => ({ currentLocationId: row.id, collectionId: row.collectionId })) },
    { id: { in: scopes.flatMap(s => s.type === 'resource' ? s.ids : []) } },
  ] }) }
  const definition: Prisma.PlantDefinitionWhereInput = { OR: [
    ...(scopes.some(s => s.type === 'global' || s.type === 'site') ? [{ isValidated: true, collectionId: null }] : []),
    { collection: visible, ...(site ? {} : { collectionId: { in: collectionIds } }) },
  ] }
  return { collection, location, instance, definition }
}

/** Verify requested targets now; access is checked again against live relationships on every read. */
export async function validateScopeTargets(user: AuthUser, grants: Grants,db:Prisma.TransactionClient=prisma) {
  const targets={collection:new Set<string>(),location:new Set<string>(),resource:new Set<string>()}
  for(const scopes of Object.values(grants))for(const scope of scopes)if('ids' in scope) for(const id of scope.ids) targets[scope.type].add(id)
  for(const type of ['collection','location','resource'] as const){
    const ids=Array.from(targets[type])
    if(!ids.length)continue
    const id={in:ids},collection=visibleCollections(user)
    const count=type==='collection'?await db.collection.count({where:{AND:[collection,{id}]}}):
      type==='location'?await db.location.count({where:{id,collection}}):await db.plantInstance.count({where:{id,collection}})
    if(count!==ids.length)return fail(400,'invalid_scope_target')
  }
}
