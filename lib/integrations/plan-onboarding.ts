import { reviewedMember, type PriorEnrollments } from './plan-pairing'
import type { IncomingPlant } from '../protocols/context'
import { addNote } from './collection-contracts'
import { scheduleChange } from './audit-contracts'
import { fail } from './contracts'
import { requestHash } from './mutations'
import { projectedAccession, resolveAccession } from './plan-acquisition'
import { incomingNote } from './plan-contracts'
import { enroll } from './protocol-contracts'
import { inspectEnrollment, applyProtocol } from './protocols'
import { register } from './purchase-records'
import { order, type DB, type Context } from './record-contracts'
import { prepareRecord } from './records'
import { override } from './schedules'

type Reference = { step: number; accession: number; additionalAccessions?: number[] }
type Step = { operation: string; input: Record<string, unknown>; from?: Reference }
const noteInput = addNote.omit({ id: true, expectedUpdatedAt: true })
const onboarding = enroll.extend({
  enrollProtocol: enroll.shape.enrollProtocol.omit({ plantInstanceIds: true }),
})

export async function incomingSelection(
  db: DB,
  ctx: Context,
  orderInput: Record<string, unknown>,
  from: Reference,
  prior: Step[]
) {
  const purchase = order.parse(orderInput)
  const positions = [from.accession, ...(from.additionalAccessions ?? [])]
  const proposal = await register(db, ctx, purchase)
  const lines = purchase.lines.flatMap((line) => Array.from({ length: line.quantity }, () => line.substrate))
  const selected = positions.map(
    (n) => proposal.plannedAccessions[n - 1] ?? fail(400, 'invalid_order_accession')
  )
  const incoming: IncomingPlant[] = selected.map((plant, i) => {
    const n = positions[i]
    const schedules = prior.filter(
      (s) => s.operation === 'care.schedule.preview' && s.from?.step === from.step && s.from.accession === n
    )
    return {
      ...plant,
      id: 'order-position-' + n,
      substrate: lines[n - 1],
      overrides: schedules.map((s) =>
        override(scheduleChange.parse({ ...s.input, targetId: 'new-accession' }))
      ),
    }
  })
  return { selected, incoming }
}

// The database chooses IDs and sorts by ID. Compare the full resolution in
// purchase order after substituting ONLY those IDs with their reviewed ordinals.
function snapshot(
  review: Awaited<ReturnType<typeof inspectEnrollment>>,
  ids: string[],
  positions: number[],
  prior?: PriorEnrollments
) {
  const { members, input, ...state } = review.state
  const selected = ids.map((id, i) => {
    const member = members.find((m) => m.id === id)
    if (!member || member.excluded || !member.routine) return fail(409, 'incoming_protocol_conflict')
    return { ...reviewedMember(member, positions[i], review.state, prior), id: positions[i] }
  })
  return requestHash({
    ...state,
    members: selected,
    input: { ...input, targets: { by: 'ACCESSION', ids: positions } },
  })
}

export async function planOnboarding(
  db: DB,
  ctx: Context,
  orderInput: Record<string, unknown>,
  { operation, input, from }: Step & { from: Reference },
  prior: Step[]
) {
  const purchase = order.parse(orderInput)
  const { collectionId } = purchase
  if (input.collectionId !== collectionId) return fail(400, 'invalid_order_target')
  if (operation === incomingNote) {
    const parsed = noteInput.safeParse(input)
    if (!parsed.success) return fail(400, 'invalid_order_note')
    const projected = await projectedAccession(db, ctx, orderInput, from.accession)
    return {
      state: { from, projected, fields: parsed.data },
      summary: [
        'Purchase step ' + from.step + ' · New accession ' + from.accession + ' · ' + projected.plantId,
        parsed.data.note,
        'Reason · ' + parsed.data.reason,
      ],
      warnings: ['Adds a private accession note. No observation or care event is recorded.'],
      save: async (previewId: string, result: unknown) => {
        const id = await resolveAccession(db, collectionId, projected, result, from.accession)
        const row = await db.plantInstance.findFirstOrThrow({
          where: { collectionId, id },
          select: { updatedAt: true },
        })
        const note = await prepareRecord(db, ctx, operation, {
          ...parsed.data,
          id,
          expectedUpdatedAt: row.updatedAt.toISOString(),
        })
        return note.save(previewId)
      },
    }
  }
  const parsed = onboarding.safeParse(input)
  if (!parsed.success) return fail(400, 'invalid_order_enrollment')
  const positions = [from.accession, ...(from.additionalAccessions ?? [])]
  const actor = { collectionId, userId: ctx.user.id }
  const { selected, incoming } = await incomingSelection(db, ctx, orderInput, from, prior)
  const params = (ids: string[]) =>
    enroll.parse({ ...parsed.data, enrollProtocol: { ...parsed.data.enrollProtocol, plantInstanceIds: ids } })
  const placeholders = incoming.map((p) => p.id)
  const review = await inspectEnrollment(db, actor, params(placeholders), new Date(), {
    plants: incoming,
    step: from.step,
    positions,
  }).catch((error) => {
    // A changed or withdrawn template must invalidate the existing review.
    if (error instanceof Error && (!('code' in error) || error.code === 'P2025'))
      return fail(409, 'review_botanical_enrollment')
    throw error
  })
  const hash = snapshot(review, placeholders, positions)
  return {
    incomingProtocol: { positions, plan: review.state },
    state: { from, hash },
    summary: review.summary,
    warnings: [
      'Enrollment starts the protocol and may change upcoming care while it is active. No physical work is marked complete.',
    ],
    save: async (
      previewId: string,
      result: unknown,
      approvedAt: Date,
      _planId: string,
      _order: unknown,
      prior?: PriorEnrollments
    ) => {
      const ids: string[] = []
      for (const [i, plant] of selected.entries())
        ids.push(await resolveAccession(db, collectionId, plant, result, positions[i]))
      const actual = params(ids)
      const current = await inspectEnrollment(db, actor, actual, new Date())
      if (snapshot(current, ids, positions, prior) !== hash) return fail(409, 'order_protocol_changed')
      const approved = {
        ...actor,
        approval: { previewId, approvedBy: actor.userId, approvedAt: approvedAt.toISOString() },
      }
      const { id } = await applyProtocol(db, approved, actual, previewId)
      const rows = await db.protocolEnrollment.findMany({
        where: {
          collectionId,
          campaignId: id,
          revisionId: actual.enrollProtocol.revisionId,
          plantInstanceId: { in: ids },
        },
        select: { id: true, plantInstanceId: true, status: true },
      })
      if (rows.length !== ids.length) return fail(409, 'order_protocol_changed')
      const enrollments = ids.map((plantInstanceId, i) => {
        const row =
          rows.find((r) => r.plantInstanceId === plantInstanceId) ?? fail(409, 'order_protocol_changed')
        return { accession: positions[i], plantInstanceId, enrollmentId: row.id, status: row.status }
      })
      return { id, enrollments }
    },
  }
}
