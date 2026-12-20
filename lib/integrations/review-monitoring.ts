import { z } from 'zod'
import { personalSchedule, configureWatch } from '../collection-watch'
import { monitor } from './intelligence-contracts'
import { frequency, pause } from '../collection-watch-contracts'
import { digest } from '../protocols/store'
import { fail } from './contracts'
import { scope } from './care-review-spec'
import type { DB, Context } from './record-contracts'
import { type Proposal, zone } from './record-review'
import * as s from './review-monitoring-contracts'

async function status(db: DB, userId: string, collectionId: string) {
  const row = await personalSchedule(db, collectionId, userId)
  const w = row?.value
  const preferenceTimezone = await zone(db, userId)
  return {
    version: digest({ collectionId, userId, preferenceTimezone, row }),
    frequency: w?.frequency ?? 'OFF',
    status: row?.status ?? 'UNCONFIGURED',
    pausedBecause: w?.pausedBecause ?? null,
    timezone: w?.timezone ?? preferenceTimezone,
    preferenceTimezone,
    nextCheck: row?.status === 'WATCHING' ? w?.next ?? null : null,
    lastCheck: w?.last ?? null,
    digest: w?.digest || null,
    count: w?.last ? w.count : null,
    revision: w?.revision ?? 0,
    configurationRevision: w?.configurationRevision ?? 0,
  }
}

// Older change entries have a digest and revision only. Never fill gaps from current state.
const audit = z.object({
  digest: z.string(),
  revision: z.number().int().nonnegative(),
  count: z.number().int().nonnegative().optional(),
  configurationRevision: z.number().int().nonnegative().default(0),
  frequency: frequency.optional(),
  previousFrequency: frequency.optional(),
  pausedBecause: pause.nullish(),
  timezone: z.string().optional(),
})
export async function read(db: DB, ctx: Context, op: string, input: unknown) {
  const userId = ctx.user.id
  if (op === 'intelligence.monitor.read') {
    const { collectionId } = scope.parse(input)
    const row = await db.aiCuratorSuggestion.findFirst({
      where: {
        collectionId,
        phase: 'COLLECTION_INTELLIGENCE',
        suggestionType: 'WATCH',
        targetEntityId: ctx.authorizationId,
        status: 'WATCH',
      },
      select: { suggestedValue: true },
    })
    return { state: row ? monitor.parse(row.suggestedValue) : null }
  }
  if (op === 'intelligence.schedule.read') return status(db, userId, scope.parse(input).collectionId)
  if (op !== 'intelligence.schedule.history') return fail(400, 'invalid_operation')
  const { collectionId, beforeId, limit } = s.history.parse(input)
  const where = {
    collectionId,
    userId,
    entityType: 'COLLECTION',
    entityId: collectionId,
    action: { in: ['WATCH_CHANGE', 'WATCH_PAUSE', 'WATCH_SCHEDULE'] },
  }
  const anchor = beforeId
    ? await db.auditLog.findFirst({ where: { ...where, id: beforeId }, select: { createdAt: true } })
    : null
  if (beforeId && !anchor) return fail(400, 'invalid_cursor')
  const rows = await db.auditLog.findMany({
    where: {
      ...where,
      ...(anchor
        ? {
            OR: [
              { createdAt: { lt: anchor.createdAt } },
              { createdAt: anchor.createdAt, id: { lt: beforeId } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    select: { id: true, createdAt: true, action: true, metadata: true },
  })
  return {
    items: rows.slice(0, limit).map((row) => {
      const value = audit.parse(JSON.parse(row.metadata ?? '{}'))
      return {
        id: row.id,
        at: row.createdAt.toISOString(),
        action: row.action,
        digest: value.digest || null,
        revision: value.revision,
        count: value.digest ? value.count ?? null : null,
        configurationRevision: value.configurationRevision,
        previousFrequency: value.previousFrequency ?? null,
        frequency: value.frequency ?? null,
        timezone: value.timezone ?? null,
        pausedBecause: value.pausedBecause ?? null,
      }
    }),
    nextBeforeId: rows.length > limit ? rows[limit - 1].id : null,
  }
}
export async function review(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  if (op !== 'intelligence.schedule.configure') return fail(400, 'invalid_operation')
  const { collectionId, frequency, expectedVersion } = s.configure.parse(input)
  const userId = ctx.user.id
  const prior = await status(db, userId, collectionId)
  if (prior.version !== expectedVersion) return fail(409, 'watch_changed')
  return {
    state: prior,
    summary: [
      'Personal checks for open issues and missing placements',
      prior.frequency + ' · ' + prior.timezone + ' → ' + frequency + ' · ' + prior.preferenceTimezone,
      frequency === 'OFF'
        ? 'Stop scheduled checks and keep the history.'
        : frequency === 'EVENT'
        ? 'Check after collection events and reconcile hourly.'
        : 'Start with the next worker cycle.',
    ],
    warnings: [
      'Only your schedule changes. No notifications are sent. On-demand thresholds and plant records stay unchanged.',
    ],
    save: async (previewId) => ({ id: await configureWatch(db, collectionId, userId, frequency, previewId) }),
  }
}
