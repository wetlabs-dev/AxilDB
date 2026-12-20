import { fail } from './contracts'
import { liveContext, requireCollectionScope } from './mutations'
import { operations } from './registry'
import { activeParent } from '../botanical-lifecycle'
import { guardAccessions } from '../protocols/retention'
import { authorize, reviewDigest } from '../protocols/store'
import { generatePlantId, nextPlantIdForPrefix, plantDefinitionCode, plantIdContextCode } from '../plant-id'
import { localDefinitionIdentityWhere } from '../plant-identification-history'
import { plantName } from '../utils'
import { auditBefore } from './collection-graph'
import { version, type Proposal } from './record-review'
import type { DB, Context } from './record-contracts'
import * as s from './collection-contracts'

export async function history(db: DB, input: unknown) {
  const { collectionId, direction, offset } = s.transfers.parse(input)
  const incoming = direction === 'INCOMING'
  const where = incoming ? { targetCollectionId: collectionId } : { sourceCollectionId: collectionId }
  const connections = await db.collectionTransferConnection.findMany({
    where: {
      ...where,
      status: 'ACTIVE',
      sourceCollection: { status: 'ACTIVE' },
      targetCollection: { status: 'ACTIVE' },
    },
    orderBy: { id: 'asc' },
    take: 101,
    select: {
      id: true,
      sourceCollection: { select: { name: true } },
      targetCollection: { select: { name: true } },
    },
  })
  if (connections.length > 100) return fail(409, 'connection_limit')
  const rows = await db.plantTransferRequest.findMany({
    where,
    orderBy: [{ requestedAt: 'desc' }, { id: 'asc' }],
    skip: offset,
    take: 51,
  })
  return {
    connections: connections.map((r) => ({
      id: r.id,
      partner: incoming ? r.sourceCollection.name : r.targetCollection.name,
    })),
    hasMore: rows.length > 50,
    items: rows
      .slice(0, 50)
      .map((r) => ({
        id: r.id,
        updatedAt: r.updatedAt.toISOString(),
        connectionId: r.connectionId,
        status: r.status,
        requestedAt: r.requestedAt.toISOString(),
        reviewedAt: r.reviewedAt?.toISOString() ?? null,
        plantId: (r.previewSnapshot as { sourcePlantId?: string })?.sourcePlantId ?? null,
      })),
  }
}

// Exchange an explicit identity snapshot. The native full package also copies photos,
// notes and vendor data, so it must never be selected for a limited offer.
async function packet(db: DB, collectionId: string, id: string) {
  const plant = await activeParent(db, collectionId, id)
  await guardAccessions(db, collectionId, [id], false, true)
  if (
    (await db.plantInstance.findFirst({
      where: { id, OR: [{ mergeConstituent: { isNot: null } }, { survivingMerges: { some: {} } }] },
    })) ||
    (await db.plantQuarantine.count({ where: { plantInstanceId: id, status: 'ACTIVE' } }))
  )
    return fail(409, 'review_transfer_history')
  const d = await db.plantDefinition.findFirstOrThrow({
    where: { id: plant.plantDefinitionId, collectionId },
  })
  const definition = {
    genus: d.genus,
    species: d.species,
    cultivarName: d.cultivarName,
    hybridNotation: d.hybridNotation,
    provisionalTaxon: d.provisionalTaxon,
    identificationStatus: d.identificationStatus,
    confidence: d.confidence,
  }
  const preview = {
    plantName: plantName(d),
    sourcePlantId: plant.plantId,
    definition,
    instance: {
      instanceType: plant.instanceType,
      status: plant.status,
      sportStatus: null,
      acquisitionLabel: null,
    },
    counts: {
      photoCount: 0,
      bloomCount: 0,
      noteCount: 0,
      bloomPhotoCount: 0,
      propagationContextCount: 0,
      sportRecordCount: 0,
    },
    senderNote: null,
  }
  return { plant, definition, preview, revision: await reviewDigest(db, [plant, d]) }
}
const terms =
  'Transfer identity, accession code of origin and type only. Photos, notes, purchase details, care and lineage stay with the archived source. The recipient gets an unplaced accession.'
async function connection(db: DB, id: string, sourceCollectionId: string, targetCollectionId?: string) {
  const row = await db.collectionTransferConnection.findFirstOrThrow({
    where: {
      id,
      status: 'ACTIVE',
      sourceCollectionId,
      targetCollectionId,
      sourceCollection: { status: 'ACTIVE' },
      targetCollection: { status: 'ACTIVE' },
    },
    include: {
      sourceCollection: { select: { name: true, slug: true } },
      targetCollection: { select: { name: true, slug: true } },
    },
  })
  if (row.sourceCollectionId === row.targetCollectionId) return fail(409, 'same_collection')
  return row
}
export async function transfer(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  if (op === 'collection.transfer.offer') {
    const p = s.offer.parse(input),
      { collectionId, id, connectionId } = p
    const link = await connection(db, connectionId, collectionId)
    const source = await packet(db, collectionId, id)
    if (source.plant.originCollectionSlug === link.targetCollection.slug)
      return fail(409, 'use_native_return')
    version(source.plant, p.expectedUpdatedAt)
    if (await db.plantTransferRequest.count({ where: { sourcePlantInstanceId: id, status: 'PENDING' } }))
      return fail(409, 'pending_transfer')
    return {
      state: [link, source],
      summary: [
        source.plant.plantId + ' · ' + source.preview.plantName,
        'Offer to ' + link.targetCollection.name,
        terms,
      ],
      save: async (previewId) => {
        const request = await db.plantTransferRequest.create({
          data: {
            sourceCollectionId: collectionId,
            targetCollectionId: link.targetCollectionId,
            sourcePlantInstanceId: id,
            connectionId,
            requestedById: ctx.user.id,
            previewSnapshot: { ...source.preview, generatedAt: new Date().toISOString() },
            transferManifest: {
              kind: 'IDENTITY_ONLY',
              previewId,
              revision: source.revision,
              linkVersion: link.updatedAt.toISOString(),
            },
          },
        })
        return { id: request.id }
      },
    }
  }
  const withdraw = op === 'collection.transfer.withdraw'
  const p = withdraw ? s.patch.parse(input) : s.respond.parse(input)
  const { collectionId, id } = p
  const request = await db.plantTransferRequest.findFirstOrThrow({
    where: {
      id,
      status: 'PENDING',
      ...(withdraw ? { sourceCollectionId: collectionId } : { targetCollectionId: collectionId }),
    },
  })
  version(request, p.expectedUpdatedAt)
  if (!withdraw && request.requestedById === ctx.user.id) return fail(403, 'independent_recipient_required')
  const where = { id, status: 'PENDING', updatedAt: request.updatedAt }
  if (withdraw || ('decision' in p && p.decision === 'DECLINE')) {
    const status = withdraw ? 'CANCELLED' : 'DECLINED'
    return {
      state: request,
      summary: [
        status +
          ' · ' +
          id +
          ' · ' +
          String((request.previewSnapshot as { sourcePlantId?: string })?.sourcePlantId ?? ''),
      ],
      save: async () => {
        await db.plantTransferRequest.update({
          where,
          data: { status, reviewedById: ctx.user.id, reviewedAt: new Date() },
        })
        return { id }
      },
    }
  }
  const { sourceCollectionId, sourcePlantInstanceId, requestedById } = request
  const manifest = request.transferManifest as {
    kind?: string
    revision?: string
    previewId?: string
    linkVersion?: string
  } | null
  if (manifest?.kind !== 'IDENTITY_ONLY' || !manifest.previewId)
    return fail(409, 'use_native_transfer_review')
  const link = await connection(db, request.connectionId, sourceCollectionId, collectionId)
  if (link.updatedAt.toISOString() !== manifest.linkVersion) return fail(409, 'connection_changed')
  const original = await db.integrationMutationPreview.findFirstOrThrow({
    where: {
      id: manifest.previewId,
      userId: requestedById,
      collectionId: sourceCollectionId,
      operation: 'collection.transfer.offer.commit',
      consumedAt: { not: null },
      approvedAt: { not: null },
      deniedAt: null,
    },
  })
  const auth = await db.integrationAuthorization.findUniqueOrThrow({
    where: { id: original.authorizationId },
    include: { user: true },
  })
  if (auth.userId !== requestedById) return fail(409, 'sender_changed')
  const sender = await liveContext(db, {
    authorizationId: auth.id,
    clientId: auth.clientId,
    user: auth.user,
    grants: {},
    maxPermissions: [],
    disabledOperations: [],
  })
  await authorize(db, { userId: requestedById, collectionId: sourceCollectionId }, 'GARDENER')
  for (const suffix of ['preview', 'commit']) {
    const offer = operations.find((o) => o.id === 'collection.transfer.offer.' + suffix)!
    for (const perm of [offer.id, ...(offer.dependencies ?? [])])
      await requireCollectionScope(db, sender, operations.find((o) => o.id === perm)!, sourceCollectionId)
  }
  const source = await packet(db, sourceCollectionId, sourcePlantInstanceId)
  if (source.revision !== manifest.revision) return fail(409, 'transfer_changed')
  const identity = localDefinitionIdentityWhere(collectionId, source.definition)
  if (
    !identity ||
    (await db.plantTransferRequest.count({
      where: { sourcePlantInstanceId, status: 'PENDING', id: { not: id } },
    }))
  )
    return fail(409, 'review_destination')
  const candidates = await db.plantDefinition.findMany({ where: identity, take: 2 })
  const existing = candidates[0]
  if (
    candidates.length > 1 ||
    (existing &&
      (existing.isValidated ||
        existing.provisionalTaxon !== source.definition.provisionalTaxon ||
        existing.identificationStatus !== source.definition.identificationStatus)) ||
    source.plant.originCollectionSlug === link.targetCollection.slug
  )
    return fail(409, 'review_destination')
  const date = request.requestedAt
  const options = { collectionId, instanceType: source.plant.instanceType, date }
  const plantId = existing
    ? await generatePlantId(db, { ...options, plantDefinitionId: existing.id })
    : await nextPlantIdForPrefix(
        db,
        [
          plantDefinitionCode(source.definition),
          date.toISOString().slice(0, 10).replaceAll('-', ''),
          plantIdContextCode(source.plant.instanceType),
        ].join('-'),
        options
      )
  return {
    state: [request, link, source, existing, plantId],
    summary: [
      'Accept from ' +
        link.sourceCollection.name +
        ' · ' +
        source.preview.plantName +
        ' · ' +
        source.plant.plantId,
      existing ? 'Use local identity ' + existing.id + ' · ' + plantId : 'Create local identity · ' + plantId,
      terms,
    ],
    save: async (previewId) => {
      const definition =
        existing ??
        (await db.plantDefinition.create({
          data: { ...source.definition, collectionId, confidence: 'UNCERTAIN' },
        }))
      const code = plantId
      const now = new Date()
      const created = await db.plantInstance.create({
        data: {
          collectionId,
          plantDefinitionId: definition.id,
          plantId: code,
          instanceType: source.plant.instanceType,
          originCollectionSlug: source.plant.originCollectionSlug || link.sourceCollection.slug,
          originPlantId: source.plant.originPlantId || source.plant.plantId,
          transferredFromCollectionSlug: link.sourceCollection.slug,
          transferredFromPlantId: source.plant.plantId,
        },
      })
      await db.plantInstance.update({
        where: {
          id: sourcePlantInstanceId,
          collectionId: sourceCollectionId,
          status: 'ACTIVE',
          updatedAt: source.plant.updatedAt,
        },
        data: {
          status: 'ARCHIVED',
          archiveDate: now,
          archiveReason: 'Transferred to ' + link.targetCollection.name,
        },
      })
      await db.plantTransferRequest.update({
        where,
        data: {
          status: 'ACCEPTED',
          targetPlantInstanceId: created.id,
          reviewedById: ctx.user.id,
          reviewedAt: now,
          transferManifest: {
            ...manifest,
            targetPlantId: code,
            targetPlantInstanceId: created.id,
            acceptance: previewId,
          },
        },
      })
      await auditBefore(db, sourceCollectionId, requestedById, sourcePlantInstanceId, 'TRANSFER_OUT', {
        requestId: id,
        reviewedById: ctx.user.id,
      })
      return { id }
    },
  }
}
