import { getCurrentUser } from '@/lib/auth'
import { validRequestOrigin } from '@/lib/request-origin'
import { beginLink } from '@/lib/integrations/oidc'
import { enforceRate, privateHeaders, problem } from '@/lib/integrations/security'
import { fail } from '@/lib/integrations/contracts'
export async function POST(request: Request) {
  try {
    if (!validRequestOrigin(request)) return fail(403, 'invalid_origin')
    const user = await getCurrentUser()
    if (!user) return fail(401, 'login_required')
    await enforceRate(`link:${user.id}`, 5)
    return new Response(null, { status: 303, headers: { ...privateHeaders, Location: (await beginLink(user)).toString() } })
  } catch (error) { return problem(error) }
}
