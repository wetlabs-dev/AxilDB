import type {
  Prisma,
  IntegrationPolicy,
  IntegrationAuthorization,
} from '@prisma/client'
import type { AuthUser } from '@/lib/auth'
import { requestHash } from './mutations'
import { operations, operationMetadata } from './registry'
import { permissionGroups } from './permission-groups'
import { fail } from './contracts'

const registryRevision = requestHash([
  permissionGroups,
  operations.map(operationMetadata),
])
export const deploymentEnabled = () =>
  process.env.AXILDB_EXTERNAL_API_ENABLED !== 'false'
export async function policyRevision(
  db: Prisma.TransactionClient,
  user: AuthUser,
  policy: IntegrationPolicy | null
) {
  const account = await db.user.findUnique({
    where: { id: user.id },
    select: { role: true, disabledAt: true },
  })
  if (!account || account.disabledAt || account.role !== user.role)
    return fail(409, 'account_changed_reload')
  const memberships = await db.collectionMembership.findMany({
    where: { userId: user.id },
    select: { collectionId: true, status: true, role: true, updatedAt: true },
    orderBy: { id: 'asc' },
  })
  return requestHash([
    registryRevision,
    deploymentEnabled(),
    policy,
    user.id,
    user.role,
    memberships.map((m) => ({ ...m, updatedAt: m.updatedAt.toISOString() })),
  ])
}
export function clientRevision(
  client: {
    id: string
    type: string
    name: string
    description: string | null
    enabled: boolean
    maxPermissions: string
    oauthClientId: string | null
    firstParty: boolean
  },
  policy: string
) {
  return requestHash([
    policy,
    client.id,
    client.type,
    client.name,
    client.description,
    client.enabled,
    client.maxPermissions,
    client.oauthClientId,
    client.firstParty,
  ])
}
export function consentRevision(
  uid: string,
  revision: string,
  old: IntegrationAuthorization | null
) {
  return requestHash([
    uid,
    revision,
    old && [
      old.id,
      old.version,
      old.grantsJson,
      old.expiresAt.toISOString(),
      old.expiresAt <= new Date(),
      old.needsReauthorization,
    ],
  ])
}
