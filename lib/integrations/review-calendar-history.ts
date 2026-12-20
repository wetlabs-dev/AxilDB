import { z } from 'zod'
import { legacyOutputIds } from '../protocols/legacy-outputs'
import { photoDetails } from './photo-details'
import { safePhoto } from './media'
import { fail } from './contracts'
import { events } from './review-calendar-contracts'
import type { DB } from './record-contracts'

const amendment = z.object({
  plantInstanceId: z.string(),
  original: z.iso.datetime(),
  corrected: z.iso.datetime(),
  reason: z.string(),
  timezone: z.string(),
})

export async function history(db: DB, input: unknown) {
  const { collectionId, plantInstanceId, eventId, offset, limit } =
    events.parse(input)
  const where = {
    collectionId,
    plantInstanceId,
    id: eventId,
    plantInstance: { collectionId },
  }
  const rows = await db.plantCareEvent.findMany({
    where,
    orderBy: [{ performedAt: 'desc' }, { id: 'asc' }],
    skip: offset,
    take: limit,
    select: {
      id: true,
      plantInstanceId: true,
      eventType: true,
      performedAt: true,
      createdAt: true,
      userId: true,
      notes: true,
      metadata: true,
      fertilizerRecipe: { select: { id: true, collectionId: true } },
    },
  })
  const total = await db.plantCareEvent.count({ where })
  const ids = rows.map((r) => r.id)
  const internal = await legacyOutputIds(db, collectionId, ids)
  const audits = await db.auditLog.findMany({
    where: {
      collectionId,
      entityType: 'PLANT_CARE_EVENT',
      action: 'CORRECT_WATERING_DATE',
      entityId: { in: ids },
    },
    select: { entityId: true, userId: true, createdAt: true, metadata: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: 501,
  })
  const evidence = await db.protocolEvidence.findMany({
    where: {
      collectionId,
      sourceType: 'PlantCareEvent',
      sourceId: { in: ids },
      obligation: { visit: { enrollment: { plantInstanceId, collectionId } } },
    },
    select: { id: true, sourceId: true },
    orderBy: { id: 'asc' },
    take: 501,
  })
  if (audits.length > 500 || evidence.length > 500)
    return fail(409, 'narrow_event_selection')
  const details = await photoDetails(db, collectionId)
  const linked = [...details]
    .filter(
      ([, p]) =>
        !p.archived && p.event?.kind === 'care' && ids.includes(p.event.id)
    )
    .map(([id]) => id)
  const photos = await db.photo.findMany({
    where: {
      collectionId,
      ...safePhoto,
      entityType: 'PLANT_INSTANCE',
      entityId: plantInstanceId,
      id: { in: linked },
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  // Use live collection membership IDs for attribution. Never return account contact details or arbitrary audit metadata.
  const actors = new Map(
    (
      await db.collectionMembership.findMany({
        where: {
          collectionId,
          status: 'ACTIVE',
          user: { disabledAt: null },
          userId: {
            in: [...rows, ...audits].flatMap((r) =>
              r.userId ? [r.userId] : []
            ),
          },
        },
        select: { id: true, userId: true },
      })
    ).map((m) => [m.userId, m.id])
  )
  const actor = (id: string | null) => (id ? actors.get(id) ?? null : null)
  const hasMore = offset + rows.length < total
  return {
    total,
    hasMore,
    nextOffset: hasMore ? offset + rows.length : null,
    items: rows.map((r) => {
      const hidden = internal.has(r.id)
      const meta =
        !hidden &&
        r.eventType === 'FERTILIZED' &&
        r.metadata &&
        typeof r.metadata === 'object' &&
        !Array.isArray(r.metadata)
          ? r.metadata
          : {}
      const measurement = (k: string) =>
        typeof meta[k] === 'string' ? meta[k] : null
      return {
        id: r.id,
        plantInstanceId,
        eventType: r.eventType,
        performedAt: r.performedAt.toISOString(),
        recordedAt: r.createdAt.toISOString(),
        actorId: actor(r.userId),
        notes: hidden ? null : r.notes,
        fertilizerRecipeId:
          r.fertilizerRecipe?.collectionId === collectionId
            ? r.fertilizerRecipe.id
            : null,
        fertilizerStrength: measurement('fertilizerStrength'),
        fertilizerDose: measurement('fertilizerDose'),
        fertilizerWaterVolume: measurement('fertilizerWaterVolume'),
        photos: photos
          .filter((p) => details.get(p.id)?.event?.id === r.id)
          .map((p) => p.id),
        workflowEvidence: evidence
          .filter((e) => e.sourceId === r.id)
          .map((e) => e.id),
        amendments:
          r.eventType !== 'WATERED'
            ? []
            : audits
                .filter((a) => a.entityId === r.id)
                .flatMap((a) => {
                  let raw: unknown
                  try {
                    raw = JSON.parse(a.metadata || 'null')
                  } catch {
                    return []
                  }
                  const parsed = amendment.safeParse(raw)
                  if (
                    !parsed.success ||
                    parsed.data.plantInstanceId !== plantInstanceId
                  )
                    return []
                  const { original, corrected, reason, timezone } = parsed.data
                  return [
                    {
                      actorId: actor(a.userId),
                      recordedAt: a.createdAt.toISOString(),
                      original,
                      corrected,
                      reason,
                      timezone,
                    },
                  ]
                }),
      }
    }),
  }
}
