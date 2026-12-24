import type { Prisma } from '@prisma/client'
import type { AuthUser } from '../auth'
import type { IntegrationContext } from './authorization'
import { publicBaseUrl } from './config'
import { fail } from './contracts'
import { target, uploadBloomTarget, uploadDefinitionTarget } from './media-contracts'
import { collectionContext, liveContext, requestHash, requireCollectionScope } from './mutations'
import { operations } from './registry'
import { photoDetails } from './photo-details'
import { migrationOutboundHeld } from '../migration-hold'

type DB = Prisma.TransactionClient
const accessionRequest = 'media.upload.request'
const bloomRequest = 'media.upload.bloom.request'
const definitionRequest = 'media.upload.definition.request'
const requestOperations = [accessionRequest, bloomRequest, definitionRequest]
const unavailable = () => fail(404, 'upload_unavailable')

// Bind the request to the same identity that the signed-in user sees. Retain
// the original accession hash so outstanding links survive an upgrade.
async function resolveTarget(db: DB, operation: string, input: unknown, lock = false) {
  if (operation === definitionRequest) {
    const parameters = uploadDefinitionTarget.parse(input)
    const { collectionId, plantDefinitionId: entityId } = parameters
    if (lock) await db.$queryRaw`SELECT id FROM "PlantDefinition" WHERE id=${entityId} FOR SHARE`
    const definition = await db.plantDefinition.findFirst({
      where: { collectionId, id: entityId },
      select: {
        id: true, collectionId: true, genus: true, species: true, hybridNotation: true,
        cultivarName: true, authority: true, provisionalTaxon: true, identificationStatus: true,
      },
    })
    return definition && {
      parameters, entityType: 'PLANT_DEFINITION' as const, entityId, definition,
      stateHash: requestHash({ operation, definition }),
    }
  }
  const bloomParameters = operation === bloomRequest ? uploadBloomTarget.parse(input) : null
  const parameters = bloomParameters ?? target.parse(input)
  const { collectionId, plantInstanceId } = parameters
  if (lock) await db.$queryRaw`SELECT id FROM "PlantInstance" WHERE id=${plantInstanceId} FOR SHARE`
  const plant = await db.plantInstance.findFirst({
    where: { collectionId, id: plantInstanceId, status: 'ACTIVE' },
    select: { id: true, plantId: true, plantDefinitionId: true, collectionId: true },
  })
  if (!plant) return null
  if (bloomParameters) {
    const entityId = bloomParameters.bloomEventId
    if (lock) await db.$queryRaw`SELECT id FROM "BloomEvent" WHERE id=${entityId} FOR SHARE`
    const bloom = await db.bloomEvent.findFirst({
      where: { collectionId, id: entityId, plantInstanceId },
      select: { id: true, bloomStartDate: true, plantInstanceId: true },
    })
    return bloom && {
      parameters: bloomParameters, entityType: 'BLOOM_EVENT' as const, entityId, plant, bloom,
      stateHash: requestHash({ operation, plant, bloom }),
    }
  }
  return {
    parameters, entityType: 'PLANT_INSTANCE' as const, entityId: plant.id, plant,
    stateHash: requestHash(plant),
  }
}

export async function uploadOperation(
  db: DB,
  ctx: IntegrationContext,
  op: string,
  input: Record<string, unknown>
) {
  const operation = op.replace(/\.(status|withdraw)$/, '.request')
  if (!requestOperations.includes(operation)) return unavailable()
  const collectionId = String(input.collectionId)
  const owner = {
    operation,
    collectionId,
    userId: ctx.user.id,
    authorizationId: ctx.authorizationId,
  }
  const requests = db.integrationMutationPreview
  if (op === operation) {
    const parameters = { ...input }
    delete parameters.idempotencyKey
    const selection = await resolveTarget(db, operation, parameters)
    if (!selection) return unavailable()
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
      'upload:' + ctx.user.id
    },0))`
    if (
      (await requests.count({
        where: {
          operation: { in: requestOperations },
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
        parameters: selection.parameters,
        review: { status: 'waiting' },
        stateHash: selection.stateHash,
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
  if (op.endsWith('.withdraw')) {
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
  const selection = await resolveTarget(db, operation, row.parameters)
  if (!selection || selection.parameters.collectionId !== collectionId || selection.stateHash !== row.stateHash)
    return empty('unavailable')
  if (!row.consumedAt) return empty('waiting')
  const { photoId } = row.review as { photoId?: string }
  if (!photoId) return empty('unavailable')
  const photo = await db.photo.findFirst({
    where: {
      collectionId,
      entityType: selection.entityType,
      entityId: selection.entityId,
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
  submission?: { collectionId: string; entityType: string; entityId: string; photoId: string }
) {
  if (!user.twoFactorVerifiedAt || process.env.AXILDB_EXTERNAL_API_ENABLED === 'false' || (await migrationOutboundHeld()))
    return unavailable()
  const where = { id, userId: user.id, deniedAt: null, consumedAt: null }
  const row = await db.integrationMutationPreview.findFirst({
    where: { ...where, operation: { in: requestOperations } },
  })
  if (!row || row.expiresAt <= new Date()) return unavailable()
  const { operation, collectionId, authorizationId } = row
  const auth = await db.integrationAuthorization.findFirst({
    where: { id: authorizationId, userId: user.id },
    select: { clientId: true },
  })
  if (!auth) return unavailable()
  const ctx = await liveContext(db, {
    user,
    authorizationId,
    clientId: auth.clientId,
    grants: {},
    maxPermissions: [],
    disabledOperations: [],
  })
  const request = operations.find((o) => o.id === operation)!
  for (const key of [operation, ...(request.dependencies ?? [])])
    await requireCollectionScope(db, ctx, operations.find((o) => o.id === key)!, collectionId)
  const { collection } = await collectionContext(db, ctx, collectionId, 'GARDENER')
  const selection = await resolveTarget(db, operation, row.parameters, !!submission)
  if (!selection || selection.parameters.collectionId !== collectionId || selection.stateHash !== row.stateHash)
    return unavailable()
  if (submission) {
    if (submission.collectionId !== collectionId || submission.entityType !== selection.entityType ||
        submission.entityId !== selection.entityId) return unavailable()
    const now = new Date()
    const used = await db.integrationMutationPreview.updateMany({
      where: { ...where, operation, collectionId, authorizationId, expiresAt: { gt: now }, stateHash: row.stateHash },
      data: {
        consumedAt: now,
        review: { photoId: submission.photoId },
        expiresAt: new Date(now.getTime() + 604800000),
      },
    })
    if (!used.count) return unavailable()
  }
  return { collection, selection }
}
