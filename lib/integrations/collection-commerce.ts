import { auditIntent } from '../acquisition-audit'
import { normalizeProvenanceName, validateCommerceSelection } from '../provenance'
import { fail } from './contracts'
import { version, type Proposal, day, zone } from './record-review'
import type { Context, DB } from './record-contracts'
import { auditBefore, dependencies, counts, pendingWork } from './collection-graph'
import * as s from './collection-contracts'

async function intent(db: DB, collectionId: string, id: string) {
  const def = await db.plantDefinition.findFirstOrThrow({ where: { collectionId, id, isValidated: false } })
  const where = { collectionId, plantDefinitionId: id },
    options = { where, orderBy: { id: 'asc' as const }, take: 501 }
  const sellers = await db.plantDefinitionPreferredSeller.findMany({
    ...options,
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  })
  const research = await db.acquisitionResearchEntry.findMany(options)
  const observations = await db.plantObservation.findMany(options)
  if (sellers.length + research.length + observations.length > 500) return fail(409, 'review_wishlist')
  for (const item of sellers) await validateCommerceSelection(db, collectionId, item)
  if (def.desiredLocationId)
    await db.location.findFirstOrThrow({ where: { collectionId, id: def.desiredLocationId } })
  return { def, sellers, research, observations }
}
export async function wishlist(db: DB, input: unknown) {
  const { collectionId, id } = s.lookup.parse(input)
  const { def, sellers, research, observations } = await intent(db, collectionId, id)
  const {
    acquisitionStatus,
    acquisitionPriority,
    desiredLocationId,
    desiredSpecimenSize,
    acquisitionInterestNotes,
  } = def
  return {
    id,
    updatedAt: def.updatedAt.toISOString(),
    acquisitionStatus,
    acquisitionPriority,
    desiredLocationId,
    desiredSpecimenSize,
    acquisitionInterestNotes,
    acquisitionResearchSummary: def.acquisitionResearchSummary,
    idealPurchasePrice: def.idealPurchasePrice?.toString() ?? null,
    maximumPurchasePrice: def.maximumPurchasePrice?.toString() ?? null,
    preferredSellers: sellers.map(({ sellerId, sellerStorefrontId }) => ({ sellerId, sellerStorefrontId })),
    research: research.map(({ id, title, body, urlsJson, sourceCitation, occurredAt }) => ({
      id,
      title,
      body,
      sourceCitation,
      urls: urlsJson ?? [],
      occurredAt: occurredAt.toISOString(),
    })),
    observations: observations.map(({ id, vendor, observedPrice, currency, observedAt }) => ({
      id,
      vendor,
      observedPrice: observedPrice?.toString() ?? null,
      currency,
      observedAt: observedAt.toISOString(),
    })),
  }
}
async function wishChange(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const p = op.endsWith('.fulfill')
    ? s.fulfill.parse(input)
    : op.endsWith('.research')
    ? s.research.parse(input)
    : s.wish.parse(input)
  const { collectionId, id } = p,
    state = await intent(db, collectionId, id)
  version(state.def, p.expectedUpdatedAt)
  const where = { collectionId, id },
    key = { collectionId, plantDefinitionId: id }
  const createdByUserId = ctx.user.id,
    summary = [state.def.genus + ' · ' + (state.def.acquisitionStatus ?? 'No current intent')]
  if ('purchase' in p) {
    const record = await db.plantAcquisitionRecord.findFirstOrThrow({
      where: { ...key, id: p.purchase.id, acquiredAt: { lte: new Date() } },
      include: { plantInstances: { include: { plantInstance: true }, orderBy: { id: 'asc' }, take: 501 } },
    })
    version(record, p.purchase.expectedUpdatedAt)
    if (
      !record.plantInstances.length ||
      record.plantInstances.length > 500 ||
      record.plantInstances.some(
        (l) =>
          l.plantInstance.collectionId !== collectionId ||
          l.plantInstance.plantDefinitionId !== id ||
          l.plantInstance.status !== 'ACTIVE'
      ) ||
      !['WISHLIST', 'ACTIVELY_SEEKING', 'RESEARCHING', 'ON_HOLD'].includes(state.def.acquisitionStatus ?? '')
    )
      return fail(409, 'review_fulfillment')
    return {
      state: [state, record],
      summary: [...summary, 'Link existing purchase evidence · ' + record.id],
      save: async (previewId) => {
        await auditBefore(db, collectionId, createdByUserId, id, op, {
          previewId,
          purchase: record.id,
          previous: state.def.acquisitionStatus,
        })
        const updated = await db.plantDefinition.update({
          where: { ...where, updatedAt: state.def.updatedAt },
          data: { acquisitionStatus: 'FULFILLED' },
        })
        await auditIntent(db, ctx.user, collectionId, state.def, updated, op, {}, {}, previewId)
        return { id: updated.id }
      },
    }
  }
  if ('entry' in p) {
    const tz = await zone(db, createdByUserId),
      occurredAt = day(p.date, tz),
      entry = p.entry
    return {
      state: [state, tz],
      summary,
      save: async () => {
        if (entry.kind === 'RESEARCH')
          return db.acquisitionResearchEntry.create({
            data: {
              ...key,
              createdByUserId,
              occurredAt,
              title: entry.title,
              body: entry.body,
              urlsJson: entry.urls,
              sourceCitation: entry.sourceCitation,
            },
            select: { id: true },
          })
        return db.plantObservation.create({
          data: {
            ...key,
            createdByUserId,
            observedAt: occurredAt,
            vendor: entry.vendor,
            observedPrice: entry.observedPrice,
            currency: entry.currency,
            isPublic: false,
          },
          select: { id: true },
        })
      },
    }
  }
  const { preferredSellers, ...fields } = p.fields
  if (
    !Object.keys(p.fields).length ||
    (!p.confirmClear && (Object.values(fields).includes(null) || preferredSellers?.length === 0))
  )
    return fail(400, 'confirm_clear')
  const next = { ...state.def, ...fields }
  if (
    next.idealPurchasePrice != null &&
    next.maximumPurchasePrice != null &&
    Number(next.idealPurchasePrice) > Number(next.maximumPurchasePrice)
  )
    return fail(409, 'review_budget')
  const location = fields.desiredLocationId
    ? await db.location.findFirstOrThrow({
        where: { collectionId, id: fields.desiredLocationId, status: 'ACTIVE' },
      })
    : null
  const chosen = []
  if (preferredSellers) {
    if (new Set(preferredSellers.map((r) => r.sellerId)).size !== preferredSellers.length)
      return fail(409, 'duplicate_seller')
    for (const entry of preferredSellers) {
      const party = await validateCommerceSelection(db, collectionId, entry)
      if (!party.seller?.active || party.storefront?.active === false || party.distributor?.active === false)
        return fail(409, 'inactive_seller')
      chosen.push(party)
    }
  }
  return {
    state: [state, location, chosen],
    summary,
    warnings: ['Wishlist visibility follows collection settings. No purchase is recorded.',
      ...('acquisitionResearchSummary' in fields ? [fields.acquisitionResearchSummary === null
        ? 'Remove the summary only. Dated research entries remain.'
        : 'The summary may appear on a shared wishlist. Check for private information.'] : [])],
    save: async (previewId) => {
      if (preferredSellers) {
        await db.plantDefinitionPreferredSeller.deleteMany({ where: key })
        if (preferredSellers.length)
          await db.plantDefinitionPreferredSeller.createMany({
            data: preferredSellers.map((entry, sortOrder) => ({ ...entry, sortOrder, ...key })),
          })
      }
      const saved = await db.plantDefinition.update({
        where: { ...where, updatedAt: state.def.updatedAt },
        data: { ...fields, updatedAt: new Date() },
      })
      const previous = state.sellers.map(({ sellerId, sellerStorefrontId }) => ({ sellerId, sellerStorefrontId }))
      await auditIntent(db, ctx.user, collectionId, state.def, saved, op,
        { preferredSellers: previous }, { preferredSellers }, previewId)
      return { id: saved.id }
    },
  }
}
async function directoryEdit(db: DB, ctx: Context, input: unknown): Promise<Proposal> {
  const { collectionId, entry, name, target } = s.party.parse(input),
    normalizedName = normalizeProvenanceName(name)
  if (!normalizedName) return fail(400, 'invalid_name')
  const where = { collectionId, id: target?.id },
    summary = [name + ' · ' + entry.kind]
  if (entry.kind === 'DISTRIBUTOR') {
    const old = target ? await db.distributor.findFirstOrThrow({ where }) : null
    if (old && target) version(old, target.expectedUpdatedAt)
    const data = {
      collectionId,
      name,
      normalizedName,
      kind: entry.partyKind,
      distributorType: entry.distributorType,
    }
    return {
      state: old,
      summary,
      save: async () =>
        target
          ? db.distributor.update({ where: { ...where, id: target.id }, data, select: { id: true } })
          : db.distributor.create({ data: { ...data, createdByUserId: ctx.user.id }, select: { id: true } }),
    }
  }
  const parent = entry.distributorId
    ? await db.distributor.findFirstOrThrow({
        where: { collectionId, id: entry.distributorId, active: true },
      })
    : null
  if (entry.kind === 'OUTLET') {
    const data = {
      collectionId,
      name,
      normalizedName,
      distributorId: entry.distributorId,
      outletType: entry.outletType,
    }
    const old = target
      ? await db.distributorOutlet.findFirstOrThrow({
          where: { ...where, distributorId: entry.distributorId },
        })
      : null
    if (old && target) version(old, target.expectedUpdatedAt)
    return {
      state: [old, parent],
      summary,
      save: async () =>
        target
          ? db.distributorOutlet.update({ where: { ...where, id: target.id }, data, select: { id: true } })
          : db.distributorOutlet.create({ data, select: { id: true } }),
    }
  }
  const seller = await db.seller.findFirstOrThrow({
    where: { collectionId, id: entry.sellerId, active: true },
  })
  const data = {
    collectionId,
    handleOrName: name,
    normalizedName,
    sellerId: seller.id,
    distributorId: entry.distributorId,
    storefrontType: entry.storefrontType,
  }
  const old = target
    ? await db.sellerStorefront.findFirstOrThrow({
        where: { ...where, sellerId: seller.id, distributorId: entry.distributorId },
      })
    : null
  if (old && target) version(old, target.expectedUpdatedAt)
  return {
    state: [old, parent, seller],
    summary,
    save: async () =>
      target
        ? db.sellerStorefront.update({ where: { ...where, id: target.id }, data, select: { id: true } })
        : db.sellerStorefront.create({ data, select: { id: true } }),
  }
}
// Only fixed schema edges can be moved. Keep the superseded directory row as history.
const parties = {
  SOURCE: ['Source', 'sourceId'],
  SELLER: ['Seller', 'sellerId'],
  DISTRIBUTOR: ['Distributor', 'distributorId'],
  OUTLET: ['DistributorOutlet', 'distributorOutletId'],
  STOREFRONT: ['SellerStorefront', 'sellerStorefrontId'],
} as const
type Party = {
  id: string
  updatedAt: Date
  active: boolean
  normalizedName: string
  sellerId?: string
  distributorId?: string
  kind?: string
}
type Directory = {
  findFirstOrThrow: (q: object) => Promise<Party>
  update: (q: object) => Promise<{ id: string }>
}
export async function commerce(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  if (op.startsWith('collection.wishlist.')) return wishChange(db, ctx, op, input)
  if (op === 'collection.directory.edit') return directoryEdit(db, ctx, input)
  const p = op === 'collection.directory.merge' ? s.partyMerge.parse(input) : s.partyStatus.parse(input)
  const { collectionId, kind } = p,
    [model, key] = parties[kind]
  const delegate = db[(model[0].toLowerCase() + model.slice(1)) as keyof DB] as unknown as Directory
  const source = 'source' in p ? p.source : p
  const row = await delegate.findFirstOrThrow({ where: { collectionId, id: source.id } })
  version(row, source.expectedUpdatedAt)
  const target = 'destination' in p ? p.destination : null
  const dest = target
    ? await delegate.findFirstOrThrow({ where: { collectionId, id: target.id, active: true } })
    : null
  if (dest && target) {
    version(dest, target.expectedUpdatedAt)
    if (
      row.id === dest.id ||
      !row.active ||
      row.kind !== dest.kind ||
      row.sellerId !== dest.sellerId ||
      row.distributorId !== dest.distributorId
    )
      return fail(409, 'incompatible_directory')
  }
  const ids = dest ? [row.id, dest.id] : [row.id]
  const graph = await dependencies(db, collectionId, model, ids)
  const active = 'active' in p && p.active
  if (active || dest) {
    if (row.sellerId)
      await db.seller.findFirstOrThrow({ where: { collectionId, id: row.sellerId, active: true } })
    if (row.distributorId)
      await db.distributor.findFirstOrThrow({ where: { collectionId, id: row.distributorId, active: true } })
  }
  if (
    !active &&
    !dest &&
    [...(graph.distributorOutlet ?? []), ...(graph.sellerStorefront ?? [])].some((l) => l.active)
  )
    return fail(409, 'active_channels')
  if (
    await db.provenanceReconciliationItem.count({
      where: {
        collectionId,
        status: 'PENDING',
        OR: [
          'suggestedSourceId',
          'suggestedSellerId',
          'suggestedSellerStorefrontId',
          'suggestedDistributorId',
          'suggestedDistributorOutletId',
        ].map((k) => ({ [k]: { in: ids } })),
      },
    })
  )
    return fail(409, 'review_reconciliation')
  await pendingWork(db, collectionId, ids, op)
  for (const [type, rows] of Object.entries(graph)) {
    if (
      ![
        'plantObservation',
        'acquisitionBatch',
        'plantAcquisitionRecord',
        'distributorOutlet',
        'sellerStorefront',
        'plantDefinitionPreferredSeller',
        'plantDefinitionPreferredDistributor',
        'acquisitionSource',
      ].includes(type)
    )
      return fail(409, 'review_directory')
    const unique =
      type === 'acquisitionSource'
        ? 'acquisitionRecordId'
        : type.startsWith('plantDefinitionPreferred')
        ? 'plantDefinitionId'
        : ['sellerStorefront', 'distributorOutlet'].includes(type)
        ? 'normalizedName'
        : null
    if (dest && unique && new Set(rows.map((r) => r[unique])).size !== rows.length)
      return fail(409, 'overlapping_links')
  }
  return {
    state: [row, dest, graph],
    summary: [
      row.normalizedName + ' → ' + (dest?.normalizedName ?? (active ? 'Active' : 'Archived')),
      counts(graph),
    ],
    save: async (previewId) => {
      await auditBefore(db, collectionId, ctx.user.id, row.id, op, {
        previewId,
        destination: dest?.id,
        active: row.active,
        links: Object.entries(graph).map(([k, v]) => [k, v.map((r) => r.id)]),
      })
      if (dest)
        for (const [type, rows] of Object.entries(graph)) {
          const selected = rows.filter((r) => r[key] === row.id).map((r) => r.id)
          if (!selected.length) continue
          const writer = db[type as keyof DB] as unknown as {
            updateMany: (args: object) => Promise<{ count: number }>
          }
          const changed = await writer.updateMany({
            where: { collectionId, id: { in: selected }, [key]: row.id },
            data: { [key]: dest.id },
          })
          if (changed.count !== selected.length) return fail(409, 'directory_changed')
        }
      return delegate.update({
        where: { collectionId, id: row.id, updatedAt: row.updatedAt },
        data: { active, archivedAt: active ? null : new Date() },
        select: { id: true },
      })
    },
  }
}
