import { notFound } from 'next/navigation'
import { assertCollectionTwoFactorReady, membershipRole, requireCollectionViewer } from '@/lib/collections'
import { collectionRoleAtLeast, type CollectionRole } from '@/lib/roles'

export async function workflowMember(minimum: CollectionRole = 'VIEWER', slug?: string) {
  const context = await requireCollectionViewer(slug)
  const role = membershipRole(context)
  if (!context.user || !role || !collectionRoleAtLeast(role, minimum)) notFound()
  if (minimum !== 'VIEWER' && context.collection.status !== 'ACTIVE') notFound()
  await assertCollectionTwoFactorReady(context.user, role)
  return { ...context, user: context.user, role }
}
