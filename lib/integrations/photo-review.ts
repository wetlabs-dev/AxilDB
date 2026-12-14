import type { Prisma } from '@prisma/client'
import {
  lockPhotoTarget,
  selectCoverWithinTransaction,
} from '../specimen-photos'
import {
  requestHash,
  collectionContext,
  requireCollectionScope,
} from './mutations'
import { operations } from './registry'
import { fail } from './contracts'
import { publicBaseUrl } from './config'
import type { IntegrationContext } from './authorization'
import { metadata } from './media-contracts'
type DB = Prisma.TransactionClient
const operation = 'media.metadata.commit'
const params = metadata.omit({ idempotencyKey: true })
async function plan(
  db: DB,
  ctx: IntegrationContext,
  q: ReturnType<typeof params.parse>
) {
  const { collectionId, plantInstanceId: entityId, edits } = q
  const op = operations.find((o) => o.id === operation)!
  for (const key of [operation, ...op.dependencies!])
    await requireCollectionScope(
      db,
      ctx,
      operations.find((o) => o.id === key)!,
      collectionId
    )
  const { collection } = await collectionContext(
    db,
    ctx,
    collectionId,
    'GARDENER'
  )
  const entityType = 'PLANT_INSTANCE'
  if (
    edits.filter((e) => e.cover).length > 1 ||
    edits.some((e) => Object.keys(e).length === 1)
  )
    return fail(400, 'invalid_edits')
  await lockPhotoTarget(db, collectionId, entityType, entityId)
  const plant = await db.plantInstance.findFirstOrThrow({
    where: { collectionId, id: entityId, status: 'ACTIVE' },
  })
  const ids = edits.map((e) => e.photoId)
  const photos = await db.photo.findMany({
    where: {
      collectionId,
      entityType,
      entityId,
      id: { in: ids },
      moderationStatus: 'APPROVED',
      nsfwFlagged: false,
      uploadedByUserId: ctx.user.id,
    },
    select: { id: true, caption: true, source: true, isCover: true },
    orderBy: { id: 'asc' },
  })
  if (photos.length !== edits.length) return fail(404, 'photo_unavailable')
  const summary = [
    plant.plantId +
      ' · ' +
      edits.length +
      ' selected · ' +
      collection.visibility,
  ]
  if (edits.some((e) => e.cover)) {
    const current = await db.photo.findMany({
      where: { entityId, entityType, collectionId, isCover: true },
      select: { id: true },
    })
    if (current.some((p) => !ids.includes(p.id)))
      return fail(409, 'include_existing_cover')
  }
  for (const photo of photos) {
    const next = edits.find((e) => e.photoId === photo.id)!
    summary.push(
      photo.id +
        ' · ' +
        JSON.stringify({
          caption: photo.caption,
          source: photo.source,
          cover: photo.isCover,
        }) +
        ' → ' +
        JSON.stringify({
          caption: next.caption === undefined ? photo.caption : next.caption,
          source: next.source === undefined ? photo.source : next.source,
          cover: edits.some((e) => e.cover) ? !!next.cover : photo.isCover,
        })
    )
  }
  return { summary, stateHash: requestHash([summary, q]) }
}
export async function reviewPhotos(
  db: DB,
  ctx: IntegrationContext,
  id: string
) {
  const row = await db.integrationMutationPreview.findFirstOrThrow({
    where: {
      id,
      operation,
      authorizationId: ctx.authorizationId,
      userId: ctx.user.id,
    },
  })
  const q = params.parse(row.parameters)
  if (
    row.collectionId !== q.collectionId ||
    row.deniedAt ||
    row.consumedAt ||
    row.expiresAt <= new Date() ||
    (await plan(db, ctx, q)).stateHash !== row.stateHash
  )
    return fail(409, 'review_changed')
  return { row, q }
}
export async function photoChange(
  db: DB,
  ctx: IntegrationContext,
  op: string,
  input: Record<string, unknown>
) {
  if (op === 'media.metadata.preview') {
    const { plantInstanceId, collectionId, edits } = metadata.parse(input)
    const parameters = { plantInstanceId, collectionId, edits }
    const { summary, stateHash } = await plan(db, ctx, parameters)
    const expiresAt = new Date(Date.now() + 600000)
    const row = await db.integrationMutationPreview.create({
      data: {
        collectionId,
        parameters,
        operation,
        stateHash,
        authorizationId: ctx.authorizationId,
        userId: ctx.user.id,
        expiresAt,
        review: {
          purpose: 'PHOTOS',
          summary,
          warnings: [
            'The collection audience may see these captions, source credits and representative photo. No file or observation will be removed.',
          ],
        },
      },
    })
    return {
      previewId: row.id,
      approvalUrl: publicBaseUrl() + '/account/integrations/review/' + row.id,
      expiresAt: expiresAt.toISOString(),
    }
  }
  const id = String(input.previewId)
  await db.$queryRaw`SELECT id FROM "IntegrationMutationPreview" WHERE id=${id} FOR UPDATE`
  const { row, q } = await reviewPhotos(db, ctx, id)
  if (!row.approvedAt || row.collectionId !== input.collectionId)
    return fail(409, 'approval_required')
  for (const e of q.edits) {
    if (e.caption !== undefined || e.source !== undefined)
      await db.photo.update({
        where: { id: e.photoId },
        data: { caption: e.caption, source: e.source },
      })
    if (e.cover)
      await selectCoverWithinTransaction(db, q.collectionId, e.photoId)
  }
  await db.integrationMutationPreview.update({
    where: { id },
    data: { consumedAt: new Date() },
  })
  return { id }
}
