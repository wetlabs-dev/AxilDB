import { oauthConfig, publicBaseUrl } from '@/lib/integrations/config'
import { privateHeaders, problem } from '@/lib/integrations/security'
export const dynamic = 'force-dynamic'
export function GET() {
  try {
    if (process.env.AXILDB_EXTERNAL_API_ENABLED === 'false') return new Response(null, { status: 404 })
    const config = oauthConfig()
    return Response.json({ resource: `${publicBaseUrl()}/mcp`, authorization_servers: [config.issuer], scopes_supported: ['axildb.read'], bearer_methods_supported: ['header'], resource_name: 'AxilDB' }, { headers: privateHeaders })
  } catch (error) { return problem(error) }
}
