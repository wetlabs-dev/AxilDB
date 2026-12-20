import { quietScope, type LocationParents } from './quiet-day-visibility'
import { calendarPolicy, calendarShiftPolicy } from '@/lib/care-calendar-policy'
export { calendarPolicy, calendarPolicyVersion } from '@/lib/care-calendar-policy'
import { manualCareKey } from '@/lib/care-occurrence-key'
import type { CareQueueItem } from '@/lib/care-queue'
import { nextOccurrence } from '@/lib/reminders'
import { cadenceDueAt } from '@/lib/care-cadences'
import { isQuietDate } from '@/lib/care-scheduling'
import { addCalendarDays, calendarDayIndexInTimeZone, dateInputValue, normalizeTimeZone, startOfDayInTimeZone } from '@/lib/time'

export type QuietDate = { locationId?: string | null; description?: string | null; id: string; name: string; quietType: string; date: Date | null; startDate: Date | null; endDate: Date | null; dayOfWeek: number | null; active: boolean }
export type ShiftRule = { careType: string; active: boolean; defaultShiftDirection: string; maxShiftDaysBefore: number; maxShiftDaysAfter: number }
export type CalendarConfig = { parents?: LocationParents; quietDays: QuietDate[]; rules: ShiftRule[]; timezone: string; manualResolutions?: Map<string, SavedShift> }
export type SavedShift = { adjustedDueAt: Date; originalDueAt: Date; reason: string; ruleUsed: string; shiftDirection: string; quietDayId: string | null }
// Cadence is a moisture-assessment heuristic, never a drought-tolerance claim.
export function effectiveQuietRules(quietDays: QuietDate[], locationId?: string | null, parents?: LocationParents) {
  const scope = quietScope(locationId, parents)
  return quietDays.filter(rule => !rule.locationId || scope.has(rule.locationId))
}
export function quietDateReasons(date: Date, config: CalendarConfig, locationId?: string | null) {
  return effectiveQuietRules(config.quietDays, locationId, config.parents).filter(rule => isQuietDate(date, [rule], config.timezone))
}
export function calendarSchedule(items: CareQueueItem[], config: CalendarConfig, now = new Date(), saved = new Map<string, SavedShift>(), revision: string | Map<string, string> = '') {
  const timezone = normalizeTimeZone(config.timezone)
  const today = startOfDayInTimeZone(now, timezone)
  const dates = new Map<string, number>()
  const result = new Map<string, CareQueueItem>()
  const count = (date: Date, delta: number) => { const key = dateInputValue(date, timezone); dates.set(key, (dates.get(key) || 0) + delta) }
  const waiting: CareQueueItem[] = []
  for (const original of items) {
    const item: CareQueueItem = { ...original, quietToday: !original.completedAt && quietDateReasons(today, config, original.locationId).length > 0, dueAt: startOfDayInTimeZone(!original.manualSchedule && !original.completedAt && original.originalDueAt || original.dueAt, timezone), originalDueAt: null, quietDayReason: null, quietDayName: null, quietDayShiftDirection: null, schedulingConflict: false }
    if (item.missingLocationLink && !item.completedAt) {
      item.schedulingConflict = true
      item.quietDayReason = 'Review the linked record before scheduling this reminder.'
      result.set(item.key, item)
      continue
    }
    const manual = !item.manualSchedule && !item.completedAt ? config.manualResolutions?.get(manualCareKey(original, timezone)) : undefined
    if (manual) {
      item.originalDueAt = manual.originalDueAt
      item.quietDayName = 'Manual deconfliction'
      item.manualDeconfliction = true
      if (quietDateReasons(manual.adjustedDueAt, config, item.locationId).length) {
        item.schedulingConflict = true
        item.quietDayShiftDirection = 'CONFLICT'
        item.quietDayReason = 'The previously selected date is now a Quiet Day. Review this decision again.'
      } else {
        item.dueAt = manual.adjustedDueAt
        item.quietDayShiftDirection = manual.shiftDirection
        item.quietDayReason = manual.reason
      }
      result.set(item.key, item); if (!item.schedulingConflict) count(item.dueAt, 1); continue
    }
    const previous = saved.get(item.key)
    // Stable during ordinary reads; explicit calendar revisions invalidate even today's decisions.
    if (previous && previous.shiftDirection !== 'NONE' && !item.completedAt && previous.ruleUsed === (typeof revision === 'string' ? revision : revision.get(item.key)) && (previous.shiftDirection === 'CONFLICT' || !quietDateReasons(previous.adjustedDueAt, config, item.locationId).length)) {
      item.originalDueAt = previous.originalDueAt
      item.dueAt = previous.adjustedDueAt
      item.quietDayReason = previous.reason
      item.schedulingConflict = previous.shiftDirection === 'CONFLICT'
      item.quietDayShiftDirection = previous.shiftDirection
      item.quietDayName = config.quietDays.find(day => day.id === previous.quietDayId)?.name || 'Quiet Day adjustment'
      result.set(item.key, item); if (!item.schedulingConflict) count(item.dueAt, 1); continue
    }
    const quiet = isQuietDate(item.dueAt, effectiveQuietRules(config.quietDays, item.locationId, config.parents), timezone)
    if (!quiet || item.completedAt) {
      result.set(item.key, item)
      if (!item.completedAt) count(item.dueAt, 1)
    } else if (item.source === 'protocol' || item.taskType === 'TREATMENT' || item.taskType === 'QUARANTINE_REVIEW' || item.conditionId) {
      // Preserve exact deadlines for the owning workflow. Never infer a safe extension.
      item.originalDueAt = item.dueAt
      item.quietDayName = quiet.name
      item.schedulingConflict = true
      item.quietDayShiftDirection = 'CONFLICT'
      item.quietDayReason = `The required date falls on ${quiet.name}. Review the timing in the original plan.`
      result.set(item.key, item)
    } else waiting.push(item)
  }
  // Stable category/date groups; a completion does not reshuffle already saved groups.
  const groups = new Map<string, CareQueueItem[]>()
  for (const item of waiting.sort((a, b) => a.key.localeCompare(b.key))) {
    const waterClass = item.taskType === 'WATER' ? (item.cadenceDays || 0) <= calendarPolicy.shortWateringDays ? ':short' : (item.cadenceDays || 0) >= calendarPolicy.longWateringDays ? ':long' : ':middle' : ''
    const key = `${item.manualSchedule ? 'forward' : 'routine'}:${item.notBeforeDate || ''}:${item.locationId || "collection"}:${dateInputValue(item.dueAt, timezone)}:${item.taskType}${waterClass}${item.taskType === 'WATER' ? `:${item.key}` : ''}`
    groups.set(key, [...(groups.get(key) || []), item])
  }
  const coherentGroups = [...groups].sort(([a], [b]) => a.localeCompare(b)).flatMap(([, group]) => {
    if (group.length <= calendarPolicy.coherentGroupLimit) return [group]
    return Array.from({ length: Math.ceil(group.length / calendarPolicy.coherentGroupLimit) }, (_, index) => group.slice(index * calendarPolicy.coherentGroupLimit, (index + 1) * calendarPolicy.coherentGroupLimit))
  })
  for (const group of coherentGroups) {
    const first = group[0]
    const { type, before, after, preferred } = calendarShiftPolicy(first, config.rules)
    const candidates: { date: Date; direction: string; score: number }[] = []
    for (const [sign, limit, label] of [[-1, before, 'EARLIER'], [1, after, 'LATER']] as const) {
      for (let offset = 1; offset <= limit; offset++) {
        const date = addCalendarDays(first.dueAt, sign * offset, timezone)
        if (first.manualSchedule && sign < 0) continue
        if ((!first.manualSchedule && date < today) || group.some(item => isQuietDate(date, effectiveQuietRules(config.quietDays, item.locationId, config.parents), timezone)) || group.some(item => item.notBeforeDate && dateInputValue(date, timezone) < item.notBeforeDate)) continue
        if (!first.manualSchedule && first.taskType === 'WATER' && preferred === 'EARLIER' && label !== 'EARLIER') continue
        // Watering preference outranks load. Other categories stay together on the lighter day.
        const load = dates.get(dateInputValue(date, timezone)) || 0
        candidates.push({ date, direction: label, score: first.manualSchedule ? offset : (preferred && label !== preferred ? 100000 : 0) + load + offset * 2 })
      }
    }
    candidates.sort((a, b) => a.score - b.score || a.date.getTime() - b.date.getTime())
    const chosen = candidates[0]
    for (const item of group) {
      const quiet = isQuietDate(item.dueAt, effectiveQuietRules(config.quietDays, item.locationId, config.parents), timezone)!
      if (chosen) {
        item.originalDueAt = item.dueAt
        item.dueAt = chosen.date
        item.quietDayName = quiet.name
        item.quietDayShiftDirection = chosen.direction
        item.quietDayReason = item.manualSchedule
          ? `${item.snoozedUntil ? 'Snoozed' : 'Requested'} for ${dateInputValue(item.originalDueAt, timezone)}. Moved to ${dateInputValue(chosen.date, timezone)} because of ${quiet.name}.`
          : first.taskType === 'WATER' && preferred
          ? `Moved ${chosen.direction.toLowerCase()} around ${quiet.name}; ${preferred === 'EARLIER' ? 'shorter' : 'longer'} watering cadence. Check moisture before watering.`
          : `Moved with other ${type.toLowerCase().replaceAll('_', ' ')} tasks around ${quiet.name} to balance nearby workload.`
      } else {
        item.originalDueAt = item.dueAt
        item.schedulingConflict = true
        item.quietDayShiftDirection = 'CONFLICT'
        item.quietDayName = quiet.name
        item.quietDayReason = `Scheduling conflict: no safe working day within the allowed range for ${dateInputValue(item.originalDueAt, timezone)} (${quiet.name}). Review the schedule or adjust Quiet Days.`
      }
      result.set(item.key, item); if (!item.schedulingConflict) count(item.dueAt, 1)
    }
  }
  return [...result.values()].map(item => ({ ...item, quietDayReason: item.taskType === 'WATER' && item.originalDueAt && item.dueAt < item.originalDueAt && !item.quietDayReason?.startsWith('Early watering') ? `Early watering: ${item.quietDayReason || 'check moisture before watering.'}` : item.quietDayReason, overdueDays: Math.max(0, calendarDayIndexInTimeZone(now, timezone) - calendarDayIndexInTimeZone(item.dueAt, timezone)) }))
}

// A missed task keeps its true due date. Forecast its next possible visit only
// once, and never assume completion on a closed day.
export function carryDate(item: CareQueueItem, config: CalendarConfig, today: Date, end: Date) {
  if (item.dueAt >= today || item.schedulingConflict) return item.dueAt
  let date = today
  while (date < end && quietDateReasons(date, config, item.locationId).length)
    date = addCalendarDays(date, 1, config.timezone)
  return date
}

export function projectCareOccurrences(items: CareQueueItem[], config: CalendarConfig, now = new Date(), horizon: 7 | 21 = 7) {
  const today = startOfDayInTimeZone(now, config.timezone)
  // Include the full configured shift halo, including day-eight work advanced into day seven.
  const end = addCalendarDays(today, horizon + calendarPolicy.maximumShiftDays, config.timezone)
  let projected: CareQueueItem[] = items.filter(item => !item.completedAt)
  let frontier = projected.filter(item => item.recurrenceRule || item.recurrenceCadence)
  for (let iteration = 0; iteration < 32 && frontier.length; iteration++) {
    const nextItems: CareQueueItem[] = []
    for (const item of frontier) {
      if (item.schedulingConflict) continue
      const basis = item.recurrenceAnchor || (item.manualDeconfliction ? item.dueAt : item.originalDueAt || item.dueAt)
      const anchor = carryDate(item, config, today, end)
      if (anchor >= end) continue
      let next = item.recurrenceRule ? nextOccurrence(basis, item.recurrenceRule, config.timezone) : cadenceDueAt(anchor, item.recurrenceCadence!, config.timezone)
      while (item.recurrenceRule && next && next <= anchor) next = nextOccurrence(next, item.recurrenceRule, config.timezone)
      if (!next || next <= anchor || next >= end) continue
      nextItems.push({ ...item, key: `${item.key}:projection`, dueAt: next, recurrenceAnchor: item.recurrenceRule ? next : undefined, originalDueAt: null, manualDeconfliction: false, projected: true, manualSchedule: Boolean(item.recurrenceRule), snoozedUntil: null, notBeforeDate: dateInputValue(addCalendarDays(anchor, 1, config.timezone), config.timezone), quietDayReason: null, quietDayName: null, quietDayShiftDirection: null })
    }
    // Lock previous hypothetical decisions while calculating each next occurrence.
    const preserved = new Map(projected.map(item => [item.key, { originalDueAt: item.originalDueAt || item.dueAt, adjustedDueAt: item.dueAt, reason: item.quietDayReason || '', ruleUsed: 'forecast', shiftDirection: item.quietDayShiftDirection || 'NONE', quietDayId: null }]))
    const nextKeys = new Set(nextItems.map(item => item.key))
    projected = calendarSchedule([...projected, ...nextItems], config, now, preserved, 'forecast')
    frontier = projected.filter(item => nextKeys.has(item.key))
  }
  return projected
}

export function careForecast(items: CareQueueItem[], config: CalendarConfig, now = new Date()) {
  const today = startOfDayInTimeZone(now, config.timezone)
  const projected = projectCareOccurrences(items, config, now)
  const end = addCalendarDays(today, 7, config.timezone)
  const visits = new Map(projected.map(item => [item.key, dateInputValue(carryDate(item, config, today, end),config.timezone)]))
  return Array.from({ length: 7 }, (_, offset) => {
    const date = addCalendarDays(today, offset, config.timezone)
    const key = dateInputValue(date, config.timezone)
    const outstanding = projected.filter(item => !item.completedAt && (visits.get(item.key) === key || offset === 0 && item.schedulingConflict && item.dueAt < today))
    const conflicts = outstanding.filter(item => item.schedulingConflict)
    const tasks = outstanding.filter(item => !item.schedulingConflict && !quietDateReasons(date, config, item.locationId).length)
    const categories: Record<string, number> = {}
    tasks.forEach(item => { categories[item.taskType] = (categories[item.taskType] || 0) + 1 })
    return { date: key, conflicts: conflicts.map(({ key, title, href, taskType, locationId, quietDayReason }) => ({ key, title, href, taskType, locationId, quietDayReason })), total: tasks.length, categories, overdue: tasks.filter(item => item.dueAt < today).length, quietDay: isQuietDate(date, effectiveQuietRules(config.quietDays), config.timezone), restrictions: config.quietDays.filter(rule => isQuietDate(date, [rule], config.timezone)), tasks: tasks.map(({ key, title, taskType, href, dueAt, originalDueAt, quietDayReason, projected, manualSchedule, locationId, locationName }) => ({ key, title, taskType, href, dueAt, originalDueAt, quietDayReason, projected, manualSchedule, locationId, locationName })) }
  })
}
