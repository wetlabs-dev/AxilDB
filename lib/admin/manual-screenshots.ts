import { callDeploymentAgent, deploymentAgentConfigured } from '../deployment-agent-transport'
import { scenes } from '../manual-scenes'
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
  descriptions: z
    .record(
      z.string(),
      z.object({
        alt: z.string(),
        caption: z.string(),
        width: z.number().positive(),
        height: z.number().positive(),
      })
    )
    .optional(),
  hashes: z.record(z.string(), digest).optional(),
  unchanged: z.array(z.string()).optional(),
  automatic: z.boolean().optional(),
  showcase: z.boolean().optional(),
  selected: z.array(z.string()).optional(),
  baseline: z.string().uuid().optional(),
  rejected: z.array(z.string()).optional(),
  approved: z.array(z.string()).optional(),
  native: z.boolean().optional(),
  count: z.number().int().min(0).nonnegative(),
  files: z.array(z.string()).optional(),
})
const schema = z.object({
  compatible: z.string().optional(),
  processed: z.string().optional(),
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
export async function claimEdition(rev: string) {
  check(deploymentAgentConfigured() && rev === revision() && /^[0-9a-f]{40}$/.test(rev))
  return change(async (s) => {
    if (s.job || s.processed === rev || s.published?.revision === rev) return
    s.processed = rev
    s.job = {
      id: randomUUID(),
      revision: rev,
      native: true,
      automatic: true,
      showcase: true,
      status: 'capturing',
      count: 0,
      started: Date.now(),
      updated: Date.now(),
    }
    return s.job.id
  })
}

function fingerprint(name: string, bytes: Buffer) {
  const target = manualScreenshotTargets.find((t) => t.screenshot === name)!
  return createHash('sha256')
    .update(JSON.stringify([name, target.title, scenes[target.id]]))
    .update(bytes)
    .digest('hex')
}

async function recordImage(s: State, name: string, data: Buffer) {
  const job = s.job!
  const scene = scenes[manualScreenshotTargets.find((t) => t.screenshot === name)!.id]
  ;(job.descriptions ??= {})[name] = {
    alt: scene.alt,
    caption: scene.caption,
    width: scene.compact ? 440 : 724,
    height: scene.height,
  }
  const hash = fingerprint(name, data)
  ;(job.hashes ??= {})[name] = hash
  const live = s.published
  if (
    live?.showcase &&
    live.hashes?.[name] === hash &&
    live.files?.includes(name) &&
    (await readFile(path.join(root(), live.id, name)).then(
      (bytes) => bytes.equals(data),
      () => false
    ))
  ) {
    ;(job.unchanged ??= []).push(name)
    ;(job.approved ??= []).push(name)
  }
  if (++job.count === names.length) job.status = 'review'
  job.updated = Date.now()
}

export async function manageManual(
  action: string,
  value: string,
  actor: string,
  selected: string[] = [],
  baseline = ''
) {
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
    } else if (action === 'queue' || action === 'select') {
      if (action === 'select') {
        const live = s.published
        check(
          native &&
            live?.showcase &&
            live.id === baseline &&
            (live.revision === value || s.compatible === value + live.id) &&
            names.every((n) => live.files?.includes(n))
        )
        check(
          selected.length > 0 &&
            selected.length <= names.length &&
            new Set(selected).size === selected.length &&
            selected.every((n) => names.includes(n))
        )
      }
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
        showcase: true,
        ...(action === 'select' ? { baseline, selected } : {}),
        status: native ? 'capturing' : 'queued',
        count: 0,
        revision: value,
        started: Date.now(),
        updated: Date.now(),
      }
      if (native) {
        started = s.job.id
        s.processed = value
      }
    } else if (action === 'restore') {
      check((s.published ?? s.previous)?.id === value && !job && value)
      const current = s.published
      s.published = s.previous
      s.previous = current
    } else {
      check(job && job.id === value)
      if (action === 'approve' || action === 'reject') {
        const name = selected[0]
        check(
          job.status === 'review' &&
            job.revision === revision() &&
            selected.length === 1 &&
            names.includes(name)
        )
        job.approved = (job.approved || []).filter((n) => n !== name)
        job.rejected = (job.rejected || []).filter((n) => n !== name)
        if (action === 'approve') job.approved.push(name)
        else job.rejected.push(name)
        return
      }
      delete s.job
      if (action === 'discard') return job.id
      check(
        action === 'publish' &&
          job.showcase &&
          !job.rejected?.length &&
          names.every((n) => job.approved?.includes(n)) &&
          job.revision === revision() &&
          job.status === 'review' &&
          job.count === names.length
      )
      for (const name of names) {
        const file = path.join(root(), job.id, name)
        check((await stat(file)).isFile() && job.hashes?.[name] === fingerprint(name, await readFile(file)))
      }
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
      await recordImage(s, name, data)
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
      const data = await normalizeScreenshot(Buffer.from(item.png, 'base64'), item.name)
      check(data.length <= 5_000_000)
      const duplicate = await change(async (s) => {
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
        let output = data
        if (job.selected && !job.selected.includes(item.name)) {
          check(
            s.published &&
              s.published.id === job.baseline &&
              (s.published.revision === job.revision || s.compatible === job.revision + s.published.id)
          )
          output = await readFile(path.join(root(), s.published.id, item.name))
          check(output.length <= 5_000_000)
        }
        await writeFile(path.join(dir, names[index]), output, { mode: 0o600, flag: 'wx' })
        await recordImage(s, item.name, output)
        if (job.automatic && job.count === names.length && job.unchanged?.length === names.length) {
          s.compatible = job.revision + s.published!.id
          delete s.job
          return job.id
        }
      })
      await removeBatch(duplicate)
    }
  } catch {
    console.warn('Manual screenshot capture failed', id)
    await change(async (s) => {
      if (s.job?.native && s.job.id === id && s.job.status === 'capturing') s.job.status = 'failed'
    }).catch(() => {}) // Maintenance holds leave the attempt to expire.
  }
}
