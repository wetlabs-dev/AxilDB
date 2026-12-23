import { deferredIds } from './task-models'
import { checkTerminalCredits, CreditPaused, providerFetch } from './ai-credits'
import { createHash } from 'node:crypto'
import type { DeferredAiRequest, Prisma, PrismaClient } from '@prisma/client'
import { assertMigrationOutboundReleased } from './migration-hold'
import { tokenUsage } from './ai-usage'
import { cacheWritePremium, deferredCostMicros, MAX_CACHE_WRITE_PREMIUM } from './ai-pricing'
import { CuratorResponseError, isCuratorJsonModeRequestFailure } from './ai-curator-response'

type DB = Prisma.TransactionClient
type Feature = 'AI_CURATOR' | 'AI_COLLECTION_BRIEFING' | 'AI_IMAGE_PLANT_CHECK'
type Body = { model: string; max_output_tokens: number; max_tool_calls?: number; [key: string]: unknown }
type Scope = {
  feature: Feature
  subject: string
  collectionId: string | null
  userId?: string | null
  claim?: string | null
}
const endpoint = 'https://api.openai.com/v1/responses'
const responseId = /^resp_[a-zA-Z0-9_-]{1,180}$/
const after = (ms: number) => new Date(Date.now() + ms)
export const deferredModels: string[] = [...deferredIds]
export const deferredOptions = {
  background: true,
  stream: false,
  store: false,
  service_tier: 'default',
  background_options: { completion_window: '8h' },
} as const
export class AwaitingResponse extends Error {}
class RateLimited extends Error {}
export class DeferredBlocked extends Error {}
export type Delivery = { row: DeferredAiRequest; payload: any; cost: number; usageId?: string }
export function fingerprint(body: Body) {
  // PostgreSQL JSONB may reorder object properties. Preserve list order.
  return createHash('sha256')
    .update(
      JSON.stringify(body, (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]])
            )
          : v
      )
    )
    .digest('hex')
}
export function reserveDeferred(body: Body, image = false) {
  if (
    !deferredModels.includes(body.model) ||
    !Number.isInteger(body.max_output_tokens) ||
    body.max_output_tokens < 1 ||
    body.max_output_tokens > 8000
  )
    throw new DeferredBlocked('Choose a supported deferred model and output limit in Service settings.')
  // Image bytes do not correspond to text tokens. Reserve the full supported
  // input ceiling at the selected model’s long-context rate, plus output.
  if (image) {
    if (body.max_tool_calls) throw new DeferredBlocked('Image checks do not use tools.')
    return deferredCostMicros(body.model, 1_000_000, 0, body.max_output_tokens, 0, 1, 1_000_000 * MAX_CACHE_WRITE_PREMIUM)
  }
  const calls = body.max_tool_calls ?? 0
  // Upper-bound the serialized input by bytes, plus framing and hosted context.
  const input = Buffer.byteLength(JSON.stringify(body)) + 4096 + 128000 * calls
  if (input > 1_000_000) throw new DeferredBlocked('Reduce the research context before submission.')
  return deferredCostMicros(body.model, input, 0, body.max_output_tokens, calls, 1, input * MAX_CACHE_WRITE_PREMIUM)
}
export async function transaction<T>(
  db: DB,
  work: (tx: DB) => Promise<T>,
  options = { timeout: 30000 }
): Promise<T> {
  return '$transaction' in db ? (db as PrismaClient).$transaction(work, options) : work(db)
}
async function http(db: DB, id?: string, body?: Body) {
  await assertMigrationOutboundReleased()
  if (!process.env.OPENAI_API_KEY || (id !== undefined && !responseId.test(id)))
    throw new Error('Invalid deferred request')
  const response = await providerFetch(endpoint + (id ? '/' + id : ''), {
    method: id ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + process.env.OPENAI_API_KEY, 'Content-Type': 'application/json' },
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    body: id ? undefined : JSON.stringify({ ...body, ...deferredOptions }),
  }, db)
  const reader = response.body!.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    if ((size += value.length) > 2_000_000) {
      await reader.cancel()
      throw new Error('Oversized response')
    }
    chunks.push(value)
  }
  const payload = JSON.parse(Buffer.concat(chunks).toString())
  if (!response.ok) {
    if (!id && [400, 401, 403, 404, 422, 429].includes(response.status)) {
      if (response.status === 429) throw new RateLimited('Deferred request rate limited.')
      if (isCuratorJsonModeRequestFailure(payload?.error?.message))
        throw new CuratorResponseError(
          'REQUEST_FORMAT',
          "Response input messages must contain the word 'json' in some form to use 'text.format' of type 'json_object'."
        )
      throw new DeferredBlocked('Deferred research request rejected. Check project access and settings.')
    }
    throw Error('Unavailable response')
  }
  if (!payload || typeof payload !== 'object' || (id && payload.id !== id)) throw Error('Unknown response')
  await checkTerminalCredits(db, payload)
  return payload
}
const waiting = (payload: any) => ['queued', 'in_progress'].includes(payload.status)
const closed = { activeKey: null, providerId: null, finishedAt: new Date(0), reservedMicros: 0 }
async function settle(db: DB, row: DeferredAiRequest, payload: any): Promise<Delivery> {
  const compatible =
    (!payload.model || payload.model === row.model || String(payload.model).startsWith(row.model + '-')) &&
    (!payload.service_tier || payload.service_tier === 'default') &&
    (!payload.background_options?.completion_window || payload.background_options.completion_window === '8h')
  const confirmed =
    compatible && payload.background_options?.completion_window === '8h' && payload.service_tier === 'default'
  const input = payload.usage?.input_tokens,
    output = payload.usage?.output_tokens,
    cached = payload.usage?.input_tokens_details?.cached_tokens ?? 0
  const premium = cacheWritePremium(payload.usage?.input_tokens_details, input - cached)
  const measured =
    compatible && premium !== null &&
    [input, output, cached].every((x) => Number.isSafeInteger(x) && x >= 0 && x < 10000000) &&
    (payload.usage?.total_tokens == null || payload.usage.total_tokens === input + output) &&
    input >= cached &&
    input + output > 0
  // Only persist counters derived from the validated Responses fields. Legacy
  // fallback counters may be inconsistent with the authenticated usage pair.
  const usage = tokenUsage({
    output: payload.output,
    usage: measured ? { input_tokens: input, output_tokens: output, input_tokens_details: { cached_tokens: cached } } : {},
  }, { separatePageOpens: true })
  const cost =
    (measured
      ? deferredCostMicros(row.model, input, cached, output, usage.webSearchCalls, confirmed ? 0.6 : 1, premium)
      : row.reservedMicros) / 1e6
  return transaction(db, async (tx) => {
    const updated = await tx.deferredAiRequest.updateMany({
      where: { id: row.id, state: row.state, dueAt: row.dueAt, activeKey: row.activeKey },
      data: {
        ...closed,
        finishedAt: new Date(),
        state: 'SETTLED',
        settledMicros: Math.round(cost * 1e6),
        windowConfirmed: confirmed,
      },
    })
    if (!updated.count) throw new AwaitingResponse()
    let usageId: string | undefined
    if (row.collectionId && (await tx.collection.count({ where: { id: row.collectionId } }))) {
      const userId = row.userId && (await tx.user.count({ where: { id: row.userId } })) ? row.userId : null
      const event = await tx.aiUsageEvent.create({
        data: {
          collectionId: row.collectionId,
          userId,
          feature: row.feature,
          model: row.model,
          ...(measured ? usage : {}),
          success: false,
          error: 'Deferred result unavailable or awaiting validation.',
          estimatedCostDollars: cost.toFixed(6),
        },
      })
      usageId = event.id
      await tx.deferredAiRequest.update({ where: { id: row.id }, data: { usageId } })
    }
    return { row, payload: compatible ? payload : { status: 'failed' }, cost, usageId }
  })
}
export async function submitDeferred(
  db: DB,
  scope: Scope,
  body: Body,
  authorize: (tx: DB, reserved: number) => Promise<void>
): Promise<Delivery> {
  if (!scope.collectionId) throw new DeferredBlocked('A collection is required.')
  if (!process.env.OPENAI_API_KEY) throw new DeferredBlocked('Deferred provider is unavailable.')
  const key = scope.feature + ':' + scope.subject
  const reservedMicros = reserveDeferred(body, scope.feature === 'AI_IMAGE_PLANT_CHECK')
  if (!deferredModels.includes(body.model)) throw new DeferredBlocked('Unsupported deferred model.')
  await assertMigrationOutboundReleased()
  const row = await transaction(db, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(186104, 3)`
    if (await tx.deferredAiRequest.findUnique({ where: { activeKey: key } })) throw new AwaitingResponse()
    await authorize(tx, reservedMicros / 1e6)
    return tx.deferredAiRequest.create({
      data: {
        ...scope,
        activeKey: key,
        model: body.model,
        fingerprint: fingerprint(body),
        state: 'SUBMITTING',
        dueAt: after(120000),
        reservedMicros,
      },
    })
  })
  try {
    const payload = await http(db, undefined, body)
    if (
      !payload.id &&
      !waiting(payload) &&
      ['completed', 'incomplete', 'failed', 'cancelled'].includes(
        payload.status ?? (payload.output || payload.output_text ? 'completed' : '')
      )
    )
      return await settle(db, row, payload)
    if (!responseId.test(payload.id)) throw Error()
    await db.deferredAiRequest.updateMany({
      where: { id: row.id, state: 'SUBMITTING' },
      data: { providerId: payload.id, state: 'PENDING', dueAt: after(60000) },
    })
  } catch (e) {
    if (e instanceof AwaitingResponse) throw e
    if (e instanceof CreditPaused || e instanceof RateLimited || e instanceof DeferredBlocked || e instanceof CuratorResponseError) {
      await db.deferredAiRequest.updateMany({
        where: { id: row.id, state: 'SUBMITTING' },
        data: { ...closed, finishedAt: new Date(), state: 'REJECTED' },
      })
      throw e
    }
    // An unknown POST outcome must never open the door to another automatic POST.
    await db.deferredAiRequest.updateMany({
      where: { id: row.id, state: 'SUBMITTING' },
      data: { state: 'REVIEW' },
    })
  }
  throw new AwaitingResponse()
}
export async function pollDeferred(
  db: DB,
  feature: Feature,
  apply: (delivery: Delivery, tx: PrismaClient) => Promise<void>,
  limit = 8
) {
  if (!process.env.OPENAI_API_KEY) return 0
  await assertMigrationOutboundReleased()
  const now = new Date()
  await db.deferredAiRequest.updateMany({
    where: { feature, state: 'SUBMITTING', dueAt: { lte: now } },
    data: { state: 'REVIEW' },
  })
  const rows = await db.deferredAiRequest.findMany({
    where: { feature, state: 'PENDING', dueAt: { lte: now } },
    orderBy: { dueAt: 'asc' },
    take: limit,
  })
  for (const row of rows) {
    const deadline = after(90000)
    const claim = await db.deferredAiRequest.updateMany({
      where: { id: row.id, state: 'PENDING', dueAt: row.dueAt },
      data: { dueAt: deadline },
    })
    if (!claim.count) continue
    row.dueAt = deadline
    let payload
    try {
      if (+now - +row.createdAt > 12 * 3600000 || !row.providerId) {
        await db.deferredAiRequest.updateMany({
          where: { id: row.id, state: 'PENDING', dueAt: deadline },
          data: { state: 'REVIEW' },
        })
        continue
      }
      payload = await http(db, row.providerId)
      if (waiting(payload) || !['completed', 'incomplete', 'failed', 'cancelled'].includes(payload.status))
        continue
    } catch {
      continue
    }
    // Claim by compare-and-swap, record usage and apply domain changes in the same
    // transaction. A crash leaves the retrieval handle and hold available for GET.
    await transaction(db, async (tx) => {
      const delivery = await settle(tx, row, payload)
      await apply(delivery, tx as PrismaClient)
    })
  }
  return rows.length
}
export async function markUsed(db: DB, result: Delivery) {
  if (result.usageId)
    await db.aiUsageEvent.update({ where: { id: result.usageId }, data: { success: true, error: null } })
}
export async function closeUncertain(db: DB, id: string) {
  return transaction(db, async (tx) => {
    const row = await tx.deferredAiRequest.findFirstOrThrow({ where: { id, state: 'REVIEW' } })
    await settle(tx, row, { status: 'failed' })
    if (row.feature === 'AI_CURATOR')
      await tx.aiCuratorJob.updateMany({
        where: { id: row.subject, claimedBy: row.claim, status: 'RUNNING' },
        data: {
          status: 'WAITING_FOR_HUMAN',
          blockingReason: 'Deferred submission closed at its full reservation. Review before retry.',
        },
      })
    if (row.feature === 'AI_IMAGE_PLANT_CHECK')
      await tx.photo.updateMany({
        where: { id: row.subject, moderationStatus: 'PENDING' },
        data: {
          moderationStatus: 'MODERATION_FAILED',
          moderationLastError: 'Review the interrupted plant check.',
        },
      })
  })
}
