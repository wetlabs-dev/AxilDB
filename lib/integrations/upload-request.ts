import type { Prisma } from '@prisma/client'
import type { AuthUser } from '../auth'
import type { IntegrationContext } from './authorization'
import { publicBaseUrl } from './config'
import { fail } from './contracts'
import { target } from './media-contracts'
import { collectionContext, liveContext, requestHash, requireCollectionScope } from './mutations'
import { operations } from './registry'
import { photoDetails } from './photo-details'
import { migrationOutboundHeld } from '../migration-hold'

type DB = Prisma.TransactionClient
const operation = 'media.upload.request'
const unavailable = () => fail(404, 'upload_unavailable')

async function activeTarget(db: DB, collectionId: string, id: string) {
  return (
    (await db.plantInstance.findFirst({
      where: { collectionId, id, status: 'ACTIVE' },
      select: { id: true, plantId: true, plantDefinitionId: true, collectionId: true },
    })) ?? unavailable()
  )
}

export async function uploadOperation(
  db: DB,
  ctx: IntegrationContext,
  op: string,
  input: Record<string, unknown>
) {
  const collectionId = String(input.collectionId)
  const owner = {
    operation,
    collectionId,
    userId: ctx.user.id,
    authorizationId: ctx.authorizationId,
  }
  const requests = db.integrationMutationPreview
  if (op === operation) {
    const plantInstanceId = String(input.plantInstanceId)
    const plant = await activeTarget(db, collectionId, plantInstanceId)
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
      'upload:' + ctx.user.id
    },0))`
    if (
      (await requests.count({
        where: {
          operation,
          userId: ctx.user.id,
          consumedAt: null,
          deniedAt: null,
          expiresAt: { gt: new Date() },
        },
      })) >= 10
    )
      return fail(409, 'upload_quota')
    const { id, expiresAt } = await requests.create({
      data: {
        ...owner,
        parameters: { collectionId, plantInstanceId },
        review: { status: 'waiting' },
        stateHash: requestHash(plant),
        expiresAt: new Date(Date.now() + 900000),
      },
    })
    return {
      requestId: id,
      expiresAt: expiresAt.toISOString(),
      uploadUrl: publicBaseUrl() + '/account/integrations/upload/' + id,
    }
  }
  const where = { ...owner, id: String(input.requestId) }
  if (op === 'media.upload.withdraw') {
    const result = await requests.updateMany({
      where: { ...where, deniedAt: null, consumedAt: null, expiresAt: { gt: new Date() } },
      data: { deniedAt: new Date() },
    })
    return result.count ? { id: where.id } : unavailable()
  }
  const row = await requests.findFirst({ where })
  if (!row) return unavailable()
  const empty = (status: string) => ({ status, photoId: null })
  if (row.deniedAt) return empty('withdrawn')
  if (row.expiresAt <= new Date()) return empty('expired')
  const { plantInstanceId } = target.parse(row.parameters)
  if (requestHash(await activeTarget(db, collectionId, plantInstanceId)) !== row.stateHash)
    return empty('unavailable')
  if (!row.consumedAt) return empty('waiting')
  const { photoId } = row.review as { photoId?: string }
  if (!photoId) return empty('unavailable')
  const photo = await db.photo.findFirst({
    where: {
      collectionId,
      entityType: 'PLANT_INSTANCE',
      entityId: plantInstanceId,
      id: photoId,
      uploadedByUserId: ctx.user.id,
    },
    select: { moderationStatus: true, nsfwFlagged: true },
  })
  if (!photo || photo.nsfwFlagged) return empty('unavailable')
  if (photo.moderationStatus === 'PENDING') return empty('processing')
  if (
    photo.moderationStatus !== 'APPROVED' ||
    (await photoDetails(db, collectionId)).get(photoId)?.archived
  )
    return empty('unavailable')
  return { status: 'approved', photoId }
}

// The URL is an identifier only. Recheck all authority under the same locks
// as the native photo insert and consume the request in that transaction.
export async function openUpload(
  db: DB,
  user: AuthUser,
  id: string,
  submission?: { collectionId: string; entityId: string; photoId: string }
) {
  if (process.env.AXILDB_EXTERNAL_API_ENABLED === 'false' || (await migrationOutboundHeld()))
    return unavailable()
  const where = { operation, id, userId: user.id, deniedAt: null, consumedAt: null }
  const row = await db.integrationMutationPreview.findFirst({ where })
  if (!row || row.expiresAt <= new Date()) return unavailable()
  const { collectionId, plantInstanceId } = target.parse(row.parameters)
  if (
    collectionId !== row.collectionId ||
    (submission &&
      (submission.collectionId !== collectionId || submission.entityId !== plantInstanceId))
  )
    return unavailable()
  const auth = await db.integrationAuthorization.findFirst({
    where: { id: row.authorizationId, userId: user.id },
    select: { clientId: true },
  })
  if (!auth) return unavailable()
  const ctx = await liveContext(db, {
    user,
    authorizationId: row.authorizationId,
    clientId: auth.clientId,
    grants: {},
    maxPermissions: [],
    disabledOperations: [],
  })
  for (const key of [operation, 'plants.instances.read'])
    await requireCollectionScope(db, ctx, operations.find((o) => o.id === key)!, collectionId)
  const { collection } = await collectionContext(db, ctx, collectionId, 'GARDENER')
  if (submission)
    await db.$queryRaw`SELECT id FROM "PlantInstance" WHERE id=${plantInstanceId} FOR SHARE`
  const plant = await activeTarget(db, collectionId, plantInstanceId)
  if (row.stateHash !== requestHash(plant)) return unavailable()
  if (submission) {
    const now = new Date()
    const used = await db.integrationMutationPreview.updateMany({
      where: { ...where, expiresAt: { gt: now }, stateHash: row.stateHash },
      data: {
        consumedAt: now,
        review: { photoId: submission.photoId },
        expiresAt: new Date(now.getTime() + 604800000),
      },
    })
    if (!used.count) return unavailable()
  }
  return { collection, plant }
}
