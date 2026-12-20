import { Prisma } from '@prisma/client'
import { fail } from './contracts'
import type { DB } from './record-contracts'

// Derive reverse FK edges from the pinned schema. Never use caller-supplied table or field names.
// Rows stay inside the transaction. Reviews expose counts, never arbitrary private relation data.
type Link = Record<string, unknown> & { id: string }
export async function dependencies(db: DB, collectionId: string, entity: string, ids: string[]) {
  const result: Record<string, Link[]> = {}
  let count = 0
  for (const model of Prisma.dmmf.datamodel.models) {
    const fields = model.fields.filter((f) => f.type === entity && f.relationFromFields?.length)
    const keys = fields.flatMap((f) => f.relationFromFields ?? []).filter((k) => k !== 'collectionId')
    const indirect =
      ['Note', 'Photo', 'Reminder', 'Follow'].includes(model.name) &&
      ['PlantInstance', 'PlantDefinition'].includes(entity)
    if (!keys.length && !indirect) continue
    const delegate = model.name[0].toLowerCase() + model.name.slice(1)
    const reader = db[delegate as keyof DB] as unknown as { findMany: (options: object) => Promise<Link[]> }
    const where = indirect
      ? {
          entityType: entity === 'PlantInstance' ? 'PLANT_INSTANCE' : 'PLANT_DEFINITION',
          entityId: { in: ids },
        }
      : { OR: keys.map((key) => ({ [key]: { in: ids } })) }
    const rows = await reader.findMany({ where, take: 501 - count, orderBy: { id: 'asc' } })
    count += rows.length
    if (count > 500 || rows.some((r) => 'collectionId' in r && r.collectionId !== collectionId))
      return fail(409, 'review_dependencies')
    if (rows.length) result[delegate] = rows
  }
  return result
}
export function counts(graph: Record<string, Link[]>) {
  return (
    Object.entries(graph)
      .map(([k, v]) => k + ' × ' + v.length)
      .join(', ') || 'No linked records'
  )
}
export async function pendingWork(db: DB, collectionId: string, ids: string[], operation: string) {
  const pending = await db.integrationMutationPreview.findMany({
    where: {
      collectionId,
      operation: { not: operation + '.commit' },
      consumedAt: null,
      deniedAt: null,
      expiresAt: { gt: new Date() },
    },
    select: { parameters: true },
    take: 501,
  })
  if (
    pending.length > 500 ||
    pending.some((r) => ids.some((id) => JSON.stringify(r.parameters).includes(JSON.stringify(id))))
  )
    return fail(409, 'review_pending_changes')
}
export async function auditBefore(
  db: DB,
  collectionId: string,
  userId: string,
  entityId: string,
  summary: string,
  metadata: object
) {
  await db.auditLog.create({
    data: {
      userId,
      collectionId,
      entityId,
      entityType: 'COLLECTION_CHANGE',
      action: 'UPDATE',
      summary,
      metadata: JSON.stringify(metadata),
    },
  })
}
