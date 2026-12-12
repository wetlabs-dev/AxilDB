import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { collectionRoleAtLeast, isServerAdminRole, normalizeCollectionRole } from '@/lib/roles'
import { fail, grantsSchema } from './contracts'
import { resourceWhere, type IntegrationContext } from './authorization'
import type { Operation } from './registry'

function stable(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map(stable)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a],[b]) => a.localeCompare(b)).map(([key,v]) => [key,stable(v)]))
  return value
}
export const requestHash = (value: unknown) => createHash('sha256').update(JSON.stringify(stable(value))).digest('hex')
export async function liveContext(db: Prisma.TransactionClient, context: IntegrationContext): Promise<IntegrationContext> {
  await db.$queryRaw`SELECT "id" FROM "IntegrationAuthorization" WHERE "id" = ${context.authorizationId} FOR SHARE`
  await db.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${context.user.id} FOR SHARE`
  await db.$queryRaw`SELECT "id" FROM "IntegrationClient" WHERE "id" = ${context.clientId} FOR SHARE`
  await db.$queryRaw`SELECT "id" FROM "IntegrationPolicy" WHERE "id" = 'default' FOR SHARE`
  const row = await db.integrationAuthorization.findUnique({ where: { id: context.authorizationId }, include: { user: true, client: true } })
  const policy = await db.integrationPolicy.findUnique({ where: { id: 'default' } })
  if (!row || row.userId !== context.user.id || row.clientId !== context.clientId || row.revokedAt || row.needsReauthorization || row.expiresAt <= new Date() || row.user.disabledAt || !row.client.enabled || !policy?.enabled) return fail(403,'authorization_changed')
  return { requestId: context.requestId, authorizationId: row.id, clientId: row.clientId, user: { id: row.user.id, email: row.user.email, role: row.user.role }, grants: grantsSchema.parse(JSON.parse(row.grantsJson)), maxPermissions: JSON.parse(row.client.maxPermissions), disabledOperations: JSON.parse(policy.disabledOperations) }
}
export async function collectionContext(db: Prisma.TransactionClient, context: IntegrationContext, collectionId: string, minimum: 'LOGGER' | 'GARDENER') {
  await db.$queryRaw`SELECT "id" FROM "Collection" WHERE "id" = ${collectionId} FOR SHARE`
  await db.$queryRaw`SELECT "id" FROM "CollectionMembership" WHERE "collectionId" = ${collectionId} AND "userId" = ${context.user.id} FOR SHARE`
  const collection = await db.collection.findFirst({ where: { id: collectionId, status: { not: 'ARCHIVED' } } })
  const membership = await db.collectionMembership.findFirst({ where: { collectionId, userId: context.user.id, status: 'ACTIVE' } })
  const role = isServerAdminRole(context.user.role) ? 'MANAGER' : normalizeCollectionRole(membership?.role)
  if (!collection || !role || !collectionRoleAtLeast(role,minimum)) return fail(403,'collection_role_required')
  // Browser session MFA is established when granting access; retain the account's live setup requirement.
  if (collectionRoleAtLeast(role,'GARDENER') && !(await db.userTwoFactor.findUnique({ where: { userId: context.user.id } }))?.enabledAt) return fail(403,'two_factor_required')
  return { collection, membership, user: context.user, role }
}
export async function requireCollectionScope(db: Prisma.TransactionClient, context: IntegrationContext, op: Operation, collectionId: string) {
  const scope = await resourceWhere(context,op,db)
  if (!await db.collection.findFirst({ where: { AND: [scope.collection,{ id: collectionId }] }, select: { id:true } })) return fail(404,'resource_not_found')
}
export async function withReceipt(db: Prisma.TransactionClient, context: IntegrationContext, op: Operation, input: Record<string, unknown>, run: () => Promise<unknown>) {
  const key = String(input.idempotencyKey), hash = requestHash(input)
  // Serialize identical keys before looking up the receipt. All effects and the result commit together.
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${context.authorizationId + ':' + op.id + ':' + key}, 0))`
  const existing = await db.integrationMutationReceipt.findUnique({ where: { authorizationId_operation_key: { authorizationId: context.authorizationId, operation: op.id, key } } })
  if (existing) { if (existing.requestHash !== hash) return fail(409,'idempotency_conflict'); if ((existing.result as {status?:string}).status==='receipt_expired') return fail(410,'receipt_expired'); return existing.result }
  const result = op.outputSchema.parse(await run())
  await db.integrationMutationReceipt.create({ data: { authorizationId: context.authorizationId, operation: op.id, key, requestHash: hash, result: JSON.parse(JSON.stringify(result)) } })
  await db.auditLog.create({ data: { userId: context.user.id, userRole: context.user.role, action: 'EXTERNAL_OPERATION', entityType: 'INTEGRATION', entityId: context.authorizationId, summary: op.displayName, metadata: JSON.stringify({ requestId: context.requestId, clientId: context.clientId, authorizationId: context.authorizationId, operation: op.id, idempotencyHash: requestHash(key), resultHash: requestHash(result) }) } })
  return result
}
