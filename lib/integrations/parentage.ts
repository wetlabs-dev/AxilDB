import type { Prisma } from '@prisma/client'
import { requestHash } from './mutations'
import type { IntegrationContext } from './authorization'
import { fail } from './contracts'
import { repair } from './botanical-contracts'
type DB = Prisma.TransactionClient
type Repair = ReturnType<typeof repair.parse>
const plant = {
  id: true,
  plantId: true,
  status: true,
  plantDefinitionId: true,
  sportStatus: true,
  updatedAt: true,
} as const

// Only a replacement of a single existing role is supported. Never infer selfing.
export async function repairState(
  db: DB,
  ctx: IntegrationContext,
  data: Repair
) {
  const {
    collectionId,
    eventId,
    originalParentId,
    replacementParentId,
    linkId,
  } = data
  const event = await db.propagationEvent.findFirst({
    where: {
      id: eventId,
      collectionId,
      parents: { every: { parentPlantInstance: { collectionId } } },
      children: { every: { childPlantInstance: { collectionId } } },
    },
    select: {
      id: true,
      method: true,
      updatedAt: true,
      parents: {
        take: 3,
        orderBy: { id: 'asc' },
        select: {
          id: true,
          parentRole: true,
          parentPlantInstance: { select: plant },
        },
      },
      children: {
        take: 51,
        orderBy: { id: 'asc' },
        select: { childPlantInstance: { select: plant } },
      },
    },
  })
  const replacement = await db.plantInstance.findFirst({
    where: { id: replacementParentId, collectionId },
    select: plant,
  })
  const link = event?.parents.find(
    (p) => p.id === linkId && p.parentPlantInstance.id === originalParentId
  )
  if (!event || !replacement || !link) return fail(404, 'target_unavailable')
  const roles = event.parents
    .map((p) => p.parentRole)
    .sort()
    .join(',')
  if (
    roles !==
      (event.method === 'SEED'
        ? 'POLLEN_PARENT,SEED_PARENT'
        : 'SOURCE_PARENT') ||
    event.parents.some(
      (p) => p.parentPlantInstance.id === replacementParentId
    ) ||
    !event.children.length ||
    event.children.length > 50
  )
    return fail(409, 'invalid_parentage')
  const affected = new Map(
    event.children.map((c) => [c.childPlantInstance.id, c.childPlantInstance])
  )
  let frontier = [...affected.keys()]
  const history = []
  for (let depth = 0; frontier.length; depth++) {
    if (
      depth >= 12 ||
      affected.has(replacementParentId) ||
      affected.has(originalParentId)
    )
      return fail(409, 'cyclic_or_excessive_lineage')
    // Reject malformed cross-collection links rather than traversing them.
    const rows = await db.parentageLink.findMany({
      where: { parentPlantInstanceId: { in: frontier } },
      orderBy: { id: 'asc' },
      take: 101,
      select: {
        id: true,
        parentRole: true,
        parentPlantInstanceId: true,
        propagationEvent: {
          select: {
            id: true,
            collectionId: true,
            updatedAt: true,
            children: {
              take: 51,
              orderBy: { id: 'asc' },
              select: {
                childPlantInstance: {
                  select: { ...plant, collectionId: true },
                },
              },
            },
          },
        },
      },
    })
    history.push(...rows)
    if (history.length > 100) return fail(409, 'excessive_lineage')
    frontier = []
    for (const row of rows) {
      const downstream = row.propagationEvent
      if (
        downstream.collectionId !== collectionId ||
        downstream.children.length > 50
      )
        return fail(409, 'unreviewable_lineage')
      for (const { childPlantInstance: p } of downstream.children) {
        if (p.collectionId !== collectionId)
          return fail(409, 'unreviewable_lineage')
        if (!affected.has(p.id)) {
          affected.set(p.id, p)
          frontier.push(p.id)
        }
        if (affected.size > 100) return fail(409, 'excessive_lineage')
      }
    }
  }
  return {
    hash: requestHash({
      data,
      event,
      replacement,
      history,
      grants: ctx.grants,
      max: ctx.maxPermissions,
      disabled: ctx.disabledOperations,
    }),
    ids: [...affected.keys()],
    summary: [
      'Event ' + event.id + ' · ' + event.method,
      link.parentRole +
        ' · ' +
        link.parentPlantInstance.plantId +
        ' (' +
        originalParentId +
        ') → ' +
        replacement.plantId +
        ' (' +
        replacementParentId +
        ')',
      'Reason · ' + data.reason,
      ...[...affected.values()].map(
        (p) => 'Affected accession · ' + p.plantId + ' (' + p.id + ')'
      ),
    ],
    warnings: [
      'This changes recorded ancestry. Review hybrid formulas, sport origin and cultivar history separately. No names, definitions or care settings will change.',
    ],
  }
}
export async function commitRepair(
  db: DB,
  ctx: IntegrationContext,
  data: Repair,
  previewId: string,
  hash: string
) {
  const {
    collectionId,
    eventId,
    linkId,
    originalParentId,
    replacementParentId,
  } = data
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
    'propagation:' + collectionId
  },0))`
  await db.$executeRaw`SET LOCAL lock_timeout='2s'`
  await db.$executeRaw`LOCK TABLE "ParentageLink","PropagationChild","PropagationEvent" IN SHARE ROW EXCLUSIVE MODE`
  const state = await repairState(db, ctx, data)
  if (state.hash !== hash) return fail(409, 'preview_stale')
  const changed = await db.parentageLink.update({
    where: {
      id: linkId,
      parentPlantInstanceId: originalParentId,
      propagationEventId: eventId,
    },
    data: { parentPlantInstanceId: replacementParentId },
  })
  await db.propagationEvent.update({
    where: { id: eventId, collectionId },
    data: { updatedAt: new Date() },
  })
  await db.auditLog.create({
    data: {
      collectionId,
      userId: ctx.user.id,
      userRole: ctx.user.role,
      entityType: 'PROPAGATION_EVENT',
      entityId: eventId,
      action: 'CORRECT_PARENTAGE',
      summary: 'Replaced recorded parent with browser approval',
      metadata: JSON.stringify({
        previewId,
        linkId,
        originalParentId,
        replacementParentId,
        role: changed.parentRole,
        reason: data.reason,
        affected: state.ids,
        authorizationId: ctx.authorizationId,
      }),
    },
  })
  await db.integrationMutationPreview.update({
    where: { id: previewId },
    data: { consumedAt: new Date() },
  })
  return { status: 'completed', ids: state.ids, changed: 1, previewId }
}
