import {failureDetails} from './retry'
import { pruneMutationRecords } from './retention'
import { randomUUID } from 'node:crypto'
import { hashToken } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { boundedSetting, oauthConfig, publicBaseUrl } from './config'
import { fail, grantsSchema, IntegrationError } from './contracts'
import type { IntegrationContext } from './authorization'

export const privateHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
export async function authenticate(request: Request): Promise<IntegrationContext> {
  if (process.env.AXILDB_EXTERNAL_API_ENABLED === 'false') return fail(503, 'integrations_disabled')
  const policy = await prisma.integrationPolicy.findUnique({ where: { id: 'default' } })
  if (!policy?.enabled) return fail(503, 'integrations_disabled')
  await enforceRate('incoming', boundedSetting('AXILDB_INTEGRATION_INCOMING_RATE_LIMIT', 3000, 1, 100000))
  const header = request.headers.get('authorization')
  if (!header || !/^Bearer [^\s]+$/i.test(header) || header.length > 16384) return fail(401, 'invalid_token')
  const token = header.slice(7)
  let authorization
  if (token.startsWith('axil_')) {
    authorization = await prisma.integrationAuthorization.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true, client: true } })
    if (authorization?.client.type !== 'PERSONAL') return fail(401, 'invalid_token')
  } else {
    const artifact=await prisma.oAuthArtifact.findUnique({where:{model_key:{model:'AccessToken',key:hashToken(token)}}})
    if(!artifact || artifact.expiresAt<=new Date())return fail(401,'invalid_token')
    const payload=artifact.payload as {accountId?:string;clientId?:string;aud?:string;scope?:string;exp?:number}
    if(payload.aud!==oauthConfig().audience || !payload.scope?.split(' ').includes('axildb.read') || !payload.accountId || !payload.clientId || !payload.exp || payload.exp*1000<=Date.now() || !artifact.grantId)return fail(401,'invalid_token')
    const grant=await prisma.oAuthArtifact.findUnique({where:{model_key:{model:'Grant',key:hashToken(artifact.grantId)}}})
    if(!grant || grant.expiresAt<=new Date())return fail(401,'invalid_token')
    authorization=await prisma.integrationAuthorization.findUnique({where:{oauthGrantId:artifact.grantId},include:{user:true,client:true}})
    if(!authorization || authorization.userId!==payload.accountId || authorization.client.oauthClientId!==payload.clientId || !authorization.client.firstParty || authorization.needsReauthorization || authorization.client.type!=='OAUTH')return fail(401,'invalid_token')
  }
  if (!authorization || authorization.revokedAt || authorization.expiresAt <= new Date() || authorization.user.disabledAt || !authorization.client.enabled) return fail(401, 'invalid_token')
  try {
    const maximum: unknown = JSON.parse(authorization.client.maxPermissions)
    const disabled: unknown = JSON.parse(policy.disabledOperations)
    if (!Array.isArray(maximum) || !maximum.every(p => typeof p === 'string') || !Array.isArray(disabled) || !disabled.every(p => typeof p === 'string')) return fail(403, 'invalid_authorization')
    return { authorizationId: authorization.id, clientId: authorization.clientId, user: { id: authorization.user.id, email: authorization.user.email, role: authorization.user.role }, grants: grantsSchema.parse(JSON.parse(authorization.grantsJson)), maxPermissions: maximum, disabledOperations: disabled }
  } catch { return fail(403, 'invalid_authorization') }
}

let lastCleanup = 0
export async function enforceRate(key: string, limit = boundedSetting('AXILDB_INTEGRATION_RATE_LIMIT', 120, 1, 10000)) {
  if (Date.now() - lastCleanup > 300000) {
    lastCleanup = Date.now()
    try {
      await pruneMutationRecords()
      await prisma.integrationRateWindow.deleteMany({ where: { expiresAt: { lt: new Date() } } })
      await prisma.integrationLinkRequest.deleteMany({ where: { expiresAt: { lt: new Date() } } })
      await prisma.oAuthConsent.deleteMany({ where: { expiresAt: { lt: new Date() } } })
      await prisma.integrationActivity.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - boundedSetting('AXILDB_INTEGRATION_AUDIT_DAYS', 90, 1, 3650) * 86400000) } } })
    } catch { lastCleanup = 0; return fail(503, 'maintenance_unavailable') }
  }
  const minute = Math.floor(Date.now() / 60000)
  const row = await prisma.integrationRateWindow.upsert({ where: { key: `${key}:${minute}` }, create: { key: `${key}:${minute}`, count: 1, expiresAt: new Date((minute + 2) * 60000) }, update: { count: { increment: 1 } } })
  if (row.count > limit) return fail(429, 'rate_limited')
}
export async function enforceLimits(context: IntegrationContext) {
  await enforceRate(`authorization:${context.authorizationId}`)
  await enforceRate(`user:${context.user.id}`, boundedSetting('AXILDB_INTEGRATION_USER_RATE_LIMIT', 300, 1, 10000))
  await enforceRate(`client:${context.clientId}`, boundedSetting('AXILDB_INTEGRATION_CLIENT_RATE_LIMIT', 1000, 1, 10000))
}
export async function recordActivity(context: IntegrationContext | undefined, requestId: string, operation: string, channel: string, status: number, start: number) {
  await prisma.integrationActivity.create({ data: { authorizationId: context?.authorizationId, actorId: context?.user.id, clientId: context?.clientId, requestId, operation, interface: channel, status, durationMs: Math.max(0, Date.now() - start) } })
  if (context && status < 400) await prisma.integrationAuthorization.updateMany({ where: { id: context.authorizationId }, data: { lastUsedAt: new Date() } })
}
export function problem(error: unknown, requestId = randomUUID()) {
  const {code,...detail}=failureDetails(error,requestId)
  const {status}=detail
  const headers: Record<string, string> = { ...privateHeaders, 'Content-Type': 'application/problem+json', 'X-Request-ID': requestId }
  if (status === 401) {
    try { headers['WWW-Authenticate'] = `Bearer resource_metadata="${publicBaseUrl()}/.well-known/oauth-protected-resource/mcp", scope="axildb.read"` } catch { headers['WWW-Authenticate'] = 'Bearer' }
  }
  if (status === 429) headers['Retry-After'] = '60'
  return Response.json({ type: 'about:blank', title: code, ...detail }, { status, headers })
}
// JSON.parse keeps only the last member. Scan the already validated JSON
// tokens so duplicate (including escaped) keys cannot change an approved input.
function uniqueMembers(raw: string) {
  const objects: Set<string>[] = []
  for (const token of raw.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)) {
    const value = token[0]
    if (value === '{') objects.push(new Set())
    else if (value === '}') objects.pop()
    else if (value.endsWith(':')) {
      const key = JSON.parse(value.slice(0, -1)) as string
      const current = objects[objects.length - 1]
      if (current.has(key)) return false
      current.add(key)
    }
  }
  return true
}

export async function readBoundedJson(request: Request) {
  const max = boundedSetting('AXILDB_INTEGRATION_MAX_BODY_BYTES', 65536, 1024, 1048576)
  if (!request.headers.get('content-type')?.startsWith('application/json')) return fail(415, 'json_required')
  if (Number(request.headers.get('content-length') || 0) > max) return fail(413, 'request_too_large')
  const reader = request.body?.getReader()
  if (!reader) return fail(400, 'invalid_json')
  const chunks: Uint8Array[] = []
  let size = 0
  let timedOut = false
  const timeout = setTimeout(() => { timedOut = true; void reader.cancel() }, 10000)
  try {
    while (true) {
      const part = await reader.read()
      if (timedOut) return fail(408, 'request_timeout')
      if (part.done) break
      size += part.value.byteLength
      if (size > max) { await reader.cancel(); return fail(413, 'request_too_large') }
      chunks.push(part.value)
    }
    try {
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
      const value: unknown = JSON.parse(raw)
      if (!uniqueMembers(raw)) throw Error()
      return value
    } catch { return fail(400, 'invalid_json') }
  } finally { clearTimeout(timeout); reader.releaseLock() }
}

let activeRequests = 0
export async function withIntegrationCapacity(work: () => Promise<Response>) {
  if (activeRequests >= boundedSetting('AXILDB_INTEGRATION_CONCURRENCY', 20, 1, 200)) return problem(new IntegrationError(503, 'server_busy'))
  activeRequests++
  try { return await work() } finally { activeRequests-- }
}
