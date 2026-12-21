'use server'

import { queueWishlistResearch } from '@/lib/wishlist-queue'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { collectionPath, requireCollectionLogger } from '@/lib/collections'
import { decodeInput, draftWhere, wishInput } from '@/lib/wishlist-draft'
import { quickReview, recordWish, reviewTarget } from '@/lib/wishlist-quick-add'

const cutoff = () => new Date(Date.now() - 7 * 86400000)

export async function recentWishes(slug: string) {
  const { collection, user } = await requireCollectionLogger(slug)
  const jobs = await prisma.aiCuratorJob.findMany({
    where: {
      ...draftWhere(collection.id, user.id),
      createdAt: { gte: cutoff() },
      expiresAt: { gt: new Date() },
      status: { notIn: ['EXPIRED', 'CANCELLED'] },
    },
    orderBy: { createdAt: 'desc' },
    take: 15,
    select: { id: true, status: true, reason: true },
  })
  return jobs.flatMap((row) => {
    const input = decodeInput(row.reason)
    return input ? [{ id: row.id, status: row.status, name: input.name, maximum: input.maximum }] : []
  })
}

export async function cancelWish(slug: string, id: string) {
  const { collection, user } = await requireCollectionLogger(slug)
  if (!id || typeof id !== 'string') return
  await prisma.aiCuratorJob.updateMany({
    where: { ...draftWhere(collection.id, user.id), id, status: { not: 'CANCELLED' } },
    data: { status: 'CANCELLED', resultSummary: 'Discarded by requester.' },
  })
}

export async function previewWish(
  slug: string,
  value: unknown,
  mode: 'research' | 'manual' | 'reopen',
  jobId?: string
) {
  const { collection, user } = await requireCollectionLogger(slug)
  const input = wishInput.safeParse(value)
  if (!input.success) return { error: 'Enter a name and a nonnegative maximum with up to two decimal places.' }
  const { name } = input.data
  let id = ''
  let message = ''
  if (mode === 'reopen') {
    if (!jobId || typeof jobId !== 'string') return { error: 'Choose a draft.' }
    id = jobId
  } else if (mode === 'research') {
    try {
      const result = await prisma.$transaction((tx) =>
        queueWishlistResearch(tx, collection.id, user.id, input.data, 'LOGGER')
      )
      id = result.id
    } catch (err) {
      const reason = err instanceof Error ? err.message : ''
      message =
        reason.startsWith('AI provider unavailable.') ||
        reason.startsWith('AI Curator is disabled.') ||
        reason.startsWith('Research budget unavailable.') ||
        reason.startsWith('Hourly research limit reached.')
          ? reason
          : 'Research unavailable. Review your manual entry below.'
    }
  }
  const review = await reviewTarget(prisma, collection.id, user.id, name, id)
  if (!review) return { error: 'Draft unavailable. Start again manually.' }
  return { review, message }
}

export async function confirmWish(slug: string, value: unknown) {
  const { collection, user } = await requireCollectionLogger(slug)
  const input = quickReview.safeParse(value)
  if (!input.success) return { error: 'Check the name, budget and confirmation before saving.' }
  const result = await prisma
    .$transaction((tx) => recordWish(tx, collection.id, user, input.data), { isolationLevel: 'Serializable' })
    .catch(() => ({
      error: 'Could not save this review. Reload your wishlist and check for changes before trying again.',
    }))
  if ('id' in result) {
    revalidatePath(collectionPath(slug, '/wishlist'))
    revalidatePath(collectionPath(slug, '/acquisitions'))
  }
  return result
}
