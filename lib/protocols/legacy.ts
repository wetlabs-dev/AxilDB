import type { Prisma } from '@prisma/client'
import { collectionRoleAtLeast } from '../roles'

export async function retireLegacyRun(db: Prisma.TransactionClient, input: {
  collectionId: string; userId: string; runId: string; updatedAt: Date; reason: string
}) {
  const { collectionId, userId, runId, updatedAt } = input
  const reason = input.reason.trim()
  if (!reason || reason.length > 1000) throw Error('Enter a review note of up to 1,000 characters.')
  const member = await db.collectionMembership.findFirst({
    where: { collectionId, userId, status: 'ACTIVE', collection: { status: 'ACTIVE' } },
  })
  if (!collectionRoleAtLeast(member?.role, 'MANAGER')) throw Error('Manager membership required.')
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
