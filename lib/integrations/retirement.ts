import type { Prisma } from '@prisma/client'
import { activeParent, archiveAccession } from '../botanical-lifecycle'
import { openStatuses } from '../plant-issues'
import type { IntegrationContext } from './authorization'
import { retire } from './botanical-contracts'
import { requestHash } from './mutations'
import { fail } from './contracts'
type DB = Prisma.TransactionClient
type Retirement = ReturnType<typeof retire.parse>
export async function retirementState(
  db: DB,
  ctx: IntegrationContext,
  data: Retirement
) {
  const { collectionId, plantInstanceId, expectedUpdatedAt } = data
  const scope = { collectionId, plantInstanceId }
  const plant = await db.plantInstance.findFirst({
    where: {
      collectionId,
      id: plantInstanceId,
      status: 'ACTIVE',
      updatedAt: new Date(expectedUpdatedAt),
    },
    select: {
      plantId: true,
      updatedAt: true,
      isSportCandidate: true,
      propagationDate: true,
      acquisitionDate: true,
      establishedAt: true,
    },
  })
  const at = new Date(data.occurredAt)
  if (
    !plant ||
    at.getTime() > Date.now() ||
    [plant.acquisitionDate, plant.propagationDate, plant.establishedAt].some(
      (d) => d && d > at
    )
  )
    return fail(409, 'invalid_retirement')
  const blockers = await Promise.all([
    db.workflowRunPlant.count({ where: { ...scope, run: { status: 'ACTIVE' } } }),
    db.protocolEnrollment.count({ where: { ...scope, endedAt: null } }),
    db.plantTransferRequest.count({
      where: {
        sourceCollectionId: collectionId,
        sourcePlantInstanceId: plantInstanceId,
        status: 'PENDING',
      },
    }),
    db.reminder.count({
      where: {
        collectionId,
        entityId: plantInstanceId,
        completedAt: null,
        pausedAt: null,
      },
    }),
    db.treatmentPlan.count({ where: { ...scope, status: { notIn: ['COMPLETED', 'CANCELLED'] } } }),
    db.bloomEvent.count({ where: { ...scope, bloomEndDate: null } }),
    db.propagationEvent.count({
      where: {
        collectionId,
        successStatus: 'PENDING',
        OR: [
          { parents: { some: { parentPlantInstanceId: plantInstanceId } } },
          { children: { some: { childPlantInstanceId: plantInstanceId } } },
        ],
      },
    }),
    db.inspectionWatch.count({
      where: {
        plantInstanceId,
        endedAt: null,
        OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }],
      },
    }),
    db.plantIssue.count({
      where: { plantInstanceId, status: { in: openStatuses } },
    }),
    db.repottingQueueItem.count({
      where: { plantInstanceId, status: 'QUEUED' },
    }),
  ])
  if (plant.isSportCandidate || blockers.some(Boolean))
    return fail(409, 'review_active_workflows_in_axildb')
  return {
    hash: requestHash({
      data,
      plant,
      grants: ctx.grants,
      max: ctx.maxPermissions,
      disabled: ctx.disabledOperations,
    }),
    summary: [
      plant.plantId +
        ' (' +
        plantInstanceId +
        ') · ' +
        data.reason +
        ' · ' +
        data.occurredAt,
    ],
    warnings: [
      'This archives one accession and removes it from routine active care. Existing history and ancestry remain. No care or issue resolution is recorded.',
    ],
  }
}
export async function commitRetirement(
  db: DB,
  ctx: IntegrationContext,
  data: Retirement,
  previewId: string,
  hash: string
) {
  const { plantInstanceId, collectionId } = data
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
    'care-calendar:' + collectionId
  },0))`
  await activeParent(db, collectionId, plantInstanceId)
  if ((await retirementState(db, ctx, data)).hash !== hash)
    return fail(409, 'preview_stale')
  await archiveAccession(
    db,
    ctx.user,
    collectionId,
    plantInstanceId,
    new Date(data.occurredAt),
    data.reason
  )
  await db.auditLog.create({
    data: {
      userId: ctx.user.id,
      collectionId,
      action: 'ARCHIVE',
      entityType: 'PLANT_INSTANCE',
      entityId: plantInstanceId,
      summary: data.reason,
      metadata: JSON.stringify({
        previewId,
        occurredAt: data.occurredAt,
        authorizationId: ctx.authorizationId,
      }),
    },
  })
  await db.integrationMutationPreview.update({
    where: { id: previewId },
    data: { consumedAt: new Date() },
  })
  return { status: 'completed', ids: [plantInstanceId], changed: 1, previewId }
}
