import { readFile } from 'node:fs/promises'
import { request } from 'node:http'
import { createHmac, randomBytes } from 'node:crypto'

export const deploymentProtocol = 1
export type DeploymentOperation =
  | 'NOTIFICATIONS'
  | 'MANUAL_CAPTURE'
  | 'STATUS'
  | 'CHECK_UPDATES'
  | 'CLEAN_BUILD_CACHE'
  | 'STORAGE_REVIEW'
  | 'STORAGE_APPLY'
  | 'PREFLIGHT'
  | 'START_UPGRADE'
  | 'JOB'
  | 'EVENTS'
  | 'RECOVERY_OPTIONS'
  | 'ROLLBACK'
  | 'RECONCILE'
export type DeploymentEvent = {
  id: number
  job_id: string
  timestamp: string
  stage: string
  level: string
  message: string
}
export type DeploymentJob = {
  id: string
  revision: string
  previous: string | null
  actor: string
  actorLabel?: string
  stage: string
  status: string
  created: string
  started: string | null
  finished: string | null
  data: {
    kind?: 'PHASE_TWO' | 'BUILD_CACHE_CLEANUP' | 'STORAGE_RETENTION'
    cacheCleanup?: { beforeAvailableBytes: number; afterAvailableBytes: number; availableDeltaBytes: number; checkedAt: string; policy: string; removed?: number; days?: number }
    backup?: string
    migrationStatus?: string
    hasMigrations?: boolean
    error?: string
    failedStage?: string
    health?: { status: string }
    recoveryResult?: string
  }
}
export type UpdateCheck = {
  current: string
  revision: string
  branch: string
  ahead: number
  eligible: boolean
  clean: boolean
  fastForward: boolean
  commits: Array<{ revision: string; subject: string }>
}
export type Preflight = {
  reviewable?: boolean
  migrationReview?: {
    digest: string
    requiresApproval: boolean
    files: Array<{
      path: string
      blob: string
      sql: string
      requiresApproval: boolean
    }>
  } | null
  ready: boolean
  revision: string
  previous: string
  migrations: string[]
  checks: Array<{ name: string; ok: boolean; message?: string }>
}
export type DeploymentStatus = {
  capabilities?: string[]
  protocol: number
  application: string
  revision: string | null
  branch: string
  deployedAt: string | null
  health: { status: string; message?: string }
  checked: UpdateCheck | null
  activeJob: DeploymentJob | null
  history: DeploymentJob[]
  lastSuccessfulUpgrade: DeploymentJob | null
}
export type RecoveryOptions = {
  applicationRollback: boolean
  reasons: string[]
  manualRecovery: string
}

export function deploymentAgentConfigured() {
  return Boolean(
    process.env.AXILDB_DEPLOY_AGENT_SOCKET &&
      process.env.AXILDB_DEPLOY_AGENT_KEY_FILE
  )
}
export async function callDeploymentAgent<T>(
  operation: DeploymentOperation,
  actor: string,
  fields: Record<string, unknown> = {},
  signal?: AbortSignal
): Promise<T> {
  if (!deploymentAgentConfigured())
    throw new Error(
      'Install and configure the independent host deployment agent first.'
    )
  const secret = (
    await readFile(process.env.AXILDB_DEPLOY_AGENT_KEY_FILE!, 'utf8')
  ).trim()
  const body = JSON.stringify({
    ...fields,
    protocol: deploymentProtocol,
    operation,
    actor,
  })
  const timestamp = String(Math.floor(Date.now() / 1000))
  const nonce = randomBytes(16).toString('hex')
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}\n${nonce}\n${body}`)
    .digest('hex')
  return new Promise((resolve, reject) => {
    const req = request(
      {
        signal,
        socketPath: process.env.AXILDB_DEPLOY_AGENT_SOCKET!,
        path: '/v1/operations',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          'X-AxilDB-Time': timestamp,
          'X-AxilDB-Nonce': nonce,
          'X-AxilDB-Signature': signature,
        },
      },
      (res) => {
        let data = ''
        res.on('error', reject)
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          data += chunk
          if (data.length > (operation === 'MANUAL_CAPTURE' ? 32_000_000 : 2_000_000))
            req.destroy(new Error('Agent response exceeded its limit.'))
        })
        res.on('end', () => {
          try {
            const value = JSON.parse(data)
            if (res.statusCode !== 200)
              return reject(
                new Error(value.error || 'Agent operation was rejected.')
              )
            if (value.protocol !== deploymentProtocol)
              return reject(
                new Error(
                  'Deployment agent protocol mismatch. Upgrade the host agent separately.'
                )
              )
            resolve(value.data as T)
          } catch {
            reject(new Error('Deployment agent returned an invalid response.'))
          }
        })
      }
    )
    req.setTimeout(
      operation === 'PREFLIGHT' || operation === 'MANUAL_CAPTURE'
        ? 300_000
        : operation === 'CHECK_UPDATES' || operation === 'STORAGE_REVIEW'
          ? 180_000
          : 45_000,
      () =>
        req.destroy(
          new Error(
            'Agent request timed out. Check deployment history before retrying.'
          )
        )
    )
    req.on('error', () =>
      reject(
        new Error(
          'The host deployment agent is unavailable. An existing job may still be running; reconnect to retrieve its state.'
        )
      )
    )
    req.end(body)
  })
}

export type StorageReview = {
  state: { available: number; total: number }
  docker: { available: number; total: number }
  sameDevice: boolean
  floor: number
  deployments: number
  completed: number
  scannerBytes: number
  legacyImages: number
  eligible: number
  targets: string[]
  selectedBytes: number | null
  rows: Array<Record<'Type' | 'Size' | 'TotalCount' | 'Active' | 'Reclaimable', string>>
  approval: string
  revision: string
  completeSets?: number
  retainedSets?: number
  selectedSets?: number
  insufficient?: boolean
  imageTags?: number
  legacyTags?: number
  fileCount?: number
  application?: {
    backups: null | { count: number; bytes: number; pending: number }
    uploads: null | { count: number; bytes: number }
  }
  policy: 'gc' | 'build' | 'images' | 'scanner' | 'legacy' | 'phase1' | 'containers'
  phase1Images?: number
  phase2Images?: number
  protections?: Record<string, { count: number; examples: string[] }>
  legacyIds?: Record<string, string>
  days: number
  expires: number
}
