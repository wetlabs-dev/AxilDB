import type { z } from 'zod'
import { compareSetting } from '../protocols/care-conflict'
import type { resolve } from '../protocols/enrollment'
import { fail } from './contracts'
import { requestHash } from './mutations'
import type { outcome } from './plan-contracts'
import type { DB } from './record-contracts'

type Plan = Awaited<ReturnType<typeof resolve>>
type Result = z.infer<typeof outcome>
type Member = Plan['members'][number]
export type IncomingProtocol = { positions: number[]; plan: Plan }
export type BoundEnrollment = { id: string; plant: string; version: number }
export type PriorEnrollments = ReadonlyMap<number, BoundEnrollment>
type Action = { incomingProtocol?: IncomingProtocol; summary: string[] }

// A plan has one purchase. Match by unit across its lines, never by definition
// or by the order in which the database returns members of a campaign.
export function pairEnrollments(actions: Action[]) {
  const first = new Map<number, number>()
  const pairs = new Set<number>()
  for (const [index, action] of actions.entries()) {
    const current = action.incomingProtocol
    if (!current) continue
    for (const position of current.positions) {
      const previous = first.get(position)
      if (previous === undefined) {
        first.set(position, index)
        continue
      }
      const other = actions[previous].incomingProtocol!.plan
      const { plan } = current
      if (pairs.has(position) || other.def.kind === plan.def.kind) return fail(400, 'duplicate_plan_target')
      // A stage may be reached later, repeated or extended. Never assume two
      // settings are disjoint in time. Use the engine's identical-only rule.
      const settings = other.def.stages.flatMap((stage) =>
        stage.care.map((c) => ({
          dimension: c.dimension,
          value: compareSetting(c, other.values, other.references, []).value,
        }))
      )
      for (const stage of plan.def.stages)
        if (stage.care.some((c) => compareSetting(c, plan.values, plan.references, settings).conflict))
          return fail(409, 'incoming_protocol_conflict')
      const label =
        'New accession ' +
        position +
        ' · Botanical and treatment plans start together in steps ' +
        (previous + 1) +
        ' and ' +
        (index + 1) +
        '.'
      actions[previous].summary.push(label)
      action.summary.push(label)
      pairs.add(position)
    }
  }
  return pairs
}

// Capture the actual enrollment produced by the reviewed step. Require a
// matching active enrollment for both halves, including grouped purchases.
export async function bindEnrollments(
  db: DB,
  collectionId: string,
  incoming: IncomingProtocol,
  pairs: Set<number>,
  order: Result | undefined,
  result: Result
) {
  const bound = new Map<number, BoundEnrollment>()
  const positions = incoming.positions.filter((p) => pairs.has(p))
  if (!positions.length) return bound
  const { plan } = incoming
  const plants = positions.map((p) => order?.accessions?.[p - 1]?.id ?? fail(409, 'invalid_order_target'))
  const botanical = plan.def.kind === 'BOTANICAL'
  const rows = await db.protocolEnrollment.findMany({
    where: {
      collectionId,
      protocolId: plan.protocolId,
      revisionId: plan.input.revisionId,
      plantInstanceId: { in: plants },
      endedAt: null,
      status: 'ACTIVE',
      ...(botanical ? { campaignId: result.id, treatmentPlanId: null } : { treatmentPlanId: result.id }),
    },
    select: { id: true, plantInstanceId: true, version: true, parameters: true },
    take: positions.length + 1,
  })
  if (rows.length !== positions.length) return fail(409, 'incoming_protocol_changed')
  for (const [i, position] of positions.entries()) {
    const row = rows.find((r) => r.plantInstanceId === plants[i])
    const receipt = result.enrollments?.find((e) => e.accession === position)
    if (
      !row ||
      requestHash(row.parameters) !== requestHash(plan.values) ||
      (botanical && (receipt?.enrollmentId !== row.id || receipt.plantInstanceId !== plants[i]))
    )
      return fail(409, 'incoming_protocol_changed')
    bound.set(position, { id: row.id, plant: plants[i], version: row.version })
  }
  return bound
}

// Compare the purchase projection with the real plant after accounting for
// exactly one previously verified partner. All other enrollment state is stale.
export function reviewedMember(member: Member, position: number, plan: Plan, prior?: PriorEnrollments) {
  const expected = prior?.get(position)
  const active = member.protocolEnrollments
  if (!expected) {
    if (active.length || member.overlaps.length) return fail(409, 'incoming_protocol_conflict')
    return member
  }
  if (
    member.id !== expected.plant ||
    active.length !== 1 ||
    active[0].id !== expected.id ||
    active[0].version !== expected.version ||
    active[0].status !== 'ACTIVE' ||
    plan.def.stages.some((stage) =>
      stage.care.some((c) => compareSetting(c, plan.values, plan.references, member.overlaps).conflict)
    )
  )
    return fail(409, 'incoming_protocol_changed')
  return { ...member, protocolEnrollments: [], overlaps: [] }
}
