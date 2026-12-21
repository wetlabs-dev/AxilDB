import type { Prisma } from '@prisma/client'
import { resourceWhere, type IntegrationContext } from './authorization'
import { operations } from './registry'
import { collectionContext, requireCollectionScope } from './mutations'
import { fail } from './contracts'
import { canBrowseWishlist, activeWishlistStatuses } from '../wishlist'
import { visibleApplications } from '../protocols/plan-scope'
import { hasAuthority } from '../protocols/store'
import { locationPath } from '../locations'

const history = ['care.issues.read', 'care.history.read', 'treatments.history.read']
const sources: Record<string, string[]> = {
  labels: [],
  inventory: [],
  exhibit: [],
  lineage: ['botany.lineage.read', 'botany.propagations.read'],
  propagation: ['botany.lineage.read', 'botany.propagations.read'],
  sitter: ['care.queue.read', 'locations.read'],
  health: history,
  care: [...history, 'care.profiles.read', 'care.schedule.read'],
  dossier: [
    ...history,
    'botany.provenance.read',
    'botany.lineage.read',
    'botany.propagations.read',
    'botany.blooms.read',
  ],
  'plant-substrates': ['substrates.history.read', 'locations.read'],
  'substrate-recipes': ['substrates.list', 'substrates.history.read'],
  'plant-definitions': ['collection.tags.read', 'collection.definitions.readiness'],
  'acquisition-provenance': [
    'botany.purchases.read',
    'botany.provenance.read',
    'botany.directory.read',
  ],
  treatments: [
    'treatments.applications.read',
    'treatments.history.read',
    'locations.read',
    'care.issues.read',
    'products.read',
  ],
  wishlist: [
    'collection.wishlist.read',
    'collection.tags.read',
    'locations.read',
    'care.schedule.read',
  ],
}
export const exportKinds = [
  'plant-definitions',
  'plant-substrates',
  'substrate-recipes',
  'acquisition-provenance',
  'wishlist',
  'treatments',
]
type DB = Prisma.TransactionClient
const unavailable = () => fail(404, 'selection_unavailable')

// Every printed path segment must be readable under both the report and location grants.
export async function labelLocations(
  db: DB,
  ctx: IntegrationContext,
  collectionId: string,
  ids: string[],
  op: string
) {
  if (!ids.length) return []
  const scopes: Prisma.LocationWhereInput[] = [{ collectionId, locationType: { collectionId } }]
  for (const id of new Set([op, 'documents.report.preview', 'locations.read'])) {
    scopes.push((await resourceWhere(ctx, operations.find((o) => o.id === id)!, db)).location)
  }
  const where = { AND: scopes }
  const select = { include: { locationType: true } } as const
  const rows = await db.location.findMany({
    ...select,
    where: { ...where, id: { in: ids } },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
  })
  if (rows.length !== ids.length) return unavailable()
  const all = new Map(rows.map((r) => [r.id, r]))
  let frontier = rows
  for (let depth = 0; frontier.length; depth++) {
    const parents = [
      ...new Set(
        frontier.flatMap((r) =>
          r.parentLocationId && !all.has(r.parentLocationId) ? [r.parentLocationId] : []
        )
      ),
    ]
    if (!parents.length) break
    if (depth >= 32) return unavailable()
    frontier = await db.location.findMany({ ...select, where: { ...where, id: { in: parents } } })
    if (frontier.length !== parents.length) return unavailable()
    for (const p of frontier) all.set(p.id, p)
  }
  return rows.map((item) => {
    const ancestors: string[] = []
    let at: typeof item | undefined = item
    while (at) {
      if (ancestors.includes(at.id) || ancestors.length > 32) return unavailable()
      ancestors.push(at.id)
      at = at.parentLocationId ? all.get(at.parentLocationId) : undefined
    }
    return { ...item, ancestors, labelPath: locationPath(item.id, [...all.values()]) }
  })
}

export function reportRequirements(op:string, kind:string, hasPlants:boolean, input:Record<string,unknown>){
  const simple = ['labels', 'inventory', 'exhibit'].includes(kind)
  return new Set([
    op,
    'documents.report.preview',
    ...sources[kind],
    ...(hasPlants || (!simple && kind !== 'substrate-recipes') ? ['plants.instances.read'] : []),
    ...(kind === 'labels' || kind === 'substrate-recipes' ? [] : ['plants.definitions.read']),
    ...(input.includePhotos
      ? ['media.timeline.read', 'media.image.read', 'botany.blooms.read']
      : []),
    ...(input.includePhotos && input.includeSourceIds
      ? ['media.details.read', 'media.events.read']
      : []),
    ...(input.includeFinancial ? ['botany.purchases.read'] : []),
  ])
}

export async function reportAccess(
  db: DB,
  ctx: IntegrationContext,
  op: string,
  input: Record<string, unknown>
) {
  const kind = String(input.kind),
    collectionId = String(input.collectionId),
    ids = input.plantInstanceIds as string[],
    records = input.recordIds as string[] | undefined,
    locations = input.locationIds as string[] | undefined
  const typed = exportKinds.includes(kind),
    usesRecords = typed && kind !== 'plant-substrates'
  if (
    usesRecords
      ? !records?.length || ids.length
      : records || (!ids.length && !(kind === 'labels' && locations?.length))
  )
    return fail(400, 'select_exact_targets')
  if (
    (input.sort && kind !== 'labels') ||
    (kind === 'labels' && ids.length + (locations?.length ?? 0) > 20) ||
    (input.includeFinancial && !['wishlist', 'acquisition-provenance'].includes(kind))
  )
    return fail(400, 'invalid_selection')
  const simple = ['labels', 'inventory', 'exhibit'].includes(kind)
  const required = reportRequirements(op,kind,!!ids.length,input)
  for (const id of required) {
    const entry = operations.find((o) => o.id === id)
    if (!entry) return fail(403, 'operation_denied')
    if (simple && id !== 'plants.definitions.read') {
      if (!ids.length) continue
      const { instance } = await resourceWhere(ctx, entry, db)
      if (
        (await db.plantInstance.count({
          where: { AND: [instance, { collectionId, id: { in: ids } }] },
        })) !== ids.length
      )
        return unavailable()
    } else {
      await requireCollectionScope(db, ctx, entry, collectionId)
      if (typed || id === 'media.events.read')
        for (const dependency of entry.dependencies ?? []) required.add(dependency)
    }
  }
  if (kind === 'labels' && locations?.length)
    await labelLocations(db, ctx, collectionId, locations, op)
  if (
    typed &&
    !(await hasAuthority(
      db,
      { collectionId, userId: ctx.user.id },
      kind === 'wishlist' || kind === 'acquisition-provenance' ? 'MANAGER' : 'GARDENER'
    ))
  )
    return fail(403, 'membership_required')
  if (kind === 'wishlist' || input.includeFinancial) {
    const { collection, role, membership, user } = await collectionContext(
      db,
      ctx,
      collectionId,
      'GARDENER'
    )
    if (
      role !== 'MANAGER' ||
      (kind === 'wishlist' &&
        !canBrowseWishlist({
          acquisitionVisibility: collection.acquisitionVisibility,
          membershipRole: role,
          collectionVisibility: collection.visibility,
          userRole: user.role,
          membershipStatus: membership?.status,
        }))
    )
      return fail(403, 'collection_manager_required')
  }
  // Recheck stored selections too, including workflow-specific audience restrictions.
  if (
    !simple &&
    ids.length &&
    (await db.plantInstance.count({ where: { collectionId, id: { in: ids } } })) !== ids.length
  )
    return unavailable()
  if (records) {
    const where = { id: { in: records }, collectionId }
    const count =
      kind === 'treatments'
        ? await db.treatmentApplication.count({
            where: {
              ...where,
              voidedAt: null,
              ...visibleApplications(ctx.user.id),
              plantInstance: { collectionId },
            },
          })
        : kind === 'substrate-recipes'
        ? await db.substrateRecipeVersion.count({ where: { ...where, recipe: { collectionId } } })
        : kind === 'acquisition-provenance'
        ? await db.plantAcquisitionRecord.count({
            where: { ...where, plantDefinition: { collectionId } },
          })
        : await db.plantDefinition.count({
            where: {
              ...where,
              ...(kind === 'wishlist'
                ? { acquisitionStatus: { in: [...activeWishlistStatuses, 'FULFILLED'] } }
                : {}),
            },
          })
    if (count !== records.length) return unavailable()
  }
}
