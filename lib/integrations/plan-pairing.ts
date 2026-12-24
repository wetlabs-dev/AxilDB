import type { z } from 'zod'
import { maxOpenEnrollments } from '../protocols/definition'
import { compareSetting } from '../protocols/care-conflict'
import type { resolve } from '../protocols/enrollment'
import { fail } from './contracts'
import { requestHash } from './mutations'
import type { outcome } from './plan-contracts'
import type { DB } from './record-contracts'

type Plan = Awaited<ReturnType<typeof resolve>>
type Result = z.infer<typeof outcome>
type Member = Plan['members'][number]
// Numeric purchase positions and persisted accession IDs never alias.
export type Target = number | string
export type IncomingProtocol = { positions: Target[]; plan: Plan }
export type BoundEnrollment = { id: string; plant: string; version: number }
export type PriorEnrollments = ReadonlyMap<Target, BoundEnrollment>
type Action = { incomingProtocol?: IncomingProtocol; pairLabels?: string[] }

// A plan has one purchase. Match by unit across its lines, never by definition
// or by the order in which the database returns members of a campaign.
export function pairEnrollments(actions: Action[]) {
  const linked = new Set(
    actions.flatMap(({ incomingProtocol: p }) => (p?.plan.def.kind === 'TREATMENT' ? p.positions : []))
  )
  const first = new Map<Target, number>()
  const pairs = new Set<Target>()
  for (const [index, action] of actions.entries()) {
    const current = action.incomingProtocol
    if (!current) continue
    for (const position of current.positions) {
      // Existing botanical selections without a linked treatment keep their ordinary review.
      if (typeof position === 'string' && !linked.has(position)) continue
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
      let target = 'New accession ' + position
      if (typeof position === 'string') {
        for (const proposed of [other, plan]) {
          const member = proposed.members.find((m) => m.id === position)
          if (
            !member ||
            member.excluded ||
            member.protocolEnrollments.length + 2 > maxOpenEnrollments ||
            conflicts(proposed, member)
          )
            return fail(409, 'existing_protocol_conflict')
          target = 'Accession ' + member.plantId
        }
      }
      const label =
        target +
        ' · Botanical and treatment plans start together in steps ' +
        (previous + 1) +
        ' and ' +
        (index + 1) +
        '.'
      for (const partner of [actions[previous], action]) (partner.pairLabels ??= []).push(label)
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
  pairs: Set<Target>,
  order: Result | undefined,
  result: Result
) {
  const bound = new Map<Target, BoundEnrollment>()
  const positions = incoming.positions.filter((p) => pairs.has(p))
  if (!positions.length) return bound
  const { plan } = incoming
  const plants = positions.map((p) =>
    typeof p === 'string' ? p : order?.accessions?.[p - 1]?.id ?? fail(409, 'invalid_order_target')
  )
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
      (botanical &&
        typeof position === 'number' &&
        (receipt?.enrollmentId !== row.id || receipt.plantInstanceId !== plants[i]))
    )
      return fail(409, 'incoming_protocol_changed')
    bound.set(position, { id: row.id, plant: plants[i], version: row.version })
  }
  return bound
}

function conflicts(plan: Plan, member: Member) {
  return plan.def.stages.some((stage) =>
    stage.care.some((c) => compareSetting(c, plan.values, plan.references, member.overlaps).conflict)
  )
}

// Only for the second step's comparison with the approved review. Activation
// always resolves the full live selection, including the partner. Keep every
// other enrollment, visit and contribution in the digest, even identical ones.
export function existingReview(plan: Plan, prior?: PriorEnrollments): Plan {
  if (!prior?.size) return plan
  const members = plan.members.map((member) => {
    const expected = prior.get(member.id)
    if (!expected) return member
    const partner = member.protocolEnrollments.find((e) => e.id === expected.id)
    if (
      !partner ||
      expected.plant !== member.id ||
      partner.version !== expected.version ||
      partner.status !== 'ACTIVE' ||
      conflicts(plan, member)
    )
      return fail(409, 'existing_protocol_changed')
    // resolve() builds overlaps from the same contribution objects in the visits.
    const contributions = new Set(partner.visits.flatMap((v) => v.contributions))
    return {
      ...member,
      protocolEnrollments: member.protocolEnrollments.filter((e) => e !== partner),
      overlaps: member.overlaps.filter((c) => !contributions.has(c)),
    }
  })
  return { ...plan, members }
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
    conflicts(plan, member)
  )
    return fail(409, 'incoming_protocol_changed')
  return { ...member, protocolEnrollments: [], overlaps: [] }
}
