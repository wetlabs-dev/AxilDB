import { getCurrentUser } from '@/lib/auth'
import { finishLink } from '@/lib/integrations/oidc'
import { privateHeaders, problem } from '@/lib/integrations/security'
import { fail } from '@/lib/integrations/contracts'
import { publicBaseUrl } from '@/lib/integrations/config'
export async function GET(request: Request) {
  try {
    const user = await getCurrentUser()
    if (!user) return fail(401, 'login_required')
    await finishLink(user, new URL(request.url))
    return new Response(null, { status: 303, headers: { ...privateHeaders, Location: `${publicBaseUrl()}/account/integrations?linked=1` } })
  } catch (error) { return problem(error) }
}
