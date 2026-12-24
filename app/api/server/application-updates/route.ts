import { prisma } from '@/lib/prisma'
import { validRequestOrigin } from '@/lib/request-origin'
import { NextRequest, NextResponse } from 'next/server'
import { setTimeout as delay } from 'node:timers/promises'
import { getCurrentUser, requireServerAdmin, audit } from '@/lib/auth'
import {
  callDeploymentAgent,
  type DeploymentEvent,
  type DeploymentJob,
  type DeploymentStatus,
  type StorageReview,
  type DeploymentOperation,
} from '@/lib/deployment-agent'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
const json = (value: unknown, status = 200) =>
  NextResponse.json(value, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  })
async function authorize() {
  if (!(await getCurrentUser()))
    throw new Error('Sign in with a verified server administrator account.')
  return requireServerAdmin()
}
function failure(error: unknown) {
  const message = error instanceof Error ? error.message : 'Deployment operation failed.'
  if (/NEXT_REDIRECT|permission|admin|Sign in/i.test(message))
    return json({ error: 'Verified server administrator access is required.' }, 403)
  return json({ error: message }, 409)
}
// Resolve only actors already in the authorized response. Audit IDs remain immutable.
async function labelRequesters(jobs: (DeploymentJob | null)[]) {
  const ids = [...new Set(jobs.flatMap((job) => (job?.actor ? [job.actor] : [])))]
  if (!ids.length) return
  const accounts = await prisma.user
    .findMany({
      where: { id: { in: ids } },
      select: { id: true, email: true },
    })
    .catch(() => []) // A directory lookup must never interrupt job monitoring.
  const labels = new Map(accounts.map((account) => [account.id, account.email] as const))
  for (const job of jobs) if (job) job.actorLabel = labels.get(job.actor)
}

export async function GET(req: NextRequest) {
  try {
    const user = await authorize()
    const mode = req.nextUrl.searchParams.get('mode') || 'status'
    const id = req.nextUrl.searchParams.get('jobId') || ''
    if (!['status', 'job', 'events', 'recovery'].includes(mode))
      return json({ error: 'Invalid deployment operation.' }, 400)
    if (mode !== 'status' && !/^[a-f0-9]{32}$/.test(id))
      return json({ error: 'Invalid deployment job.' }, 400)
    if (mode === 'status') {
      const status = await callDeploymentAgent<DeploymentStatus>('STATUS', user.id, {}, req.signal)
      await labelRequesters([...status.history, status.activeJob, status.lastSuccessfulUpgrade])
      return json(status)
    }
    if (mode === 'job') {
      const job = await callDeploymentAgent<DeploymentJob>(
        'JOB',
        user.id,
        { jobId: id },
        req.signal
      )
      await labelRequesters([job])
      return json(job)
    }
    if (mode === 'recovery')
      return json(
        await callDeploymentAgent(
          'RECOVERY_OPTIONS',
          user.id,
          { jobId: id },
          req.signal
        )
      )
    const rawCursor =
      req.headers.get('last-event-id') ||
      req.nextUrl.searchParams.get('after') ||
      '0'
    if (!/^\d{1,16}$/.test(rawCursor))
      return json({ error: 'Invalid event cursor.' }, 400)
    let cursor = Number(rawCursor)
    if (!Number.isSafeInteger(cursor))
      return json({ error: 'Invalid event cursor.' }, 400)
    if (req.nextUrl.searchParams.get('stream') !== '1')
      return json(
        await callDeploymentAgent(
          'EVENTS',
          user.id,
          {
            jobId: id,
            after: cursor,
          },
          req.signal
        )
      )
    const encoder = new TextEncoder()
    const cancellation = new AbortController()
    const signal = AbortSignal.any([
      req.signal,
      cancellation.signal,
      AbortSignal.timeout(25_000),
    ])
    let pending: DeploymentEvent[] = []
    let polled = false
    // Read only on demand: at most one bounded agent page plus one queued event.
    // Durable events are replayed by cursor, so a slow reader loses no history.
    const stream = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          signal.addEventListener(
            'abort',
            () => {
              pending = []
              try {
                controller.close()
              } catch {}
            },
            { once: true }
          )
        },
        async pull(controller) {
          try {
            if (signal.aborted) {
              controller.close()
              return
            }
            if (!pending.length) {
              if (polled) await delay(1500, undefined, { signal })
              const result = await callDeploymentAgent<{
                events: DeploymentEvent[]
              }>('EVENTS', user.id, { jobId: id, after: cursor }, signal)
              pending = result.events
              polled = true
            }
            if (signal.aborted) {
              pending = []
              controller.close()
              return
            }
            const event = pending.shift()
            if (event) {
              cursor = event.id
              controller.enqueue(
                encoder.encode(
                  `id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`
                )
              )
            } else controller.enqueue(encoder.encode(': connected\n\n'))
          } catch {
            pending = []
            try {
              controller.close()
            } catch {}
          }
        },
        cancel() {
          cancellation.abort()
          pending = []
        },
      },
      { highWaterMark: 1 }
    )
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'private, no-store',
        'X-Accel-Buffering': 'no',
      },
    })
  } catch (error) {
    return failure(error)
  }
}
export async function POST(req: NextRequest) {
  try {
    if (!validRequestOrigin(req))
      return json({ error: 'Invalid request origin.' }, 403)
    const user = await authorize()
    if (!req.headers.get('content-type')?.includes('application/json'))
      return json({ error: 'Expected JSON.' }, 400)
    const raw = await req.text()
    if (raw.length > 4096) return json({ error: 'Payload too large.' }, 400)
    const input = JSON.parse(raw)
    const allowed: Record<string, string[]> = {
      CHECK_UPDATES: [],
      STORAGE_REVIEW: ['policy', 'days'],
      STORAGE_APPLY: ['requestId', 'approval', 'confirmed', 'retirement', 'recoveryVerified'],
      CLEAN_BUILD_CACHE: ['requestId', 'confirmed'],
      PREFLIGHT: ['revision'],
      START_UPGRADE: [
        'revision',
        'requestId',
        'confirmed',
        'migrationApproval',
      ],
      ROLLBACK: ['jobId', 'confirmed'],
      RECONCILE: ['jobId', 'confirmed'],
    }
    if (
      !input ||
      typeof input !== 'object' ||
      Array.isArray(input) ||
      typeof input.operation !== 'string' ||
      !Object.prototype.hasOwnProperty.call(allowed, input.operation) ||
      Object.keys(input).some(
        (key) => key !== 'operation' && !allowed[input.operation].includes(key)
      )
    )
      return json({ error: 'Invalid deployment operation payload.' }, 400)
    if (
      ['PREFLIGHT', 'START_UPGRADE'].includes(input.operation) &&
      !/^[a-f0-9]{40}$/.test(input.revision || '')
    )
      return json({ error: 'Choose an exact approved revision.' }, 400)
    if (
      ['ROLLBACK', 'RECONCILE'].includes(input.operation) &&
      !/^[a-f0-9]{32}$/.test(input.jobId || '')
    )
      return json({ error: 'Invalid deployment job.' }, 400)
    if (
      ['START_UPGRADE', 'ROLLBACK', 'RECONCILE', 'CLEAN_BUILD_CACHE', 'STORAGE_APPLY'].includes(input.operation) &&
      input.confirmed !== true
    )
      return json({ error: 'Explicit confirmation is required.' }, 400)
    if (
      ['START_UPGRADE', 'CLEAN_BUILD_CACHE', 'STORAGE_APPLY'].includes(input.operation) &&
      !/^[a-f0-9-]{32,36}$/.test(input.requestId || '')
    )
      return json({ error: 'Invalid request identifier.' }, 400)
    if (
      input.migrationApproval !== undefined &&
      (typeof input.migrationApproval !== 'string' ||
        !/^[a-f0-9]{64}$/.test(input.migrationApproval))
    )
      return json({ error: 'Invalid migration approval.' }, 400)
    if (input.operation === 'STORAGE_REVIEW' &&
      (input.policy === 'gc' ? input.days !== 0 : !['build', 'scanner', 'images', 'legacy', 'phase1', 'containers'].includes(input.policy) || ![7, 30, 90].includes(input.days)))
      return json({ error: 'Invalid retention policy.' }, 400)
    if (input.operation === 'STORAGE_APPLY' &&
      (typeof input.requestId !== 'string' || typeof input.approval !== 'string' || !/^[a-f0-9]{64}$/.test(input.approval)))
      return json({ error: 'Review storage before cleanup.' }, 400)
    if (input.operation === 'STORAGE_APPLY' &&
      ('retirement' in input || 'recoveryVerified' in input) &&
      (input.recoveryVerified !== true || !['COLLECT GARBAGE', 'RETIRE PHASE I CONTAINERS', 'RETIRE PHASE I IMAGES'].includes(input.retirement)))
      return json({ error: 'Confirm the retirement scope and a verified recovery copy.' }, 400)
    const { operation, ...fields } = input
    if (operation === 'START_UPGRADE') delete fields.confirmed
    await audit(
      user,
      'UPDATE',
      'APPLICATION_DEPLOYMENT',
      fields.jobId || null,
      `Requested ${operation}`,
      {
        policy: fields.policy,
        retirement: fields.retirement,
        recoveryVerified: fields.recoveryVerified,
        days: fields.days,
        revision: fields.revision,
        requestId: fields.requestId,
        migrationApproval: fields.migrationApproval,
      }
    )
    const result = await callDeploymentAgent(
      operation as DeploymentOperation,
      user.id,
      fields
    )
    if (operation === 'STORAGE_REVIEW' && fields.policy === 'gc') {
      // Only aggregate counts cross this boundary. File and backup removal
      // remain with their respective owners and explicit review contracts.
      const { scanBackupStorage } = await import('@/lib/admin/backup-storage')
      const { scanOrphanedImages } = await import('@/lib/admin/orphanedImages')
      const [backups, uploads] = await Promise.all([
        scanBackupStorage(prisma).then(scan => {
          if (!scan.filesystem || scan.entries.some(e => e.status === 'Storage unavailable')) return null
          return {
            count: scan.entries.length,
            bytes: scan.entries.reduce((sum, e) => sum + (e.allocatedBytes ?? 0), 0),
            pending: scan.entries.filter(e => ['Pending cleanup', 'Deletion failed', 'Metadata reconciliation'].includes(e.status)).length,
          }
        }).catch(() => null),
        scanOrphanedImages(prisma).then(scan => scan.missingUploadDir ? null : {
          count: scan.orphanedFiles.length, bytes: scan.orphanedBytes,
        }).catch(() => null),
      ])
      return json({ ...(result as StorageReview), application: { backups, uploads } })
    }
    return json(result)
  } catch (error) {
    return failure(error)
  }
}
