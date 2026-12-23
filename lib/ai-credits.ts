import { Prisma, type PrismaClient } from '@prisma/client'
import { prisma } from './prisma'

type DB = Prisma.TransactionClient
export const creditIncident = 'OPENAI_CREDIT_EXHAUSTED'
export const creditMessage = 'AI work paused because the provider reported exhausted credits.'
export class CreditPaused extends Error {
  constructor() { super(creditMessage) }
}

// Match the provider error envelope only. Generated prose, ordinary rate limits,
// ambiguous insufficient_quota and local budget limits cannot stop the server.
export function exhausted(error: unknown) {
  if (!error || typeof error !== 'object') return false
  const { code, type, message } = error as Record<string, unknown>
  if (code === 'credit_balance_exhausted' || type === 'credit_balance_exhausted') return true
  if (code && code !== 'insufficient_quota') return false
  return typeof message === 'string' &&
    /^(?:you have no credits remaining|(?:your )?(?:api )?credit balance (?:is |has been )?exhausted)(?:[.!,\s]|$)/i.test(message.trim())
}

export const creditJobs: Prisma.AiCuratorJobWhereInput = {
  status: { in: ['WAITING_FOR_HUMAN', 'DEFERRED'] },
  OR: [{ blockingReason: 'credit_balance_exhausted' }, ...['You have no credits remaining.', 'Your credit balance is exhausted.', 'Credit balance exhausted.'].map(
    startsWith => ({ blockingReason: { startsWith, mode: 'insensitive' as const } })
  )],
}

export function currentCreditPause(db: DB) {
  return db.serverIncident.findFirst({
    where: { type: creditIncident, status: 'OPEN' },
    select: { id: true, detectedAt: true },
  })
}

async function serialized<T>(db: DB, fn: (tx: DB) => Promise<T>): Promise<T> {
  const run = async (tx: DB) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(186104, 91)`
    return fn(tx)
  }
  return '$transaction' in db ? (db as PrismaClient).$transaction(run) : run(db)
}

export async function pauseForCredits(db: DB) {
  return serialized(db, async tx => {
    const existing = await currentCreditPause(tx)
    if (existing) return existing
    return tx.serverIncident.create({
      data: {
        type: creditIncident, category: 'AI', severity: 'CRITICAL', detectedAt: new Date(),
        title: 'AI work paused', description: creditMessage + ' Verify billing and resume in AI Curator.',
      },
      select: { id: true, detectedAt: true },
    })
  })
}

export async function resumeCredits(db: DB, incidentId: string, adminId: string) {
  return serialized(db, async tx => {
    const open = await currentCreditPause(tx)
    if (!open || open.id !== incidentId) return false
    const now = new Date()
    await tx.serverIncident.update({
      where: { id: open.id }, data: { status: 'RESOLVED', resolvedAt: now,
        durationSeconds: Math.max(0, Math.floor((+now - +open.detectedAt) / 1000)),
        metadata: { creditsVerifiedBy: adminId } },
    })
    return true
  })
}

async function readCreditError(response: Response) {
  const reader = response.clone().body?.getReader()
  if (!reader) return null
  try {
    const bytes = new Uint8Array(65536)
    let size = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) return JSON.parse(new TextDecoder().decode(bytes.subarray(0, size)))
      if (size + value.length > bytes.length) return null
      bytes.set(value, size)
      size += value.length
    }
  } catch {
    return null
  } finally {
    void reader.cancel().catch(() => {})
  }
}

export async function checkInteractiveCredits(payload: unknown) {
  await checkTerminalCredits(prisma, payload)
}

// New work stops across processes. Retrieving or cancelling existing handles
// remains available so held costs and completed results can be reconciled.
export async function providerFetch(url: string, init: RequestInit, db: DB = prisma) {
  const submitting = init.method === 'POST' && !url.endsWith('/cancel')
  if (submitting && await currentCreditPause(db)) throw new CreditPaused()
  const response = await fetch(url, init)
  if (!response.ok) {
    const payload = await readCreditError(response)
    if (exhausted(payload?.error)) {
      await pauseForCredits(db)
      if (submitting && [400, 402, 403, 429].includes(response.status)) throw new CreditPaused()
    }
  }
  return response
}

export async function checkTerminalCredits(db: DB, payload: any) {
  if (payload?.status === 'failed' && exhausted(payload.error)) await pauseForCredits(db)
}
