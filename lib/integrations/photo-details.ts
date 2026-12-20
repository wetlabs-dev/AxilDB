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
  for (const x of rows)
    records.set(x.entityId, details.parse(JSON.parse(x.note)))
  return records
}
export async function eventTarget(
  db: DB,
  collectionId: string,
  plantInstanceId: string,
  event: NonNullable<ReturnType<typeof details.parse>['event']>,
  userId: string
) {
  const { id, kind } = event
  const where = { id, collectionId, plantInstanceId }
  const found =
    kind === 'issue'
      ? await db.plantIssue.count({ where: { id, plantInstanceId } })
      : kind === 'bloom'
      ? await db.bloomEvent.count({ where })
      : kind === 'care'
      ? await db.plantCareEvent.count({ where })
      : kind === 'treatment'
      ? await db.treatmentApplication.count({ where:{...where,...visibleApplications(userId)} })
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
  if (!found) return fail(404, 'event_unavailable')
}
