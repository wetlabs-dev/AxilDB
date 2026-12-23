import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { PrismaClient } from '@prisma/client'
import { appUrl, sendEmail, type OutboundEmail } from '../email'
import { isInQuietHours } from '../push'
import { migrationOutboundHeld } from '../migration-hold'
import { botanicalSegments } from '../botanical-typography'
import { plantDisplayName } from '../utils'
import { formatTypography } from '../typography'
import {
  addCalendarDays,
  dateInputValue,
  formatDateTime,
  parseDateTimeLocal,
  timeZoneForPreference,
} from '../time'
import { opportunities } from './listings'
import type { DB, Opportunity, Offer } from './domain'

export const digestSchema = z.strictObject({
  frequency: z.enum(['OFF', 'DAILY', 'WEEKLY', 'CYCLE']).default('OFF'),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .default('08:00'),
  threshold: z.enum(['TARGET', 'BUDGET', 'ALL']).default('BUDGET'),
  discoveries: z.boolean().default(true),
  restocks: z.boolean().default(true),
  priceDrops: z.boolean().default(true),
})
export type Digest = z.infer<typeof digestSchema>
export function nextDelivery(pref: Digest, zone: string, now: Date) {
  if (pref.frequency === 'OFF') return null
  if (pref.frequency === 'CYCLE') return new Date(+now + 3600000)
  for (let i = 0; i <= 8; i++) {
    const d = addCalendarDays(now, i, zone)
    if (pref.frequency === 'WEEKLY' && new Date(dateInputValue(d, zone) + 'T12:00:00Z').getUTCDay() !== 1)
      continue
    const t = parseDateTimeLocal(dateInputValue(d, zone) + 'T' + pref.time, zone)
    if (t && t > now) return t
  }
  throw Error('Unable to schedule digest.')
}
export async function saveDigest(db: DB, userId: string, input: unknown, now = new Date()) {
  const watchDigest = digestSchema.parse(input)
  const row = await db.emailPreference.findUnique({ where: { userId } })
  const watchNextDigestAt = nextDelivery(watchDigest, timeZoneForPreference(row), now)
  const data = { watchDigest, watchNextDigestAt }
  return db.emailPreference.upsert({
    where: { userId },
    create: { userId, ...data },
    update: data,
    select: { userId: true },
  })
}
export const amountLabel = (value: string | null, currency: string | null) =>
  value === null ? 'Price unverified' : (currency ?? 'Unknown currency') + ' ' + value
export const shippingLabel = (x: Offer) =>
  x.shipping === 'FREE'
    ? 'Free shipping'
    : x.shipping === 'CONFIRMED' || x.shipping === 'ESTIMATED'
    ? (x.shipping === 'ESTIMATED' ? 'Estimated shipping ' : 'Shipping ') +
      amountLabel(x.shippingCost, x.shippingCurrency)
    : x.shipping === 'CHECKOUT'
    ? 'Shipping at checkout'
    : x.shipping === 'UNAVAILABLE'
    ? 'Shipping unavailable'
    : 'Shipping unknown'
export const gradeLabel = (x: Opportunity['grade']) =>
  x === 'TARGET' ? 'At or below target' : x === 'WITHIN' ? 'Within budget' : 'Available'
export const human = (s: string) => s.replaceAll('_', ' ').toLowerCase()
const escape = (t: string) =>
  t
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
type Row = Opportunity & { collection: string; slug: string }
export function renderDigest(rows: Row[], zone: string) {
  const subject =
    'AxilDB Wishlist Watch — ' + rows.length + ' new plant sighting' + (rows.length === 1 ? '' : 's')
  const intro =
    'Verified in stock when checked. Confirm the current price, variant and shipping before you buy.'
  const ordered = rows
    .slice()
    .sort(
      (a, b) =>
        a.collection.localeCompare(b.collection) ||
        plantDisplayName(a.plant).localeCompare(plantDisplayName(b.plant)) ||
        a.grade.localeCompare(b.grade)
    )
  const text = [subject, intro],
    cards: string[] = []
  let previous = ''
  for (const r of ordered) {
    const title = plantDisplayName(r.plant) + ' · ' + r.collection
    const htmlTitle =
      botanicalSegments(r.plant)
        .map((p) => (p.italic ? '<i>' + escape(p.text) + '</i>' : escape(p.text)))
        .join('') +
      ' · ' +
      escape(r.collection)
    const heading = previous !== r.plantId
    previous = r.plantId
    const o = r.offer,
      price = amountLabel(o.price, o.currency),
      grade = gradeLabel(r.grade)
    const details = [
      shippingLabel(o),
      formatTypography(o.size || 'Size unknown', { mode: 'measurement' }),
      human(o.condition),
      o.variant,
    ]
      .filter(Boolean)
      .join(' · ')
    const verified = 'In stock · ' + formatDateTime(r.verifiedAt, zone)
    const link = appUrl('/c/' + encodeURIComponent(r.slug) + '/wishlist#new-sightings')
    text.push(
      '',
      title,
      o.retailer + ' · ' + price + ' · ' + grade,
      details,
      verified,
      'View listing ' + r.url,
      'Review in AxilDB ' + link
    )
    cards.push(
      (heading ? '<h2 style="font: bold 21px Georgia,serif;margin:24px 0 6px">' + htmlTitle + '</h2>' : '') +
        '<div style="border-top:1px solid #cadace;padding:16px 0"><strong>' +
        escape(o.retailer) +
        '</strong><p style="color:#245836;font-size:18px">' +
        escape(price) +
        ' · ' +
        grade +
        '</p><p>' +
        escape(details) +
        '</p><p>' +
        escape(verified) +
        '</p><a style="color:#245836;font-weight:bold" href="' +
        escape(r.url) +
        '">View listing</a> &nbsp; <a style="color:#245836" href="' +
        escape(link) +
        '">Review in AxilDB</a></div>'
    )
  }
  const settings = appUrl('/account#wishlist-digest')
  text.push('', 'Digest settings ' + settings)
  return {
    subject,
    text: text.join('\n'),
    html:
      '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;background:#f6f5ee;color:#223c2e;font:16px/1.5 Arial,sans-serif"><div style="max-width:580px;margin:auto;padding:24px;overflow-wrap:anywhere"><h1 style="font: bold 26px Georgia,serif">' +
      escape(subject) +
      '</h1><p>' +
      intro +
      '</p>' +
      cards.join('') +
      '<p><a style="color:#245836" href="' +
      escape(settings) +
      '">Digest settings</a></p></div></body></html>',
  }
}
function accepts(p: Digest, r: Opportunity) {
  return (
    (r.eventType === 'PRICE' ? p.priceDrops : r.eventType === 'RESTOCK' ? p.restocks : p.discoveries) &&
    (p.threshold === 'ALL' || r.grade === 'TARGET' || (p.threshold === 'BUDGET' && r.grade === 'WITHIN'))
  )
}
async function prepare(db: DB, userId: string, now: Date) {
  const row = await db.emailPreference.findUniqueOrThrow({
    where: { userId },
    include: { user: { select: { disabledAt: true, email: true, emailVerifiedAt: true } } },
  })
  if (!row.watchNextDigestAt || row.watchNextDigestAt > now) return
  const pref = digestSchema.parse(row.watchDigest ?? {}),
    zone = timeZoneForPreference(row)
  const next = nextDelivery(pref, zone, now)
  if (!next || row.user.disabledAt || !row.user.emailVerifiedAt || isInQuietHours(row, now)) {
    await db.emailPreference.update({
      where: { userId },
      data: {
        watchNextDigestAt: next && isInQuietHours(row, now) ? new Date(+now + 1800000) : next,
        watchDigestState: 'SUPPRESSED',
      },
    })
    return
  }
  const memberships = await db.collectionMembership.findMany({
    where: { userId, status: 'ACTIVE', collection: { status: 'ACTIVE' } },
    select: { collection: { select: { id: true, name: true, slug: true } } },
    orderBy: { id: 'asc' },
  })
  const rows: Row[] = []
  for (const { collection: c } of memberships) {
    const current = await opportunities(db, userId, c.id, { now, delivery: true })
    for (const r of current)
      if ((!row.watchDigestAfter || r.eventAt > row.watchDigestAfter) && accepts(pref, r)) {
        rows.push({ ...r, collection: c.name, slug: c.slug })
        if (rows.length >= 40) break
      }
    if (rows.length >= 40) break
  }
  const digestId = randomUUID()
  for (const r of rows) {
    const delivery = { digestId, delivery: 'PENDING' }
    await db.watchReceipt.upsert({
      where: { userId_eventId: { userId, eventId: r.eventId } },
      create: { userId, eventId: r.eventId, listingId: r.listingId, ...delivery },
      update: delivery,
    })
  }
  await db.emailPreference.update({
    where: { userId },
    data: { watchNextDigestAt: next, watchDigestState: rows.length ? 'PENDING' : 'EMPTY' },
  })
  return rows.length ? { rows, digestId, to: row.user.email, zone, pref } : undefined
}
type Transport = (message: OutboundEmail) => Promise<unknown>
export async function sendWatchDigests(db: PrismaClient, now = new Date(), transport: Transport = sendEmail) {
  if (
    (await migrationOutboundHeld()) ||
    (transport === sendEmail && process.env.EMAIL_DELIVERY_MODE !== 'smtp')
  )
    return 0
  // An interrupted send may already have reached SMTP. Do not automatically replay it.
  for (const state of ['SENDING', 'PENDING']) {
    const stale = await db.watchReceipt.findMany({
      where: { delivery: state, updatedAt: { lt: new Date(+now - 3600000) } },
      distinct: ['userId'],
      select: { userId: true },
    })
    if (stale.length)
      await db.emailPreference.updateMany({
        where: { userId: { in: stale.map((r) => r.userId) }, watchDigestState: 'PENDING' },
        data: { watchDigestState: state === 'SENDING' ? 'UNCERTAIN' : 'FAILED' },
      })
  }
  await db.watchReceipt.updateMany({
    where: { delivery: 'SENDING', updatedAt: { lt: new Date(+now - 3600000) } },
    data: { delivery: 'UNCERTAIN' },
  })
  await db.watchReceipt.updateMany({
    where: { delivery: 'PENDING', updatedAt: { lt: new Date(+now - 3600000) } },
    data: { delivery: 'FAILED' },
  })
  const due = await db.emailPreference.findMany({
    where: { watchNextDigestAt: { lte: now } },
    orderBy: { watchNextDigestAt: 'asc' },
    take: 20,
    select: { userId: true },
  })
  let sent = 0
  for (const { userId } of due) {
    const batch = await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(186105,hashtext(${userId}))`
        return prepare(tx, userId, now)
      },
      { timeout: 20000 }
    )
    if (!batch) continue
    const { digestId, rows, zone, to, pref } = batch
    if (transport === sendEmail) now = new Date()
    const valid = await db.$transaction(
      async (tx) => {
        const cur = await tx.emailPreference.findUniqueOrThrow({
          where: { userId },
          include: { user: { select: { email: true, disabledAt: true, emailVerifiedAt: true } } },
        })
        const fresh: Row[] = []
        if (
          !cur.user.disabledAt &&
          cur.user.emailVerifiedAt &&
          cur.user.email === to &&
          !isInQuietHours(cur, now) &&
          JSON.stringify(digestSchema.parse(cur.watchDigest)) === JSON.stringify(pref)
        ) {
          for (const collectionId of new Set(rows.map((r) => r.collectionId))) {
            const selected = rows.filter((r) => r.collectionId === collectionId)
            for (const r of await opportunities(tx, userId, collectionId, {
              eventIds: selected.map((r) => r.eventId),
              now,
            })) {
              if (!accepts(pref, r)) continue
              const { collection, slug } = selected.find((x) => x.eventId === r.eventId)!
              const claimed = await tx.watchReceipt.updateMany({
                where: { userId, eventId: r.eventId, digestId, delivery: 'PENDING', reviewedAt: null },
                data: { delivery: 'SENDING' },
              })
              if (claimed.count) fresh.push({ ...r, collection, slug })
            }
          }
        }
        await tx.watchReceipt.updateMany({
          where: { digestId, delivery: 'PENDING' },
          data: { delivery: 'SUPPRESSED' },
        })
        return fresh
      },
      { timeout: 20000 }
    )
    let delivery = 'SUPPRESSED'
    if (valid.length) {
      try {
        if (await migrationOutboundHeld()) delivery = 'FAILED'
        else {
          await transport({ to, ...renderDigest(valid, zone) })
          delivery = 'SENT'
          sent++
        }
      } catch (e) {
        const code = (e as { code?: string })?.code
        delivery = code && ['EAUTH', 'EENVELOPE', 'EDNS'].includes(code) ? 'FAILED' : 'UNCERTAIN'
      }
    }
    await db.$transaction([
      db.watchReceipt.updateMany({
        where: { digestId, delivery: 'SENDING' },
        data: { delivery, sentAt: delivery === 'SENT' ? now : null },
      }),
      db.emailPreference.update({
        where: { userId },
        data: {
          watchDigestState: delivery,
          watchLastDigestAt: delivery === 'SENT' ? now : undefined,
          watchNextDigestAt: delivery === 'FAILED' ? new Date(+now + 3600000) : undefined,
        },
      }),
    ])
  }
  return sent
}
