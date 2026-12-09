import { getCurrentUser, requireServerAdmin } from '@/lib/auth'
import { validRequestOrigin } from '@/lib/request-origin'
import { isServerAdminRole } from '@/lib/roles'
import { fail } from '@/lib/integrations/contracts'
import { manage, managementData, managementInput } from '@/lib/integrations/management'
import { enforceRate, privateHeaders, problem, readBoundedJson } from '@/lib/integrations/security'
export const dynamic = 'force-dynamic'
export async function GET(request: Request) {
  try {
    const user = await getCurrentUser()
    if (!user) return fail(401, 'login_required')
    if (isServerAdminRole(user.role)) await requireServerAdmin()
    await enforceRate(`management:${user.id}`, 120)
    return Response.json(await managementData(user, new URL(request.url).searchParams), { headers: privateHeaders })
  } catch (error) { return problem(error) }
}
export async function POST(request: Request) {
  try {
    if (!validRequestOrigin(request)) return fail(403, 'invalid_origin')
    const user = await getCurrentUser()
    if (!user) return fail(401, 'login_required')
    if (isServerAdminRole(user.role)) await requireServerAdmin()
    await enforceRate(`management:${user.id}`, 120)
    const parsed = managementInput.safeParse(await readBoundedJson(request))
    if (!parsed.success) return fail(400, 'invalid_input')
    return Response.json(await manage(user, parsed.data), { headers: privateHeaders })
  } catch (error) { return problem(error) }
}
