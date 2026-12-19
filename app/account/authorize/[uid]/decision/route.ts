import { cookies } from 'next/headers'
import { randomUUID } from 'node:crypto'
import { interaction } from '@/lib/oauth/bridge'
import { prisma } from '@/lib/prisma'
import {
  validateGrants,
  validateScopeTargets,
} from '@/lib/integrations/authorization'
import {
  clientRevision,
  consentRevision,
  policyRevision,
  deploymentEnabled,
} from '@/lib/integrations/permission-review'
import { z } from 'zod'
import { getCurrentUser, requireServerAdmin } from '@/lib/auth'
import { isServerAdminRole } from '@/lib/roles'
import { validRequestOrigin } from '@/lib/request-origin'
import {
  readBoundedJson,
  problem,
  privateHeaders,
  enforceRate,
} from '@/lib/integrations/security'
import { fail } from '@/lib/integrations/contracts'
import { consentDetails, decideConsent } from '@/lib/oauth/consent'
const schema = z
  .object({
    expected: z.string().optional(),
    deny: z.boolean().optional(),
    grants: z.unknown().optional(),
    days: z.number().int().min(1).max(30).optional(),
  })
  .strict()
export async function POST(
  request: Request,
  { params }: { params: Promise<{ uid: string }> }
) {
  try {
    if (!validRequestOrigin(request)) return fail(403, 'invalid_origin')
    const user = await getCurrentUser()
    if (!user) return fail(401, 'login_required')
    if (isServerAdminRole(user.role)) await requireServerAdmin()
    await enforceRate(`consent:${user.id}`, 30)
    const input = schema.safeParse(await readBoundedJson(request))
    if (!input.success) return fail(400, 'invalid_input')
    const { uid } = await params
    if (input.data.deny)
      return Response.json(
        { location: await decideConsent(user, uid, { deny: true }) },
        { headers: privateHeaders }
      )
    // The consent session and token exchange stay with the existing OAuth provider.
    // Compare the browser's reviewed grant, policy and membership snapshot in the
    // same serializable transaction that consumes the interaction and edits grants.
    const { client } = await consentDetails(user, uid)
    const authorizationId = await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('integration-policy',0))`
        const live = await tx.integrationClient.findUnique({
          where: { id: client.id },
        })
        const policy = await tx.integrationPolicy.findUnique({
          where: { id: 'default' },
        })
        const existing = await tx.integrationAuthorization.findFirst({
          where: { userId: user.id, clientId: client.id, revokedAt: null },
          orderBy: { createdAt: 'desc' },
        })
        if (
          !deploymentEnabled() ||
          !policy?.enabled ||
          !live?.enabled ||
          !live.firstParty ||
          live.oauthClientId !== client.oauthClientId ||
          input.data.expected !==
            consentRevision(
              uid,
              clientRevision(live, await policyRevision(tx, user, policy)),
              existing
            )
        )
          return fail(409, 'consent_changed_reload')
        const allowed = JSON.parse(live.maxPermissions).filter(
          (key: string) => !JSON.parse(policy.disabledOperations).includes(key)
        )
        const grants = validateGrants(input.data.grants, allowed)
        await validateScopeTargets(user, grants, tx)
        const used = await tx.oAuthConsent.updateMany({
          where: {
            uid,
            userId: user.id,
            clientId: client.oauthClientId!,
            consumedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: { consumedAt: new Date() },
        })
        if (used.count !== 1) return fail(409, 'interaction_already_used')
        const data = {
          grantsJson: JSON.stringify(grants),
          oauthGrantId: randomUUID(),
          needsReauthorization: false,
          issuedAfter: new Date(),
          expiresAt: new Date(Date.now() + (input.data.days || 30) * 86400000),
        }
        const saved = existing
          ? await tx.integrationAuthorization.update({
              where: { id: existing.id },
              data: { ...data, version: { increment: 1 } },
            })
          : await tx.integrationAuthorization.create({
              data: { ...data, userId: user.id, clientId: client.id },
            })
        await tx.auditLog.create({
          data: {
            userId: user.id,
            userRole: user.role,
            entityId: saved.id,
            entityType: 'INTEGRATION_AUTHORIZATION',
            action: 'PERMISSIONS',
            summary: 'Integration consent reviewed',
            metadata: JSON.stringify({
              before: JSON.parse(existing?.grantsJson || '{}'),
              after: grants,
              version: saved.version,
            }),
          },
        })
        await tx.integrationActivity.create({
          data: {
            actorId: user.id,
            clientId: client.id,
            authorizationId: saved.id,
            requestId: randomUUID(),
            operation: 'oauth.consent.authorized',
            interface: 'OAUTH',
            status: 200,
            durationMs: 0,
          },
        })
        return saved.id
      },
      { isolationLevel: 'Serializable' }
    )
    const result = await interaction(
      (await cookies()).toString(),
      uid,
      'authorize',
      authorizationId
    )
    if (!result.location) return fail(503, 'oauth_unavailable')
    return Response.json(
      { location: result.location },
      { headers: privateHeaders }
    )
  } catch (error) {
    return problem(error)
  }
}
