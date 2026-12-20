import type { Prisma } from '@prisma/client'
import type { z } from 'zod'
import type { issueInput } from './issue-contracts'
import { observeIssue } from './plant-issues'
import {
  applyCareQueueMutation,
  type MutationContext,
} from './care-queue-mutations'

/** The caller owns the transaction. Each observation retains the same ordered evidence links. */
export async function recordInspection(
  tx: Prisma.TransactionClient,
  context: MutationContext,
  session: {
    plantInstanceId: string
    checks: string[]
    issues: Omit<
      z.infer<typeof issueInput>,
      'collectionId' | 'plantInstanceId'
    >[]
    careNotes?: string
    performedOn?: string
    observedAt?: Date
    eventId?: string
    photoId?: string
    treatmentId?: string
    requireNewChecks?: boolean
  }
) {
  const {
    plantInstanceId,
    checks,
    issues,
    careNotes,
    performedOn,
    observedAt,
    photoId,
    treatmentId,
    eventId,
  } = session
  const eventIds: string[] = []
  for (const task of checks) {
    if (task !== 'HEALTH_CHECK' && task !== 'PEST_CHECK')
      throw new Error('Invalid inspection.')
    const data = new FormData()
    data.set('queueCompletion', 'on')
    data.set('plantInstanceId', plantInstanceId)
    data.set('taskType', task)
    if (careNotes) data.set('notes', careNotes)
    if (performedOn) data.set('performedAt', performedOn)
    const result = await applyCareQueueMutation(tx, context, 'complete', data)
    if (result.eventId) eventIds.push(result.eventId)
    else if (session.requireNewChecks)
      throw new Error('This check has already been recorded.')
  }
  if (eventId) eventIds.push(eventId)
  const issueIds: string[] = []
  for (const issue of issues) {
    const row = await observeIssue(
      tx,
      context.user.id,
      { ...issue, plantInstanceId, collectionId: context.collection.id },
      { eventIds, observedAt, photoId, treatmentId }
    )
    issueIds.push(row.id)
  }
  return { issueIds, eventIds }
}
