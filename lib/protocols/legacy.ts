import type { Prisma } from '@prisma/client'
import { authorize } from './store'

export async function retireLegacyRun(db: Prisma.TransactionClient, input: {
  collectionId: string; userId: string; runId: string; updatedAt: Date; reason: string
}) {
  const { collectionId, userId, runId, updatedAt } = input
  const reason = input.reason.trim()
  if (!reason || reason.length > 1000) throw Error('Enter a review note of up to 1,000 characters.')
  await authorize(db,{collectionId,userId},'MANAGER')
  const result = await db.workflowRun.updateMany({
    where: { id: runId, collectionId, updatedAt, status: 'ACTIVE' },
    data: { status: 'RETIRED' },
  })
  if (result.count !== 1) throw Error('The run has changed. Review it again.')
  await db.auditLog.create({ data: {
    collectionId, userId, action: 'RETIRE_LEGACY_RUN', entityType: 'WorkflowRun', entityId: runId,
    summary: 'Retired a checklist without replaying steps or confirming any physical activity.',
    metadata: JSON.stringify({ reason, previousStatus: 'ACTIVE', updatedAt }),
  } })
}

export async function pendingLegacyReviews(db: Prisma.TransactionClient, collectionId: string, offset: number) {
  return db.$queryRaw<{id:string; title:string; status:string}[]>`
    SELECT r.id, r.title, r.status FROM "WorkflowRun" r
    WHERE r."collectionId" = ${collectionId} AND (
      r.status = 'ACTIVE' OR (
        r.status <> 'RETIRED' AND EXISTS (
          SELECT 1 FROM "WorkflowRunStep" s WHERE s."collectionId" = r."collectionId"
          AND s."runId" = r.id AND s.status = 'COMPLETING'
        ) AND NOT EXISTS (
          SELECT 1 FROM "AuditLog" a WHERE a."collectionId" = r."collectionId"
          AND a."entityType" = 'WorkflowRun' AND a."entityId" = r.id AND a.action = 'REVIEW_LEGACY_INTERRUPTION'
        )
      )
    ) ORDER BY r."startedAt" DESC, r.id ASC LIMIT 31 OFFSET ${offset}`
}

// Closed runs keep their exact status and timestamps, including contradictory step states.
export async function acknowledgeInterruption(db: Prisma.TransactionClient,
  input: Parameters<typeof retireLegacyRun>[1]) {
  const { collectionId, userId, runId, updatedAt } = input
  const reason = input.reason.trim()
  if (!reason || reason.length > 1000) throw Error('Enter a review note of up to 1,000 characters.')
  await authorize(db, { collectionId, userId }, 'MANAGER')
  const run = await db.workflowRun.findFirst({
    where: { id: runId, collectionId, updatedAt, status: { notIn: ['ACTIVE','RETIRED'] },
      steps: { some: { collectionId, status: 'COMPLETING' } } },
    select: { status: true },
  })
  if (!run) throw Error('The interrupted checklist has changed. Review it again.')
  await db.auditLog.create({ data: {
    id: 'legacy-review-' + runId, collectionId, userId, action: 'REVIEW_LEGACY_INTERRUPTION',
    entityType: 'WorkflowRun', entityId: runId,
    summary: 'Reviewed interrupted steps without changing the original checklist or recording physical work.',
    metadata: JSON.stringify({ reason, previousStatus: run.status, updatedAt }),
  } })
}
