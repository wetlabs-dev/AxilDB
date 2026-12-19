import {
  clientRevision,
  consentRevision,
  policyRevision,
} from '@/lib/integrations/permission-review'
import { prisma } from '@/lib/prisma'
import { getCurrentUser, requireServerAdmin } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { pathWithNext } from '@/lib/redirects'
import { isServerAdminRole } from '@/lib/roles'
import { consentDetails } from '@/lib/oauth/consent'
import { operations, permissionEntry } from '@/lib/integrations/registry'
import { OAuthConsentPanel } from '@/components/OAuthConsentPanel'
export const dynamic = 'force-dynamic'
export default async function Authorize({
  params,
}: {
  params: Promise<{ uid: string }>
}) {
  const { uid } = await params
  const user = await getCurrentUser()
  if (!user)
    redirect(
      pathWithNext('/login', `/account/authorize/${encodeURIComponent(uid)}`)
    )
  if (isServerAdminRole(user.role)) await requireServerAdmin()
  const { details, client, existing, policy } = await consentDetails(user, uid)
  const expected = consentRevision(
    uid,
    clientRevision(client, await policyRevision(prisma, user, policy)),
    existing
  )
  const maximum: string[] = JSON.parse(client.maxPermissions),
    disabled: string[] = JSON.parse(policy.disabledOperations)
  return (
    <OAuthConsentPanel
      expected={expected}
      uid={uid}
      email={user.email}
      clientName={details.clientName}
      redirectUri={details.redirectUri}
      unverified={client.registrationSource === 'DYNAMIC'}
      operations={JSON.parse(
        JSON.stringify(
          operations
            .filter(
              (op) =>
                maximum.includes(op.permission) && !disabled.includes(op.id)
            )
            .map(permissionEntry)
        )
      )}
      initialGrants={existing ? JSON.parse(existing.grantsJson) : {}}
    />
  )
}
