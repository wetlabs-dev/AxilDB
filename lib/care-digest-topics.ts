import { scheduleDigest } from './care-calendar-store'
import type { CareQueueItem } from './care-queue'
import { scheduledCareAllowed } from './care-queue-view'
import { endOfDayInTimeZone } from './time'

// A Follow for a digest exclusion is private to one user and collection. It
// never subscribes the user to a plant, enables a channel or changes care.
export const digestEntity = 'CARE_DIGEST_EXCLUSION'
export const channelScope = { email: 'DIGEST_MUTE_EMAIL', push: 'DIGEST_MUTE_PUSH' } as const
export type DigestChannel = keyof typeof channelScope
export const digestTopics = ['ROUTINE', 'TREATMENT', 'MONITORING', 'WORKFLOW'] as const
export type DigestTopic = (typeof digestTopics)[number]
export const topicLabel: Record<DigestTopic, string> = {
  ROUTINE: 'Routine care',
  TREATMENT: 'Treatments',
  MONITORING: 'Health monitoring',
  WORKFLOW: 'Workflows',
}
export function digestTopic(item: Pick<CareQueueItem, 'source' | 'taskType'>): DigestTopic {
  if (item.source === 'treatment-plan' || item.taskType === 'TREATMENT') return 'TREATMENT'
  if (item.source === 'protocol') return 'WORKFLOW'
  if (['PEST_CHECK', 'HEALTH_CHECK', 'QUARANTINE_REVIEW'].includes(item.taskType)) return 'MONITORING'
  return 'ROUTINE'
}
export function digestOccurrence(item: CareQueueItem) {
  return scheduleDigest([
    item.key,
    item.plantInstanceId ?? null,
    item.source,
    item.taskType,
    item.dueAt.toISOString(),
  ])
}
export function dueForDigest(item: CareQueueItem, now: Date, timezone: string) {
  return scheduledCareAllowed(item) && item.dueAt <= endOfDayInTimeZone(now, timezone)
}
type Exclusion = { collectionId: string | null; scope: string; entityId: string }
export function digestFilters(rows: Exclusion[], collectionId: string, channel: DigestChannel) {
  const muted = new Set(
    rows
      .filter((row) => row.collectionId === collectionId && row.scope === channelScope[channel])
      .map((row) => row.entityId)
  )
  return {
    includesTopic: (topic: DigestTopic) => !muted.has(topic),
    includesOccurrence: (id: string) => !muted.has(id),
    includes: (item: CareQueueItem) =>
      !muted.size || (!muted.has(digestTopic(item)) && !muted.has(digestOccurrence(item))),
  }
}
