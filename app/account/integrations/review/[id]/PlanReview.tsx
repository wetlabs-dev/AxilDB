import { Clock3, ListChecks, TriangleAlert } from 'lucide-react'
import { redirect } from 'next/navigation'
import type { Prisma } from '@prisma/client'
import { Button, Card } from '@/components/ui'
import { requireUser, type AuthUser } from '@/lib/auth'
import { assertCollectionTwoFactorReady } from '@/lib/collections'
import { preview as planInput } from '@/lib/integrations/plan-contracts'
import { loadPlan } from '@/lib/integrations/coordinated-plan'
import { fail, IntegrationError } from '@/lib/integrations/contracts'
import { liveContext } from '@/lib/integrations/mutations'
import { migrationOutboundHeld } from '@/lib/migration-hold'
import { prisma } from '@/lib/prisma'
import { formatDateTime, timeZoneForPreference } from '@/lib/time'
import { formatTypography } from '@/lib/typography'

const operation = 'operations.plan.commit'
const transaction = { isolationLevel: 'Serializable', timeout: 30000 } as const

// The app shell can update membership activity during the same page load.
// Retry only a database-confirmed serialization rollback, rechecking all proof.
async function planTransaction<T>(run: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(run, transaction)
    } catch (error) {
      const failure = error as { code?: string; meta?: { code?: string } }
      if (
        attempt >= 2 ||
        !(failure.code === 'P2034' || (failure.code === 'P2010' && failure.meta?.code === '40001'))
      )
        throw error
    }
  }
}

async function currentPlan(db: Prisma.TransactionClient, user: AuthUser, id: string) {
  if (
    !user.twoFactorVerifiedAt ||
    process.env.AXILDB_EXTERNAL_API_ENABLED === 'false' ||
    (await migrationOutboundHeld())
  )
    return fail(403, 'plan_unavailable')
  const preview = await db.integrationMutationPreview.findFirst({
    where: { id, operation, userId: user.id },
    select: { authorizationId: true, consumedAt: true, deniedAt: true, expiresAt: true },
  })
  if (!preview) return fail(404, 'plan_unavailable')
  if (preview.consumedAt) return { closed: 'This plan has been committed.' } as const
  if (preview.deniedAt)
    return { closed: 'You denied this plan. Request a new preview to make changes.' } as const
  if (preview.expiresAt <= new Date()) return { closed: 'This plan expired. Request a new preview.' } as const

  const auth = await db.integrationAuthorization.findFirst({
    where: { id: preview.authorizationId, userId: user.id },
    select: { id: true, clientId: true, client: { select: { name: true } } },
  })
  if (!auth) return fail(403, 'plan_unavailable')
  const context = await liveContext(db, {
    authorizationId: auth.id,
    clientId: auth.clientId,
    user,
    grants: {},
    maxPermissions: [],
    disabledOperations: [],
  })
  const { row, review } = await loadPlan(db, context, id)
  const collection = await db.collection.findUniqueOrThrow({
    where: { id: row.collectionId },
    select: { name: true },
  })
  return { row, review, collection: collection.name, client: auth.client.name }
}

function single(fd: FormData, key: string, value = 'on') {
  const fields = fd.getAll(key)
  return fields.length === 1 && fields[0] === value
}

async function decide(id: string, stateHash: string, fd: FormData) {
  const user = await requireUser()
  await assertCollectionTwoFactorReady(user, 'GARDENER')
  const denied = single(fd, 'decision', 'deny')
  if (
    !single(fd, 'previewId', id) ||
    !single(fd, 'reviewHash', stateHash) ||
    (!denied && (!single(fd, 'decision', 'approve') || !single(fd, 'completed') || !single(fd, 'warnings')))
  )
    return fail(400, 'confirmation_required')

  await planTransaction(async (db) => {
    await db.$queryRaw`SELECT id FROM "IntegrationMutationPreview" WHERE id=${id} FOR UPDATE`
    const plan = await currentPlan(db, user, id)
    if ('closed' in plan) return fail(409, 'plan_closed')
    const { row, review } = plan
    // Derive required statements from the revalidated plan. Never trust the
    // submitted form to declare which steps require physical confirmation.
    const steps = review.steps.map(({ operation, attestation }, index) => {
      if (!denied && attestation && !single(fd, 'attested-' + index)) return fail(400, 'attestation_required')
      return { operation, attestation: denied ? null : attestation ?? null }
    })
    const now = new Date()
    const updated = await db.integrationMutationPreview.updateMany({
      where: {
        id,
        operation,
        stateHash,
        userId: user.id,
        authorizationId: row.authorizationId,
        deniedAt: null,
        consumedAt: null,
        expiresAt: { gt: now },
        ...(!denied && { approvedAt: null }),
      },
      data: denied ? { deniedAt: now, approvedAt: null } : { approvedAt: now },
    })
    if (updated.count !== 1) return fail(409, 'plan_changed')
    await db.auditLog.create({
      data: {
        userId: user.id,
        userRole: user.role,
        collectionId: row.collectionId,
        action: denied ? 'DENY' : 'APPROVE',
        entityType: 'INTEGRATION_PREVIEW',
        entityId: id,
        metadata: JSON.stringify({ stateHash, steps }),
        summary: denied ? 'Denied coordinated changes' : 'Approved exact coordinated changes',
      },
    })
  })
  redirect('/account/integrations/review/' + encodeURIComponent(id) + (denied ? '?denied=1' : '?approved=1'))
}

export async function PlanReview({ id, user }: { id: string; user: AuthUser }) {
  await assertCollectionTwoFactorReady(user, 'GARDENER')
  const plan = await planTransaction((db) => currentPlan(db, user, id)).catch((error) => {
    if (!(error instanceof IntegrationError)) throw error
    return { closed: 'This plan is unavailable. Check your access and request a new preview.' }
  })
  if ('closed' in plan)
    return (
      <section className="mx-auto max-w-3xl space-y-3 p-4">
        <h1 className="text-2xl font-bold">Coordinated changes</h1>
        <Card role="status">{plan.closed}</Card>
      </section>
    )
  const { row, review } = plan
  const { stateHash } = row
  const submitted = planInput.parse(row.parameters).steps
  const timezone = timeZoneForPreference(
    await prisma.emailPreference.findUnique({ where: { userId: user.id } })
  )
  const warnings = review.steps.reduce((count, step) => count + step.warnings.length, 0)
  const approved = Boolean(row.approvedAt)
  async function submit(fd: FormData) {
    'use server'
    // The signed server action binds this exact review, even if a caller
    // swaps both the preview ID and the hidden hash for another plan’s.
    try {
      await decide(id, stateHash, fd)
    } catch (error) {
      if (!(error instanceof IntegrationError)) throw error
      redirect('/account/integrations/review/' + encodeURIComponent(id) + '?review=again')
    }
  }

  return (
    <section className="mx-auto max-w-3xl space-y-5 px-2 py-5 [overflow-wrap:anywhere] sm:px-5">
      <header className="space-y-2">
        <p className="ax-text-success text-sm font-semibold">{formatTypography(plan.collection)}</p>
        <h1 className="text-3xl font-bold">Review coordinated changes</h1>
        <p>
          Requested by <strong>{formatTypography(plan.client)}</strong>. Approval lets this connection commit
          the steps together before the plan expires.
        </p>
        <blockquote className="space-y-1 border-l-2 border-[var(--ax-border-strong)] pl-3 text-sm">
          <p className="ax-text-muted font-semibold">Reason supplied by the integration</p>
          <p className="whitespace-pre-wrap" dir="auto">
            {review.reason}
          </p>
        </blockquote>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm font-semibold">
          <span className="flex items-center gap-2">
            <ListChecks size={18} aria-hidden />
            {review.steps.length} {review.steps.length === 1 ? 'step' : 'steps'}
          </span>
          <span className={warnings ? 'ax-text-warning' : 'ax-text-muted'}>
            {warnings} {warnings === 1 ? 'warning' : 'warnings'}
          </span>
          <span className="ax-text-muted flex items-center gap-2">
            <Clock3 size={16} aria-hidden />
            <time dateTime={row.expiresAt.toISOString()}>
              Expires {formatDateTime(row.expiresAt, timezone)}
            </time>
          </span>
        </div>
      </header>
      {approved && (
        <p className="ax-status-success rounded-lg border p-4" role="status">
          Approved. Return to the integration to commit this plan before it expires.
        </p>
      )}
      <form action={submit} className="space-y-5">
        <input type="hidden" name="previewId" value={id} />
        <input type="hidden" name="reviewHash" value={stateHash} />
        <ol className="space-y-4">
          {review.steps.map((step, index) => (
            <li key={index}>
              <Card className="space-y-3">
                <div>
                  <p className="ax-text-muted text-xs font-semibold uppercase tracking-wide">
                    Step {index + 1} of {review.steps.length}
                  </p>
                  <h2 className="text-xl font-semibold">{formatTypography(step.title)}</h2>
                  <code className="ax-text-muted text-xs">{step.operation}</code>
                </div>
                <ul className="list-disc space-y-2 whitespace-pre-wrap pl-5 text-sm">
                  {step.summary.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
                <details className="text-sm">
                  <summary className="cursor-pointer font-medium">Exact submitted fields</summary>
                  <pre className="mt-2 whitespace-pre-wrap break-all text-xs">
                    {JSON.stringify(submitted[index], null, 2)}
                  </pre>
                </details>
                {step.warnings.length > 0 && (
                  <div className="ax-status-warning space-y-1 rounded-md border p-3 text-sm">
                    <h3 className="flex items-center gap-2 font-semibold">
                      <TriangleAlert size={16} aria-hidden />
                      Warnings
                    </h3>
                    <ul className="list-disc space-y-1 whitespace-pre-wrap pl-5">
                      {step.warnings.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {step.attestation && !approved && (
                  <label className="flex cursor-pointer items-start gap-3 border-t pt-3 font-medium">
                    <input
                      className="mt-1 size-4 shrink-0"
                      type="checkbox"
                      required
                      name={'attested-' + index}
                    />
                    {step.attestation}
                  </label>
                )}
              </Card>
            </li>
          ))}
        </ol>
        <Card className="space-y-4">
          {!approved && (
            <>
              <h2 className="text-xl font-semibold">Confirm the plan</h2>
              <p className="ax-text-muted text-sm">
                If any step needs changing, deny the plan and request a new preview.
              </p>
              <label className="flex cursor-pointer items-start gap-3">
                <input className="mt-1 size-4 shrink-0" type="checkbox" required name="warnings" />I reviewed
                every step and any warnings.
              </label>
              <label className="flex cursor-pointer items-start gap-3">
                <input className="mt-1 size-4 shrink-0" type="checkbox" required name="completed" />I approve
                these exact record changes together.
              </label>
            </>
          )}
          <div className="flex flex-col gap-3 sm:flex-row">
            {!approved && (
              <Button type="submit" name="decision" value="approve">
                Approve all changes
              </Button>
            )}
            <button
              className="rounded-md border px-4 py-2 text-sm font-medium"
              name="decision"
              value="deny"
              formNoValidate
              type="submit"
            >
              Deny plan
            </button>
          </div>
        </Card>
      </form>
    </section>
  )
}
