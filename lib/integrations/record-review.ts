import type { DB } from './record-contracts'
import { fail } from './contracts'
import { dateInputValue, parseDateLocal, timeZoneForPreference } from '../time'
export type Proposal = {
  state: unknown
  summary: string[]
  warnings?: string[]
  save: (
    previewId: string,
    planPreviewId?: string
  ) => Promise<{
    id: string
    version?: number
    results?: { key: string; status: 'completed' | 'skipped'; eventId: string | null }[]
    accessions?: { id: string; plantId: string }[]
  }>
}
export function version(row: { updatedAt: Date }, expected: string) {
  if (row.updatedAt.toISOString() !== expected) return fail(409, 'version_conflict')
}
export function day(value: string, zone: string) {
  const date = parseDateLocal(value, zone)
  if (!date || dateInputValue(date, zone) !== value || date > new Date())
    return fail(400, 'invalid_record_date')
  return date
}
export async function zone(db: DB, userId: string) {
  return timeZoneForPreference(await db.emailPreference.findUnique({ where: { userId } }))
}
export function page<T>(rows: T[], limit: number) {
  return { hasMore: rows.length > limit, items: rows.slice(0, limit) }
}
export const paging = (p: { offset: number; limit: number }) => ({
  skip: p.offset,
  take: p.limit + 1,
  orderBy: { id: 'asc' as const },
})
