'use server'
import { revalidatePath } from 'next/cache'
import { listModels } from '@/lib/project-models'
import { requireUser, requireServerAdmin, audit } from '@/lib/auth'
import {
  getCollectionContext,
  requireCollectionManager,
  requireCollectionViewer,
  assertCollectionTwoFactorReady,
  membershipRole,
} from '@/lib/collections'
import { prisma } from '@/lib/prisma'
import { adminSchema, policySchema } from '@/lib/wishlist-watch/domain'
import { access, review, reviewAll, verifiedSession, opportunities } from '@/lib/wishlist-watch/listings'
import { digestSchema, saveDigest } from '@/lib/wishlist-watch/digest'
import { requestChecks, lockWatch } from '@/lib/wishlist-watch/worker'
const field = (f: FormData, name: string) => String(f.get(name) ?? '').trim()
const names = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
export async function watchCount(slug: string) {
  if (typeof slug !== 'string' || !slug || slug.length > 150) return 0
  const ctx = await getCollectionContext(slug)
  return ctx.user && verifiedSession(ctx)
    ? (await opportunities(prisma, ctx.user.id, ctx.collection.id)).length
    : 0
}
export async function watchAction(_state: string, fd: FormData) {
  const key = (name: string) => field(fd, name),
    value = (name: string) => Number(key(name)),
    yes = (name: string) => fd.get(name) === 'on'
  const action = key('action')
  let message = 'Saved'
  if (action === 'admin' || action === 'resolve') {
    const user = await requireServerAdmin()
    if (action === 'admin') {
      const current = await prisma.aiCuratorSettings.findUnique({ where: { id: 'global' } })
      const saved = adminSchema.parse(current?.wishlistWatch ?? {})
      const inheritModel = key('model') === 'inherit'
      const model = inheritModel ? current?.model : key('model')
      if (!model) return 'Choose a supported model.'
      if (inheritModel !== saved.inheritModel || (!inheritModel && model !== saved.model)) {
        if (!(await listModels()).ids.includes(model)) return 'Model access changed. Refresh the model list before saving.'
      }
      const input = adminSchema.safeParse({
        enabled: yes('enabled'),
        allowTemporaryStorage: yes('privacy'),
        manual: yes('manual'),
        window: key('window'),
        inheritModel, model,
        budget: value('budget'),
        minimumRating: /^[0-5]$/.test(key('minimumRating')) ? value('minimumRating') : NaN,
        days: value('days'),
        broadDays: value('broadDays'),
        calls: value('calls'),
        concurrency: value('concurrency'),
        region: key('region').toUpperCase(),
        preferred: names(key('preferred')),
        excluded: names(key('excluded')),
        retentionDays: value('retentionDays'),
      })
      if (!input.success) return 'Check the budget, country code, seller names and intervals.'
      const wishlistWatch = input.data
      await prisma.$transaction(async (db) => {
        await lockWatch(db)
        await db.aiCuratorSettings.upsert({
          where: { id: 'global' },
          create: { wishlistWatch },
          update: { wishlistWatch },
        })
        await db.watchJob.updateMany({ where: { state: 'BUDGET' }, data: { dueAt: new Date() } })
      })
      await audit(user, 'UPDATE', 'WishlistWatch', 'global', 'Updated research settings')
    } else {
      if (!yes('confirmed')) return 'Review the provider account before clearing a hold.'
      await prisma.$transaction(async (db) => {
        await lockWatch(db)
        const job = await db.watchJob.findFirstOrThrow({ where: { id: key('job'), state: 'UNCERTAIN' } })
        if (key('resolution') === 'retry' && job.providerId) {
          await db.watchJob.update({
            where: { id: job.id },
            data: { state: 'PENDING', dueAt: new Date(), lease: null },
          })
          return
        }
        await db.aiUsageEvent.create({
          data: {
            collectionId: job.collectionId,
            feature: 'WISHLIST_WATCH',
            success: false,
            error: 'Unconfirmed submission. Full reservation counted.',
            estimatedCostDollars: (job.reservedMicros / 1e6).toFixed(6),
          },
        })
        await db.watchJob.update({
          where: { id: job.id },
          data: {
            state: 'CANCELLED',
            reason: 'RECONCILED',
            activeKey: null,
            lease: null,
            costMicros: job.reservedMicros,
            reservedMicros: 0,
            finishedAt: new Date(),
          },
        })
        await db.plantDefinition.update({
          where: { id: job.plantDefinitionId },
          data: { watchRetryAt: new Date(Date.now() + 86400000) },
        })
      })
      await audit(user, 'UPDATE', 'WatchJob', key('job'), 'Reviewed uncertain submission', {
        resolution: key('resolution'),
      })
    }
  } else if (action === 'digest') {
    const user = await requireUser()
    const pref = digestSchema.safeParse({
      frequency: key('frequency'),
      time: key('time'),
      threshold: key('threshold'),
      restocks: yes('restocks'),
      discoveries: yes('discoveries'),
      priceDrops: yes('priceDrops'),
    })
    if (!pref.success) return 'Check the delivery options.'
    await saveDigest(prisma, user.id, pref.data)
    message = 'Digest preferences saved'
  } else if (action === 'review') {
    const ctx = await requireCollectionViewer(key('slug'))
    if (!ctx.user || !verifiedSession(ctx)) return 'Sign in to review sightings.'
    await assertCollectionTwoFactorReady(ctx.user, membershipRole(ctx))
    const n = await prisma.$transaction(
      (db) =>
        key('snapshot')
          ? reviewAll(db, ctx.user!.id, ctx.collection.id, key('snapshot'))
          : review(
              db,
              ctx.user!.id,
              ctx.collection.id,
              fd.getAll('event').map(String),
              key('intent') === 'dismiss'
            ),
      { timeout: 20000 }
    )
    message =
      n === null
        ? 'Sightings changed. Check the updated list and try again.'
        : n
        ? 'Reviewed'
        : 'No longer available'
  } else {
    const { collection, user } = await requireCollectionManager(key('slug'))
    const collectionId = collection.id
    if (!(await access(prisma, collectionId, user.id, true))) return 'Active manager membership required.'
    if (action === 'check') {
      try {
        const jobs = await prisma.$transaction((db) =>
          requestChecks(db, collectionId, user.id, fd.getAll('plant').map(String), new Date(), undefined, {
            terms: (id) => key('terms-' + id),
          })
        )
        message = jobs.length + ' in the research queue'
      } catch (e) {
        return e instanceof Error &&
          /^(Check up to|Manual research|Only active|Hourly manual|Insufficient Wishlist)/.test(e.message)
          ? e.message
          : 'Could not queue research. Check service settings.'
      }
    } else if (action === 'monitor') {
      const input = policySchema.safeParse({
        mode: key('mode'),
        days: key('days') ? value('days') : null,
        form: key('form'),
        includeShipping: yes('shipping'),
        availabilityOnly: yes('available'),
        excluded: names(key('excluded')),
        region: key('region').toUpperCase() || null,
      })
      if (!input.success) return 'Check the regional code, seller names and interval.'
      await prisma.plantDefinition.update({
        where: { collectionId, id: key('plant'), updatedAt: new Date(key('version')) },
        data: { watchPolicy: input.data },
      })
    } else if (action === 'exclude') {
      await prisma.watchListing.update({
        where: { id: key('listing'), collectionId, plantDefinitionId: key('plant') },
        data: { excluded: key('exclude') === 'true' },
      })
    } else return 'Unknown action'
    await audit(user, 'UPDATE', 'WishlistWatch', key('plant'), action, undefined, collectionId)
  }
  revalidatePath('/', 'layout')
  return message
}
