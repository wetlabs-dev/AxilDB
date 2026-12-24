import { collectionRoleAtLeast } from './roles'
import { scheduleDigest } from './care-calendar-store'
import { channelScope, digestEntity, digestFilters, dueForDigest } from './care-digest-topics'
import { availableMemory } from '@/lib/process-memory'
import type { PrismaClient } from '@prisma/client'
import { appUrl, sendEmail } from '@/lib/email'
import { renderBrandedEmail } from '@/lib/email-templates'
import { getCareQueue, type CareQueueItem, type CareTaskType } from '@/lib/care-queue'
import { assertMigrationOutboundReleased } from '@/lib/migration-hold'
import { isInQuietHours, sendPushNotification } from '@/lib/push'
import { calendarDayIndexInTimeZone, timeZoneForPreference } from '@/lib/time'

type ServerMetricSnapshot = {
  id: string
  capturedAt: Date
  metrics: {
    memory: {
      systemTotalBytes: number
      systemAvailableBytes?: number
      systemFreeBytes: number
    }
    disk: {
      totalBytes: number
      freeBytes: number
      usedBytes: number
    }
  }
}

type AlertUser = {
  id: string
  email: string
  emailVerifiedAt?: Date | null
}

type CollectionDigest = {
  id: string
  name: string
  slug: string
  totalDue: number
  overdue: number
  dueToday: number
  categories: Record<CareDigestCategory, number>
}

export type CareQueueDigest = {
  totalDue: number
  overdue: number
  dueToday: number
  categories: Record<CareDigestCategory, number>
  collections: CollectionDigest[]
  careQueueUrl: string
  criticalWarnings?: number
  conflictWarnings?: number
}

export type ServerHealthAlert = {
  status: 'degraded' | 'poor'
  capturedAt: Date
  issues: string[]
  metricsUrl: string
}

const SERVER_HEALTH_COOLDOWN_HOURS = cooldownHours(process.env.SERVER_HEALTH_ALERT_COOLDOWN_HOURS, 6)
const DEFAULT_CARE_DIGEST_SEND_TIME = '08:00'

const careDigestCategories = [
  'watering',
  'fertilizing',
  'repotting',
  'pest/health check',
  'bloom follow-up',
  'propagation follow-up',
  'workflow',
  'treatment',
  'pruning',
  'quarantine review',
  'manual reminder',
] as const

type CareDigestCategory = (typeof careDigestCategories)[number]

function cooldownHours(value: string | undefined, fallback: number) {
  const hours = Number(value || fallback)
  return Number.isFinite(hours) && hours > 0 ? hours : fallback
}

function hoursAgo(hours: number) {
  return new Date(Date.now() - Math.max(1, hours) * 60 * 60 * 1000)
}

function minutesFromTime(value?: string | null, fallback = DEFAULT_CARE_DIGEST_SEND_TIME) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value || fallback)
  if (!match) return 8 * 60
  return Number(match[1]) * 60 + Number(match[2])
}

function currentMinutesInTimeZone(timezone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: timezone,
  }).formatToParts(now)
  const hours = Number(parts.find((part) => part.type === 'hour')?.value || 0)
  const minutes = Number(parts.find((part) => part.type === 'minute')?.value || 0)
  return hours * 60 + minutes
}

function shouldSendCareQueueDigest(
  preference: { timezone?: string | null; careQueueDigestSendTime?: string | null } | null | undefined,
  lastSent: Date | null, now: Date,
) {
  const timezone = timeZoneForPreference(preference)
  const sendMinute = minutesFromTime(preference?.careQueueDigestSendTime)
  if (currentMinutesInTimeZone(timezone, now) < sendMinute) return false

  if (!lastSent) return true
  return calendarDayIndexInTimeZone(lastSent, timezone) < calendarDayIndexInTimeZone(now, timezone)
}

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[index]}`
}

function blankCareCategories(): Record<CareDigestCategory, number> {
  return Object.fromEntries(careDigestCategories.map((category) => [category, 0])) as Record<CareDigestCategory, number>
}

function careDigestCategory(type: CareTaskType): CareDigestCategory {
  if (type === 'WATER') return 'watering'
  if (type === 'PRUNE') return 'pruning'
  if (type === 'FERTILIZE') return 'fertilizing'
  if (type === 'REPOT') return 'repotting'
  if (type === 'TREATMENT') return 'treatment'
  if (type === 'QUARANTINE_REVIEW') return 'quarantine review'
  if (type === 'PEST_CHECK' || type === 'HEALTH_CHECK') return 'pest/health check'
  if (type === 'BLOOM_CHECK') return 'bloom follow-up'
  if (type === 'PROPAGATION_CHECK') return 'propagation follow-up'
  return 'manual reminder'
}

function isDueToday(item: CareQueueItem, now: Date, timezone?: string) {
  return calendarDayIndexInTimeZone(item.dueAt, timezone) === calendarDayIndexInTimeZone(now, timezone) && item.overdueDays === 0
}

function categorySummary(categories: Record<CareDigestCategory, number>) {
  return careDigestCategories
    .filter((category) => categories[category] > 0)
    .map((category) => `${category}: ${categories[category]}`)
    .join('; ')
}

function enabled(value: boolean | null | undefined) {
  return value !== false
}

function digestHeading(digest: CareQueueDigest) {
  if (digest.criticalWarnings) return 'Critical plant health warning'
  if (digest.conflictWarnings) return 'Care schedule needs review'
  return 'Care queue items are due'
}

export async function sendCareQueueDigestEmail(user: AlertUser, digest: CareQueueDigest) {
  const warnings = [
    ...(digest.criticalWarnings ? [`Critical plant issues to review · ${digest.criticalWarnings}`] : []),
    ...(digest.conflictWarnings ? [`Upcoming scheduling conflicts · ${digest.conflictWarnings}. Review the care forecast before the restriction begins.`] : []),
  ]
  const collectionLines = digest.collections.filter(c=>c.totalDue).map(
    (collection) =>
      `${collection.name}: ${collection.totalDue} due (${collection.overdue} overdue). Categories: ${categorySummary(collection.categories) || 'care tasks'}.`,
  )
  const template = renderBrandedEmail({
    title: warnings.length ? digestHeading(digest) : 'AxilDB care queue digest',
    preview: warnings[0] || `${digest.totalDue} due care queue item${digest.totalDue === 1 ? '' : 's'} need attention.`,
    body: [
      ...warnings,
      ...(digest.totalDue ? [`You have ${digest.totalDue} due or overdue care queue item${digest.totalDue === 1 ? '' : 's'} across ${collectionLines.length} collection${collectionLines.length === 1 ? '' : 's'}.`,
      `Overdue: ${digest.overdue}. Due today: ${digest.dueToday}.`,
      `By category: ${categorySummary(digest.categories) || 'care tasks'}.`,
      ...collectionLines] : []),
      'This digest includes broad care categories only; plant notes and private freeform content are not included.',
    ],
    actionLabel: 'Open care queue',
    actionUrl: digest.careQueueUrl,
  })

  return sendEmail({
    to: user.email,
    subject: warnings.length ? digestHeading(digest) : `AxilDB care queue digest: ${digest.totalDue} due`,
    text: template.text,
    html: template.html,
  })
}

export async function sendServerHealthAlertEmail(adminUser: AlertUser, alert: ServerHealthAlert) {
  const template = renderBrandedEmail({
    title: `AxilDB server health ${alert.status}`,
    preview: 'AxilDB server health needs attention.',
    body: [
      `Server health is ${alert.status} as of ${alert.capturedAt.toISOString()}.`,
      ...alert.issues,
      'This alert is rate-limited and is sent only to verified server administrators who have not opted out.',
    ],
    actionLabel: 'Open server dashboard',
    actionUrl: alert.metricsUrl,
  })

  return sendEmail({
    to: adminUser.email,
    subject: `AxilDB server health ${alert.status}`,
    text: template.text,
    html: template.html,
  })
}

export function serverHealthAlertFromSnapshot(snapshot: ServerMetricSnapshot): ServerHealthAlert | null {
  const metrics = snapshot.metrics
  const issues: string[] = []
  let poor = false

  const diskPercent = metrics.disk.totalBytes ? (metrics.disk.usedBytes / metrics.disk.totalBytes) * 100 : 0
  if (diskPercent >= 95) poor = true
  if (diskPercent >= 90) {
    issues.push(`Disk usage is ${diskPercent.toFixed(1)}% (${formatBytes(metrics.disk.freeBytes)} free).`)
  } else if (metrics.disk.totalBytes && metrics.disk.freeBytes < 1024 * 1024 * 1024) {
    issues.push(`Disk free space is below 1 GB (${formatBytes(metrics.disk.freeBytes)} free).`)
  }

  const memoryUsed = Math.max(0, metrics.memory.systemTotalBytes - availableMemory(metrics.memory))
  const memoryPercent = metrics.memory.systemTotalBytes ? (memoryUsed / metrics.memory.systemTotalBytes) * 100 : 0
  if (memoryPercent >= 95) poor = true
  if (memoryPercent >= 90) {
    issues.push(`System memory usage is ${memoryPercent.toFixed(1)}% (${formatBytes(availableMemory(metrics.memory))} available).`)
  }

  if (!issues.length) return null
  return {
    status: poor ? 'poor' : 'degraded',
    capturedAt: snapshot.capturedAt,
    issues,
    metricsUrl: appUrl('/server'),
  }
}

export async function sendCareQueueDigestAlerts(prisma: PrismaClient, now = new Date(),
  delivery = { email: sendCareQueueDigestEmail, push: sendPushNotification }) {
  await assertMigrationOutboundReleased()
  const users = await prisma.user.findMany({
    where: {
      disabledAt: null,
      emailPreference: {
        OR: [{ careQueueDigestEmailEnabled: true }, { careQueueDigestPushEnabled: true }],
      },
      memberships: { some: { status: 'ACTIVE', collection: { status: 'ACTIVE' } } },
    },
    include: {
      emailPreference: true,
      follows: {
        where: {entityType:digestEntity},
        select: {id:true,collectionId:true,scope:true,entityId:true},
      },
      memberships: {
        where: { status: 'ACTIVE', collection: { status: 'ACTIVE' } },
        include: { collection: { select: { id: true, name: true, slug: true } } },
      },
    },
  })

  let sent = 0
  let failed = 0

  for (const user of users) {
    const preference = user.emailPreference
    if (!preference || isInQuietHours(preference, now)) continue
    const timezone = timeZoneForPreference(preference)
    const emailEnabled = user.emailVerifiedAt && preference.careQueueDigestEmailEnabled &&
      shouldSendCareQueueDigest(preference, preference.careDigestEmailClaimedAt, now)
    const pushEnabled = preference.careQueueDigestPushEnabled && !isInQuietHours(preference, now) &&
      shouldSendCareQueueDigest(preference, preference.careDigestPushClaimedAt, now)
    if (!emailEnabled && !pushEnabled) continue

    const emptyDigest = (): CareQueueDigest => ({
      totalDue: 0,
      overdue: 0,
      dueToday: 0,
      categories: blankCareCategories(),
      collections: [],
      careQueueUrl: appUrl('/care'),
    })
    const digests = { email:emptyDigest(), push:emptyDigest() }

    const warnings: {collectionId:string; kind:'critical'|'conflict'; event:string}[] = []
    for (const membership of user.memberships) {
      const collection = membership.collection
      const items = await getCareQueue(prisma, { internalWorkflows:true, digestOnly:true,
        collectionId: collection.id,
        collectionSlug: collection.slug,
        userId: user.id,
        now,
        timezone,
      })
      const due = items.filter((item) => dueForDigest(item, now, timezone))
      const initial = warnings.length
      // The issue tracker and legacy conditions use different severity vocabularies.
      // Project only the fields allowed to the reminder worker.
      const issues = !collectionRoleAtLeast(membership.role,'LOGGER') ? [] : await prisma.plantIssue.findMany({
        where: {plant:{collectionId:collection.id,status:'ACTIVE'},status:{in:['Open','Monitoring','Recurring']}},
        select: {observations:{orderBy:[{recordedAt:'desc'},{id:'desc'}],take:1,select:{id:true,severity:true}}},
      })
      for (const {observations:[latest]} of issues) {
        if (latest?.severity === 'Critical') warnings.push({collectionId:collection.id,kind:'critical',event:latest.id})
      }
      for (const item of items) {
        const days = calendarDayIndexInTimeZone(item.dueAt,timezone) - calendarDayIndexInTimeZone(now,timezone)
        if (collectionRoleAtLeast(membership.role,'LOGGER') && item.condition?.severity === 'CRITICAL' && (item.quietToday || item.schedulingConflict)) {
          warnings.push({collectionId:collection.id,kind:'critical',event:scheduleDigest([item.condition.id,item.condition.updatedAt])})
        } else if (!item.quietToday && item.schedulingConflict && days > 0 && days < 7) {
          warnings.push({collectionId:collection.id,kind:'conflict',event:scheduleDigest([item.key,item.dueAt,item.locationId])})
        }
      }
      for (const channel of ['email','push'] as const) {
        if (!(channel === 'email' ? emailEnabled : pushEnabled)) continue
        const digest = digests[channel]
        const filters = digestFilters(user.follows,collection.id,channel)
        const dueItems = due.filter(filters.includes)
        if (!dueItems.length && initial === warnings.length) continue

        const collectionDigest: CollectionDigest = {
          id: collection.id,
          name: collection.name,
          slug: collection.slug,
          totalDue: dueItems.length,
          overdue: dueItems.filter((item) => item.overdueDays > 0).length,
          dueToday: dueItems.filter((item) => isDueToday(item, now, timezone)).length,
          categories: blankCareCategories(),
        }

        for (const item of dueItems) {
          const category = item.source === 'protocol' ? 'workflow' : careDigestCategory(item.taskType)
          digest.categories[category] += 1
          collectionDigest.categories[category] += 1
        }

        digest.totalDue += collectionDigest.totalDue
        digest.overdue += collectionDigest.overdue
        digest.dueToday += collectionDigest.dueToday
        digest.collections.push(collectionDigest)
      }
    }

    // Compare and reserve before external I/O. An interrupted send is ambiguous,
    // so only a confirmed pre-delivery skip can release a reservation.
    for (const channel of ['email', 'push'] as const) {
      if (!(channel === 'email' ? emailEnabled : pushEnabled)) continue
      const digest = digests[channel]
      if (!digest.totalDue && !warnings.length) continue
      const field = channel === 'email' ? 'careDigestEmailClaimedAt' : 'careDigestPushClaimedAt'
      try {
        const pending = warnings.map(w=>({...w,id:scheduleDigest(['care-warning',user.id,channel,w.collectionId,w.kind,w.event])}))
        const seen = pending.length ? new Set((await prisma.auditLog.findMany({where:{userId:user.id,collectionId:{in:pending.map(w=>w.collectionId)},id:{in:pending.map(w=>w.id)}},select:{id:true}})).map(row=>row.id)) : new Set<string>()
        const fresh = pending.filter(w=>!seen.has(w.id))
        if (!digest.totalDue && !fresh.length) continue
        const message = fresh.length ? {...digest,criticalWarnings:fresh.filter(w=>w.kind==='critical').length,conflictWarnings:fresh.filter(w=>w.kind==='conflict').length} : digest
        const claim = await prisma.emailPreference.updateMany({
          where: {
            id: preference.id, userId: user.id, timezone: preference.timezone,
            careQueueDigestSendTime: preference.careQueueDigestSendTime,
            quietHoursStart:preference.quietHoursStart, quietHoursEnd:preference.quietHoursEnd,
            [field]: preference[field],
            ...(channel === 'email' ? {careQueueDigestEmailEnabled:true} : {
              careQueueDigestPushEnabled:true,
            }),
            user: {
              disabledAt: null,
              // If a new exclusion appeared during calculation, rebuild on the next tick.
              follows:{ none:{
                entityType:digestEntity, scope:channelScope[channel],
                collectionId:{in:digest.collections.map(c=>c.id)},
                id:{notIn:user.follows.map(f=>f.id)},
              } },
              ...(channel === 'email' ? {email:user.email, emailVerifiedAt:user.emailVerifiedAt} : {}),
              AND: digest.collections.map(c => ({memberships:{some:{
                collectionId:c.id, status:'ACTIVE', role:user.memberships.find(m=>m.collectionId===c.id)?.role, collection:{status:'ACTIVE'},
              }}})),
            },
          },
          data: {[field]: now},
        })
        if (!claim.count) continue
        if (fresh.length) await prisma.auditLog.createMany({data:fresh.map(w=>({
          id:w.id,userId:user.id,collectionId:w.collectionId,action:'CARE_WARNING_RESERVED',entityType:'CARE_QUEUE',
          summary:`Reserved ${channel} delivery for a ${w.kind} warning.`
        }))})
        if (channel === 'push') {
          const result = await delivery.push(user.id, {
            title: digestHeading(message),
            body: fresh.length ? 'Open the care queue to review the warning.' : `${digest.totalDue} care queue item${digest.totalDue === 1 ? '' : 's'} need attention.`,
            url: '/care', tag: 'care-queue-digest', preferenceKey: 'careQueueDigestPushEnabled',
          }, prisma)
          if (result.skipped) {
            await prisma.$transaction(async tx => {
              if (fresh.length) await tx.auditLog.deleteMany({where:{id:{in:fresh.map(w=>w.id)},action:'CARE_WARNING_RESERVED'}})
              await tx.emailPreference.updateMany({where:{id:preference.id,[field]:now},data:{[field]:preference[field]}})
            })
            continue
          }
          if (!result.sent) { failed += 1; continue }
        } else {
          await delivery.email(user, message)
          sent += 1
        }
        await prisma.emailPreference.updateMany({
          where: {id:preference.id, OR:[{careQueueDigestLastSentAt:null},{careQueueDigestLastSentAt:{lt:now}}]},
          data: {careQueueDigestLastSentAt:now},
        })
      } catch {
        failed += 1
        console.error('Care queue digest delivery requires review', {userId:user.id,channel})
      }
    }
  }

  return { considered: users.length, sent, failed }
}

export async function sendServerHealthAlertEmails(prisma: PrismaClient, snapshot: ServerMetricSnapshot, now = new Date()) {
  const alert = serverHealthAlertFromSnapshot(snapshot)
  if (!alert) return { status: 'healthy' as const, considered: 0, sent: 0, failed: 0 }
  const relatedIncidents = await prisma.serverIncident.findMany({
    where: { status: 'OPEN', type: { notIn: ['OPENAI_CREDIT_EXHAUSTED','CURATOR_CATALOG_ACCESS'] }, category: { in: ['MEMORY', 'DISK', 'WORKER', 'EMAIL', 'AI', 'NETWORK'] } },
    orderBy: { detectedAt: 'desc' },
    take: 5,
  })

  const cooldownCutoff = hoursAgo(SERVER_HEALTH_COOLDOWN_HOURS)
  const admins = await prisma.user.findMany({
    where: {
      role: 'SERVER_ADMIN',
      OR: [
        { emailPreference: null },
        {
          emailPreference: {
            OR: [{ serverHealthEmailEnabled: true }, { serverHealthPushEnabled: true }],
            AND: [
              {
                OR: [{ serverHealthAlertLastSentAt: null }, { serverHealthAlertLastSentAt: { lt: cooldownCutoff } }],
              },
            ],
          },
        },
      ],
    },
    include: { emailPreference: true },
  })

  let sent = 0
  let failed = 0
  for (const admin of admins) {
    const emailEnabled = enabled(admin.emailPreference?.serverHealthEmailEnabled)
    const pushEnabled = admin.emailPreference?.serverHealthPushEnabled === true
    if (!emailEnabled && !pushEnabled) continue
    const lastSent = admin.emailPreference?.serverHealthAlertLastSentAt
    if (lastSent && lastSent >= cooldownCutoff) continue

    try {
      let delivered = false
      if (pushEnabled) {
        const result = await sendPushNotification(admin.id, {
          title: 'AxilDB server health needs attention',
          body: `Server health is ${alert.status}.`,
          url: '/server',
          tag: 'server-health',
          preferenceKey: 'serverHealthPushEnabled',
        }, prisma)
        delivered = result.sent > 0 || delivered
        if (!result.skipped && result.considered > 0) {
          await Promise.all(relatedIncidents.map((incident) => prisma.serverIncidentNotification.create({
            data: {
              incidentId: incident.id,
              userId: admin.id,
              channel: 'PUSH',
              status: result.sent > 0 ? 'DELIVERED' : 'FAILED',
              recipient: admin.email,
              sentAt: now,
              metadata: { alertStatus: alert.status, snapshotId: snapshot.id, considered: result.considered, sent: result.sent },
            },
          })))
        }
      }
      if (emailEnabled && admin.emailVerifiedAt) {
        await sendServerHealthAlertEmail(admin, alert)
        delivered = true
        sent += 1
        await Promise.all(relatedIncidents.map((incident) => prisma.serverIncidentNotification.create({
          data: {
            incidentId: incident.id,
            userId: admin.id,
            channel: 'EMAIL',
            status: 'DELIVERED',
            recipient: admin.email,
            sentAt: now,
            metadata: { alertStatus: alert.status, snapshotId: snapshot.id },
          },
        })))
      }
      if (delivered) {
        await prisma.emailPreference.upsert({
          where: { userId: admin.id },
          update: { serverHealthAlertLastSentAt: now },
          create: { userId: admin.id, serverHealthAlertLastSentAt: now },
        })
      }
    } catch (error) {
      failed += 1
      await Promise.all(relatedIncidents.map((incident) => prisma.serverIncidentNotification.create({
        data: {
          incidentId: incident.id,
          userId: admin.id,
          channel: emailEnabled && admin.emailVerifiedAt ? 'EMAIL' : pushEnabled ? 'PUSH' : 'UNKNOWN',
          status: 'FAILED',
          recipient: admin.email,
          sentAt: now,
          metadata: { alertStatus: alert.status, snapshotId: snapshot.id, error: error instanceof Error ? error.message : String(error) },
        },
      })))
      console.error('Failed to send AxilDB server health alert', { userId: admin.id, error: error instanceof Error ? error.message : String(error) })
    }
  }

  return { status: alert.status, considered: admins.length, sent, failed }
}
