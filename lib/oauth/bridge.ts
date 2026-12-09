import { prisma } from '@/lib/prisma'
import { fail } from '@/lib/integrations/contracts'
import { publicBaseUrl } from '@/lib/integrations/config'
export async function interaction(cookie: string, uid: string, action: 'details' | 'authorize' | 'deny', authorizationId?: string) {
  const secret = await prisma.oAuthSecret.findUnique({ where: { id: 'runtime' } })
  const key = (secret?.value as { bridgeKey?: string })?.bridgeKey
  if (!key) return fail(503, 'oauth_unavailable')
  const response = await fetch('http://127.0.0.1:3001/internal/interaction', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AxilDB-OAuth-Bridge': key, cookie }, body: JSON.stringify({ uid, action, authorizationId }), signal: AbortSignal.timeout(10000), cache: 'no-store' })
  if (!response.ok) return fail(400, 'invalid_oauth_interaction')
  const result = await response.json()
  if (result.location && !result.location.startsWith(`${publicBaseUrl()}/oauth/`)) return fail(400, 'invalid_oauth_redirect')
  return result as { uid: string; clientId: string; clientName: string; redirectUri: string; expiresAt: number; scope: string; location?: string }
}
