import { modelFor } from '../task-models'
import { CreditPaused, currentCreditPause, checkInteractiveCredits, providerFetch } from '../ai-credits'
import {
  AwaitingResponse,
  DeferredBlocked,
  markUsed,
  pollDeferred,
  submitDeferred,
  type Delivery,
} from '../deferred-ai'
import { assertMigrationOutboundReleased } from '../migration-hold'
import { dateInputValue } from '../time'
import type { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import { recordAiUsage, tokenUsage } from '@/lib/ai-usage'
import type { BriefingSource } from '@/lib/briefing/collect'

export const BRIEFING_PROMPT_VERSION = 'collection-briefing-v3'
const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses'
const DEFAULT_MODEL = 'gpt-5.4-mini'
const DEFAULT_MAX_OUTPUT_TOKENS = 2400
const RETRY_MAX_OUTPUT_TOKENS = 4800

function outputText(payload: any) {
  if (typeof payload.output_text === 'string') return payload.output_text
  const parts = payload.output
    ?.flatMap((item: any) => item.content || [])
    ?.map((content: any) => content.text)
    ?.filter(Boolean)
  return parts?.join('\n') || ''
}

function line(label: string, count: number) {
  return count ? `- ${label}: ${count}` : `- ${label}: none noted`
}

function briefingMaxOutputTokens() {
  const configured = Number(process.env.OPENAI_BRIEFING_MAX_OUTPUT_TOKENS || DEFAULT_MAX_OUTPUT_TOKENS)
  return Number.isFinite(configured) && configured >= 900 ? Math.floor(configured) : DEFAULT_MAX_OUTPUT_TOKENS
}

function isIncompleteResponse(payload: any) {
  if (payload?.status === 'incomplete') return true
  if (String(payload?.incomplete_details?.reason || '').includes('max_output_tokens')) return true
  return Boolean(
    payload?.output?.some(
      (item: any) =>
        item?.status === 'incomplete' || item?.content?.some((content: any) => content?.status === 'incomplete')
    )
  )
}

export function fallbackBriefing(source: BriefingSource, status: 'FALLBACK' | 'FAILED' = 'FALLBACK') {
  const overdue = source.careQueue.filter((item) => item.overdueDays > 0).length
  const due = source.careQueue.length
  const markdown = [
    'A concise non-AI summary is shown for today.',
    '',
    '### Needs attention',
    line('Due or overdue care queue items', due),
    line('Overdue care queue items', overdue),
    line('Open plant conditions', source.conditions.length),
    '',
    '### Coming up soon',
    line('Recent propagations to review', source.propagations.length),
    '',
    '### Worth checking',
    line('Plants not updated in more than 60 days', source.stalePlants.length),
    line('Sport candidates or sport lines', source.sports.length),
    '',
    '### Recent activity',
    line('Recent care events', source.recentCare.length),
    line('Recent notes', source.recentNotes.length),
    line('Recent photo records', source.recentPhotoMetadata.length),
    '',
    '### Quiet notes / no action needed',
    source.recentArchived.length
      ? `- ${source.recentArchived.length} plant${source.recentArchived.length === 1 ? '' : 's'} archived recently.`
      : '- No recent archive activity noted.',
  ].join('\n')

  return {
    status,
    title: 'Today’s Collection Briefing',
    summaryMarkdown: markdown,
    model: null,
  }
}

const instructions = [
  'You are writing a short daily botanical collection note for AxilDB.',
  'Use only the supplied data. Do not invent observations, diagnoses, treatments, or pesticide safety claims.',
  'Do not include private user identity data.',
  'Sound like a warm, observant collection helper: friendly, conversational, calm, and practical.',
  'Do not produce a comprehensive report or exhaustive list. Choose only the few details that seem most useful today.',
  'Prefer a brief opening sentence plus 3 to 6 short bullets total. Keep the whole response around 120 to 180 words when possible.',
  'Group related items instead of listing every specimen, reminder, propagation, photo, note, or care event.',
  'If a section would only say that nothing happened, omit it instead of adding filler.',
  'Use markdown only. Section headings are optional; if useful, use no more than three of: Needs attention, Coming up soon, Worth a peek, Nice progress.',
  'When referring to a notable specimen, include its plantId exactly as supplied so AxilDB can link it, but do not force plant IDs into every bullet.',
  'Use cautious language for inferred reminders, for example "might be worth checking" instead of certainty.',
].join(' ')

function dailyCollectionLimit() {
  const configured = Number(process.env.OPENAI_BRIEFING_DAILY_COLLECTION_LIMIT || 1)
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 1
}

async function dailyUsage(prisma: Prisma.TransactionClient, collectionId: string, now = new Date()) {
  const start = new Date(now)
  start.setUTCHours(0, 0, 0, 0)
  return prisma.aiUsageEvent.count({
    where: {
      collectionId,
      feature: 'AI_COLLECTION_BRIEFING',
      success: true,
      createdAt: { gte: start },
    },
  })
}

function briefingInput(source: unknown) {
  return JSON.stringify(source, (key, value) =>
    [
      'deferredLimits',
      'distributor',
      'location',
      'source',
      'note',
      'notes',
      'href',
      'caption',
      'recentNotes',
      'recentPhotoMetadata',
      'sourceHash',
    ].includes(key)
      ? undefined
      : value
  )
}

export async function generateBriefing(
  prisma: PrismaClient,
  input: {
    collectionId: string
    userId: string
    source: BriefingSource
    force?: boolean
  }
) {
  if (process.env.AXILDB_AI_BRIEFING_ENABLED !== 'true' || !process.env.OPENAI_API_KEY) {
    return fallbackBriefing(input.source)
  }

  if (!input.force) return fallbackBriefing(input.source)
  const model = await modelFor(prisma, 'briefingNow', process.env.OPENAI_BRIEFING_MODEL || process.env.OPENAI_DESCRIPTION_MODEL || DEFAULT_MODEL)

  try {
    const requestBody = (maxOutputTokens: number) => ({
      model,
      instructions,
      input: briefingInput(input.source),
      max_output_tokens: maxOutputTokens,
      store: false,
    })
    const runRequest = async (maxOutputTokens: number) => {
      await assertMigrationOutboundReleased()
      return providerFetch(OPENAI_RESPONSES_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody(maxOutputTokens)),
      }, prisma)
    }
    const requestedTokens = briefingMaxOutputTokens()
    let response = await runRequest(requestedTokens)
    let payload = await response.json().catch(() => ({}))
    await checkInteractiveCredits(payload)

    if (response.ok && isIncompleteResponse(payload)) {
      await recordAiUsage({
        collectionId: input.collectionId,
        userId: input.userId,
        feature: 'AI_COLLECTION_BRIEFING',
        model,
        usage: tokenUsage(payload),
        success: false,
        error: 'OpenAI briefing response was truncated before completion.',
      })
      const retryTokens = Math.max(requestedTokens * 2, RETRY_MAX_OUTPUT_TOKENS)
      response = await runRequest(retryTokens)
      payload = await response.json().catch(() => ({}))
      await checkInteractiveCredits(payload)
    }

    if (!response.ok) {
      const message = 'OpenAI briefing request failed.'
      await recordAiUsage({
        collectionId: input.collectionId,
        userId: input.userId,
        feature: 'AI_COLLECTION_BRIEFING',
        model,
        usage: tokenUsage(payload),
        success: false,
        error: message,
      })
      return fallbackBriefing(input.source, 'FAILED')
    }
    if (isIncompleteResponse(payload)) {
      const message = 'OpenAI briefing response was truncated before completion.'
      await recordAiUsage({
        collectionId: input.collectionId,
        userId: input.userId,
        feature: 'AI_COLLECTION_BRIEFING',
        model,
        usage: tokenUsage(payload),
        success: false,
        error: message,
      })
      return fallbackBriefing(input.source, 'FAILED')
    }

    const markdown = outputText(payload).trim()
    if (!markdown) return fallbackBriefing(input.source, 'FAILED')
    await recordAiUsage({
      collectionId: input.collectionId,
      userId: input.userId,
      feature: 'AI_COLLECTION_BRIEFING',
      model,
      usage: tokenUsage(payload),
    })
    return {
      status: 'READY' as const,
      title: 'Today’s Collection Briefing',
      summaryMarkdown: markdown,
      model,
    }
  } catch (error) {
    await recordAiUsage({
      collectionId: input.collectionId,
      userId: input.userId,
      feature: 'AI_COLLECTION_BRIEFING',
      model,
      success: false,
      error: error instanceof Error ? error.message : String(error),
    })
    return fallbackBriefing(input.source, 'FAILED')
  }
}

// Automatic notes are generated from the reserved daily snapshot. A manual refresh
// replaces the row and therefore invalidates any older in-flight result.
async function authorized(
  db: Prisma.TransactionClient,
  id: string,
  collectionId: string,
  userId: string,
  sourceHash: string
) {
  const row = await db.collectionBriefing.findFirst({
    where: {
      id,
      collectionId,
      generatedByUserId: userId,
      sourceHash,
      status: 'GENERATING',
      collection: {
        status: 'ACTIVE',
        aiFeaturesEnabled: true,
        aiBriefingEnabled: true,
        memberships: { some: { userId, status: 'ACTIVE', user: { disabledAt: null } } },
      },
    },
    select: { localDate: true, timezone: true },
  })
  return (
    !!row &&
    row.localDate === dateInputValue(new Date(), row.timezone) &&
    !!(await db.aiCuratorSettings.count({ where: { id: 'global', deferredBriefings: true } }))
  )
}
async function acceptDaily(db: PrismaClient, result: Delivery) {
  const { subject: id, collectionId, userId, claim, model } = result.row
  const text =
    result.payload.status === 'completed' && !isIncompleteResponse(result.payload)
      ? outputText(result.payload).trim()
      : ''
  if (
    !collectionId ||
    !userId ||
    !claim ||
    !text ||
    text.length > 12000 ||
    !(await authorized(db, id, collectionId, userId, claim))
  ) {
    await db.$executeRaw`UPDATE "CollectionBriefing" SET status='FALLBACK' WHERE id=${id} AND status='GENERATING'`
    return
  }
  const updated =
    await db.$executeRaw`UPDATE "CollectionBriefing" SET status='READY', "summaryMarkdown"=${text}, model=${model}, "generatedAt"=now()
 WHERE id=${id} AND "collectionId"=${collectionId} AND "generatedByUserId"=${userId} AND "sourceHash"=${claim} AND status='GENERATING'`
  if (updated) await markUsed(db, result)
}

export function briefingLimits() {
  return { daily: dailyCollectionLimit(), tokens: Math.min(8000, briefingMaxOutputTokens()) }
}

export async function processBriefings(db: PrismaClient) {
  if (!process.env.OPENAI_API_KEY) return
  await pollDeferred(db, 'AI_COLLECTION_BRIEFING', (delivery, tx) => acceptDaily(tx, delivery))
  if (await currentCreditPause(db)) return
  await db.$executeRaw`UPDATE "CollectionBriefing" SET status='FALLBACK' WHERE status IN ('GENERATING','QUEUED') AND "createdAt"<now()-interval '12 hours'`
  // Only the web process sees the briefing enable flag. It stamps the authorized
  // snapshot and limits before queuing. The worker rechecks consent and access.
  const remaining =
    8 -
    (await db.deferredAiRequest.count({
      where: { feature: 'AI_COLLECTION_BRIEFING', activeKey: { not: null } },
    }))
  if (remaining <= 0) return
  const rows = await db.collectionBriefing.findMany({
    where: { status: 'QUEUED' },
    take: Math.min(remaining, 4),
    orderBy: { createdAt: 'asc' },
  })
  for (const row of rows) {
    if (await currentCreditPause(db)) break
    const { id, collectionId, generatedByUserId: userId, sourceHash } = row
    if (
      !(await db.$executeRaw`UPDATE "CollectionBriefing" SET status='GENERATING' WHERE id=${id} AND status='QUEUED'`)
    )
      continue
    try {
      if (!userId || !sourceHash || !row.structuredJson) throw new DeferredBlocked()
      const limits = (row.structuredJson as any).deferredLimits
      if (
        !limits ||
        !Number.isSafeInteger(limits.tokens) ||
        limits.tokens < 900 ||
        limits.tokens > 8000 ||
        !Number.isSafeInteger(limits.daily) ||
        limits.daily < 1
      )
        throw new DeferredBlocked()
      const body = {
        model: await modelFor(db, 'briefing'),
        instructions,
        input: briefingInput(row.structuredJson),
        max_output_tokens: limits.tokens,
      }
      const result = await submitDeferred(
        db,
        { feature: 'AI_COLLECTION_BRIEFING', subject: id, collectionId, userId, claim: sourceHash },
        body,
        async (tx) => {
          const pending = await tx.deferredAiRequest.count({
            where: { collectionId, feature: 'AI_COLLECTION_BRIEFING', activeKey: { not: null } },
          })
          if (
            (await modelFor(tx, 'briefing')) !== body.model ||
            !(await authorized(tx, id, collectionId, userId, sourceHash)) ||
            pending + (await dailyUsage(tx, collectionId)) >= limits.daily ||
            (await tx.deferredAiRequest.count({
              where: { feature: 'AI_COLLECTION_BRIEFING', activeKey: { not: null } },
            })) >= 8
          )
            throw new DeferredBlocked()
        }
      )
      await acceptDaily(db, result)
    } catch (error) {
      if (error instanceof CreditPaused) {
        await db.$executeRaw`UPDATE "CollectionBriefing" SET status='QUEUED' WHERE id=${id} AND status='GENERATING'`
        break
      }
      if (!(error instanceof AwaitingResponse))
        await db.$executeRaw`UPDATE "CollectionBriefing" SET status='FALLBACK' WHERE id=${id} AND status='GENERATING'`
    }
  }
}
