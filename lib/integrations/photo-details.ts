import { visibleApplications } from '@/lib/protocols/plan-scope'
import type { Prisma } from '@prisma/client'
import { details } from './media-contracts'
import { fail } from './contracts'
type DB = Prisma.TransactionClient
export const namespace = 'PHOTO_DOCUMENTATION'
export async function photoDetails(db: DB, collectionId: string) {
  const rows = await db.note.findMany({
    where: { collectionId, entityType: namespace },
    take: 5001,
    select: { entityId: true, note: true },
  })
  if (rows.length > 5000) return fail(413, 'documentation_capacity')
  const records = new Map<string, ReturnType<typeof details.parse>>()
  for (const x of rows) {
    if (records.has(x.entityId)) return fail(409, 'ambiguous_documentation')
    records.set(x.entityId, details.parse(JSON.parse(x.note)))
  }
  return records
}
export async function eventStatus(
  db: DB,
  collectionId: string,
  plantInstanceId: string,
  event: NonNullable<ReturnType<typeof details.parse>['event']>,
  userId: string
) {
  const { id, kind } = event
  const where = { id, collectionId, plantInstanceId }
  if (kind === 'treatment') {
    const row = await db.treatmentApplication.findFirst({
      where: { ...where, ...visibleApplications(userId) },
      select: { voidedAt: true },
    })
    return !row ? 'UNAVAILABLE' : row.voidedAt ? 'VOIDED' : 'CURRENT'
  }
  const found =
    kind === 'issue'
      ? await db.plantIssue.count({ where: { id, plantInstanceId } })
      : kind === 'bloom'
      ? await db.bloomEvent.count({ where })
      : kind === 'care'
      ? await db.plantCareEvent.count({ where })
      : await db.propagationEvent.count({
          where: {
            id,
            collectionId,
            OR: [
              { parents: { some: { parentPlantInstanceId: plantInstanceId } } },
              { children: { some: { childPlantInstanceId: plantInstanceId } } },
            ],
          },
        })
  return found ? 'CURRENT' : 'UNAVAILABLE'
}
export async function eventTarget(...args: Parameters<typeof eventStatus>) {
  if ((await eventStatus(...args)) !== 'CURRENT') return fail(404, 'event_unavailable')
}
