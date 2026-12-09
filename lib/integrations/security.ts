import { randomUUID } from 'node:crypto'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { hashToken } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { boundedSetting, oauthConfig, publicBaseUrl } from './config'
import { fail, grantsSchema, IntegrationError } from './contracts'
import type { IntegrationContext } from './authorization'

export const privateHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>()
export async function authenticate(request: Request): Promise<IntegrationContext> {
  if (process.env.AXILDB_EXTERNAL_API_ENABLED !== 'true') return fail(503, 'integrations_disabled')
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
    const config = oauthConfig()
    let claims
    try {
      let keys = keySets.get(config.jwks)
      if (!keys) { keys = createRemoteJWKSet(new URL(config.jwks), { timeoutDuration: 5000 }); keySets.set(config.jwks, keys) }
      claims = (await jwtVerify(token, keys, { issuer: config.issuer, audience: config.audience, algorithms: ['RS256', 'ES256'], requiredClaims: ['sub', 'exp', 'iat'], maxTokenAge: '15m' })).payload
    } catch { return fail(401, 'invalid_token') }
    const clientId = claims.client_id ?? claims.azp
    if (typeof claims.sub !== 'string' || typeof clientId !== 'string' || !(typeof claims.scope === 'string' && claims.scope.split(' ').includes('axildb.read'))) return fail(401, 'invalid_token')
    const identity = await prisma.integrationIdentity.findUnique({ where: { issuer_subject: { issuer: config.issuer, subject: claims.sub } } })
    if (!identity) return fail(403, 'account_link_required')
    const matches = await prisma.integrationAuthorization.findMany({ where: { userId: identity.userId, client: { oauthClientId: clientId, type: 'OAUTH' }, revokedAt: null }, include: { user: true, client: true }, take: 2 })
    if (matches.length !== 1) return fail(403, 'authorization_required')
    authorization = matches[0]
    if (typeof claims.iat !== 'number' || claims.iat * 1000 < authorization.issuedAfter.getTime()) return fail(401, 'reauthorization_required')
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
      await prisma.integrationRateWindow.deleteMany({ where: { expiresAt: { lt: new Date() } } })
      await prisma.integrationLinkRequest.deleteMany({ where: { expiresAt: { lt: new Date() } } })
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
  const status = error instanceof IntegrationError ? error.status : 500
  const code = error instanceof IntegrationError ? error.code : 'internal_error'
  const headers: Record<string, string> = { ...privateHeaders, 'Content-Type': 'application/problem+json', 'X-Request-ID': requestId }
  if (status === 401) {
    try { headers['WWW-Authenticate'] = `Bearer resource_metadata="${publicBaseUrl()}/.well-known/oauth-protected-resource/mcp", scope="axildb.read"` } catch { headers['WWW-Authenticate'] = 'Bearer' }
  }
  if (status === 429) headers['Retry-After'] = '60'
  return Response.json({ type: 'about:blank', title: code, status, requestId }, { status, headers })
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
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown } catch { return fail(400, 'invalid_json') }
  } finally { clearTimeout(timeout); reader.releaseLock() }
}

let activeRequests = 0
export async function withIntegrationCapacity(work: () => Promise<Response>) {
  if (activeRequests >= boundedSetting('AXILDB_INTEGRATION_CONCURRENCY', 20, 1, 200)) return problem(new IntegrationError(503, 'server_busy'))
  activeRequests++
  try { return await work() } finally { activeRequests-- }
}
