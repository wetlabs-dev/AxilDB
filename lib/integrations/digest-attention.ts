import {
  channelScope,
  digestEntity,
  digestFilters,
  digestOccurrence,
  digestTopic,
  digestTopics,
  dueForDigest,
  topicLabel,
} from '../care-digest-topics'
import { getCareQueue } from '../care-queue'
import { workflowMembership } from '../protocols/plan-scope'
import { isInQuietHours } from '../push'
import { timeZoneForPreference, dateInputValue } from '../time'
import type { DB } from './record-contracts'
import type { Proposal } from './record-review'
import { fail } from './contracts'
import { attentionQuery, deliveryChange } from './review-husbandry-contracts'

async function attention(db: DB, userId: string, collectionId: string) {
  const now = new Date()
  const membership = await db.collectionMembership.findFirst({
    where: { collectionId, ...workflowMembership(userId, true), collection: { status: 'ACTIVE' } },
    select: { collection: { select: { slug: true } }, role: true },
  })
  if (!membership) return fail(403, 'active_membership_required')
  if ((await db.plantInstance.count({ where: { collectionId, status: 'ACTIVE' } })) > 5000)
    return fail(422, 'collection_too_large_for_queue')
  const preference = await db.emailPreference.findUnique({ where: { userId } })
  const timezone = timeZoneForPreference(preference)
  const filters = await db.follow.findMany({
    where: { collectionId, userId, entityType: digestEntity },
    select: { collectionId: true, scope: true, entityId: true, id: true },
  })
  const email = digestFilters(filters, collectionId, 'email'),
    push = digestFilters(filters, collectionId, 'push')
  const digest = {
    email: !!preference?.careQueueDigestEmailEnabled,
    push: !!preference?.careQueueDigestPushEnabled,
    sendTime: preference?.careQueueDigestSendTime ?? null,
    quietHours: isInQuietHours(preference, now),
  }
  // Use the worker's calendar projection without persisting decisions on a read.
  const queue = await getCareQueue(db, {
    collectionId,
    collectionSlug: membership.collection.slug,
    userId,
    timezone,
    now,
    internalWorkflows: true,
    workflowSessionVerified: true,
    digestOnly: true,
    persistQuietPlan: false,
  })
  const active = new Set(
    (
      await db.plantInstance.findMany({
        where: { collectionId, status: 'ACTIVE', plantDefinition: { collectionId } },
        select: { id: true },
      })
    ).map((p) => p.id)
  )
  const items = queue
    .filter(
      (i) => !i.completedAt && !i.missingLocationLink && (!i.plantInstanceId || active.has(i.plantInstanceId))
    )
    .map((item) => {
      const occurrenceId = digestOccurrence(item),
        topic = digestTopic(item)
      const due = dueForDigest(item, now, timezone)
      return {
        occurrenceId,
        topic,
        key: item.key,
        type: item.taskType,
        plantInstanceId: item.plantInstanceId ?? null,
        dueAt: item.dueAt.toISOString(),
        overdue: item.overdueDays > 0,
        status: item.schedulingConflict ? 'CONFLICT' : item.quietToday ? 'QUIET' : due ? 'DUE' : 'UPCOMING',
        occurrence: {
          email: email.includesOccurrence(occurrenceId),
          push: push.includesOccurrence(occurrenceId),
        },
        included: {
          email: due && digest.email && !digest.quietHours && email.includes(item),
          push: due && digest.push && !digest.quietHours && push.includes(item),
        },
      }
    })
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.key.localeCompare(b.key))
  const topics = digestTopics.map((topic) => ({
    topic,
    email: email.includesTopic(topic),
    push: push.includesTopic(topic),
    pending: items.filter((i) => i.topic === topic).length,
    due: items.filter((i) => i.topic === topic && i.status === 'DUE').length,
  }))
  return { items, topics, timezone, digest, filters }
}

export async function readAttention(db: DB, userId: string, input: unknown) {
  const q = attentionQuery.parse(input)
  const { items, topics, timezone, digest } = await attention(db, userId, q.collectionId)
  const rows = q.topic ? items.filter((i) => i.topic === q.topic) : items
  return {
    topics,
    timezone,
    digest,
    total: rows.length,
    items: rows.slice(q.offset, q.offset + q.limit),
    hasMore: rows.length > q.offset + q.limit,
  }
}

export async function reviewDelivery(db: DB, userId: string, input: unknown): Promise<Proposal> {
  const { collectionId, topic, channel, occurrenceId, enabled } = deliveryChange.parse(input)
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
    'digest:' + userId + ':' + collectionId
  },0))`
  const { items, topics, timezone, digest, filters } = await attention(db, userId, collectionId)
  const item = occurrenceId ? items.find((i) => i.occurrenceId === occurrenceId && i.topic === topic) : null
  if (occurrenceId && !item) return fail(409, 'occurrence_unavailable')
  const scope = channelScope[channel],
    entityId = occurrenceId ?? topic
  const prior = filters.find((f) => f.scope === scope && f.entityId === entityId)
  if (!!prior !== enabled) return fail(409, 'digest_preference_unchanged')
  const group = topics.find((t) => t.topic === topic)!
  const label =
    topicLabel[topic] + (item ? ' · ' + dateInputValue(new Date(item.dueAt), timezone) : ' · All occurrences')
  return {
    state: [userId, timezone, prior ?? null, group[channel], digest[channel], item ?? null],
    summary: [
      (enabled ? 'Include' : 'Exclude') + ' in my ' + channel + ' digest · ' + label,
      item
        ? 'Only ' + item.key + ' · ' + item.dueAt
        : 'All current and future items in this topic for this collection',
    ],
    warnings: [
      'Account delivery settings, quiet hours and individual exclusions still apply. Critical warnings, conflict warnings, direct reminders and care records stay unchanged.',
      ...(!digest[channel] ? ['This account channel is currently off.'] : []),
      ...(item && !group[channel] ? ['This topic is currently excluded.'] : []),
    ],
    save: async () =>
      prior
        ? db.follow.delete({
            where: { id: prior.id, userId, collectionId, scope, entityType: digestEntity, entityId },
          })
        : db.follow.create({
            data: { userId, collectionId, scope, entityType: digestEntity, entityId, label },
          }),
  }
}
