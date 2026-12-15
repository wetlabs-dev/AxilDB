import type { Prisma } from '@prisma/client'
import { resourceWhere, type IntegrationContext } from './authorization'
import { operations } from './registry'
import { requireCollectionScope } from './mutations'
import { fail } from './contracts'
const history = [
  'care.issues.read',
  'care.history.read',
  'treatments.history.read',
]
const sources: Record<string, string[]> = {
  labels: [],
  inventory: [],
  exhibit: [],
  lineage: ['botany.lineage.read'],
  propagation: ['botany.lineage.read', 'botany.propagations.read'],
  sitter: ['care.queue.read', 'locations.read'],
  health: history,
  care: [...history, 'care.profiles.read'],
  dossier: [
    ...history,
    'botany.provenance.read',
    'botany.lineage.read',
    'botany.propagations.read',
    'botany.blooms.read',
  ],
}
export async function reportAccess(
  db: Prisma.TransactionClient,
  ctx: IntegrationContext,
  op: string,
  input: Record<string, unknown>
) {
  const kind = String(input.kind),
    collectionId = String(input.collectionId),
    ids = input.plantInstanceIds as string[]
  const simple = ['labels', 'inventory', 'exhibit'].includes(kind)
  const required = [
    op,
    'documents.report.preview',
    'plants.instances.read',
    ...sources[kind],
    ...(input.includePhotos
      ? ['media.timeline.read', 'media.image.read', 'botany.blooms.read']
      : []),
  ]
  for (const id of new Set(required)) {
    const entry = operations.find((o) => o.id === id)!
    if (simple) {
      const { instance } = await resourceWhere(ctx, entry, db)
      if (
        (await db.plantInstance.count({
          where: { AND: [instance, { collectionId, id: { in: ids } }] },
        })) !== ids.length
      )
        return fail(404, 'selection_unavailable')
    } else await requireCollectionScope(db, ctx, entry, collectionId)
  }
  // Canonical accession labels contain only the name printed on the accession.
  if (kind !== 'labels')
    await requireCollectionScope(
      db,
      ctx,
      operations.find((o) => o.id === 'plants.definitions.read')!,
      collectionId
    )
}
