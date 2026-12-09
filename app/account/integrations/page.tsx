import { requireUser, requireServerAdmin } from '@/lib/auth'
import { isServerAdminRole } from '@/lib/roles'
import { IntegrationsPanel } from '@/components/IntegrationsPanel'
export const dynamic = 'force-dynamic'
export default async function IntegrationsPage() {
  const user = await requireUser()
  if (isServerAdminRole(user.role)) await requireServerAdmin()
  return <IntegrationsPanel accountEmail={user.email} />
}
