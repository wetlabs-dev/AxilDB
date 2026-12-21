import { randomUUID } from 'node:crypto'
import type { PlantDefinition, Prisma } from '@prisma/client'
import { canBrowseWishlist } from '../wishlist'
import { collectionRoleAtLeast, isServerAdminRole } from '../roles'
import {
  active,
  allowedCollection,
  botanicalKey,
  consistentEvidence,
  publicTerm,
  day,
  hash,
  identity,
  listingUrl,
  observation,
  priceClass,
  proof,
  qualify,
  safeUrl,
  settings,
  titleMatches,
  validObservation,
  type DB,
  type Offer,
  type Opportunity,
  type Settings,
} from './domain'
import type { Plan, Result } from './provider'

export function verifiedSession(ctx: {
  user: { role: string; twoFactorVerifiedAt?: Date | null } | null
  membership?: { role: string; status: string } | null
}) {
  return (
    !!ctx.user &&
    ctx.membership?.status === 'ACTIVE' &&
    (!!ctx.user.twoFactorVerifiedAt ||
      (!collectionRoleAtLeast(ctx.membership.role, 'GARDENER') && !isServerAdminRole(ctx.user.role)))
  )
}
export function historicalStock(value: Prisma.JsonValue | undefined) {
  const x = proof.safeParse(value).data
  if (!x) return null
  return x.direct ? x.stock.toLowerCase().replaceAll('_', ' ') : 'unverified lead'
}
export async function access(db: DB, collectionId: string, userId: string, manage = false) {
  const member = await db.collectionMembership.findUnique({
    where: { collectionId_userId: { collectionId, userId } },
    select: {
      status: true,
      role: true,
      user: { select: { role: true, disabledAt: true, twoFactor: { select: { enabledAt: true } } } },
      collection: { select: { status: true, visibility: true, acquisitionVisibility: true } },
    },
  })
  if (
    !member ||
    member.status !== 'ACTIVE' ||
    member.user.disabledAt ||
    member.collection.status !== 'ACTIVE'
  )
    return false
  if (
    (collectionRoleAtLeast(member.role, 'GARDENER') || isServerAdminRole(member.user.role)) &&
    !member.user.twoFactor?.enabledAt
  )
    return false
  if (manage) return collectionRoleAtLeast(member.role, 'MANAGER')
  return canBrowseWishlist({
    membershipStatus: member.status,
    membershipRole: member.role,
    acquisitionVisibility: member.collection.acquisitionVisibility,
    collectionVisibility: member.collection.visibility,
  })
}
export async function manualLead(
  db: DB,
  collectionId: string,
  plantDefinitionId: string,
  url: string,
  variant = '',
  include = true
) {
  const canonical = listingUrl(url),
    key = identity(url, variant)
  if (variant && !publicTerm(variant)) throw Error('Enter a public product option only.')
  await db.plantDefinition.findFirstOrThrow({
    where: { collectionId, id: plantDefinitionId },
    select: { id: true },
  })
  const listing = await db.watchListing.upsert({
    where: { plantDefinitionId_identity: { plantDefinitionId, identity: key } },
    create: {
      collectionId,
      plantDefinitionId,
      url: canonical,
      variant: variant.trim(),
      identity: key,
      excluded: !include,
    },
    update: {},
  })
  if (listing.collectionId !== collectionId) throw Error('Collection changed.')
  return { listingUrl: canonical, listingId: listing.id }
}
export const currentSelect = {
  evidence: true,
  collectionId: true,
  listingId: true,
  plantDefinitionId: true,
} as const
export async function opportunities(
  db: DB,
  userId: string,
  collectionId: string,
  options: {
    now?: Date
    plantId?: string
    includeReviewed?: boolean
    eventIds?: string[]
    delivery?: boolean
  } = {}
) {
  const now = options.now ?? new Date(),
    s = await settings(db)
  const rows: Opportunity[] = []
  if (!s.enabled || !(await access(db, collectionId, userId))) return rows
  let after = ''
  for (;;) {
    const page = await db.watchListing.findMany({
      where: {
        collectionId,
        id: { gt: after },
        plantDefinitionId: options.plantId,
        excluded: false,
        eventId: { not: null, in: options.eventIds },
        issue: null,
        verifiedAt: { gte: new Date(+now - 92 * day) },
        plant: { collectionId, collection: allowedCollection, acquisitionStatus: { in: [...active] } },
      },
      include: { plant: true, current: { select: currentSelect } },
      orderBy: { id: 'asc' },
      take: 200,
    })
    if (!page.length) break
    const receipts = await db.watchReceipt.findMany({
      where: { userId, eventId: { in: page.map((l) => l.eventId!) } },
      select: { eventId: true, reviewedAt: true, delivery: true },
    })
    const byEvent = new Map(receipts.map((r) => [r.eventId, r]))
    for (const l of page) {
      const receipt = byEvent.get(l.eventId!)
      if (options.delivery && receipt?.delivery && receipt.delivery !== 'FAILED') continue
      const item = qualify(l, s, now, !options.includeReviewed && !!receipt?.reviewedAt)
      if (item) rows.push(item)
    }
    if (page.length < 200) break
    after = page[page.length - 1].id
  }
  return rows.sort((a, b) => +b.eventAt - +a.eventAt || a.eventId.localeCompare(b.eventId))
}
// Bind a cross-page review to exactly the personal event set displayed by the
// server. If another job or device changes it, refresh before accepting a new set.
export function reviewSnapshot(userId: string, collectionId: string, rows: Pick<Opportunity, 'eventId'>[]) {
  return hash([userId, collectionId, rows.map((r) => r.eventId).sort()])
}

export async function reviewAll(
  db: DB,
  userId: string,
  collectionId: string,
  snapshot: string,
  now = new Date()
) {
  if (!/^[a-f0-9]{64}$/.test(snapshot)) return null
  const rows = await opportunities(db, userId, collectionId, { now })
  if (reviewSnapshot(userId, collectionId, rows) !== snapshot) return null
  rows.sort((a, b) => a.eventId.localeCompare(b.eventId))
  for (let start = 0; start < rows.length; start += 200) {
    const chunk = rows.slice(start, start + 200)
    await db.watchReceipt.createMany({
      data: chunk.map(({ eventId, listingId }) => ({
        userId,
        eventId,
        listingId,
        reviewedAt: now,
        delivery: 'SUPPRESSED',
      })),
      skipDuplicates: true,
    })
    // Preserve existing delivery history and any concurrent personal dismissal.
    await db.watchReceipt.updateMany({
      where: { userId, eventId: { in: chunk.map((r) => r.eventId) }, reviewedAt: null },
      data: { reviewedAt: now },
    })
  }
  return rows.length
}

export async function review(
  db: DB,
  userId: string,
  collectionId: string,
  eventIds: string[],
  dismissed: boolean,
  plantId?: string,
  now = new Date()
) {
  const keys = [...new Set(eventIds)]
  if (!keys.length || keys.length > 500) throw Error('Review up to 500 sightings at a time.')
  const rows = await opportunities(db, userId, collectionId, { eventIds: keys, plantId, now })
  for (const row of rows.sort((a, b) => a.eventId.localeCompare(b.eventId))) {
    const data = { reviewedAt: new Date(), dismissed }
    await db.watchReceipt.upsert({
      where: { userId_eventId: { userId, eventId: row.eventId } },
      create: { userId, eventId: row.eventId, listingId: row.listingId, ...data, delivery: 'SUPPRESSED' },
      update: data,
    })
  }
  return rows.length
}
async function parties(db: DB, collectionId: string, names: string[]) {
  const candidates = names.length
    ? await db.seller.findMany({
        where: { collectionId, active: true, name: { in: names, mode: 'insensitive' } },
        select: {
          id: true,
          name: true,
          websiteUrl: true,
          storefronts: {
            where: { active: true, collectionId },
            select: { id: true, profileUrl: true, distributorId: true },
            take: 21,
          },
        },
        take: 101,
      })
    : []
  return (x: Offer) => {
    // Require a unique match on both public host and name. Never create a seller from generated text.
    const hostname = (s: string) => new URL(s).hostname.replace(/^www\./, '')
    const rows = candidates.filter((c) => c.name.toLowerCase() === x.retailer.toLowerCase())
    if (candidates.length > 100) return {}
    if (rows.length !== 1) return {}
    const seller = rows[0],
      same = (url: string | null) => url && safeUrl(url) && hostname(url) === hostname(x.url)
    const stores = seller.storefronts.filter((r) => r.profileUrl && safeUrl(r.profileUrl) === safeUrl(x.url))
    if (stores.length === 1 && seller.storefronts.length <= 20)
      return { sellerId: seller.id, sellerStorefrontId: stores[0].id, distributorId: stores[0].distributorId }
    return same(seller.websiteUrl) ? { sellerId: seller.id } : {}
  }
}
function signature(x: Offer) {
  const { excerpt: _excerpt, uncertainty: _uncertainty, url, ...facts } = observation.strip().parse(x)
  return hash({ ...facts, url: listingUrl(url) })
}
export async function recordResults(
  db: DB,
  plant: PlantDefinition,
  s: Settings,
  jobId: string,
  plan: Plan,
  result: Result,
  now: Date,
  observedAt = now
) {
  const collectionId = plant.collectionId!,
    plantDefinitionId = plant.id
  const out = result.data
  if (!out || out.target !== plan.target) throw Error('Target mismatch')
  const unresolved = new Set(plan.leads),
    seen = new Set<string>()
  const accepted = await db.plantAlias.findMany({
    where: {
      plantDefinitionId,
      collectionId,
      aliasType: 'SYNONYM',
      confidence: { in: ['CONFIRMED', 'VERIFIED', 'HIGH'] },
    },
    select: { name: true },
    take: 20,
  })
  let partial = !out.complete || result.state !== 'completed' || (plan.broad && !out.broadPerformed),
    observations = 0,
    verified = 0
  const names = new Set<string>()
  const conflicts = new Set<string>()
  const facts = new Map<string, string>()
  for (const raw of out.listings) {
    const parsed = observation.safeParse(raw)
    if (!parsed.success || !safeUrl(parsed.data.url)) continue
    const key = identity(parsed.data.url, parsed.data.variant),
      value = signature(parsed.data)
    if (facts.has(key) && facts.get(key) !== value) conflicts.add(key)
    facts.set(key, value)
    names.add(parsed.data.retailer)
  }
  const party = await parties(db, collectionId, [...names])
  for (const raw of out.listings) {
    const parsed = observation.safeParse(raw)
    if (!parsed.success) {
      partial = true
      continue
    }
    const x = parsed.data
    if (['INCORRECT', 'RELATED'].includes(x.match)) {
      if (safeUrl(x.url) && result.opened.includes(listingUrl(x.url))) {
        const bad = await db.watchListing.findUnique({
          where: { plantDefinitionId_identity: { plantDefinitionId, identity: identity(x.url, x.variant) } },
        })
        if (bad && bad.collectionId === collectionId && unresolved.delete(bad.id))
          await db.watchListing.update({
            where: { id: bad.id },
            data: { checkedAt: now, issue: 'BOTANICAL_MISMATCH' },
          })
      }
      continue
    }
    if (!validObservation(x)) {
      partial = true
      continue
    }
    const url = listingUrl(x.url),
      key = identity(url, x.variant)
    if (!result.opened.includes(url) && !result.sources.includes(url)) {
      partial = true
      continue
    }
    if (conflicts.has(key)) {
      partial = true
      continue
    }
    x.url = url
    if (seen.has(key)) continue
    seen.add(key)
    const listing = await db.watchListing.upsert({
      where: { plantDefinitionId_identity: { plantDefinitionId, identity: key } },
      create: { collectionId, plantDefinitionId, url, identity: key, variant: x.variant.trim() },
      update: {},
      include: { current: { select: currentSelect } },
    })
    if (listing.collectionId !== collectionId || listing.excluded) continue
    if (listing.issue === 'REPORTED_SOLD_OUT' && listing.updatedAt > observedAt) {
      partial = true
      unresolved.delete(listing.id)
      continue
    }
    const direct =
      x.evidence === 'PRODUCT' &&
      consistentEvidence(x) &&
      result.opened.includes(url) &&
      !['BLOCKED', 'UNKNOWN'].includes(x.stock)
    if (!direct) {
      partial = true
      unresolved.delete(listing.id)
    }
    if (
      ['EXACT', 'SYNONYM'].includes(x.match) &&
      !titleMatches(
        plant,
        x,
        accepted.map((a) => a.name)
      )
    )
      x.match = 'AMBIGUOUS'
    const evidence = {
      ...x,
      botanicalKey: botanicalKey(plant),
      region: plan.region,
      direct,
      observedAt: observedAt.toISOString(),
    }
    const old = proof.safeParse(listing.current?.evidence).data
    if (listing.verifiedAt && listing.verifiedAt > observedAt) {
      unresolved.delete(listing.id)
      continue
    }
    let currentId = listing.currentId
    if (
      !old ||
      signature(old) !== signature(x) ||
      old.direct !== direct ||
      old.botanicalKey !== evidence.botanicalKey ||
      old.region !== plan.region
    ) {
      const created = await db.plantObservation.create({
        data: {
          collectionId,
          plantDefinitionId,
          listingUrl: x.url,
          listingId: listing.id,
          watchJobId: jobId,
          observedAt,
          vendor: x.retailer,
          observedPrice: x.price,
          currency: x.currency ?? 'UNKNOWN',
          specimenSize: x.size,
          condition: x.condition,
          availability: direct && x.stock === 'OUT_OF_STOCK' ? 'SOLD_OUT' : 'UNKNOWN',
          evidence,
          ...party(x),
        },
        select: { id: true },
      })
      observations++
      currentId = created.id
    }
    const change: Prisma.WatchListingUncheckedUpdateInput = {
      currentId,
      checkedAt: now,
      issue: direct ? null : x.stock === 'BLOCKED' ? 'BLOCKED' : 'UNVERIFIED',
    }
    if (direct) {
      unresolved.delete(listing.id)
      verified++
      change.verifiedAt = observedAt
      const grade = priceClass(plant, x)
      if (
        ['OUT_OF_STOCK', 'REMOVED', 'UNAVAILABLE', 'BACKORDER', 'PREORDER', 'COMING_SOON'].includes(x.stock)
      ) {
        change.dormantReason = 'RESTOCK'
      } else if (grade === 'OVER' && listing.dormantReason !== 'RESTOCK') change.dormantReason = 'PRICE'
      if (
        x.stock === 'IN_STOCK' &&
        x.purchasable &&
        (!listing.eventId ||
          listing.dormantReason === 'RESTOCK' ||
          (listing.dormantReason === 'PRICE' &&
            old &&
            priceClass(plant, old) === 'OVER' &&
            ['TARGET', 'WITHIN'].includes(grade)))
      ) {
        Object.assign(change, {
          eventId: randomUUID(),
          eventAt: now,
          eventType: listing.dormantReason ?? 'NEW',
          dormantReason: grade === 'OVER' ? 'PRICE' : null,
        })
      }
    }
    await db.watchListing.update({ where: { id: listing.id, updatedAt: listing.updatedAt }, data: change })
  }
  if (unresolved.size) {
    partial = true
    // Missing evidence is not a sale or stock change. Rotate the unresolved lead and keep the old verification clock.
    await db.watchListing.updateMany({
      where: {
        id: { in: [...unresolved] },
        plantDefinitionId,
        collectionId,
        excluded: false,
        OR: [{ checkedAt: null }, { checkedAt: { lt: now } }],
      },
      data: { checkedAt: now, issue: 'UNVERIFIED' },
    })
  }
  return { partial, verified, observations }
}
