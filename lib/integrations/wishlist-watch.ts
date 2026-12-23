import { access, opportunities, review, currentSelect } from '../wishlist-watch/listings'
import {
  fresh,
  eligible,
  scheduledTarget,
  settings,
  nextCheck,
  policy,
  proof,
  allowedCollection,
} from '../wishlist-watch/domain'
import { openAI, limitation } from '../wishlist-watch/provider'
import { approval, budget, template, requestChecks } from '../wishlist-watch/worker'
import { digestSchema, saveDigest } from '../wishlist-watch/digest'
import type { DB, Context } from './record-contracts'
import { reviewDigest } from '../protocols/store'
import { timeZoneForPreference } from '../time'
import { fail } from './contracts'
import { type Proposal, version } from './record-review'
import * as schema from './watch-contracts'

export async function readDigest(db: DB, ctx: Context) {
  const record = await db.emailPreference.findUnique({ where: { userId: ctx.user.id } })
  return {
    updatedAt: record?.updatedAt.toISOString() ?? null,
    preference: digestSchema.parse(record?.watchDigest ?? {}),
    timezone: timeZoneForPreference(record),
  }
}
export async function prepareDigest(db: DB, ctx: Context, input: unknown) {
  const p = schema.digestEdit.parse(input),
    before = await readDigest(db, ctx)
  if (before.updatedAt !== p.expectedUpdatedAt) return fail(409, 'preview_stale')
  const preference = digestSchema.parse({ ...before.preference, ...p.preference })
  const summary = ['Wishlist Watch email · ' + JSON.stringify(preference), 'Reason · ' + p.reason]
  const warnings = ['Applies across your collections and uses only your verified account address.']
  const hash = await reviewDigest(db, [
    before,
    p,
    summary,
    warnings,
    ctx.user.id,
    ctx.authorizationId,
    ctx.grants,
    ctx.maxPermissions,
    ctx.disabledOperations,
  ])
  return {
    summary,
    warnings,
    hash,
    async save() {
      await saveDigest(db, ctx.user.id, preference)
      await db.auditLog.create({
        data: {
          userId: ctx.user.id,
          entityType: 'WATCH_DIGEST',
          action: 'UPDATE',
          entityId: ctx.user.id,
          summary: 'Updated personal digest settings',
        },
      })
      return { id: ctx.user.id }
    },
  }
}
export async function readWatch(db: DB, ctx: Context, input: unknown) {
  const { collectionId, id, jobId, offset } = schema.statusInput.parse(input),
    userId = ctx.user.id
  if (!(await access(db, collectionId, userId, true))) return fail(403, 'membership_required')
  const p = await db.plantDefinition.findFirstOrThrow({ where: { collectionId, id, isValidated: false } })
  const key = { collectionId, plantDefinitionId: id }
  const [s, rows, job, all, allowed] = await Promise.all([
    settings(db),
    db.watchListing.findMany({
      where: key,
      include: { current: { select: currentSelect } },
      orderBy: { id: 'asc' },
      skip: offset,
      take: 51,
    }),
    db.watchJob.findFirst({
      where: { ...key, id: jobId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, state: true, reason: true },
    }),
    opportunities(db, userId, collectionId, { plantId: id, includeReviewed: true }),
    db.collection.count({ where: { id: collectionId, ...allowedCollection } }),
  ])
  if (jobId && !job) return fail(404, 'resource_not_found')
  const receipts = await db.watchReceipt.findMany({
    where: { userId, eventId: { in: all.map((x) => x.eventId) }, reviewedAt: { not: null } },
    select: { eventId: true },
  })
  const seen = new Set(receipts.map((r) => r.eventId)),
    live = new Map(all.map((r) => [r.listingId, r]))
  const activeTarget = !!allowed && s.enabled && eligible(p)
  const enabled = activeTarget && scheduledTarget(p, s)
  return {
    id,
    updatedAt: p.updatedAt.toISOString(),
    enabled,
    manual: activeTarget && s.manual && !limitation(s, openAI),
    defaultDays: s.days,
    policy: policy(p),
    job,
    hasMore: rows.length > 50,
    lastAttempt: p.watchLastAttempt?.toISOString() ?? null,
    lastSuccess: p.watchLastSuccess?.toISOString() ?? null,
    lastBroad: p.watchLastBroad?.toISOString() ?? null,
    nextCheck: enabled ? (p.watchRetryAt ?? nextCheck(p, s))?.toISOString() ?? null : null,
    listings: rows.slice(0, 50).map((l) => {
      const r = live.get(l.id),
        x = proof.safeParse(l.current?.evidence).data
      if (
        l.current &&
        (l.current.collectionId !== collectionId ||
          l.current.plantDefinitionId !== id ||
          l.current.listingId !== l.id)
      )
        return fail(409, 'review_wishlist')
      return {
        id: l.id,
        url: l.url,
        variant: l.variant,
        excluded: l.excluded,
        observationId: l.currentId,
        verifiedAt: l.verifiedAt?.toISOString() ?? null,
        issue: l.issue,
        direct: !!x?.direct,
        fresh: !!x?.direct && !l.issue && fresh(p, s, l.verifiedAt, new Date()),
        eventType: r?.eventType ?? null,
        eventId: r?.eventId ?? null,
        grade: r?.grade ?? null,
        unread: !!r && !seen.has(r.eventId),
        price: x?.price ?? null,
        currency: x?.currency ?? null,
        size: x?.size ?? null,
        condition: x?.condition ?? null,
        retailer: x?.retailer ?? null,
        stock: x?.stock ?? null,
        match: x?.match ?? null,
        shipping: x?.shipping ?? null,
        shippingCost: x?.shippingCost ?? null,
        shippingCurrency: x?.shippingCurrency ?? null,
      }
    }),
  }
}
export async function changeWatch(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const v = op.endsWith('.monitor')
    ? schema.monitor.parse(input)
    : op.endsWith('.review')
    ? schema.dismiss.parse(input)
    : schema.request.parse(input)
  const { collectionId, id } = v,
    userId = ctx.user.id
  if (!(await access(db, collectionId, userId, true))) return fail(403, 'membership_required')
  const p = await db.plantDefinition.findFirstOrThrow({ where: { collectionId, id, isValidated: false } })
  version(p, v.expectedUpdatedAt)
  const s = await settings(db)
  if ('policy' in v) {
    const updated = { ...policy(p), ...v.policy }
    return {
      state: [p, s],
      summary: [
        'Update monitoring on this shared Wishlist target',
        JSON.stringify(policy(p)) + ' → ' + JSON.stringify(updated),
      ],
      warnings: ['Active monitoring can lead to metered provider research.'],
      save: () =>
        db.plantDefinition.update({
          where: { collectionId, id, updatedAt: p.updatedAt },
          data: { watchPolicy: updated },
          select: { id: true },
        }),
    }
  }
  if ('eventId' in v) {
    const [offer] = await opportunities(db, userId, collectionId, { plantId: id, eventIds: [v.eventId] })
    if (!offer) return fail(409, 'no_current_opportunity')
    return {
      state: offer,
      summary: [(v.dismiss ? 'Dismiss' : 'Review') + ' for your account only · ' + offer.url],
      save: async () => {
        if (!(await review(db, userId, collectionId, [v.eventId], v.dismiss, id)))
          return fail(409, 'preview_stale')
        return { id: v.eventId }
      },
    }
  }
  if (
    !eligible(p) ||
    !s.manual ||
    limitation(s, openAI) ||
    !(await db.collection.count({ where: { id: collectionId, ...allowedCollection } })) ||
    (await budget(db, s)).remaining < openAI.reserve(template(s))
  )
    return fail(409, 'research_unavailable')
  const signed = await approval(db, p, s, new Date(), userId, ctx.authorizationId)
  if (!signed) return fail(403, 'authorization_changed')
  return {
    state: [p, s, signed],
    summary: [
      'Queue an availability check · ' +
        s.window +
        ' · ' +
        s.model +
        ' · reserve USD ' +
        (openAI.reserve(template(s)) / 1e6).toFixed(4),
    ],
    warnings: [
      'Metered research shares plant names, specimen preferences, region and retailer leads. This does not record a purchase.',
    ],
    save: async () => {
      try {
        return (
          await requestChecks(db, collectionId, userId, [id], new Date(), openAI, {
            authorizationId: ctx.authorizationId,
            key: signed.key,
          })
        )[0]
      } catch {
        return fail(409, 'research_unavailable')
      }
    },
  }
}
