import {activityFilter,displayActivity} from './mcp-diagnostics'
import {
  policyRevision,
  clientRevision,
  deploymentEnabled,
} from './permission-review'
import { requestHash } from './mutations'
import { pruneMutationRecords } from './retention'
import { randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { hashToken, type AuthUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { isServerAdminRole } from '@/lib/roles'
import {
  visibleCollections,
  validateGrants,
  validateScopeTargets,
} from './authorization'
import { fail } from './contracts'
import { permissionEntry, operations } from './registry'
import { boundedSetting } from './config'

const permissionList = z
  .array(z.enum(operations.map((op) => op.permission) as [string, ...string[]]))
  .max(operations.length)
  .refine((ids) => new Set(ids).size === ids.length)
export const managementInput = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('authorize'),
      expected: z.string(),
      keepExpiry: z.boolean().optional(),
      id: z.string().max(100).optional(),
      version: z.number().int().optional(),
      clientId: z.string().min(1).max(100),
      grants: z.unknown(),
      days: z.number().int().min(1).max(365),
    })
    .strict(),
  z
    .object({ action: z.literal('revoke'), id: z.string().min(1).max(100) })
    .strict(),
  z
    .object({ action: z.literal('deny'), clientId: z.string().min(1).max(100) })
    .strict(),
  z
    .object({
      action: z.literal('client'),
      expected: z.string().optional(),
      id: z.string().max(100).optional(),
      name: z.string().trim().min(1).max(100),
      description: z.string().max(500),
      type: z.enum(['OAUTH', 'PERSONAL']),
      oauthClientId: z.string().max(500).nullable(),
      maxPermissions: permissionList,
      enabled: z.boolean(),
    })
    .strict(),
  z
    .object({
      action: z.literal('policy'),
      expected: z.string().optional(),
      enabled: z.boolean(),
      disabledOperations: permissionList,
    })
    .strict(),
])
export type ManagementInput = z.infer<typeof managementInput>
function event(
  user: AuthUser,
  operation: string,
  authorizationId?: string,
  clientId?: string
) {
  return {
    actorId: user.id,
    operation,
    authorizationId,
    clientId,
    requestId: randomUUID(),
    interface: 'MANAGEMENT',
    status: 200,
    durationMs: 0,
  }
}
async function auditPermissions(
  tx: Prisma.TransactionClient,
  user: AuthUser,
  type: string,
  id: string,
  before: unknown,
  after: unknown
) {
  await tx.auditLog.create({
    data: {
      userId: user.id,
      userRole: user.role,
      entityType: type,
      entityId: id,
      action: 'PERMISSIONS',
      summary: 'Integration permissions updated',
      metadata: JSON.stringify({ before, after }),
    },
  })
}
export async function manage(user: AuthUser, input: ManagementInput) {
  if (input.action === 'policy' || input.action === 'client') {
    if (!isServerAdminRole(user.role)) return fail(403, 'admin_required')
    // The route additionally enforces the existing administrator two-factor gate.
    return prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('integration-policy',0))`
        const previous = await tx.integrationPolicy.findUnique({
          where: { id: 'default' },
        })
        const revision = await policyRevision(tx, user, previous)
        if (input.action === 'policy') {
          if (input.expected !== revision)
            return fail(409, 'policy_changed_reload')
          await auditPermissions(
            tx,
            user,
            'INTEGRATION_POLICY',
            'default',
            previous,
            {
              enabled: input.enabled,
              disabledOperations: input.disabledOperations,
            }
          )
          await tx.integrationPolicy.upsert({
            where: { id: 'default' },
            create: {
              enabled: input.enabled,
              disabledOperations: JSON.stringify(input.disabledOperations),
            },
            update: {
              enabled: input.enabled,
              disabledOperations: JSON.stringify(input.disabledOperations),
            },
          })
          await tx.integrationActivity.create({
            data: event(user, 'policy.update'),
          })
        } else {
          if (!input.id && input.type === 'OAUTH')
            return fail(400, 'use_oauth_registration')
          if ((input.type === 'OAUTH') !== Boolean(input.oauthClientId))
            return fail(400, 'invalid_client')
          const data = {
            name: input.name,
            description: input.description,
            enabled: input.enabled,
            maxPermissions: JSON.stringify(input.maxPermissions),
          }
          if (input.id) {
            const old = await tx.integrationClient.findUnique({
              where: { id: input.id },
            })
            if (
              !old ||
              old.type !== input.type ||
              old.oauthClientId !== input.oauthClientId
            )
              return fail(400, 'client_identity_immutable')
            if (input.expected !== clientRevision(old, revision))
              return fail(409, 'client_changed_reload')
            await auditPermissions(
              tx,
              user,
              'INTEGRATION_CLIENT',
              old.id,
              {
                enabled: old.enabled,
                permissions: JSON.parse(old.maxPermissions),
              },
              { enabled: input.enabled, permissions: input.maxPermissions }
            )
            await tx.integrationClient.update({ where: { id: input.id }, data })
          } else {
            if (input.expected !== revision)
              return fail(409, 'policy_changed_reload')
            const created = await tx.integrationClient.create({
              data: {
                ...data,
                type: input.type,
                oauthClientId: input.oauthClientId,
              },
            })
            await auditPermissions(
              tx,
              user,
              'INTEGRATION_CLIENT',
              created.id,
              null,
              { enabled: input.enabled, permissions: input.maxPermissions }
            )
          }
          await tx.integrationActivity.create({
            data: event(
              user,
              input.id ? 'client.update' : 'client.create',
              undefined,
              input.id
            ),
          })
        }
        return { saved: true }
      },
      { isolationLevel: 'Serializable' }
    )
  }
  if (input.action === 'revoke') {
    return prisma.$transaction(async (tx) => {
      const row = await tx.integrationAuthorization.findFirst({
        where: {
          id: input.id,
          ...(isServerAdminRole(user.role) ? {} : { userId: user.id }),
        },
      })
      if (!row) return fail(404, 'authorization_not_found')
      await tx.integrationAuthorization.update({
        where: { id: row.id },
        data: {
          revokedAt: new Date(),
          tokenHash: null,
          version: { increment: 1 },
        },
      })
      await tx.integrationActivity.create({
        data: event(user, 'authorization.revoke', row.id, row.clientId),
      })
      return { saved: true }
    })
  }
  if (input.action === 'deny') {
    await prisma.integrationActivity.create({
      data: event(user, 'authorization.deny', undefined, input.clientId),
    })
    return { saved: true }
  }
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('integration-policy',0))`
      const current = await tx.integrationPolicy.findUnique({
        where: { id: 'default' },
      })
      const client = await tx.integrationClient.findUnique({
        where: { id: input.clientId },
      })
      if (
        !current?.enabled ||
        !deploymentEnabled() ||
        !client?.enabled ||
        input.expected !==
          clientRevision(client, await policyRevision(tx, user, current))
      )
        return fail(409, 'policy_changed_reload')
      if (client.type === 'OAUTH' && !input.id)
        return fail(400, 'connect_through_oauth')
      const token =
        client.type === 'PERSONAL' && !input.id
          ? `axil_${randomBytes(32).toString('base64url')}`
          : undefined
      const maximum: string[] = JSON.parse(client.maxPermissions)
      const grants = validateGrants(
        input.grants,
        operations.map((o) => o.permission)
      )
      await validateScopeTargets(user, grants, tx)
      const blocked: string[] = JSON.parse(current.disabledOperations)
      const checkLimits = (before: Record<string, unknown>) => {
        if (
          Object.entries(grants).some(
            ([key, rules]) =>
              (blocked.includes(key) || !maximum.includes(key)) &&
              requestHash(rules) !== requestHash(before[key] ?? null)
          )
        )
          return fail(409, 'operation_disabled')
      }
      let before: Record<string, unknown> = {}
      let id: string
      if (input.id) {
        const old = await tx.integrationAuthorization.findFirst({
          where: { id: input.id, userId: user.id, clientId: client.id },
        })
        if (!old) return fail(404, 'authorization_not_found')
        before = JSON.parse(old.grantsJson)
        checkLimits(before)
        if (old.expiresAt <= new Date() || old.needsReauthorization)
          return fail(409, 'authorization_expired')
        // Reauthorization is explicit; personal tokens must be newly created after revocation.
        if (client.type === 'OAUTH' && old.revokedAt)
          return fail(409, 'connect_through_oauth')
        if (client.type === 'PERSONAL' && old.revokedAt)
          return fail(409, 'create_new_token')
        const expiresAt = input.keepExpiry
          ? old.expiresAt
          : client.type === 'OAUTH'
          ? new Date(
              Math.min(
                old.expiresAt.getTime(),
                Date.now() + Math.min(input.days, 30) * 86400000
              )
            )
          : new Date(Date.now() + input.days * 86400000)
        const result = await tx.integrationAuthorization.updateMany({
          where: { id: old.id, version: input.version ?? -1 },
          data: {
            grantsJson: JSON.stringify(grants),
            expiresAt,
            version: { increment: 1 },
          },
        })
        if (result.count !== 1) return fail(409, 'authorization_changed')
        id = old.id
      } else {
        // A serializable transaction prevents ambiguous simultaneous OAuth grants.
        if (
          client.type === 'OAUTH' &&
          (await tx.integrationAuthorization.count({
            where: { userId: user.id, clientId: client.id, revokedAt: null },
          }))
        )
          return fail(409, 'edit_existing_authorization')
        checkLimits(before)
        const row = await tx.integrationAuthorization.create({
          data: {
            userId: user.id,
            clientId: client.id,
            grantsJson: JSON.stringify(grants),
            expiresAt: new Date(Date.now() + input.days * 86400000),
            tokenHash: token ? hashToken(token) : null,
          },
        })
        id = row.id
      }
      await auditPermissions(
        tx,
        user,
        'INTEGRATION_AUTHORIZATION',
        id,
        before,
        grants
      )
      await tx.integrationActivity.create({
        data: event(
          user,
          input.id ? 'authorization.update' : 'authorization.create',
          id,
          client.id
        ),
      })
      return { saved: true, id, ...(token ? { token } : {}) }
    },
    { isolationLevel: 'Serializable' }
  )
}

export async function managementData(user: AuthUser, params: URLSearchParams) {
  const admin = isServerAdminRole(user.role)
  const kind = params.get('kind')
  const q = (params.get('q') || '').slice(0, 100)
  if (kind === 'collection' || kind === 'location' || kind === 'resource') {
    const where = visibleCollections(user)
    const items =
      kind === 'collection'
        ? await prisma.collection.findMany({
            where: {
              AND: [where, { name: { contains: q, mode: 'insensitive' } }],
            },
            select: { id: true, name: true },
            orderBy: { id: 'asc' },
            take: 100,
          })
        : kind === 'location'
        ? await prisma.location.findMany({
            where: {
              collection: where,
              name: { contains: q, mode: 'insensitive' },
            },
            select: {
              id: true,
              name: true,
              collection: { select: { name: true } },
            },
            orderBy: { id: 'asc' },
            take: 100,
          })
        : (
            await prisma.plantInstance.findMany({
              where: {
                collection: where,
                plantId: { contains: q, mode: 'insensitive' },
              },
              select: { id: true, plantId: true },
              orderBy: { id: 'asc' },
              take: 100,
            })
          ).map((row) => ({ id: row.id, name: row.plantId }))
    return { items }
  }
  const offset = Math.min(10000, Math.max(0, Number(params.get('offset')) || 0))
  const dates: { gte?: Date; lte?: Date } = {}
  for (const [param, field] of [
    ['dateFrom', 'gte'],
    ['dateTo', 'lte'],
  ] as const) {
    const value = params.get(param)
    if (value) {
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        !Number.isFinite(Date.parse(value))
      )
        return fail(400, 'invalid_date')
      dates[field] = new Date(
        `${value}T${field === 'gte' ? '00:00:00.000' : '23:59:59.999'}Z`
      )
    }
  }
  const activityWhere: Prisma.IntegrationActivityWhereInput = {
    ...(!admin
      ? { actorId: user.id }
      : params.get('actorId')
      ? { actorId: params.get('actorId')!.slice(0, 100) }
      : {}),
    ...(Object.keys(dates).length ? { createdAt: dates } : {}),
    ...(params.get('authorizationId')
      ? { authorizationId: params.get('authorizationId')! }
      : {}),
    ...(params.get('operation')
      ? activityFilter(params.get('operation')!.slice(0, 100))
      : {}),
    ...(params.get('interface')
      ? { interface: params.get('interface')!.slice(0, 20) }
      : {}),
    ...(params.get('outcome') === 'failure'
      ? { status: { gte: 400 } }
      : params.get('outcome') === 'success'
      ? { status: { lt: 400 } }
      : {}),
  }
  const [clients, authorizations, policy, activity] = await Promise.all([
    prisma.integrationClient.findMany({
      where: admin ? {} : { enabled: true },
      select: {
        id: true,
        name: true,
        description: true,
        type: true,
        oauthClientId: true,
        maxPermissions: true,
        enabled: true,
        firstParty: true,
        registrationSource: true,
      },
      orderBy: { name: 'asc' },
      take: 100,
    }),
    prisma.integrationAuthorization.findMany({
      where: admin ? {} : { userId: user.id },
      select: {
        id: true,
        userId: true,
        clientId: true,
        createdAt: true,
        expiresAt: true,
        revokedAt: true,
        lastUsedAt: true,
        needsReauthorization: true,
        version: true,
        grantsJson: true,
        client: { select: { name: true, type: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
    prisma.integrationPolicy.findUnique({ where: { id: 'default' } }),
    prisma.integrationActivity.findMany({
      where: activityWhere,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: Math.floor(offset),
      take: 51,
    }),
  ])
  const revision = await policyRevision(prisma, user, policy)
  return {
    userId: user.id,
    admin,
    deploymentEnabled: deploymentEnabled(),
    operations: operations.map(permissionEntry),
    clients: clients.map((c) => ({
      ...c,
      revision: clientRevision(c, revision),
    })),
    authorizations,
    policy,
    policyRevision: revision,
    activity: activity.slice(0, 50).map(displayActivity),
    hasMore: activity.length > 50,
    offset,
  }
}

export async function pruneIntegrationRecords() {
  await pruneMutationRecords()
  const cutoff = new Date(
    Date.now() -
      boundedSetting('AXILDB_INTEGRATION_AUDIT_DAYS', 90, 1, 3650) * 86400000
  )
  await prisma.$transaction([
    prisma.integrationActivity.deleteMany({
      where: { createdAt: { lt: cutoff } },
    }),
    prisma.integrationRateWindow.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    }),
    prisma.integrationLinkRequest.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    }),
    prisma.oAuthConsent.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    }),
  ])
}
