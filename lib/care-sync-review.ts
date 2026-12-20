import { calendarSchedule, type CalendarConfig } from './care-calendar'
import { scheduleRevision } from './care-calendar-store'
import type { CareQueueItem, CareTaskType } from './care-queue'
import { createHash } from 'node:crypto'
import type { PlantCareAdjustment } from '@prisma/client'

// Detect stale reviews, including a skipped row that has since gained an adjustment.
// Collection permissions and the eligible plant set are verified again on commit.
export function scheduleReview(
  input: {
    calendar: CalendarConfig
    plants: { id: string; currentLocationId: string | null }[]
    items: CareQueueItem[]
    collectionId: string
    plantIds: string[]
    careTypes: string[]
    targetDueAt: Date
    timezone: string
    createMissing: boolean
    syncCadence: boolean
    cadenceDays: number
  },
  adjustments: Pick<PlantCareAdjustment, 'id' | 'plantInstanceId' | 'taskType' | 'updatedAt'>[]
) {
  const locations = new Map(input.plants.map((p) => [p.id, p.currentLocationId]))
  const tasks = syncTasks(input.items)
  const rows = new Map(adjustments.map((a) => [a.plantInstanceId + ':' + a.taskType, a]))
  const targets = [...input.plantIds].sort().flatMap((id) =>
    [...input.careTypes].sort().map((type) => {
      const row = rows.get(id + ':' + type)
      const item = tasks.get(id + ':' + type)
      return [
        id,
        type,
        row?.id,
        row?.updatedAt,
        locations.get(id),
        item?.cadenceDays,
        item?.notBeforeDate,
        item?.dueAt,
        item?.scheduleAnchor,
      ]
    })
  )
  return createHash('sha256')
    .update(
      JSON.stringify([
        scheduleRevision(input.calendar),
        Object.entries(input.calendar.parents || {}).sort(),
        input.collectionId,
        targets,
        input.targetDueAt,
        input.timezone,
        input.createMissing,
        input.syncCadence,
        input.syncCadence ? input.cadenceDays : null,
      ])
    )
    .digest('hex')
}

export function syncTasks(items: CareQueueItem[]) {
  const tasks = new Map<string, CareQueueItem>()
  for (const item of items) {
    if (!item.plantInstanceId || item.source === 'protocol' || item.completedAt || item.conditionId) continue
    const key = item.plantInstanceId + ':' + item.taskType
    const current = tasks.get(key)
    if (!current || item.dueAt < current.dueAt) tasks.set(key, item)
  }
  return tasks
}

// Persist the request as the stable anchor. Preview its effective calendar day
// using the same bounds as the queue instead of shifting the saved input twice.
export function syncDestination(
  locationId: string | null,
  type: string,
  dueAt: Date,
  config: CalendarConfig,
  current?: CareQueueItem
) {
  return calendarSchedule(
    [
      {
        key: 'sync',
        taskType: type as CareTaskType,
        locationId,
        dueAt,
        manualSchedule: true,
        cadenceDays: current?.cadenceDays,
        notBeforeDate: current?.notBeforeDate,
        title: '',
        href: '',
        reason: '',
        source: 'derived',
        priority: 0,
        overdueDays: 0,
      },
    ],
    config
  )[0]
}
