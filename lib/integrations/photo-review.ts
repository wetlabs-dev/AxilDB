import { saveRevision } from './photo-revisions'
import { eventStatus, namespace, photoDetails, eventTarget } from './photo-details'
import type { Prisma } from '@prisma/client'
import { lockPhotoTarget, selectCoverWithinTransaction } from '../specimen-photos'
import { requestHash, collectionContext, requireCollectionScope } from './mutations'
import { operations } from './registry'
import { fail } from './contracts'
import { publicBaseUrl } from './config'
import type { IntegrationContext } from './authorization'
import { metadata } from './media-contracts'
type DB = Prisma.TransactionClient
const operation = 'media.metadata.commit'
const params = metadata.omit({ idempotencyKey: true })
async function plan(db: DB, ctx: IntegrationContext, q: ReturnType<typeof params.parse>) {
  const { collectionId, plantInstanceId: entityId, edits } = q
  const { collection } = await photoReviewAccess(db, ctx, q)
  const groups = [...new Set(edits.map((e) => e.plantInstanceId ?? entityId))].sort()
  if (new Set(edits.map((e) => e.photoId)).size !== edits.length) return fail(400, 'duplicate_photo')
  if (groups.length > 1 || groups[0] !== entityId) {
    const summary: string[] = []
    const snapshots: string[] = []
    for (const plantInstanceId of groups) {
      const group = await plan(db, ctx, {
        collectionId,
        plantInstanceId,
        reason: q.reason,
        edits: edits.filter((e) => (e.plantInstanceId ?? entityId) === plantInstanceId),
      })
      snapshots.push(group.stateHash)
      summary.push(...group.summary)
    }
    return { summary, stateHash: requestHash([summary, q, snapshots]) }
  }
  const entityType = 'PLANT_INSTANCE'
  if (edits.filter((e) => e.cover).length > 1 || edits.some((e) => Object.keys(e).length === 1))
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
    select: { id: true, caption: true, source: true, isCover: true, isType: true },
    orderBy: { id: 'asc' },
  })
  if (photos.length !== edits.length) return fail(404, 'photo_unavailable')
  const summary = [
    ...(q.reason ? [q.reason] : []),
    plant.plantId + ' · ' + edits.length + ' selected · ' + collection.visibility,
  ]
  if (edits.some((e) => e.cover)) {
    const current = await db.photo.findMany({
      where: { entityId, entityType, collectionId, isCover: true },
      select: { id: true },
    })
    if (current.some((p) => !ids.includes(p.id))) return fail(409, 'include_existing_cover')
  }
  const records = await photoDetails(db, collectionId)
  const snapshots = photos.map((p) => records.get(p.id) ?? null)
  for (const photo of photos) {
    const next = edits.find((e) => e.photoId === photo.id)!
    const current = records.get(photo.id) ?? {}
    if (records.has(photo.id))
      for (const permission of [
        'media.details.read',
        ...operations.find((o) => o.id === 'media.details.read')!.dependencies!,
      ])
        await requireCollectionScope(db, ctx, operations.find((o) => o.id === permission)!, collectionId)
    const revised = { ...current, ...next.details }
    const oldLink =
      current.event && (await eventStatus(db, collectionId, entityId, current.event, ctx.user.id))
    const prior = oldLink === 'UNAVAILABLE' ? { ...current, event: 'Unavailable link' } : current
    if (revised.event) await eventTarget(db, collectionId, entityId, revised.event, ctx.user.id)
    if (revised.archived && photo.isType) return fail(409, 'choose_new_type')
    if (revised.archived && (next.cover || (photo.isCover && !edits.some((e) => e.cover))))
      return fail(409, 'choose_new_cover')
    summary.push(photo.id + ' · documentation ' + JSON.stringify(prior) + ' → ' + JSON.stringify(revised))
    summary.push(
      photo.id +
        ' · ' +
        JSON.stringify({
          caption: photo.caption,
          source: photo.source,
          cover: photo.isCover,
          type: photo.isType,
        }) +
        ' → ' +
        JSON.stringify({
          caption: next.caption === undefined ? photo.caption : next.caption,
          source: next.source === undefined ? photo.source : next.source,
          type: photo.isType,
          cover: edits.some((e) => e.cover) ? !!next.cover : photo.isCover,
        })
    )
  }
  return { summary, stateHash: requestHash([summary, q, snapshots]) }
}
export async function reviewPhotos(db: DB, ctx: IntegrationContext, id: string) {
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
    const { idempotencyKey: _key, ...parameters } = metadata.parse(input)
    const { collectionId } = parameters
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
  if (!row.approvedAt || row.collectionId !== input.collectionId) return fail(409, 'approval_required')
  const records = await photoDetails(db, q.collectionId)
  if (records.size + q.edits.filter((e) => e.details && !records.has(e.photoId)).length > 5000)
    return fail(409, 'documentation_capacity')
  const former = await db.photo.findMany({
    where: { collectionId: q.collectionId, id: { in: q.edits.map((e) => e.photoId) } },
    select: { id: true, entityType: true, entityId: true, caption: true, source: true, isCover: true },
  })
  for (const e of q.edits) {
    if (e.details) {
      const key = {
        collectionId: q.collectionId,
        entityType: namespace,
        entityId: e.photoId,
      }
      const note = JSON.stringify({ ...records.get(e.photoId), ...e.details })
      if (records.has(e.photoId)) await db.note.updateMany({ where: key, data: { note } })
      else await db.note.create({ data: { ...key, note } })
    }
    if (e.caption !== undefined || e.source !== undefined)
      await db.photo.update({
        where: { id: e.photoId },
        data: { caption: e.caption, source: e.source },
      })
    if (e.cover) await selectCoverWithinTransaction(db, q.collectionId, e.photoId)
  }
  for (const photo of former) {
    const edit = q.edits.find((e) => e.photoId === photo.id)!
    const changedCover = q.edits.some(
      (e) => e.cover && (e.plantInstanceId ?? q.plantInstanceId) === photo.entityId
    )
    const before = {
      caption: photo.caption,
      source: photo.source,
      isCover: photo.isCover,
      details: records.get(photo.id) ?? {},
    }
    const after = {
      caption: edit.caption === undefined ? photo.caption : edit.caption,
      source: edit.source === undefined ? photo.source : edit.source,
      isCover: changedCover ? !!edit.cover : photo.isCover,
      details: { ...before.details, ...edit.details },
    }
    if (requestHash(before) !== requestHash(after))
      await saveRevision(
        db,
        q.collectionId,
        ctx.user.id,
        photo,
        'METADATA',
        q.reason ?? 'Approved uploader documentation edit',
        before,
        after
      )
  }
  await db.integrationMutationPreview.update({
    where: { id },
    data: { consumedAt: new Date() },
  })
  return { id }
}

export async function photoReviewAccess(db: DB, ctx: IntegrationContext, input: unknown) {
  const { collectionId, edits } = params.parse(input)
  const op = operations.find((o) => o.id === operation)!
  for (const key of [operation, ...op.dependencies!])
    await requireCollectionScope(db, ctx, operations.find((o) => o.id === key)!, collectionId)
  if (edits.some((e) => e.details || e.plantInstanceId)) {
    for (const id of [
      'media.details.read',
      ...operations.find((o) => o.id === 'media.details.read')!.dependencies!,
    ])
      await requireCollectionScope(db, ctx, operations.find((o) => o.id === id)!, collectionId)
  }
  return collectionContext(db, ctx, collectionId, 'GARDENER')
}
