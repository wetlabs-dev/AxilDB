import {photoDetails} from './photo-details'
import type { Prisma } from '@prisma/client'
import { prisma } from '../prisma'
import type { IntegrationContext } from './authorization'
import { operations } from './registry'
import {
  collectionContext,
  requireCollectionScope,
  liveContext,
} from './mutations'
import { fail } from './contracts'
import { documentReport } from './reports'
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
async function scope(
  db: DB,
  ctx: IntegrationContext,
  input: ReturnType<typeof s.generate.parse>
) {
  await collectionContext(db, ctx, input.collectionId, 'GARDENER')
  await requireCollectionScope(
    db,
    ctx,
    operations.find((o) => o.id === operation)!,
    input.collectionId
  )
  await reportAccess(db, ctx, 'documents.report.generate', input)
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
    const { idempotencyKey: _key, ...q } = s.queue.parse(input)
    await scope(db, ctx, q)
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
        review: { status: 'queued' },
        expiresAt: new Date(Date.now() + 604800000),
      },
      select: { id: true },
    })
  }
  const list = op === 'documents.artifacts.list'
  const rows = await store(db).findMany({
    where: { ...where, ...(list ? {} : { id: String(input.artifactId) }) },
    orderBy: { createdAt: 'desc' },
    take: list ? 20 : 1,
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
  for (const row of rows) {
    const q = s.generate.parse(row.parameters)
    try {
      await scope(db, ctx, q)
    } catch (error) {
      if (list) continue
      throw error
    }
    if (op === 'documents.artifacts.cancel') {
      const result = await store(db).updateMany({
        where: { ...where, id: row.id, consumedAt: null, deniedAt: null },
        data: { deniedAt: new Date(), review: { status: 'cancelled' } },
      })
      if (!result.count) return fail(409, 'already_processed')
      return { id: row.id }
    }
    const expired = row.expiresAt <= new Date()
    const review = expired
      ? null
      : ((
          await store(db).findUniqueOrThrow({
            where: { id: row.id },
            select: { review: true },
          })
        ).review as {
          photoIds?:string[]
          status: string
          file?: ReturnType<typeof s.binary.parse>
        })
    if (op === 'documents.artifacts.download') {
      if (!review?.file || review.status !== 'completed')
        return fail(409, 'document_unavailable')
      if(q.includePhotos){
        const records=await photoDetails(db,collectionId)
        const photoIds=review.photoIds
        if(!photoIds||photoIds.some(id=>records.get(id)?.archived)||await db.photo.count({where:{collectionId,id:{in:photoIds},moderationStatus:'APPROVED',nsfwFlagged:false,entityType:'PLANT_INSTANCE',entityId:{in:q.plantInstanceIds}}})!==photoIds.length)return fail(409,'document_evidence_changed')
      }
      if (
        createHash('sha256')
          .update(Buffer.from(review.file.data, 'base64'))
          .digest('hex') !== review.file.sha256
      )
        return fail(409, 'checksum_mismatch')
      return review.file
    }
    items.push({
      id: row.id,
      status: review?.status ?? 'expired',
      kind: q.kind,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      sha256: review?.file?.sha256 ?? null,
      bytes: review?.file?.bytes ?? null,
      previewHash: q.previewHash,
      plantInstanceIds: q.plantInstanceIds,
    })
  }
  if (list) return { items }
  return items[0] ?? fail(404, 'document_unavailable')
}
// A skipped lock is the lease. Process loss rolls the transaction back to queued.
export async function drainDocument() {
  await prisma.$transaction(
    async (db) => {
      const [job] = await db.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "IntegrationMutationPreview" WHERE operation=${operation} AND "consumedAt" IS NULL AND "deniedAt" IS NULL AND "expiresAt">now() ORDER BY "createdAt" LIMIT 1 FOR UPDATE SKIP LOCKED`
      if (!job) return
      const row = await store(db).findUniqueOrThrow({ where: job })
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
        if (
          q.collectionId !== row.collectionId ||
          q.previewHash !== row.stateHash
        )
          throw Error()
        await scope(db, ctx, q)
        const collection = await db.collection.findUniqueOrThrow({
          where: { id: row.collectionId },
        })
        const {previewHash,...params}=q
        const preview=s.preview.parse(await documentReport(db,ctx,collection,'documents.report.preview',params))
        if(previewHash!==preview.previewHash)throw Error()
        const file = s.binary.parse(
          await documentReport(
            db,
            ctx,
            collection,
            'documents.report.generate',
            q
          )
        )
        await store(db).update({
          where: job,
          data: {
            consumedAt: new Date(),
            review: { status: 'completed', file,photoIds:preview.photoIds,template:1 },
          },
        })
      } catch {
        await db.$executeRaw`ROLLBACK TO SAVEPOINT render_artifact`
        await store(db).update({
          where: job,
          data: { consumedAt: new Date(), review: { status: 'failed' } },
        })
      }
    },
    { timeout: 30000, isolationLevel: 'RepeatableRead' }
  )
}
