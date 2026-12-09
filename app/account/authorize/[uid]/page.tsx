import { getCurrentUser, requireServerAdmin } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { pathWithNext } from '@/lib/redirects'
import { isServerAdminRole } from '@/lib/roles'
import { consentDetails } from '@/lib/oauth/consent'
import { operations,operationMetadata } from '@/lib/integrations/registry'
import { OAuthConsentPanel } from '@/components/OAuthConsentPanel'
export const dynamic='force-dynamic'
export default async function Authorize({params}:{params:Promise<{uid:string}>}) {
  const {uid}=await params
  const user=await getCurrentUser();if(!user)redirect(pathWithNext('/login',`/account/authorize/${encodeURIComponent(uid)}`))
  if(isServerAdminRole(user.role))await requireServerAdmin()
  const {details,client,existing,policy}=await consentDetails(user,uid)
  const maximum:string[]=JSON.parse(client.maxPermissions),disabled:string[]=JSON.parse(policy.disabledOperations)
  return <OAuthConsentPanel uid={uid} email={user.email} clientName={details.clientName} redirectUri={details.redirectUri} unverified={client.registrationSource==='DYNAMIC'} operations={JSON.parse(JSON.stringify(operations.filter(op=>maximum.includes(op.permission)&&!disabled.includes(op.id)).map(operationMetadata)))} initialGrants={existing?JSON.parse(existing.grantsJson):{}} />
}
