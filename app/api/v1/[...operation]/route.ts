import { withIntegrationCapacity } from '@/lib/integrations/security'
import { restRequest } from '@/lib/integrations/rest'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export async function GET(request: Request, { params }: { params: Promise<{ operation: string[] }> }) {
  const segments = (await params).operation
  return withIntegrationCapacity(() => restRequest(request, segments))
}

export const POST = GET
