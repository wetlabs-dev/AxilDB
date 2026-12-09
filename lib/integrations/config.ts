import { fail } from './contracts'

export function publicBaseUrl() {
  const environment = process.env
  const value = environment.NEXT_PUBLIC_APP_URL
  if (!value) return fail(503, 'integration_not_configured')
  const url = new URL(value)
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return fail(503, 'integration_not_configured')
  if (url.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) return fail(503, 'https_required')
  return url.origin
}
export function oauthConfig() {
  const base=publicBaseUrl()
  return { issuer: base, jwks: `${base}/oauth/jwks`, audience: `${base}/mcp` }
}
export function boundedSetting(name: string, fallback: number, min: number, max: number) {
  const value = Number(process.env[name] ?? fallback)
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback
}
