import { resolveModel } from '@/lib/task-models'
import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { budgetSnapshot, withinWishBudget, wishlistEstimate } from '@/lib/ai-curator'
import { draftWhere, wishInput, decodeInput } from '@/lib/wishlist-draft'
import { collectionRoleAtLeast, isServerAdminRole } from '@/lib/roles'

export async function queueWishlistResearch(
  tx: Prisma.TransactionClient,
  collectionId: string,
  userId: string,
  raw: { name: string; maximum: string },
  minimum: 'MANAGER' | 'LOGGER' = 'MANAGER'
): Promise<{ id: string }> {
  const input = wishInput.parse(raw)
  const owner = draftWhere(collectionId, userId)
  const collection = await tx.collection.findFirstOrThrow({
    where: { id: collectionId, status: 'ACTIVE' },
    select: { aiFeaturesEnabled: true, aiCuratorEnabled: true },
  })
  const user = await tx.user.findFirstOrThrow({
    where: { id: userId, disabledAt: null },
    select: { role: true },
  })
  const membership = await tx.collectionMembership.findFirst({
    where: { collectionId, userId, status: 'ACTIVE' },
    select: { role: true },
  })
  if (!isServerAdminRole(user.role) && !collectionRoleAtLeast(membership?.role, minimum))
    throw Error('Access denied')
  if (!process.env.OPENAI_API_KEY) throw Error('AI provider unavailable. Continue manually.')
  const cutoff = () => new Date(Date.now() - 7 * 86400000)
  const dataHash = createHash('sha256').update(input.name.toLowerCase()).digest('hex')
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(186104, 1)`
  const settings = await tx.aiCuratorSettings.findUnique({ where: { id: 'global' } })
  if (!collection.aiFeaturesEnabled || !collection.aiCuratorEnabled || !settings?.enabled)
    throw Error('AI Curator is disabled. Review your manual entry below.')
  if (!settings.deferredCurator || !['gpt-6-luna','gpt-6.1-terra'].includes(settings.model))
    throw Error('Background research is unavailable. Continue manually.')
  const budget = await budgetSnapshot(tx, settings)
  const estimate = wishlistEstimate(settings)
  if (!withinWishBudget(settings, budget)) throw Error('Research budget unavailable. Continue manually.')
  const existing = await tx.aiCuratorJob.findFirst({
    where: {
      ...owner,
      dataHash,
      expiresAt: { gt: new Date() },
      createdAt: { gte: cutoff() },
      status: { notIn: ['CANCELLED', 'FAILED', 'EXPIRED'] },
    },
    orderBy: { createdAt: 'desc' },
  })
  if (existing) {
    // Reuse research, never a previous price. The maximum is private draft input
    // and must stay out of the provider request and model-generated output.
    const prior = decodeInput(existing.reason)
    if (!prior) throw Error('Incomplete request')
    if (input.name !== prior.name || input.maximum !== prior.maximum) {
      await tx.aiCuratorJob.update({
        where: { id: existing.id, updatedAt: existing.updatedAt },
        data: { reason: JSON.stringify({ ...input, minimum: prior.minimum }) },
      })
    }
    return { id: existing.id }
  }
  const count = await tx.aiCuratorJob.count({
    where: { ...owner, createdAt: { gte: new Date(Date.now() - 3600000) } },
  })
  if (count >= 10) throw Error('Hourly research limit reached. Continue manually.')
  const job = await tx.aiCuratorJob.create({
    data: {
      ...owner,
      dataHash,
      reason: JSON.stringify({ ...input, minimum }),
      phase: 'ENRICHMENT',
      targetField: 'wishlistQuickAdd',
      priority: 1000,
      expiresAt: new Date(Date.now() + 7 * 86400000),
      maxAttempts: 1,
      estimatedCostDollars: estimate.toFixed(6),
      model: resolveModel(settings, 'draft'),
      promptVersion: settings.promptVersion,
    },
  })
  return { id: job.id }
}
