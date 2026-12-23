import {sendWatchDigests} from '../lib/wishlist-watch/digest'
import { migrationOutboundHeld } from '../lib/migration-hold'
import { PrismaClient } from '@prisma/client'
import { appUrl, sendEmail } from '../lib/email'
import { reminderEmail } from '../lib/email-templates'
import { sendCareQueueDigestAlerts } from '../lib/email-alerts'
import { sendScheduledCollectionExhibitDigests } from '../lib/exhibit-digests'
import { sendCollectionUpdateDigestAlerts } from '../lib/collection-updates'
import { isInQuietHours, sendPushNotification, pushPreferenceKeys } from '../lib/push'
import { claimReminder, nextReminderAfter, pendingReminders, reminderAllowed } from '../lib/quiet-reminders'
import { reminderCategoryLabel, reminderPreferenceKey } from '../lib/reminders'
import { recordServerWorkerRun } from '../lib/server-incidents'
import { timeZoneForPreference } from '../lib/time'

const prisma = new PrismaClient()
const startedAt = new Date()

function collectionPath(slug: string | null | undefined, path = '/') {
  if (!slug) return '/collections'
  const normalized = path.startsWith('/') ? path : `/${path}`
  return `/c/${slug}${normalized === '/' ? '' : normalized}`
}

async function recordUrl(reminder: {
  collectionId: string | null
  entityType: string | null
  entityId: string | null
  collection?: { id: string; slug: string } | null
}) {
  if (reminder.entityType === 'PLANT_INSTANCE' && reminder.entityId) {
    return appUrl(collectionPath(reminder.collection?.slug, `/instances/${reminder.entityId}`))
  }

  if (reminder.entityType === 'BLOOM_EVENT' && reminder.entityId) {
    const bloom = await prisma.bloomEvent.findFirst({
      where: { id: reminder.entityId, collectionId: reminder.collectionId },
      select: { id: true, plantInstanceId: true, collection: { select: { slug: true } } },
    })
    if (bloom)
      return appUrl(
        collectionPath(
          bloom.collection?.slug || reminder.collection?.slug,
          `/instances/${bloom.plantInstanceId}#bloom-${bloom.id}`
        )
      )
  }

  if (reminder.entityType === 'PROPAGATION_EVENT' && reminder.entityId) {
    return appUrl(collectionPath(reminder.collection?.slug, '/propagations'))
  }

  return appUrl(collectionPath(reminder.collection?.slug, '/reminders'))
}

async function finishReminder(
  id: string,
  dueAt: Date,
  rrule: string | null,
  timezone: string,
  db: import('@prisma/client').Prisma.TransactionClient = prisma
) {
  const now = new Date()
  const next = nextReminderAfter(dueAt, rrule, timezone, now)
  await db.reminder.updateMany({
    where: { id, nextSendAt: dueAt, pausedAt: null, completedAt: null },
    data: {
      lastSentAt: new Date(),
      nextSendAt: next,
      completedAt: next ? null : new Date(),
      dueAt: next || dueAt,
    },
  })
}

function pushTitle(category: string) {
  if (category === 'PLANT_CHECK_IN') return 'Plant check-in due'
  if (category === 'BLOOM_CYCLE') return 'Bloom check due'
  if (category === 'PROPAGATION_FOLLOW_UP') return 'Propagation follow-up due'
  return 'Plant reminder due'
}

async function main() {
  if (await migrationOutboundHeld()) {
    console.info('Migration hold: worker paused.')
    return
  }
  const now = new Date()
  let processed = 0
  for await (const row of pendingReminders(prisma, now)) {
    if (processed >= 50) break
    const reminder = await prisma.reminder.findFirst({
      where: { id: row.id, nextSendAt: row.nextSendAt, pausedAt: null, completedAt: null },
      include: {
        collection: { select: { id: true, name: true, slug: true, visibility: true } },
        user: {
          include: {
            emailPreference: true,
            memberships: {
              where: { status: 'ACTIVE' },
              select: { collectionId: true },
            },
          },
        },
      },
    })
    if (!reminder || reminder.user.disabledAt || isInQuietHours(reminder.user.emailPreference, new Date()))
      continue
    const preferenceKey = reminderPreferenceKey(reminder.category)
    const preferences = reminder.user.emailPreference as Record<string, unknown> | null
    const timezone = timeZoneForPreference(reminder.user.emailPreference)
    const emailEnabled = preferences?.[preferenceKey] !== false
    const hasCollectionAccess =
      reminder.collection?.visibility === 'PUBLIC' ||
      !reminder.collectionId ||
      reminder.user.memberships.some((membership) => membership.collectionId === reminder.collectionId)

    if (!hasCollectionAccess) {
      await prisma.reminderDelivery.create({
        data: {
          reminderId: reminder.id,
          collectionId: reminder.collectionId,
          userId: reminder.userId,
          recipient: reminder.user.email,
          subject: reminder.title,
          status: 'SKIPPED',
          error: 'User no longer has access to this private collection.',
        },
      })
      await finishReminder(reminder.id, reminder.nextSendAt || reminder.dueAt, reminder.rrule, timezone)
      continue
    }

    if (!(await reminderAllowed(prisma, reminder, timezone, new Date()))) continue
    const url = await recordUrl(reminder)
    if (await migrationOutboundHeld()) return
    const pushClaim = await claimReminder(prisma, reminder, 'push', reminder.user.id, reminder.user)
    if (pushClaim) {
      const push = await sendPushNotification(
        reminder.userId,
        {
          title: pushTitle(reminder.category),
          body: 'Open AxilDB for details.',
          url,
          tag: `reminder-${reminder.id}`,
          preferenceKey:
            pushPreferenceKeys[reminder.category as keyof typeof pushPreferenceKeys] ||
            'generalRemindersPushEnabled',
        },
        prisma
      )
      await prisma.reminderDelivery.update({
        where: { id: pushClaim },
        data: {
          status: push.skipped ? 'SKIPPED' : push.sent ? 'SENT' : 'FAILED',
          sentAt: push.sent ? new Date() : null,
        },
      })
    }
    if (!(await reminderAllowed(prisma, reminder, timezone, new Date()))) continue
    if (isInQuietHours(reminder.user.emailPreference, new Date()) || (await migrationOutboundHeld())) continue
    const emailClaim = await claimReminder(prisma, reminder, 'email', reminder.user.email, reminder.user)
    if (!emailClaim) continue
    processed++
    if (!reminder.user.emailVerifiedAt || !emailEnabled) {
      await prisma.reminderDelivery.update({
        where: { id: emailClaim },
        data: {
          status: 'SKIPPED',
          error: !reminder.user.emailVerifiedAt
            ? 'Email address is not verified.'
            : 'Email reminders are disabled.',
        },
      })
      await finishReminder(reminder.id, reminder.nextSendAt || reminder.dueAt, reminder.rrule, timezone)
      continue
    }

    const template = reminderEmail(
      reminder.title,
      url,
      [
        reminder.body || 'A reminder you scheduled in AxilDB is ready.',
        reminder.collection ? `Collection: ${reminder.collection.name}.` : '',
        `Category: ${reminderCategoryLabel(reminder.category)}.`,
      ].filter(Boolean)
    )

    try {
      const result = await sendEmail({
        to: reminder.user.email,
        subject: reminder.title,
        text: template.text,
        html: template.html,
      })

      await prisma.$transaction(async (tx) => {
        await tx.reminderDelivery.update({
          where: { id: emailClaim },
          data: {
            status: 'SENT',
            provider: result.mode,
            providerId: result.messageId,
            sentAt: new Date(),
          },
        })
        await finishReminder(reminder.id, reminder.nextSendAt || reminder.dueAt, reminder.rrule, timezone, tx)
      })
    } catch (error) {
      // Ambiguous provider outcome. Never automatically resend a claimed occurrence.
      console.error('Reminder delivery needs review', { reminderId: reminder.id })
      await prisma.reminderDelivery.updateMany({
        where: { id: emailClaim, status: 'PENDING' },
        data: {
          status: 'FAILED',
          error: 'Delivery requires review.',
        },
      })
    }
  }

  const watchDigests = await sendWatchDigests(prisma, now).catch(()=>{ console.error('Wishlist Watch digest processing failed.'); return null })
  const digestResult = await sendCareQueueDigestAlerts(prisma, now)
  const updateDigestResult = await sendCollectionUpdateDigestAlerts(prisma, now)
  const exhibitDigestResult = await sendScheduledCollectionExhibitDigests(prisma, now)
  await recordServerWorkerRun(prisma, {
    workerName: 'reminders',
    status: 'SUCCEEDED',
    startedAt,
    summary: `Processed ${processed} due reminders.`,
    metadata: {
      reminders: processed,
      watchDigests,
      careDigestSent: digestResult.sent,
      careDigestFailed: digestResult.failed,
      collectionUpdateDigestSent: updateDigestResult.sent,
      collectionUpdateDigestFailed: updateDigestResult.failed,
      exhibitDigestSent: exhibitDigestResult.sent,
      exhibitDigestFailed: exhibitDigestResult.failed,
      exhibitDigestSkipped: exhibitDigestResult.skipped,
    },
  })
  console.info(
    `Processed ${processed} due reminder(s). Sent ${digestResult.sent} care queue digest(s); ${digestResult.failed} failed. Sent ${updateDigestResult.sent} collection update digest(s); ${updateDigestResult.failed} failed. Sent ${exhibitDigestResult.sent} exhibit digest(s); ${exhibitDigestResult.failed} failed.`
  )
}

main()
  .catch(async (error) => {
    console.error(error)
    await recordServerWorkerRun(prisma, {
      workerName: 'reminders',
      status: 'FAILED',
      startedAt,
      error: error instanceof Error ? error.message : String(error),
    }).catch((recordError) => {
      console.error('Failed to record reminders worker failure', recordError)
    })
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
