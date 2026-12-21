import { saveRevision } from './photo-revisions'
import { photoDetails, eventTarget } from './photo-details'
import { artifacts } from './artifacts'
import { photoChange } from './photo-review'
import { exhibit } from './exhibit'
import type { Prisma } from '@prisma/client'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { imageProcessingSlots } from '../image-processing'
import { recordQrUrl } from '../qr-labels'
import { labelFormatOptions } from '../plant-labels'
import { publicBaseUrl } from './config'
import { fail } from './contracts'
import * as s from './media-contracts'
import type { IntegrationContext } from './authorization'
import { documentReport } from './reports'
type DB = Prisma.TransactionClient
export const safePhoto = { moderationStatus: 'APPROVED', nsfwFlagged: false }
export function binary(bytes: Buffer, mimeType: string) {
  if (bytes.length > 3000000) return fail(413, 'reduce_selection')
  return {
    mimeType,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.length,
    data: bytes.toString('base64'),
  }
}
export async function jpeg(
  photo: { filename: string; path: string },
  size: number
) {
  const release = imageProcessingSlots.acquire()
  if (!release) return fail(429, 'media_busy')
  try {
    const name = photo.filename
    if (
      !/^[^/\\\x00-\x1f]+\.jpg$/i.test(name) ||
      photo.path !== '/uploads/' + name
    )
      throw Error()
    const file = await open(
      path.join(process.cwd(), 'public', 'uploads', name),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    )
    try {
      const stat = await file.stat()
      if (!stat.isFile() || stat.size > 25000000 || stat.nlink !== 1)
        throw Error()
      const bytes = await file.readFile()
      if (bytes[0] !== 255 || bytes[1] !== 216) throw Error()
      return await sharp(bytes, { limitInputPixels: 40000000 })
        .rotate()
        .resize(size, size, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 84 })
        .toBuffer()
    } finally {
      await file.close()
    }
  } catch {
    return fail(404, 'image_unavailable')
  } finally {
    release()
  }
}
export async function media(
  db: DB,
  ctx: IntegrationContext,
  op: string,
  input: Record<string, unknown>
) {
  const collectionId = String(input.collectionId)
  const collection = await db.collection.findUniqueOrThrow({
    where: { id: collectionId },
    select: { name: true, slug: true },
  })
  if (op.startsWith('media.metadata.')) return photoChange(db, ctx, op, input)
  if (op.startsWith('documents.artifacts.'))
    return artifacts(db, ctx, op, input)
  if (op.startsWith('documents.share.')) return exhibit(db, ctx, op, input)
  if (op === 'documents.templates.read') return { items: labelFormatOptions.map(({value:format,label})=>({format,label})) }
  if (op.startsWith('documents.'))
    return documentReport(db, ctx, collection, op, input)
  const records = await photoDetails(db, collectionId)
  const archived = [...records].filter(([, q]) => q.archived).map(([id]) => id)
  const active = { ...safePhoto, NOT: { id: { in: archived } } }
  if (op === 'media.details.read') {
    const q = s.info.parse(input)
    const photo = await db.photo.findFirst({
      where: {
        collectionId,
        ...safePhoto,
        entityType: 'PLANT_INSTANCE',
        entityId: q.plantInstanceId,
        id: q.photoId,
      },
    })
    if (
      !photo ||
      !(await db.plantInstance.count({
        where: { collectionId, id: q.plantInstanceId },
      }))
    )
      return fail(404, 'photo_unavailable')
    const details = records.get(q.photoId) ?? {}
    if (details.event)
      await eventTarget(db, collectionId, q.plantInstanceId, details.event, ctx.user.id)
    const result = s.detailOutput.shape.analysis
      .unwrap()
      .strip()
      .safeParse(photo.plantAnalysisJson)
    return {
      details,
      uploadedAt: photo.createdAt.toISOString(),
      captureSource: details.capturedAt ? 'reviewed' : 'unknown',
      analysis: result.success ? result.data : null,
    }
  }
  if (op === 'media.search' || op === 'media.events.read') {
    const gallery =
      op === 'media.events.read' ? s.eventQuery.parse(input) : null
    if (gallery)
      await eventTarget(
        db,
        collectionId,
        gallery.plantInstanceId,
        gallery.event,
        ctx.user.id
      )
    const q = gallery
      ? s.discovery.parse({
          collectionId,
          plantInstanceId: gallery.plantInstanceId,
          limit: gallery.limit,
          offset: gallery.offset,
        })
      : s.discovery.parse(input)
    const links = gallery
      ? [...records]
          .filter(
            ([, v]) =>
              v.event?.kind === gallery.event.kind &&
              v.event.id === gallery.event.id
          )
          .map(([id]) => id)
      : undefined
    const rows = await db.photo.findMany({
      where: {
        collectionId,
        ...active,
        entityType: 'PLANT_INSTANCE',
        entityId: q.plantInstanceId,
        ...(links ? { id: { in: links } } : {}),
        createdAt: { gte: q.from, lt: q.until },
        ...(q.captionContains
          ? { caption: { contains: q.captionContains, mode: 'insensitive' } }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: q.offset,
      take: q.limit + 1,
      select: { id: true, entityId: true, caption: true, createdAt: true },
    })
    const ids = await db.plantInstance.findMany({
      where: { collectionId, id: { in: rows.map((x) => x.entityId) } },
      select: { id: true },
    })
    return {
      items: rows
        .slice(0, q.limit)
        .filter((x) => ids.some((p) => p.id === x.entityId))
        .map((x) => ({
          id: x.id,
          plantInstanceId: x.entityId,
          uploadedAt: x.createdAt.toISOString(),
          caption: x.caption,
          captureSource: records.get(x.id)?.capturedAt ? 'reviewed' : 'unknown',
          capturedAt: records.get(x.id)?.capturedAt ?? null,
        })),
      more: rows.length > q.limit,
    }
  }
  if (op === 'media.audit.read') {
    const q = s.audit.parse(input)
    const plants = await db.plantInstance.findMany({
      where: { collectionId },
      select: {
        id: true,
        plantId: true,
        issues: {
          where: { status: { notIn: ['Resolved', 'Closed'] } },
          select: {
            id: true,
            observations: {
              where: { photoId: { not: null } },
              select: { photoId: true },
              take: 50,
            },
          },
          orderBy: { id: 'asc' },
          take: 21,
        },
      },
      orderBy: { id: 'asc' },
      take: q.limit + 1,
      skip: q.offset,
    })
    const ids = plants.slice(0, q.limit).map((p) => p.id)
    const photos = await db.photo.findMany({
      where: {
        collectionId,
        ...active,
        entityType: 'PLANT_INSTANCE',
        entityId: { in: ids },
      },
      select: { id: true, entityId: true },
      take: 2001,
    })
    if (photos.length > 2000) return fail(413, 'reduce_selection')
    const items = plants.slice(0, q.limit).map((p) => ({
      id: p.id,
      plantId: p.plantId,
      hasPhoto: photos.some((x) => x.entityId === p.id),
      issuesTruncated:
        p.issues.length > 20 ||
        p.issues.some((i) => i.observations.length === 50),
      issuesWithoutEvidence: p.issues
        .slice(0, 20)
        .filter(
          (i) =>
            !photos.some(x=>x.entityId===p.id&&records.get(x.id)?.event?.kind==='issue'&&records.get(x.id)?.event?.id===i.id)&&
            !i.observations.some((o) =>
              photos.some((x) => x.entityId === p.id && x.id === o.photoId)
            )
        )
        .map((i) => i.id),
    }))
    return {
      items: items.filter(
        (i) => !q.missingOnly || !i.hasPhoto || i.issuesWithoutEvidence.length
      ),
      nextOffset: plants.length > q.limit ? q.offset + q.limit : null,
    }
  }
  const plantInstanceId = String(input.plantInstanceId)
  if (
    !(await db.plantInstance.count({
      where: { collectionId, id: plantInstanceId },
    }))
  )
    return fail(404, 'resource_not_found')
  const specimen = {
    collectionId,
    ...active,
    entityType: 'PLANT_INSTANCE',
    entityId: plantInstanceId,
  }
  const where = {
    collectionId,
    ...active,
    OR: [
      specimen,
      {
        entityType: 'BLOOM_EVENT',
        entityId: {
          in: (
            await db.bloomEvent.findMany({
              where: { collectionId, plantInstanceId },
              select: { id: true },
            })
          ).map((b) => b.id),
        },
      },
    ],
  }
  if (op === 'media.timeline.read') {
    const q = s.timeline.parse(input)
    const photos = await db.photo.findMany({
      where: {
        ...where,
        ...(q.captionContains
          ? { caption: { contains: q.captionContains, mode: 'insensitive' } }
          : {}),
        createdAt: { gte: q.from, lt: q.until },
      },
      orderBy: [{ createdAt: q.order }, { id: q.order }],
      skip: q.offset,
      take: q.limit + 1,
      select: {
        id: true,
        createdAt: true,
        caption: true,
        isCover: true,
        entityId: true,
        entityType: true,
      },
    })
    return {
      items: photos.slice(0, q.limit).map(({ createdAt, isCover, ...p }) => ({
        ...p,
        uploadedAt: createdAt.toISOString(),
        cover: isCover,
      })),
      more: photos.length > q.limit,
      uploadPage: recordQrUrl(
        'plant',
        collection.slug,
        plantInstanceId,
        publicBaseUrl()
      ),
    }
  }
  if (op === 'media.compare.read') {
    const { photoIds } = s.compare.parse(input)
    const records = await db.photo.findMany({
      where: { ...where, id: { in: photoIds } },
    })
    if (records.length !== photoIds.length)
      return fail(404, 'resource_not_found')
    const tiles = []
    for (const id of photoIds) {
      const photo = records.find((r) => r.id === id)!
      const bytes = await jpeg(photo, 640)
      const { width, height } = await sharp(bytes).metadata()
      tiles.push({
        input: bytes,
        left: 640 * tiles.length + Math.floor((640 - width) / 2),
        top: Math.floor((640 - height) / 2),
      })
    }
    const release = imageProcessingSlots.acquire()
    if (!release) return fail(429, 'media_busy')
    try {
      return binary(
        await sharp({
          create: {
            width: 640 * tiles.length,
            height: 640,
            channels: 3,
            background: '#f7f7f5',
          },
        })
          .composite(tiles)
          .jpeg()
          .toBuffer(),
        'image/jpeg'
      )
    } finally {
      release()
    }
  }
  if (op === 'media.image.read') {
    const q = s.image.parse(input)
    const photo = await db.photo.findFirst({
      where: { ...where, id: q.photoId },
    })
    if (!photo) return fail(404, 'resource_not_found')
    return binary(
      await jpeg(photo, { thumbnail: 256, review: 960, detail: 1800 }[q.size]),
      'image/jpeg'
    )
  }
  if (op === 'media.caption.update') {
    const q = s.caption.parse(input)
    const photo = await db.photo.findFirst({
      where: { ...where, id:q.photoId, uploadedByUserId:ctx.user.id,caption:q.expectedCaption },
      select: {id:true,entityType:true,entityId:true,caption:true},
    })
    if (!photo) return fail(409,'photo_changed_or_unavailable')
    if (
      (
        await db.photo.updateMany({
          where: {
            ...where,
            entityType:photo.entityType,entityId:photo.entityId,
            id: q.photoId,
            uploadedByUserId: ctx.user.id,
            caption: q.expectedCaption,
          },
          data: { caption: q.caption },
        })
      ).count !== 1
    )
      return fail(409, 'photo_changed_or_unavailable')
    await saveRevision(db,collectionId,ctx.user.id,photo,'CAPTION',q.reason ?? 'Uploader caption edit',
      {caption:photo.caption},{caption:q.caption})
    return { id: q.photoId }
  }
  const note = {
    collectionId,
    entityType: 'VISUAL_SUGGESTION',
    entityId: plantInstanceId,
  }
  async function valid(q: {
    photoIds: string[]
    issueId?: string
    propagationId?: string
  }) {
    return (
      (await db.photo.count({
        where: { ...where, id: { in: q.photoIds } },
      })) === q.photoIds.length &&
      (!q.issueId ||
        (await db.plantIssue.count({
          where: { id: q.issueId, plantInstanceId },
        }))) &&
      (!q.propagationId ||
        (await db.propagationEvent.count({
          where: {
            id: q.propagationId,
            collectionId,
            OR: [
              { parents: { some: { parentPlantInstanceId: plantInstanceId } } },
              { children: { some: { childPlantInstanceId: plantInstanceId } } },
            ],
          },
        })))
    )
  }
  if (op === 'media.suggestions.create') {
    const q = s.observation.parse(input)
    if (!(await valid(q))) return fail(404, 'evidence_unavailable')
    return db.note.create({
      data: {
        ...note,
        note: JSON.stringify({
          photoIds: q.photoIds,
          issueId: q.issueId,
          propagationId: q.propagationId,
          finding: q.finding,
          uncertainty: q.uncertainty,
          recommendation: q.recommendation,
        }),
      },
      select: { id: true },
    })
  }
  const items = []
  for (const n of await db.note.findMany({
    where: note,
    take: 20,
    orderBy: { createdAt: 'desc' },
  })) {
    try {
      const x = s.observations.shape.items.element.safeParse({
        ...JSON.parse(n.note),
        id: n.id,
        createdAt: n.createdAt.toISOString(),
      })
      if (x.success && (await valid(x.data))) items.push(x.data)
    } catch {
      continue
    }
  }
  return { items }
}
