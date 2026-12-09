import { fail } from './contracts'

export function publicBaseUrl() {
  const value = process.env.AXILDB_INTEGRATION_URL
  if (!value) return fail(503, 'integration_not_configured')
  const url = new URL(value)
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return fail(503, 'integration_not_configured')
  if (url.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) return fail(503, 'https_required')
  return url.origin
}
export function oauthConfig() {
  const issuer = process.env.AXILDB_OAUTH_ISSUER
  const jwks = process.env.AXILDB_OAUTH_JWKS_URL
  if (!issuer || !jwks || new URL(issuer).protocol !== 'https:' || new URL(jwks).protocol !== 'https:') return fail(503, 'oauth_not_configured')
  return { issuer, jwks, audience: `${publicBaseUrl()}/mcp` }
}
export function boundedSetting(name: string, fallback: number, min: number, max: number) {
  const value = Number(process.env[name] ?? fallback)
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback
}
