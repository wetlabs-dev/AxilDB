import { z } from 'zod'
import { getCurrentUser,requireServerAdmin } from '@/lib/auth'
import { isServerAdminRole } from '@/lib/roles'
import { validRequestOrigin } from '@/lib/request-origin'
import { readBoundedJson,problem,privateHeaders,enforceRate } from '@/lib/integrations/security'
import { fail } from '@/lib/integrations/contracts'
import { decideConsent } from '@/lib/oauth/consent'
const schema=z.object({deny:z.boolean().optional(),grants:z.unknown().optional(),days:z.number().int().min(1).max(30).optional()}).strict()
export async function POST(request:Request,{params}:{params:Promise<{uid:string}>}){
  try{
    if(!validRequestOrigin(request))return fail(403,'invalid_origin')
    const user=await getCurrentUser();if(!user)return fail(401,'login_required')
    if(isServerAdminRole(user.role))await requireServerAdmin()
    await enforceRate(`consent:${user.id}`,30)
    const input=schema.safeParse(await readBoundedJson(request));if(!input.success)return fail(400,'invalid_input')
    return Response.json({location:await decideConsent(user,(await params).uid,input.data)},{headers:privateHeaders})
  }catch(error){return problem(error)}
}
