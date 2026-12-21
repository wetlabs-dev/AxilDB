import type { DB, Context } from './record-contracts'
import { fail } from './contracts'
import { observations, type eventRef } from './media-contracts'
import { eventStatus, photoDetails } from './photo-details'
import type { evidence } from './review-gallery-contracts'

type Ref = ReturnType<typeof eventRef.parse>
type Link = {
  sourceId: string
  photoId: string
  event?: Ref
  obligationId?: string
  valid?: boolean
  at?: Date
  exactDate?: boolean
}

// Page source records, not distinct files. A suggestion can mention four files and a
// specimen can have both an explicit link and an independent observation attachment.
export async function evidencePage(db: DB, ctx: Context, p: ReturnType<typeof evidence.parse>) {
  const { collectionId, plantInstanceId, source, offset, limit } = p
  if (!(await db.plantInstance.count({ where: { collectionId, id: plantInstanceId } })))
    return fail(404, 'resource_not_found')
  const docs = await photoDetails(db, collectionId)
  const page = { skip: offset, take: limit + 1, orderBy: { id: 'asc' as const } }
  const links: Link[] = []
  let truncated = false
  function window<T>(rows: T[]) {
    truncated = rows.length > limit
    return rows.slice(0, limit)
  }
  const photoScope = { collectionId, moderationStatus: 'APPROVED', nsfwFlagged: false }
  const specimen = { entityType: 'PLANT_INSTANCE', entityId: plantInstanceId }
  if (source === 'EXPLICIT') {
    const ids = [...docs].filter(([, doc]) => doc.event).map(([id]) => id)
    const rows = await db.photo.findMany({
      ...page,
      where: { ...photoScope, ...specimen, id: { in: ids } },
      select: { id: true },
    })
    for (const { id } of window(rows)) links.push({ photoId: id, sourceId: id, event: docs.get(id)!.event! })
  } else if (source === 'BLOOM_UPLOAD') {
    const events = await db.bloomEvent.findMany({
      where: { collectionId, plantInstanceId },
      select: { id: true },
      take: 5001,
    })
    if (events.length > 5000) return fail(413, 'too_many_blooms')
    const rows = await db.photo.findMany({
      ...page,
      where: { ...photoScope, entityType: 'BLOOM_EVENT', entityId: { in: events.map((e) => e.id) } },
      select: { id: true, entityId: true },
    })
    for (const row of window(rows))
      links.push({ photoId: row.id, sourceId: row.id, event: { kind: 'bloom', id: row.entityId } })
  } else if (source === 'ISSUE_OBSERVATION') {
    const rows = await db.issueObservation.findMany({
      ...page,
      where: { issue: { plantInstanceId }, photoId: { not: null } },
      select: { id: true, issueId: true, photoId: true },
    })
    for (const row of window(rows))
      links.push({ photoId: row.photoId!, sourceId: row.id, event: { kind: 'issue', id: row.issueId } })
  } else if (source === 'SUGGESTION') {
    const rows = await db.note.findMany({
      ...page,
      where: { collectionId, entityType: 'VISUAL_SUGGESTION', entityId: plantInstanceId },
    })
    for (const row of window(rows)) {
      const v = observations.shape.items.element.parse({
        ...JSON.parse(row.note),
        id: row.id,
        createdAt: row.createdAt.toISOString(),
      })
      for (const photoId of v.photoIds) links.push({ sourceId: row.id, photoId })
    }
  } else {
    const rows = await db.protocolEvidence.findMany({
      ...page,
      where: {
        collectionId,
        sourceType: { in: ['Photo', 'EVALUATE'] },
        obligation: { collectionId, visit: { collectionId, enrollment: { collectionId, plantInstanceId } } },
      },
      select: {
        id: true,
        obligationId: true,
        obligation: { select: { status: true } },
        sourceId: true,
        sourceType: true,
        snapshot: true,
        occurredAt: true,
      },
    })
    for (const row of window(rows)) {
      const exactDate = row.sourceType === 'Photo'
      const photoId = exactDate ? row.sourceId : (row.snapshot as { photoId?: unknown } | null)?.photoId
      if (typeof photoId === 'string')
        links.push({
          sourceId: row.id,
          photoId,
          obligationId: row.obligationId,
          valid: row.obligation.status === 'DONE',
          at: row.occurredAt,
          exactDate,
        })
    }
  }
  const files = await db.photo.findMany({
    where: { ...photoScope, id: { in: links.map((l) => l.photoId) } },
    select: { id: true, entityType: true, entityId: true, createdAt: true },
  })
  const blooms =
    source === 'SUGGESTION' || source === 'BLOOM_UPLOAD'
      ? await db.bloomEvent.findMany({
          where: {
            collectionId,
            plantInstanceId,
            id: { in: files.filter((row) => row.entityType === 'BLOOM_EVENT').map((row) => row.entityId) },
          },
          select: { id: true },
        })
      : []
  const items = []
  for (const link of links) {
    const photo = files.find(
      (row) =>
        row.id === link.photoId &&
        ((row.entityType === 'PLANT_INSTANCE' && row.entityId === plantInstanceId) ||
          (row.entityType === 'BLOOM_EVENT' && blooms.some((b) => b.id === row.entityId)))
    )
    const target = link.event
      ? await eventStatus(db, collectionId, plantInstanceId, link.event, ctx.user.id)
      : 'CURRENT'
    const validity = !photo
      ? 'UNAVAILABLE'
      : link.valid === false ||
        (link.at && (link.exactDate ? +link.at !== +photo.createdAt : link.at < photo.createdAt))
      ? 'INVALIDATED'
      : target !== 'CURRENT'
      ? target
      : docs.get(photo.id)?.archived
      ? 'ARCHIVED'
      : source === 'SUGGESTION'
      ? 'UNCONFIRMED'
      : 'CURRENT'
    items.push({
      source,
      sourceId: link.sourceId,
      photoId: photo?.id ?? null,
      obligationId: link.obligationId ?? null,
      event: target === 'UNAVAILABLE' ? null : link.event ?? null,
      validity,
    })
  }
  return { items, truncated, nextOffset: truncated ? offset + limit : null }
}
