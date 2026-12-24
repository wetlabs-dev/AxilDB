import type { DB, Context } from './record-contracts'
import { type Proposal, zone, version, page, paging } from './record-review'
import { fail } from './contracts'
import * as s from './review-husbandry-contracts'
import { lookup, page as pages } from './care-review-spec'
import { readAttention, reviewDelivery } from './digest-attention'
import { reminderDeliveryState } from '../reminder-state'
import { nextOccurrence, reminderCategories } from '../reminders'
import { dateInputValue } from '../time'
const categories = reminderCategories.map(([c]) => c)
const whereOwner = (collectionId: string, userId: string) => ({
  collectionId,
  userId,
  category: { in: [...categories, ...categories.map((c) => 'CANCELLED_' + c)] },
  OR: [
    { entityType: null, entityId: null },
    { entityType: 'PLANT_INSTANCE', entityId: { not: null } },
  ],
})
async function plant(db: DB, collectionId: string, id: string) {
  const row = await db.plantInstance.findFirst({
    where: { id, collectionId, status: 'ACTIVE', plantDefinition: { collectionId } },
    select: { id: true, plantId: true, updatedAt: true },
  })
  return row ?? fail(404, 'plant_unavailable')
}
const followKey = (collectionId: string, userId: string, entityId: string) => ({
  collectionId,
  userId,
  entityId,
  scope: 'SPECIMEN',
  entityType: 'PLANT_INSTANCE',
})
export async function personalRead(db: DB, { user: { id: userId } }: Context, op: string, input: unknown) {
  if (op === 'care.notifications.attention.read') return readAttention(db, userId, input)
  if (op === 'care.notifications.read') {
    const { collectionId, plantInstanceId } = s.notificationQuery.parse(input)
    if (plantInstanceId) await plant(db, collectionId, plantInstanceId)
    const prefs = await db.emailPreference.findUnique({ where: { userId } })
    return {
      settings: prefs
        ? Object.fromEntries(Object.keys(s.preferences.shape).map((k) => [k, prefs[k as keyof typeof prefs]]))
        : null,
      following: plantInstanceId
        ? !!(await db.follow.findFirst({ where: followKey(collectionId, userId, plantInstanceId) }))
        : null,
    }
  }
  if (op === 'care.personal.history') {
    const p = lookup.extend(pages).parse(input)
    const r = await db.reminder.findFirst({ where: { ...whereOwner(p.collectionId, userId), id: p.id } })
    if (!r) return fail(404, 'reminder_unavailable')
    if (r.entityId) await plant(db, p.collectionId, r.entityId)
    const rows = await db.reminderDelivery.findMany({
      where: { reminderId: r.id, userId, collectionId: p.collectionId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: p.offset,
      take: p.limit + 1,
      select: { status: true, sentAt: true, createdAt: true },
    })
    return page(
      rows.map((r) => ({
        ...r,
        sentAt: r.sentAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      })),
      p.limit
    )
  }
  const p = s.reminderPage.parse(input)
  const rows = await db.reminder.findMany({
    where: { ...whereOwner(p.collectionId, userId), id: p.id },
    ...paging(p),
  })
  const visible = new Set(
    (
      await db.plantInstance.findMany({
        where: {
          collectionId: p.collectionId,
          plantDefinition: { collectionId: p.collectionId },
          status: 'ACTIVE',
          id: { in: rows.flatMap((r) => (r.entityId ? [r.entityId] : [])) },
        },
        select: { id: true },
      })
    ).map((r) => r.id)
  )
  const result = page(rows, p.limit)
  return {
    ...result,
    items: result.items
      .filter((r) => !r.entityId || visible.has(r.entityId))
      .map((r) => ({
        id: r.id,
        title: r.title,
        category: r.category.replace(/^CANCELLED_/, ''),
        plantInstanceId: r.entityId,
        updatedAt: r.updatedAt.toISOString(),
        dueAt: r.dueAt.toISOString(),
        nextSendAt: r.nextSendAt?.toISOString() ?? null,
        rrule: r.rrule,
        status: r.category.startsWith('CANCELLED_')
          ? 'CANCELLED'
          : r.completedAt
          ? 'COMPLETED'
          : r.pausedAt
          ? 'PAUSED'
          : 'ACTIVE',
      })),
  }
}
export async function personalReview(
  db: DB,
  { user: { id: userId } }: Context,
  op: string,
  input: unknown
): Promise<Proposal> {
  if (op === 'care.notifications.delivery') return reviewDelivery(db, userId, input)
  if (op === 'care.notifications.edit') {
    const { settings } = s.prefChange.parse(input)
    const old = await db.emailPreference.findUnique({ where: { userId } })
    const start = settings.quietHoursStart,
      end = settings.quietHoursEnd
    if (
      !Object.keys(settings).length ||
      (start === undefined) !== (end === undefined) ||
      (start === null) !== (end === null) ||
      (start && start === end)
    )
      return fail(400, 'invalid_preference_patch')
    return {
      state: old?.updatedAt ?? null,
      summary: [
        'Personal settings apply across all your collections. Device registrations and security alerts stay unchanged.',
      ],
      save: () =>
        db.emailPreference.upsert({ where: { userId }, create: { userId, ...settings }, update: settings }),
    }
  }
  if (op === 'care.notifications.follow') {
    const { collectionId, plantInstanceId, following } = s.follow.parse(input)
    const entity = await plant(db, collectionId, plantInstanceId)
    const key = followKey(collectionId, userId, plantInstanceId)
    const old = await db.follow.findFirst({ where: key })
    if (!!old === following) return fail(409, 'follow_unchanged')
    return {
      state: [entity, old],
      summary: [entity.plantId],
      save: () =>
        old
          ? db.follow.delete({ where: { id: old.id } })
          : db.follow.create({ data: { ...key, label: entity.plantId } }),
    }
  }
  const tz = await zone(db, userId)
  if (op === 'care.personal.create') {
    const { collectionId, title, body, category, plantInstanceId, rrule, dueAt } = s.reminder.parse(input)
    const entity = plantInstanceId ? await plant(db, collectionId, plantInstanceId) : null
    if (new Date(dueAt) <= new Date() || (!entity && category !== 'GENERAL'))
      return fail(400, 'future_date_and_link_required')
    return {
      state: [tz, entity],
      summary: [entity?.plantId ?? 'Personal reminder', tz],
      save: () =>
        db.reminder.create({
          data: {
            userId,
            collectionId,
            title,
            body,
            category,
            rrule,
            entityId: entity?.id,
            entityType: entity ? 'PLANT_INSTANCE' : null,
            dueAt,
            nextSendAt: dueAt,
          },
        }),
    }
  }
  const { collectionId, id, action, expectedUpdatedAt } = s.control.parse(input)
  const r = await db.reminder.findFirst({
    where: { ...whereOwner(collectionId, userId), id, completedAt: null, category: { in: categories } },
  })
  if (!r) return fail(404, 'reminder_unavailable')
  version(r, expectedUpdatedAt)
  const entity = r.entityId ? await plant(db, collectionId, r.entityId) : null
  if (action !== 'CANCEL' && !!r.pausedAt !== (action === 'RESUME'))
    return fail(409, 'invalid_reminder_transition')
  const now = new Date(),
    next = nextOccurrence(now, r.rrule, tz)
  if (r.rrule && !next) return fail(409, 'unsupported_recurrence')
  const data =
    action === 'CANCEL'
      ? { category: 'CANCELLED_' + r.category, pausedAt: now, nextSendAt: null }
      : action === 'COMPLETE'
      ? next
        ? { nextSendAt: next, dueAt: next }
        : { completedAt: now, nextSendAt: null }
      : reminderDeliveryState(action, r)
  return {
    state: [tz, r, entity, dateInputValue(now, tz)],
    summary: [
      r.title,
      r.category,
      r.rrule ?? 'One time',
      ...(action === 'COMPLETE' && next ? ['Next occurrence · ' + dateInputValue(next, tz)] : []),
      ...(action === 'RESUME' && r.dueAt <= now ? ['Overdue reminder may be delivered immediately.'] : []),
    ],
    save: () => db.reminder.update({ where: { id }, data }),
  }
}
