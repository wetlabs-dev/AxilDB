import { photoDetails } from './photo-details'
import type { Prisma } from '@prisma/client'
import { prisma } from '../prisma'
import type { IntegrationContext } from './authorization'
import { operations } from './registry'
import { collectionContext, requireCollectionScope, liveContext } from './mutations'
import { migrationOutboundHeld } from '../migration-hold'
import { requestHash } from './mutations'
import { IntegrationError, fail } from './contracts'
import { documentReport, verifyManifest } from './reports'
import { reportAccess } from './report-access'
import * as s from './media-contracts'
import { createHash } from 'node:crypto'
type DB = Prisma.TransactionClient
const operation = 'documents.artifacts.queue'
const store = (db: DB) => db.integrationMutationPreview
const owner = (ctx: IntegrationContext, collectionId: string) => ({
  operation,
  collectionId,
  userId: ctx.user.id,
  authorizationId: ctx.authorizationId,
})
async function scope(db: DB, ctx: IntegrationContext, input: ReturnType<typeof s.generate.parse>) {
  await collectionContext(db, ctx, input.collectionId, 'GARDENER')
  await requireCollectionScope(
    db,
    ctx,
    operations.find((o) => o.id === operation)!,
    input.collectionId
  )
  await reportAccess(db, ctx, 'documents.report.generate', input)
}
type JobReview = {
  status: string
  predecessorId?: string
  failure?: string
  photoIds?: string[]
  file?: ReturnType<typeof s.binary.parse>
  manifest?: ReturnType<typeof s.preview.parse>['manifest']
  columns?: string[]
}

export async function queueAccess(db: DB, ctx: IntegrationContext, input: Record<string, unknown>) {
  const { idempotencyKey: _key, predecessorId, ...q } = s.queue.parse(input)
  await scope(db, ctx, q)
  if (predecessorId) {
    await requireCollectionScope(
      db,
      ctx,
      operations.find((o) => o.id === 'documents.artifacts.read')!,
      q.collectionId
    )
    const previous = await store(db).findFirst({
      where: { ...owner(ctx, q.collectionId), id: predecessorId },
      select: { parameters: true },
    })
    if (!previous) return fail(404, 'document_unavailable')
    const { previewHash: _previous, ...prior } = s.generate.parse(previous.parameters)
    const { previewHash: _current, ...next } = q
    if (requestHash(prior) !== requestHash(next)) return fail(409, 'selection_changed')
  }
}

export async function artifacts(
  db: DB,
  ctx: IntegrationContext,
  op: string,
  input: Record<string, unknown>
) {
  const collectionId = String(input.collectionId),
    where = owner(ctx, collectionId)
  if (op === operation) {
    const { idempotencyKey: _key, predecessorId, ...q } = s.queue.parse(input)
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
      'artifacts:' + collectionId
    },0))`
    if (
      (await store(db).count({
        where: { operation, collectionId, expiresAt: { gt: new Date() } },
      })) >= 30
    )
      return fail(409, 'document_quota')
    return store(db).create({
      data: {
        ...where,
        stateHash: q.previewHash,
        parameters: q,
        review: { status: 'queued', predecessorId: predecessorId ?? null },
        expiresAt: new Date(Date.now() + 604800000),
      },
      select: { id: true },
    })
  }
  const list = op === 'documents.artifacts.list'
  const { cursor, limit } = list ? s.libraryQuery.parse(input) : { cursor: undefined, limit: 1 }
  const anchor = cursor
    ? await store(db).findFirst({
        where: { ...where, id: cursor },
        select: { createdAt: true, id: true },
      })
    : null
  if (cursor && !anchor) return fail(404, 'document_unavailable')
  const rows = await store(db).findMany({
    where: {
      ...where,
      ...(anchor
        ? {
            OR: [
              { createdAt: { lt: anchor.createdAt } },
              { createdAt: anchor.createdAt, id: { lt: anchor.id } },
            ],
          }
        : list
        ? {}
        : { id: String(input.artifactId) }),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    select: {
      id: true,
      parameters: true,
      createdAt: true,
      expiresAt: true,
      consumedAt: true,
      deniedAt: true,
    },
  })
  const items = []
  for (const row of rows.slice(0, limit)) {
    const parsed = s.generate.safeParse(row.parameters)
    if (!parsed.success || parsed.data.collectionId !== collectionId) {
      if (list) continue
      return fail(409, 'invalid_document')
    }
    const { previewHash, ...options } = parsed.data
    const q = parsed.data
    try {
      await scope(db, ctx, q)
    } catch (error) {
      if (list && error instanceof IntegrationError && error.status < 500) continue
      throw error
    }
    if (op === 'documents.artifacts.cancel') {
      const result = await store(db).updateMany({
        where: {
          ...where,
          id: row.id,
          consumedAt: null,
          deniedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { deniedAt: new Date() },
      })
      if (!result.count) return fail(409, 'already_processed')
      return { id: row.id }
    }
    const expired = row.expiresAt <= new Date()
    const review = (
      await store(db).findUniqueOrThrow({
        where: { id: row.id },
        select: { review: true },
      })
    ).review as JobReview
    const status = expired ? 'expired' : row.deniedAt ? 'cancelled' : review.status
    if (status === 'completed') {
      try {
        // Old health PDFs have no record-level audience evidence.
        if (!review.manifest && ['health', 'dossier', 'care'].includes(q.kind))
          return fail(409, 'new_preview_required')
        await verifyManifest(db, ctx, collectionId, review.manifest ?? [])
      } catch (error) {
        if (list && error instanceof IntegrationError && error.status < 500) continue
        throw error
      }
    }
    if (op === 'documents.artifacts.download') {
      if (!review?.file || status !== 'completed' || row.expiresAt <= new Date())
        return fail(409, 'document_unavailable')
      if (q.includePhotos && !review.manifest) {
        const records = await photoDetails(db, collectionId)
        const photoIds = review.photoIds
        if (
          !photoIds ||
          photoIds.some((id) => records.get(id)?.archived) ||
          (await db.photo.count({
            where: {
              collectionId,
              id: { in: photoIds },
              moderationStatus: 'APPROVED',
              nsfwFlagged: false,
              entityType: 'PLANT_INSTANCE',
              entityId: { in: q.plantInstanceIds },
            },
          })) !== photoIds.length
        )
          return fail(409, 'document_evidence_changed')
      }
      if (
        Buffer.byteLength(review.file.data, 'base64') !== review.file.bytes ||
        review.file.bytes > 3000000 ||
        createHash('sha256').update(Buffer.from(review.file.data, 'base64')).digest('hex') !==
          review.file.sha256
      )
        return fail(409, 'checksum_mismatch')
      return review.file
    }
    items.push({
      id: row.id,
      status,
      options,
      predecessorId: review.predecessorId ?? null,
      failure: status === 'failed' ? review.failure ?? 'Request a fresh preview and retry.' : null,
      manifest: status === 'completed' ? review.manifest ?? [] : [],
      columns: status === 'completed' ? review.columns ?? [] : [],
      mimeType: expired ? null : review.file?.mimeType ?? null,
      kind: q.kind,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      sha256: expired ? null : review.file?.sha256 ?? null,
      bytes: expired ? null : review.file?.bytes ?? null,
      previewHash,
      plantInstanceIds: q.plantInstanceIds,
    })
  }
  if (list) return { items, nextCursor: rows.length > limit ? rows[limit - 1].id : null }
  return items[0] ?? fail(404, 'document_unavailable')
}
// A skipped lock is the lease. Process loss rolls the transaction back to queued.
export async function drainDocument() {
  if (process.env.AXILDB_EXTERNAL_API_ENABLED === 'false' || (await migrationOutboundHeld())) return
  await prisma.$transaction(
    async (db) => {
      const [job] = await db.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "IntegrationMutationPreview" WHERE operation=${operation} AND "consumedAt" IS NULL AND "deniedAt" IS NULL AND "expiresAt">now() ORDER BY "createdAt",id LIMIT 1 FOR UPDATE SKIP LOCKED`
      if (!job) return
      const row = await store(db).findUniqueOrThrow({ where: job })
      const predecessorId = (row.review as JobReview).predecessorId ?? null
      await db.$executeRaw`SAVEPOINT render_artifact`
      try {
        const auth = await db.integrationAuthorization.findUniqueOrThrow({
          where: { id: row.authorizationId },
          include: { user: { select: { id: true, email: true, role: true } } },
        })
        if (auth.userId !== row.userId) throw Error()
        const ctx = await liveContext(db, {
          authorizationId: auth.id,
          clientId: auth.clientId,
          user: auth.user,
          disabledOperations: [],
          grants: {},
          maxPermissions: [],
        })
        const q = s.generate.parse(row.parameters)
        if (q.collectionId !== row.collectionId || q.previewHash !== row.stateHash) throw Error()
        await scope(db, ctx, q)
        const collection = await db.collection.findUniqueOrThrow({
          where: { id: row.collectionId },
        })
        const { previewHash, ...params } = q
        const preview = s.preview.parse(
          await documentReport(db, ctx, collection, 'documents.report.preview', params)
        )
        if (previewHash !== preview.previewHash) return fail(409, 'preview_changed')
        const file = s.binary.parse(
          await documentReport(db, ctx, collection, 'documents.report.generate', q)
        )
        await store(db).update({
          where: job,
          data: {
            consumedAt: new Date(),
            review: {
              status: 'completed',
              predecessorId,
              file,
              photoIds: preview.photoIds,
              template: 2,
              manifest: preview.manifest ?? [],
              columns: preview.columns ?? [],
            },
          },
        })
      } catch (error) {
        const failure =
          error instanceof IntegrationError && error.code === 'preview_changed'
            ? 'Sources changed. Review a fresh preview.'
            : error instanceof IntegrationError && error.status === 413
            ? 'Reduce the selection and preview again.'
            : error instanceof IntegrationError && [403, 404].includes(error.status)
            ? 'Check access to the selected records before retrying.'
            : 'Rendering failed. Request a fresh preview and retry.'
        await db.$executeRaw`ROLLBACK TO SAVEPOINT render_artifact`
        await store(db).update({
          where: job,
          data: { consumedAt: new Date(), review: { status: 'failed', failure, predecessorId } },
        })
      }
    },
    { timeout: 30000, isolationLevel: 'RepeatableRead' }
  )
}
