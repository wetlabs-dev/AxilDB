import type { Prisma } from '@prisma/client'
import type { AuthUser } from './auth'
import { isServerAdminRole } from './roles'

/** Query equivalent of canViewCollection; private collections require an active role. */
export function visibleCollectionWhere(user: AuthUser): Prisma.CollectionWhereInput {
  return { status: { not: 'ARCHIVED' }, ...(isServerAdminRole(user.role) ? {} : { OR: [
    { visibility: 'PUBLIC' },
    { memberships: { some: { userId: user.id, status: 'ACTIVE', role: { in: ['VIEWER', 'LOGGER', 'GARDENER', 'MANAGER', 'OWNER', 'ADMIN'] } } } },
  ] }) }
}
