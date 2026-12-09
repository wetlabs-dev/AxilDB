import { publicBaseUrl } from '@/lib/integrations/config'
let checkedAt = 0
export async function checkOAuthReadiness() {
  if (Date.now() - checkedAt < 15000) return
  const canonical = publicBaseUrl()
  const local = `http://127.0.0.1:${process.env.PORT || 3000}`
  const paths = ['/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource/mcp', '/oauth/jwks', '/mcp', '/api/v1/me']
  const responses = await Promise.all(paths.map(path => fetch(`${local}${path}`, { headers: path === '/api/v1/me' ? { Authorization: 'Bearer readiness-invalid-token' } : {}, cache: 'no-store', signal: AbortSignal.timeout(3000) })))
  const [authorization, resource, jwks] = await Promise.all(responses.slice(0, 3).map(response => response.json()))
  if (responses.slice(0, 3).some(response => !response.ok) || authorization.issuer !== canonical || authorization.token_endpoint !== `${canonical}/oauth/token` || authorization.authorization_endpoint !== `${canonical}/oauth/authorize` || resource.resource !== `${canonical}/mcp` || resource.authorization_servers?.[0] !== canonical || !jwks.keys?.length || jwks.keys.some((key: { d?: string }) => key.d) || (process.env.AXILDB_MCP_ENABLED !== 'false' && (responses[3].status !== 401 || !responses[3].headers.get('www-authenticate')?.includes('resource_metadata'))) || responses[4].status !== 401) throw new Error('OAuth readiness failed')
  checkedAt = Date.now()
}
