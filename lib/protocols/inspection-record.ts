import { z } from 'zod'
import { completeWorkflowInspection, type MutationContext } from '../care-queue-mutations'
import { lockEnrollment } from './engine'
import { enrollmentAuthorized, once, type DB } from './store'

const inspection = z.strictObject({
  enrollmentId: z.string().min(1),
  taskId: z.string().min(1),
  version: z.number().int().positive(),
  kind: z.enum(['BLOOM_CHECK', 'PROPAGATION_CHECK']),
  confirmed: z.literal(true),
})

// An inspection records a check only. The normal event consumer resolves
// ambiguous matches and never infers a bloom, propagation or outcome.
export async function recordInspection(
  db: DB,
  context: MutationContext,
  key: string,
  raw: unknown,
  now: Date
) {
  const input = inspection.parse(raw)
  const collectionId = context.collection.id
  return once(
    db,
    { collectionId, userId: context.user.id },
    key,
    { inspection: input },
    'GARDENER',
    async () => {
      const e = await lockEnrollment(db, collectionId, input.enrollmentId)
      const visit = e.visits[0]
      if (
        !visit ||
        e.status !== 'ACTIVE' ||
        e.version !== input.version ||
        !(await enrollmentAuthorized(db, e))
      )
        throw Error('Review the current enrollment before recording an inspection.')
      const task = await db.protocolObligation.findFirstOrThrow({
        where: {
          collectionId,
          id: input.taskId,
          visitId: visit.id,
          kind: input.kind,
          status: 'PENDING',
          eligibleAt: { lte: now },
        },
        select: { eligibleAt: true },
      })
      const result = await completeWorkflowInspection(
        db,
        context,
        e.plantInstanceId,
        input.kind,
        task.eligibleAt,
        now
      )
      return { id: e.id, skipped: !!result.skipped }
    }
  )
}

// One approved inspection session, one locked enrollment and one receipt.
// The event consumer, never the caller, decides whether each fact advances a stage.
const session = inspection.pick({ enrollmentId: true, version: true }).extend({
  checks: z
    .array(inspection.pick({ taskId: true, kind: true }))
    .min(1)
    .max(2),
  performedAt: z.date(),
})
export async function recordInspectionSession(db: DB, context: MutationContext, key: string, raw: unknown) {
  const input = session.parse(raw)
  const { checks, enrollmentId, version, performedAt } = input
  const collectionId = context.collection.id
  return once(
    db,
    { collectionId, userId: context.user.id },
    key,
    { inspectionSession: input },
    'GARDENER',
    async () => {
      const e = await lockEnrollment(db, collectionId, enrollmentId)
      const visit = e.visits[0]
      if (
        !visit ||
        e.status !== 'ACTIVE' ||
        e.version !== version ||
        e.attention ||
        !(await enrollmentAuthorized(db, e)) ||
        performedAt > new Date() ||
        performedAt < visit.enteredAt ||
        new Set(checks.map((c) => c.kind)).size !== checks.length ||
        new Set(checks.map((c) => c.taskId)).size !== checks.length
      )
        throw Error('Review the current inspection tasks.')
      const results = []
      for (const { kind, taskId } of checks) {
        const task = await db.protocolObligation.findFirstOrThrow({
          where: {
            collectionId,
            id: taskId,
            visitId: visit.id,
            kind,
            status: 'PENDING',
            eligibleAt: { lte: performedAt },
          },
          select: { eligibleAt: true },
        })
        const result = await completeWorkflowInspection(
          db,
          context,
          e.plantInstanceId,
          kind,
          task.eligibleAt,
          performedAt
        )
        if (result.skipped || !result.eventId || result.performedAt !== performedAt.toISOString())
          throw Error('The inspection has already been recorded or changed.')
        results.push({ key: taskId, status: 'completed' as const, eventId: result.eventId })
      }
      return { id: e.id, results }
    }
  )
}
