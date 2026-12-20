import { fail } from './contracts'
import type { DB, Context } from './record-contracts'
import type { Proposal } from './record-review'
import { dateInputValue } from '../time'
import { activate, previewEnrollment, resolve, selectionSchema } from '../protocols/enrollment'
import { commitBulk, previewBulk, snapshot } from '../protocols/bulk'
import { responsibleMembers, responsibilityLabel } from '../protocols/responsibility'
import { enrollmentAuthorized } from '../protocols/store'
import { visitWorkload } from '../protocols/requirements'
import * as s from './review-campaigns-contracts'

export async function read(db: DB, ctx: Context, op: string, input: unknown) {
  const { collectionId, offset, limit } =
    op === 'workflows.members.read'
      ? s.assignees.parse(input)
      : op === 'workflows.campaigns.read'
      ? s.campaigns.parse(input)
      : s.members.parse(input)
  const page = { skip: offset, take: limit + 1, orderBy: { id: 'asc' as const } }
  if (op === 'workflows.members.read') {
    const rows = await db.collectionMembership.findMany({
      ...page,
      where: responsibleMembers(collectionId),
      select: { id: true, role: true, userId: true },
    })
    return {
      hasMore: rows.length > limit,
      items: rows
        .slice(0, limit)
        .map((m) => ({ membershipId: m.id, label: responsibilityLabel(m, ctx.user.id), role: m.role })),
    }
  }
  if (op === 'workflows.campaigns.read') {
    const { campaignId, protocolId } = s.campaigns.parse(input)
    const rows = await db.protocolCampaign.findMany({
      ...page,
      where: { collectionId, id: campaignId, protocolId, revision: { protocol: { kind: 'BOTANICAL' } } },
      select: {
        id: true,
        title: true,
        createdAt: true,
        protocolId: true,
        revisionId: true,
        parameters: true,
        revision: { select: { number: true, protocol: { select: { archivedAt: true } } } },
        _count: { select: { enrollments: true } },
      },
    })
    return {
      hasMore: rows.length > limit,
      items: rows.slice(0, limit).map((r) => ({
        campaignId: r.id,
        title: r.title,
        createdAt: r.createdAt.toISOString(),
        protocolId: r.protocolId,
        revisionId: r.revisionId,
        revision: r.revision.number,
        archived: !!r.revision.protocol.archivedAt,
        values: Object.entries(r.parameters ?? {}).map(([key, value]) => ({ key, value })),
        enrolled: r._count.enrollments,
      })),
    }
  }
  const { campaignId } = s.members.parse(input)
  const rows = await db.protocolEnrollment.findMany({
    ...page,
    where: { collectionId, campaignId, revision: { protocol: { kind: 'BOTANICAL' } } },
    select: {
      id: true,
      version: true,
      plantInstanceId: true,
      plant: { select: { plantId: true } },
      revisionId: true,
      status: true,
      assigneeId: true,
      activatedAt: true,
      endedAt: true,
      visits: { where: { exitedAt: null }, take: 1, select: { stageKey: true } },
    },
  })
  const active = await db.collectionMembership.findMany({
    where: {
      ...responsibleMembers(collectionId),
      userId: { in: rows.flatMap((r) => (r.assigneeId ? [r.assigneeId] : [])) },
    },
    select: { userId: true, id: true },
  })
  const codes = new Map(active.map((m) => [m.userId, m.id]))
  return {
    hasMore: rows.length > limit,
    items: rows.slice(0, limit).map((r) => {
      const membershipId = r.assigneeId ? codes.get(r.assigneeId) ?? null : null
      return {
        id: r.id,
        version: r.version,
        revisionId: r.revisionId,
        plantInstanceId: r.plantInstanceId,
        plantId: r.plant.plantId,
        status: r.status,
        stage: r.visits[0]?.stageKey ?? null,
        assignment: membershipId ? 'eligible' : r.assigneeId ? 'unavailable' : 'unassigned',
        membershipId,
        activatedAt: r.activatedAt?.toISOString() ?? null,
        endedAt: r.endedAt?.toISOString() ?? null,
      }
    }),
  }
}

async function approved(db: DB, ctx: Context, collectionId: string, previewId: string) {
  const userId = ctx.user.id
  const { approvedAt } = await db.integrationMutationPreview.findFirstOrThrow({
    where: { collectionId, userId, id: previewId, authorizationId: ctx.authorizationId },
  })
  if (!approvedAt) return fail(409, 'approval_required')
  return {
    collectionId,
    userId,
    approval: { previewId, approvedBy: userId, approvedAt: approvedAt.toISOString() },
  }
}

async function enrollment(db: DB, ctx: Context, input: unknown): Promise<Proposal> {
  const { collectionId, revisionId, campaignId, title, targets, exclude, values } = s.enroll.parse(input)
  if (new Set(values.map((v) => v.key)).size !== values.length) return fail(400, 'duplicate_parameter')
  const now = new Date()
  const selection = selectionSchema.parse({
    revisionId,
    campaignId,
    title,
    targets,
    exclude,
    values: Object.fromEntries(values.map((v) => [v.key, v.value])),
  })
  const actor = { collectionId, userId: ctx.user.id }
  const plan = await resolve(db, actor, selection, now).catch(() => fail(409, 'review_campaign_selection'))
  if (plan.def.kind !== 'BOTANICAL' || plan.regimen) return fail(400, 'botanical_revision_required')
  if (plan.count + exclude.length !== plan.members.length) return fail(409, 'explicit_exclusions_required')
  const day = dateInputValue(now, plan.timezone)
  const selector =
    targets.by === 'LOCATION'
      ? await db.location.findFirstOrThrow({
          where: { collectionId, id: targets.id },
          select: { id: true, name: true, updatedAt: true },
        })
      : targets.by === 'TAG'
      ? await db.plantTag.findFirstOrThrow({
          where: { collectionId, id: targets.id },
          select: { id: true, name: true, updatedAt: true },
        })
      : targets.by === 'DEFINITION'
      ? await db.plantDefinition.findFirstOrThrow({
          where: { collectionId, id: targets.id },
          select: { id: true, genus: true, species: true, updatedAt: true },
        })
      : null
  return {
    state: { plan, day, selector },
    summary: [
      plan.def.name + ' · revision ' + plan.revision + ' · ' + day + ' · ' + plan.timezone,
      (campaignId ? 'Extend campaign' : 'Start campaign') +
        ' · ' +
        title +
        ' · ' +
        plan.count +
        ' selected · ' +
        exclude.length +
        ' excluded',
      ...(selector ? [targets.by + ' · ' + JSON.stringify(selector)] : []),
      'Effective parameters · ' + JSON.stringify(plan.values),
      ...plan.members.map(
        (m) =>
          m.plantId +
          ' · ' +
          m.id +
          ' · ' +
          (m.excluded ?? 'Enroll') +
          ' · ' +
          m.overlaps.length +
          ' overlapping settings'
      ),
      ...plan.def.stages.map((stage) => {
        const load = visitWorkload(stage, plan.values, plan.count)
        return (
          stage.title +
          ' · ' +
          load.totalRequired +
          ' required and ' +
          load.totalOptional +
          ' optional per group visit · ' +
          JSON.stringify(stage.care)
        )
      }),
    ],
    save: async (previewId) => {
      const actor = await approved(db, ctx, collectionId, previewId)
      const key = 'external.preview.' + previewId
      await previewEnrollment(db, actor, key, selection, now)
      const result = await activate(db, actor, 'external.activate.' + previewId, key, now)
      return { id: result.campaignId }
    },
  }
}
export async function review(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  if (op === 'workflows.campaigns.enroll') return enrollment(db, ctx, input)
  const p = op === 'workflows.campaigns.assign' ? s.assign.parse(input) : s.decision.parse(input)
  const { collectionId, campaignId, targets, reason } = p
  if (new Set(targets.map((t) => t.id)).size !== targets.length) return fail(400, 'duplicate_target')
  const member =
    'membershipId' in p && p.membershipId
      ? await db.collectionMembership.findFirst({
          where: { ...responsibleMembers(collectionId), id: p.membershipId },
          select: { id: true, userId: true, role: true, updatedAt: true },
        })
      : null
  if ('membershipId' in p && p.membershipId && !member) return fail(409, 'assignee_unavailable')
  const request =
    'membershipId' in p
      ? { campaignId, targets, command: 'ASSIGN' as const, assigneeId: member?.userId ?? null }
      : {
          campaignId,
          targets,
          reason,
          command: op === 'workflows.campaigns.pause' ? ('PAUSE' as const) : ('CANCEL' as const),
        }
  const actor = { collectionId, userId: ctx.user.id }
  const rows = await db.protocolEnrollment.findMany({
    where: {
      collectionId,
      campaignId,
      id: { in: targets.map((t) => t.id) },
      revision: { protocol: { kind: 'BOTANICAL' } },
      treatmentPlanId: null,
      visits: { none: { obligations: { some: { status: { in: ['REVIEW', 'DISPUTED'] } } } } },
    },
    orderBy: { id: 'asc' },
    select: { collectionId: true, context: true, campaign: { select: { initiatedBy: true } } },
  })
  if (rows.length !== targets.length) return fail(409, 'review_campaign_targets')
  for (const row of rows)
    if (!(await enrollmentAuthorized(db, row))) return fail(409, 'authority_review_required')
  const state = await snapshot(db, actor, request).catch(() => fail(409, 'review_campaign_targets'))
  return {
    state: { state, rows },
    summary: [
      state.rows[0].campaign.title + ' · ' + request.command,
      ...(request.command === 'ASSIGN'
        ? [member ? 'Assign to ' + responsibilityLabel(member, ctx.user.id) : 'Clear responsibility']
        : []),
      ...state.rows.map(
        (row) =>
          row.plant.plantId +
          ' · ' +
          row.id +
          ' · ' +
          row.status +
          ' · ' +
          row.visits[0].stageKey +
          ' · ' +
          row.visits[0]._count.obligations +
          ' pending · ' +
          JSON.stringify(row.visits[0].contributions)
      ),
    ],
    save: async (previewId) => {
      const actor = await approved(db, ctx, collectionId, previewId)
      const key = 'external.bulk.' + previewId
      await previewBulk(db, actor, key, request, new Date())
      const result = await commitBulk(db, actor, key, new Date())
      return { id: result.campaignId }
    },
  }
}
