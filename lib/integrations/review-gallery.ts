import { Prisma } from '@prisma/client'
import type { Photo } from '@prisma/client'
import type { DB, Context } from './record-contracts'
import type { Proposal } from './record-review'
import { requestHash } from './mutations'
import { fail } from './contracts'
import { jpeg, binary, safePhoto } from './media'
import { lockPhotoTarget, framePhoto, specimenTypeImpact, applySpecimenType } from '../specimen-photos'
import { eventStatus, photoDetails } from './photo-details'
import { saveRevision } from './photo-revisions'
import * as s from './review-gallery-contracts'
import { evidencePage } from './gallery-evidence'

type Query = ReturnType<typeof s.find.parse>
type Owner = { collectionId: string; entityId: string; entityType: string; photoId: string }
type Row = Pick<
  Photo,
  | 'caption'
  | 'entityType'
  | 'entityId'
  | 'isCover'
  | 'isType'
  | 'cropX'
  | 'cropY'
  | 'cropWidth'
  | 'cropHeight'
  | 'focalX'
  | 'focalY'
  | 'createdAt'
  | 'source'
> & {
  photoId: string
  ownUpload: boolean
  plantInstanceId: string | null
  plantId: string | null
  plantDefinitionId: string
}

// Rank the eligible rows only. Never accept a cursor outside the caller's current selection.
// The three joins are explicit because Photo's owner is polymorphic.
async function catalog(db: DB, ctx: Context, q: Query, exactId?: string) {
  const {
    collectionId,
    entityType,
    entityId,
    plantInstanceId,
    archive,
    order,
    cursor,
    ownUploadsOnly,
    limit,
  } = q
  if (entityId && !entityType) return fail(400, 'owner_type_required')
  if (plantInstanceId && entityType === 'PLANT_DEFINITION') return fail(400, 'invalid_owner')
  const docs = await photoDetails(db, collectionId)
  const archived = [...docs].filter(([, v]) => v.archived).map(([id]) => id)
  const sort =
    order === 'accession'
      ? Prisma.sql`i."plantId" ASC NULLS LAST, p."createdAt" DESC,p.id DESC`
      : order === 'newest'
      ? Prisma.sql`p."createdAt" DESC,p.id DESC`
      : Prisma.sql`p."createdAt" ASC,p.id ASC`
  const anchor = cursor?.split('.')[0]
  const key = (r: Row) =>
    r.photoId +
    '.' +
    requestHash([
      ctx.authorizationId,
      collectionId,
      entityType,
      entityId,
      plantInstanceId,
      archive,
      order,
      ownUploadsOnly,
      r.photoId,
      r.plantId,
      r.createdAt,
    ])
  const rows = await db.$queryRaw<Row[]>`
    WITH eligible AS (
      SELECT p.id AS "photoId",p."entityType",p."entityId",p."createdAt",p.caption,p.source,
        p."isCover",p."isType",p."cropX",p."cropY",p."cropWidth",p."cropHeight",p."focalX",p."focalY",
        COALESCE(p."uploadedByUserId"=${ctx.user.id},FALSE) AS "ownUpload",
        i.id AS "plantInstanceId",i."plantId",d.id AS "plantDefinitionId",
        row_number() OVER (ORDER BY ${sort})::int AS n
      FROM "Photo" p
      LEFT JOIN "BloomEvent" b ON p."entityType"='BLOOM_EVENT' AND p."entityId"=b.id AND b."collectionId"=p."collectionId"
      LEFT JOIN "PlantInstance" i ON i."collectionId"=p."collectionId"
        AND i.id=CASE WHEN p."entityType"='PLANT_INSTANCE' THEN p."entityId" ELSE b."plantInstanceId" END
      JOIN "PlantDefinition" d ON d."collectionId"=p."collectionId"
        AND d.id=CASE WHEN p."entityType"='PLANT_DEFINITION' THEN p."entityId" ELSE i."plantDefinitionId" END
      WHERE p."collectionId"=${collectionId} AND p."moderationStatus"='APPROVED' AND p."nsfwFlagged"=FALSE
        ${entityType ? Prisma.sql`AND p."entityType"=${entityType}` : Prisma.empty}
        ${entityId ? Prisma.sql`AND p."entityId"=${entityId}` : Prisma.empty}
        ${plantInstanceId ? Prisma.sql`AND i.id=${plantInstanceId}` : Prisma.empty}
        ${exactId ? Prisma.sql`AND p.id=${exactId}` : Prisma.empty}
        ${ownUploadsOnly ? Prisma.sql`AND p."uploadedByUserId"=${ctx.user.id}` : Prisma.empty}
        ${
          archive === 'both'
            ? Prisma.empty
            : Prisma.sql`AND (p.id=ANY(${archived}::text[]))=${archive === 'archived'}`
        }
    )
    SELECT * FROM eligible
    ${anchor ? Prisma.sql`WHERE n >= (SELECT n FROM eligible WHERE "photoId"=${anchor})` : Prisma.empty}
    ORDER BY n LIMIT ${limit + (anchor ? 2 : 1)}
  `
  if (cursor !== undefined) {
    if (!anchor || !rows.length || key(rows[0]) !== cursor) return fail(400, 'invalid_cursor')
    rows.shift()
  }
  return {
    nextCursor: rows.length > limit ? key(rows[limit - 1]) : null,
    items: rows.slice(0, limit).map((r) => {
      const {
        photoId,
        entityType,
        entityId,
        plantInstanceId,
        plantId,
        plantDefinitionId,
        caption,
        source,
        isType,
        isCover,
        createdAt,
        ownUpload,
        cropX,
        cropY,
        cropWidth,
        cropHeight,
        focalX,
        focalY,
      } = r
      const item = {
        photoId,
        entityType,
        entityId,
        plantInstanceId,
        plantId,
        plantDefinitionId,
        caption,
        source,
        isType,
        isCover,
        uploadedAt: createdAt.toISOString(),
        ownUpload,
        framing: { cropX, cropY, cropWidth, cropHeight, focalX, focalY },
        archived: docs.get(photoId)?.archived === true,
      }
      return { ...item, version: requestHash(item) }
    }),
  }
}
async function resolve(db: DB, ctx: Context, p: Owner) {
  const { collectionId, entityType, entityId, photoId } = p
  const { items } = await catalog(
    db,
    ctx,
    s.find.parse({ collectionId, entityType, entityId, limit: 1, archive: 'both' }),
    photoId
  )
  if (!items.length) return fail(404, 'photo_unavailable')
  return items[0]
}
async function history(db: DB, ctx: Context, p: ReturnType<typeof s.history.parse>) {
  const { collectionId, photoId, beforeId, limit } = p
  const item = await resolve(db, ctx, p)
  const where = {
    collectionId,
    entityType: 'PHOTO',
    entityId: photoId,
    action: { startsWith: 'PHOTO_REVISION_' },
  }
  const before = beforeId
    ? await db.auditLog.findFirst({ where: { ...where, id: beforeId }, select: { createdAt: true } })
    : null
  if (beforeId && !before) return fail(400, 'invalid_cursor')
  const rows = await db.auditLog.findMany({
    where: {
      ...where,
      ...(before
        ? {
            OR: [
              { createdAt: { lt: before.createdAt } },
              { createdAt: before.createdAt, id: { lt: beforeId } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    select: { id: true, userId: true, createdAt: true, action: true, metadata: true },
  })
  const items = []
  for (const row of rows.slice(0, limit)) {
    const rev = s.revision.parse(JSON.parse(row.metadata ?? '{}'))
    if (rev.entityId !== item.entityId || rev.entityType !== item.entityType) continue
    for (const value of [rev.before, rev.after]) {
      const link = value.details?.event
      if (
        link &&
        (!item.plantInstanceId ||
          (await eventStatus(db, collectionId, item.plantInstanceId, link, ctx.user.id)) === 'UNAVAILABLE')
      )
        delete value.details?.event
    }
    items.push({
      ...rev,
      revisionId: row.id,
      recordedAt: row.createdAt.toISOString(),
      byCurrentUser: row.userId === ctx.user.id,
      action: row.action.slice('PHOTO_REVISION_'.length),
    })
  }
  return { items, nextBeforeId: rows.length > limit ? rows[limit - 1].id : null }
}
export async function read(db: DB, ctx: Context, op: string, input: unknown) {
  if (op === 'gallery.search') return catalog(db, ctx, s.find.parse(input))
  if (op === 'gallery.history.read') return history(db, ctx, s.history.parse(input))
  if (op === 'gallery.evidence.read') return evidencePage(db, ctx, s.evidence.parse(input))
  if (op !== 'gallery.image.read') return fail(400, 'invalid_operation')
  const q = s.image.parse(input)
  const item = await resolve(db, ctx, q)
  if (item.archived) return fail(404, 'photo_unavailable')
  const photo = await db.photo.findFirstOrThrow({
    where: {
      collectionId: q.collectionId,
      id: q.photoId,
      entityType: q.entityType,
      entityId: q.entityId,
      ...safePhoto,
    },
    select: { filename: true, path: true },
  })
  return binary(await jpeg(photo, { thumbnail: 256, review: 960, detail: 1800 }[q.size]), 'image/jpeg')
}
export async function review(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  if (op === 'gallery.framing.edit') {
    const q = s.framing.parse(input)
    const { collectionId, entityId, entityType, photoId, framing } = q
    const { cropX: x, cropY: y, cropWidth: w, cropHeight: h, focalX, focalY } = framing
    if (
      (focalX === null) !== (focalY === null) ||
      ([x, y, w, h].some((v) => v !== null) &&
        (x === null ||
          y === null ||
          w === null ||
          h === null ||
          w <= 0 ||
          h <= 0 ||
          x + w > 100 ||
          y + h > 100))
    )
      return fail(400, 'invalid_frame')
    await lockPhotoTarget(db, collectionId, entityType, entityId)
    const item = await resolve(db, ctx, q)
    if (item.archived || item.version !== q.expectedVersion) return fail(409, 'photo_changed')
    return {
      state: item,
      summary: [
        entityType + ' · ' + entityId,
        'Previous framing · ' + JSON.stringify(item.framing),
        'Cover · ' + item.isCover + ' · Type · ' + item.isType,
      ],
      warnings: [
        'Changes how this photo is displayed wherever it is used. The uploaded file stays unchanged.',
        item.ownUpload ? 'Your upload' : 'Another contributor’s photo or unknown uploader',
      ],
      save: async () => {
        await framePhoto(db, collectionId, { id: photoId, entityType, entityId }, framing, true)
        await saveRevision(
          db,
          collectionId,
          ctx.user.id,
          { id: photoId, entityType, entityId },
          'FRAMING',
          q.reason,
          { framing: item.framing },
          { framing }
        )
        return { id: photoId }
      },
    }
  }
  if (op !== 'gallery.type.choose') return fail(400, 'invalid_operation')
  const q = s.typeChoice.parse(input)
  const { collectionId, plantInstanceId, photoId } = q
  const entityType = 'PLANT_INSTANCE'
  const item = await resolve(db, ctx, { collectionId, entityId: plantInstanceId, entityType, photoId })
  if (item.archived || item.version !== q.expectedVersion) return fail(409, 'photo_changed')
  const impact = await specimenTypeImpact(db, collectionId, photoId, true)
  const { plantDefinitionId, siblings, affected } = impact
  if (siblings.length > 100) return fail(413, 'too_many_siblings')
  if (
    plantDefinitionId !== item.plantDefinitionId ||
    !siblings.some((p) => p.id === plantInstanceId && p.status === 'ACTIVE')
  )
    return fail(409, 'inactive_accession')
  if (affected.length > 50 || affected.some((p) => p.nsfwFlagged || p.moderationStatus !== 'APPROVED'))
    return fail(409, 'review_type_in_application')
  return {
    state: { item, siblings, affected },
    summary: [
      'Definition · ' + plantDefinitionId,
      'Sibling accessions · ' + siblings.map((p) => p.plantId + ' (' + p.id + ')').join(', '),
      ...affected.map(
        (p) =>
          p.id +
          ' · ' +
          p.entityId +
          ' · ' +
          (p.uploadedByUserId === ctx.user.id ? 'Own' : 'Other or unknown') +
          ' · Cover stays ' +
          p.isCover +
          ' · Type ' +
          p.isType +
          ' → ' +
          (p.id === photoId)
      ),
    ],
    warnings: [
      'Replaces the specimen type selection across this definition. Existing covers, original uploads and separate definition photos stay unchanged.',
    ],
    save: async () => {
      await applySpecimenType(db, impact)
      for (const photo of affected) {
        const isType = photo.id === photoId
        if (isType === photo.isType) continue
        await saveRevision(
          db,
          collectionId,
          ctx.user.id,
          photo,
          'TYPE',
          q.reason,
          { isType: photo.isType },
          { isType }
        )
      }
      return { id: photoId }
    },
  }
}
