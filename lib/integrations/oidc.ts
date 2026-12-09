import * as oauth from 'oauth4webapi'
import { cookies } from 'next/headers'
import { hashToken, SESSION_COOKIE, type AuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { oauthConfig, publicBaseUrl } from './config'
import { fail } from './contracts'

async function provider() {
  const { issuer } = oauthConfig()
  const clientId = process.env.AXILDB_OIDC_CLIENT_ID
  const secret = process.env.AXILDB_OIDC_CLIENT_SECRET
  if (!clientId || !secret) return fail(503, 'account_link_not_configured')
  const metadata = await oauth.processDiscoveryResponse(new URL(issuer), await oauth.discoveryRequest(new URL(issuer), { signal: AbortSignal.timeout(5000) }))
  if (!metadata.authorization_endpoint || !metadata.token_endpoint || !metadata.jwks_uri || !metadata.code_challenge_methods_supported?.includes('S256')) return fail(503, 'provider_requires_pkce')
  for (const endpoint of [metadata.authorization_endpoint, metadata.token_endpoint, metadata.jwks_uri]) if (new URL(endpoint).protocol !== 'https:') return fail(503, 'https_required')
  return { metadata, client: { client_id: clientId }, auth: oauth.ClientSecretPost(secret), redirectUri: `${publicBaseUrl()}/api/integrations/callback` }
}
async function sessionHash() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value
  if (!token) return fail(401, 'login_required')
  return hashToken(token)
}
export async function beginLink(user: AuthUser) {
  if (process.env.AXILDB_EXTERNAL_API_ENABLED !== 'true' || !(await prisma.integrationPolicy.findUnique({ where: { id: 'default' } }))?.enabled) return fail(503, 'integrations_disabled')
  const { metadata, client, redirectUri } = await provider()
  const state = oauth.generateRandomState(), nonce = oauth.generateRandomNonce(), verifier = oauth.generateRandomCodeVerifier()
  await prisma.integrationLinkRequest.create({ data: { id: hashToken(state), userId: user.id, sessionHash: await sessionHash(), nonce, verifier, expiresAt: new Date(Date.now() + 5 * 60000) } })
  const url = new URL(metadata.authorization_endpoint!)
  url.search = new URLSearchParams({ client_id: client.client_id, redirect_uri: redirectUri, response_type: 'code', scope: 'openid', state, nonce, code_challenge: await oauth.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256', prompt: 'login', max_age: '0' }).toString()
  return url
}
export async function finishLink(user: AuthUser, url: URL) {
  const state = url.searchParams.get('state')
  if (!state || state.length > 256) return fail(400, 'invalid_link')
  const pending = await prisma.integrationLinkRequest.findUnique({ where: { id: hashToken(state) } })
  if (!pending || pending.userId !== user.id || pending.sessionHash !== await sessionHash() || pending.expiresAt <= new Date()) return fail(400, 'invalid_link')
  const consumed = await prisma.integrationLinkRequest.deleteMany({ where: { id: pending.id } })
  if (consumed.count !== 1) return fail(400, 'invalid_link')
  const { metadata, client, auth, redirectUri } = await provider()
  const params = oauth.validateAuthResponse(metadata, client, url, state)
  const response = await oauth.authorizationCodeGrantRequest(metadata, client, auth, params, redirectUri, pending.verifier, { signal: AbortSignal.timeout(5000) })
  const tokens = await oauth.processAuthorizationCodeResponse(metadata, client, response, { expectedNonce: pending.nonce, requireIdToken: true, maxAge: 0 })
  const claims = oauth.getValidatedIdTokenClaims(tokens)!
  // No email-based linking and no replacement of an existing identity.
  await prisma.$transaction(async tx => {
    const existing = await tx.integrationIdentity.findUnique({ where: { userId_issuer: { userId: user.id, issuer: metadata.issuer } } })
    if (existing && existing.subject !== claims.sub) return fail(409, 'identity_already_linked')
    if (!existing) await tx.integrationIdentity.create({ data: { userId: user.id, issuer: metadata.issuer, subject: claims.sub } })
    await tx.integrationActivity.create({ data: { actorId: user.id, requestId: crypto.randomUUID(), operation: 'identity.link', interface: 'MANAGEMENT', status: 200, durationMs: 0 } })
  })
}
