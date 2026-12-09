import { mcpRequest } from '@/lib/integrations/mcp'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
import { withIntegrationCapacity } from '@/lib/integrations/security'
export const POST = (request: Request) => withIntegrationCapacity(() => mcpRequest(request))
export const GET = POST
export const DELETE = POST
