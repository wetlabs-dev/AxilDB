import type { DB } from './record-contracts'
import { counts, dependencies } from './collection-graph'
import { fail } from './contracts'

// Walk both directions to bind co-parents, siblings and historical merge members.
// Read edges without a collection filter so a broken foreign link cannot disappear.
export async function identityLinks(db: DB, collectionId: string, id: string) {
  const graph = await dependencies(db, collectionId, 'PlantInstance', [id])
  if (graph.plantTransferRequest?.some((x) => x.status === 'PENDING'))
    return fail(409, 'review_pending_transfer')
  const purchases = graph.plantAcquisitionRecordInstance ?? []
  if (
    purchases.length &&
    (await db.plantAcquisitionRecordInstance.count({
      where: { id: { in: purchases.map((v) => v.id) }, acquisitionRecord: { collectionId } },
    })) !== purchases.length
  )
    return fail(409, 'review_purchase_scope')
  const nodes = new Set([id]),
    seen = new Set<string>(),
    edges = new Map<string, Set<string>>(),
    sources = new Set<string>()
  const history: unknown[] = []
  let links = 0
  const connect = (from: string, to: string) => {
    if (++links > 500) return fail(409, 'review_capacity')
    const destinations = edges.get(from) ?? new Set()
    edges.set(from, destinations.add(to))
  }
  let frontier = [id]
  while (frontier.length) {
    const events = await db.propagationEvent.findMany({
      where: {
        OR: [
          { parents: { some: { parentPlantInstanceId: { in: frontier } } } },
          { children: { some: { childPlantInstanceId: { in: frontier } } } },
        ],
      },
      orderBy: { id: 'asc' },
      take: 101,
      include: {
        parents: { orderBy: { id: 'asc' }, take: 101 },
        children: { orderBy: { id: 'asc' }, take: 101 },
      },
    })
    const merges = await db.plantInstanceMerge.findMany({
      where: {
        OR: [
          { survivingPlantInstanceId: { in: frontier } },
          { constituents: { some: { plantInstanceId: { in: frontier } } } },
        ],
      },
      orderBy: { id: 'asc' },
      take: 101,
      select: {
        id: true,
        collectionId: true,
        survivingPlantInstanceId: true,
        constituents: { orderBy: { id: 'asc' }, take: 101, select: { id: true, plantInstanceId: true } },
      },
    })
    const next = new Set<string>()
    const visit = (key: string) => {
      if (!nodes.has(key)) next.add(key)
      nodes.add(key)
      if (nodes.size > 100) return fail(409, 'review_capacity')
    }
    for (const row of [...events, ...merges]) {
      const key = ('parents' in row ? 'origin:' : 'merge:') + row.id
      if (seen.has(key)) continue
      seen.add(key)
      if (row.collectionId !== collectionId || seen.size > 100) return fail(409, 'review_lineage')
      history.push(row)
      if ('parents' in row) {
        if (!row.parents.length || row.parents.length > 100 || row.children.length > 100)
          return fail(409, 'review_lineage')
        for (const p of row.parents) visit(p.parentPlantInstanceId)
        for (const child of row.children) {
          const childId = child.childPlantInstanceId
          if (sources.has(childId)) return fail(409, 'review_lineage')
          sources.add(childId)
          visit(childId)
          for (const p of row.parents) connect(p.parentPlantInstanceId, childId)
        }
      } else {
        visit(row.survivingPlantInstanceId)
        if (!row.constituents.length || row.constituents.length > 100) return fail(409, 'review_lineage')
        for (const c of row.constituents) {
          visit(c.plantInstanceId)
          connect(c.plantInstanceId, row.survivingPlantInstanceId)
        }
      }
    }
    frontier = [...next]
  }
  const done = new Set<string>(),
    path = new Set<string>()
  function check(key: string): void {
    if (path.has(key)) return fail(409, 'review_cycle')
    if (done.has(key)) return
    path.add(key)
    for (const next of edges.get(key) ?? []) check(next)
    path.delete(key)
    done.add(key)
  }
  for (const node of nodes) check(node)
  const related = await db.plantInstance.findMany({
    where: { id: { in: [...nodes] }, collectionId, plantDefinition: { collectionId } },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      plantId: true,
      status: true,
      updatedAt: true,
      plantDefinitionId: true,
      plantDefinition: { select: { updatedAt: true } },
    },
  })
  if (related.length !== nodes.size) return fail(409, 'review_linked_accessions')
  return {
    state: [graph, history, related],
    summary: [
      'Linked accessions · ' +
        (related
          .filter((v) => v.id !== id)
          .map((v) => v.plantId + ' (' + v.status + ')')
          .join(', ') || 'None'),
      'Preserved records · ' + counts(graph),
      'Only this accession changes. No reclassification of lineage, merge members, purchases or enrolled protocols.',
    ],
  }
}
