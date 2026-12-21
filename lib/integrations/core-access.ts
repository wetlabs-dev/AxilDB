import { calendarDay } from './personal-day'
import { defaultTimeZone, timeZoneForPreference, normalizeTimeZone } from '../time'
import { resolveUnitPreferences } from '../units/preferences'
import { parseQrPayload, qrOrigins } from '../qr-payload'
import { publicBaseUrl } from './config'
import { reviewDigest } from '../protocols/store'
import { resourceWhere, permissionScopes } from './authorization'
import { operations, type Operation } from './registry'
import type { Context, DB } from './record-contracts'
import { fail } from './contracts'
import * as schema from './core-contracts'

const operation = (id: string) => operations.find((op) => op.id === id)!
export async function resolveLabel(db: DB, ctx: Context, op: Operation, input: unknown) {
  const { collectionId, payload } = schema.label.parse(input)
  if (
    !(await db.userTwoFactor.findUnique({ where: { userId: ctx.user.id }, select: { enabledAt: true } }))
      ?.enabledAt
  )
    return fail(403, 'two_factor_required')
  const scopes = await Promise.all(
    [op, operation('plants.instances.read')].map((o) => resourceWhere(ctx, o, db))
  )
  const origins = qrOrigins([publicBaseUrl(), ...(process.env.AXILDB_QR_TRUSTED_ORIGINS || '').split(',')])
  const target = parseQrPayload(payload, origins)
  if (
    !target ||
    target.kind === 'location' ||
    payload !== payload.trim() ||
    /[#\\%\s]/.test(payload) ||
    (target.kind === 'plant' &&
      !/^(?:https?:\/\/[^\s/?#@]+)?\/(?:c\/[a-z0-9][a-z0-9_-]*\/instances\/[A-Za-z0-9._-]+\/?|instances\/[A-Za-z0-9._-]+\/?(?:\?collection=[a-z0-9_-]+)?)$/.test(
        payload
      ))
  )
    return fail(404, 'resource_not_found')
  const slug = target.kind === 'plant' ? target.collectionSlug : undefined
  const matches = await db.plantInstance.findMany({
    where: {
      collectionId,
      status: 'ACTIVE',
      collection: {
        slug,
        status: 'ACTIVE',
        memberships: { some: { userId: ctx.user.id, status: 'ACTIVE' } },
      },
      AND: scopes.map((scope) => scope.instance),
      OR:
        target.kind === 'plant'
          ? [{ id: target.identifier }]
          : [{ id: target.identifier }, { plantId: target.identifier }],
    },
    take: 2,
    select: { id: true, plantId: true },
  })
  if (matches.length !== 1) return fail(404, 'resource_not_found')
  return { collectionId, plantInstanceId: matches[0].id, plantId: matches[0].plantId }
}

// Existing approval rows require a scope key. This marker is never a collection or a caller input.
export function selfScope(ctx: Context) {
  return 'self:' + ctx.user.id
}
export async function selfAccess(db: DB, ctx: Context, op: Operation, c: string) {
  if (c !== selfScope(ctx)) return fail(403, 'operation_denied')
  const scope=op.id.startsWith('account.preferences.watch.')?'account.preferences.watch.':'account.preferences.'
  permissionScopes(ctx, operation(scope+'read'))
  if (op.accessType === 'write') {
    for (const suffix of ['preview', 'commit'])
      permissionScopes(ctx, operation(scope+'edit.' + suffix))
    if (
      !(await db.userTwoFactor.findUnique({ where: { userId: ctx.user.id }, select: { enabledAt: true } }))
        ?.enabledAt
    )
      return fail(403, 'two_factor_required')
  }
}
export async function preferences(db: DB, ctx: Context, now = new Date()) {
  const row = await db.emailPreference.findUnique({
    where: { userId: ctx.user.id },
    select: { timezone: true, temperatureUnit: true, lightUnit: true, updatedAt: true },
  })
  const timezone = timeZoneForPreference(row)
  return schema.preferences.parse({
    siteTimezone: defaultTimeZone(),
    timezone,
    source: row ? 'PERSONAL' : 'DEFAULTS',
    ...resolveUnitPreferences(row),
    updatedAt: row?.updatedAt.toISOString() ?? null,
    day: calendarDay(now, timezone),
  })
}
export async function preparePreferences(db: DB, ctx: Context, input: unknown) {
  const p = schema.edit.parse(input),
    userId = ctx.user.id,
    now = new Date(),
    before = await preferences(db, ctx, now)
  if (before.updatedAt !== p.expectedUpdatedAt) return fail(409, 'preview_stale')
  const changes = p.changes
  if (changes.timezone !== undefined && normalizeTimeZone(changes.timezone) !== changes.timezone)
    return fail(400, 'invalid_timezone')
  const keys = (Object.keys(changes) as (keyof typeof changes)[]).filter((k) => before[k] !== changes[k])
  if (!keys.length) return fail(400, 'no_change')
  const day = calendarDay(now, changes.timezone ?? before.timezone)
  const boundary = (d: typeof day) => d.localDate + ' · ' + d.start + ' to ' + d.endExclusive + ' (exclusive)'
  const summary = [
    'Reason · ' + p.reason,
    ...keys.map((k) => k + ' · ' + before[k] + ' → ' + changes[k]),
    'Current day · ' + boundary(before.day),
    'Proposed day · ' + boundary(day),
  ]
  const warnings = [
    'This changes your calendar or display units only. Stored dates and measurements are preserved.',
  ]
  const hash = await reviewDigest(db, {
    userId,
    before,
    p,
    summary,
    warnings,
    authorization: ctx.authorizationId,
    grants: ctx.grants,
    maximum: ctx.maxPermissions,
    disabled: ctx.disabledOperations,
  })
  return {
    hash,
    summary,
    warnings,
    async save() {
      if (before.updatedAt) {
        const current=await db.emailPreference.findUniqueOrThrow({where:{userId},select:{watchDigest:true}})
        const {nextDelivery,digestSchema}=await import('../wishlist-watch/digest')
        const result = await db.emailPreference.updateMany({
          where: { userId, updatedAt: new Date(before.updatedAt) },
          data: {...changes,watchNextDigestAt:changes.timezone&&current.watchDigest?nextDelivery(digestSchema.parse(current.watchDigest),changes.timezone,new Date()):undefined},
        })
        if (result.count !== 1) return fail(409, 'preview_stale')
      } else await db.emailPreference.create({ data: { userId, timezone: before.timezone, ...changes } })
      await db.auditLog.create({
        data: {
          userId,
          action: 'UPDATE',
          entityType: 'ACCOUNT_PREFERENCES',
          entityId: userId,
          summary: 'Updated personal calendar or measurement preferences',
          metadata: JSON.stringify({ fields: keys }),
        },
      })
      return { id: userId }
    },
  }
}
