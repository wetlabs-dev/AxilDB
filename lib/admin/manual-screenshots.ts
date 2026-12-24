import { callDeploymentAgent, deploymentAgentConfigured } from '../deployment-agent-transport'
import { normalizeScreenshot } from './manual-png'
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { prisma } from '../prisma'
import { migrationOutboundHeld } from '../migration-hold'
import { manualScreenshotTargets } from '../user-manual'
import { backupRootAbsolutePath } from './restore-management'

const root = () => path.join(backupRootAbsolutePath(), '.manual-screens')
export const names = manualScreenshotTargets.map((t) => t.screenshot)
export const revision = () => process.env.SOURCE_COMMIT || process.env.GIT_COMMIT || 'local'
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const batch = z.object({
  id: z.string().uuid(),
  revision: z.string(),
  started: z.number(),
  updated: z.number(),
  status: z.enum(['queued', 'capturing', 'failed', 'review']),
  native: z.boolean().optional(),
  count: z.number().int().min(0).nonnegative(),
  files: z.array(z.string()).optional(),
})
const schema = z.object({
  fingerprint: digest.optional(),
  seen: z.number().optional(),
  workerRevision: z.string().optional(),
  job: batch.optional(),
  published: batch.optional(),
  previous: batch.optional(),
})
type State = z.infer<typeof schema>
const stateFile = () => path.join(root(), 'state.json')
export const expired = (job: z.infer<typeof batch>) =>
  (job.status === 'capturing' || job.status === 'queued') && Date.now() - job.updated > 15 * 60_000

export async function readManualState(): Promise<State> {
  try {
    return schema.parse(JSON.parse(await readFile(stateFile(), 'utf8')))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw e
  }
}

// A single atomic pointer controls the whole set. Never write into the public tree.
async function change<T>(edit: (s: State) => Promise<T>) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(184931, 6248)`
    if (await migrationOutboundHeld()) throw Error('Maintenance hold')
    const s = await readManualState()
    const before = JSON.stringify(s)
    const result = await edit(s)
    const after = JSON.stringify(schema.parse(s))
    if (before !== after) {
      await mkdir(root(), { recursive: true, mode: 0o700 })
      const tmp = stateFile() + '.tmp'
      await writeFile(tmp, after, { mode: 0o600 })
      await rename(tmp, stateFile())
    }
    return result
  })
}
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Invalid or outdated screenshot request')
}
async function removeBatch(id?: string) {
  if (id) await rm(path.join(root(), z.string().uuid().parse(id)), { recursive: true, force: true })
}
export async function manageManual(action: string, value: string, actor: string) {
  const native = deploymentAgentConfigured()
  if (native) check(action !== 'pair' && action !== 'disconnect')
  let started: string | undefined
  const discarded = await change(async (s) => {
    const job = s.job
    if (action === 'pair') {
      check(!s.fingerprint)
      s.fingerprint = digest.parse(value)
    } else if (action === 'disconnect') {
      check(!job && value === s.fingerprint)
      delete s.fingerprint
      delete s.seen
      delete s.workerRevision
    } else if (action === 'queue') {
      check(
        !job &&
          (native
            ? /^[0-9a-f]{40}$/.test(value)
            : s.fingerprint &&
              value === revision() &&
              s.workerRevision === value &&
              s.seen &&
              Date.now() - s.seen < 120000) &&
          value === revision()
      )
      s.job = {
        id: randomUUID(),
        native,
        status: native ? 'capturing' : 'queued',
        count: 0,
        revision: value,
        started: Date.now(),
        updated: Date.now(),
      }
      if (native) started = s.job.id
    } else if (action === 'restore') {
      check((s.published ?? s.previous)?.id === value && !job && value)
      const current = s.published
      s.published = s.previous
      s.previous = current
    } else {
      check(job && job.id === value)
      delete s.job
      if (action === 'discard') return job.id
      check(
        action === 'publish' &&
          job.revision === revision() &&
          job.status === 'review' &&
          job.count === names.length
      )
      for (const name of names) check((await stat(path.join(root(), job.id, name))).isFile())
      const old = s.previous?.id
      s.previous = s.published
      job.files = names
      s.published = job
      return old
    }
  })
  console.info(JSON.stringify({ event: 'manual_screenshots', action, actor, at: new Date().toISOString() }))
  await removeBatch(discarded)
  return started
}

export function authenticate(s: State, token: string) {
  check(!deploymentAgentConfigured() && !s.job?.native)
  check(
    s.fingerprint &&
      /^[a-f0-9]{64}$/.test(token) &&
      timingSafeEqual(createHash('sha256').update(token).digest(), Buffer.from(s.fingerprint, 'hex'))
  )
}
export function claim(token: string, version: string) {
  return change(async (s) => {
    authenticate(s, token)
    check(/^(local|[0-9a-f]{40})$/.test(version))
    if (!s.seen || Date.now() - s.seen > 30000 || s.workerRevision !== version) {
      s.seen = Date.now()
      s.workerRevision = version
    }
    const job = s.job
    if (!job || job.status !== 'queued' || expired(job) || job.revision !== version || revision() !== version)
      return null
    job.status = 'capturing'
    job.updated = Date.now()
    return job.id
  })
}
export function checkCapture(s: State, token: string, id: string, name: string) {
  authenticate(s, token)
  const j = s.job
  check(j && j.id === id && j.revision === revision() && j.status === 'capturing' && !expired(j))
  check(name === 'fail' || name === names[j.count])
  return j
}
export function submitCapture(token: string, id: string, name: string, data?: Buffer) {
  return change(async (s) => {
    const job = checkCapture(s, token, id, name)
    s.seen = Date.now()
    if (name === 'fail') job.status = 'failed'
    else {
      check(data && data.length <= 5_000_000)
      const dir = path.join(root(), job.id)
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await writeFile(path.join(dir, name), data, { mode: 0o600 })
      if (++job.count === names.length) job.status = 'review'
    }
    job.updated = Date.now()
  })
}
export async function captureImage(id: string, name: string, admin: boolean) {
  const s = await readManualState()
  if (
    !names.includes(name) ||
    !(s.published?.id === id || (admin && s.job?.id === id && s.job.status === 'review'))
  )
    return null
  return readFile(path.join(root(), id, name))
}

export async function captureLocal(id: string, actor: string) {
  try {
    const pending = (await readManualState()).job
    check(
      pending?.native &&
        pending.id === id &&
        pending.status === 'capturing' &&
        !expired(pending) &&
        pending.revision === revision() &&
        !(await migrationOutboundHeld())
    )
    const result = await callDeploymentAgent<{ revision: string; images: { name: string; png: string }[] }>(
      'MANUAL_CAPTURE',
      actor,
      { revision: revision() }
    )
    check(
      result.revision === revision() && Array.isArray(result.images) && result.images.length === names.length
    )
    for (const [index, item] of result.images.entries()) {
      check(item.name === names[index] && typeof item.png === 'string')
      const data = await normalizeScreenshot(Buffer.from(item.png, 'base64'))
      check(data.length <= 5_000_000)
      await change(async (s) => {
        const job = s.job
        check(
          job?.native &&
            job.id === id &&
            job.status === 'capturing' &&
            !expired(job) &&
            job.revision === revision() &&
            job.count === index
        )
        const dir = path.join(root(), id)
        await mkdir(dir, { recursive: true, mode: 0o700 })
        await writeFile(path.join(dir, names[index]), data, { mode: 0o600, flag: 'wx' })
        if (++job.count === names.length) job.status = 'review'
        job.updated = Date.now()
      })
    }
  } catch {
    console.warn('Manual screenshot capture failed', id)
    await change(async (s) => {
      if (s.job?.native && s.job.id === id && s.job.status === 'capturing') s.job.status = 'failed'
    }).catch(() => {}) // Maintenance holds leave the attempt to expire.
  }
}
