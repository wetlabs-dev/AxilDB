import { plantName } from '../utils'
import { documents } from '../acquisition-evidence'
import { emitDomainEvent } from '../events/emit'
import { Prisma } from '@prisma/client'
import { auditIntent } from '../acquisition-audit'
import { dateInputValue, startOfDayInTimeZone, endOfDayInTimeZone } from '../time'
import { fail } from './contracts'
import type { Context, DB } from './record-contracts'
import * as s from './record-contracts'
import { day, zone, version, page, paging, type Proposal } from './record-review'
import { links, parties, purchaseView, register } from './purchase-records'

type Order = ReturnType<typeof s.order.parse>
type Charges = Pick<Order, 'subtotal' | 'shippingCost' | 'tax' | 'totalCost'>
type Vendor = Pick<Order, 'sellerId' | 'sellerStorefrontId' | 'distributorId' | 'distributorOutletId'>
type DocumentRef = Order['documents'][number]
const sameVendor = (a: Vendor, b: Vendor) =>
  a.sellerId === b.sellerId &&
  a.sellerStorefrontId === b.sellerStorefrontId &&
  a.distributorId === b.distributorId &&
  a.distributorOutletId === b.distributorOutletId
function checkAmounts(amounts: Charges, lines: { unitPrice: string | null; quantity: number }[]) {
  const { subtotal, shippingCost, tax, totalCost } = amounts
  const known = lines.reduce(
    (n, l) => n.plus(new Prisma.Decimal(l.unitPrice ?? 0).times(l.quantity)),
    new Prisma.Decimal(0)
  )
  const complete = lines.every((l) => l.unitPrice !== null)
  if (subtotal !== null && (known.gt(subtotal) || (complete && !known.eq(subtotal))))
    return fail(400, 'subtotal_mismatch')
  const minimum = new Prisma.Decimal(subtotal ?? known).plus(shippingCost ?? 0).plus(tax ?? 0)
  if (
    totalCost !== null &&
    (minimum.gt(totalCost) ||
      ((complete || subtotal !== null) && shippingCost !== null && tax !== null && !minimum.eq(totalCost)))
  )
    return fail(400, 'order_total_mismatch')
}
function amountText(currency: string, c: Charges) {
  return [
    'Subtotal ' + (c.subtotal ?? 'unknown'),
    'shipping ' + (c.shippingCost ?? 'unknown'),
    'tax ' + (c.tax ?? 'unknown'),
    'total ' + (c.totalCost ?? 'unknown'),
    currency,
  ].join(' · ')
}
async function audit(
  db: DB,
  ctx: Context,
  collectionId: string,
  id: string,
  previewId: string,
  reason: string,
  before: unknown,
  after: unknown,
  entityType = 'ACQUISITION_BATCH'
) {
  await db.auditLog.create({
    data: {
      collectionId,
      userId: ctx.user.id,
      userRole: ctx.user.role,
      entityType,
      entityId: id,
      action: before ? 'UPDATE' : 'CREATE',
      summary: before ? 'Reviewed acquisition correction' : 'Reviewed acquisition order',
      metadata: JSON.stringify({ previewId, reason, before, after }),
    },
  })
}
function checkDocuments(items: DocumentRef[]) {
  if (items.length > 10 || new Set(items.map((d) => d.reference.toLowerCase())).size !== items.length)
    return fail(400, 'review_document_references')
}
async function attach(
  db: DB,
  ctx: Context,
  collectionId: string,
  entityId: string,
  previewId: string,
  items: DocumentRef[]
) {
  for (const document of items)
    await db.auditLog.create({
      data: {
        collectionId,
        userId: ctx.user.id,
        entityId,
        entityType: 'ACQUISITION_DOCUMENT',
        action: 'CREATE',
        summary: 'Associated purchase evidence',
        metadata: JSON.stringify({ document, previewId }),
      },
    })
}
const graph = {
  acquisitionRecords: { orderBy: { id: 'asc' }, take: 51, include: links },
  items: { orderBy: { id: 'asc' }, take: 51 },
  receiptPhoto: { select: { collectionId: true } },
  seller: { select: { collectionId: true } },
  sellerStorefront: { select: { collectionId: true } },
  distributor: { select: { collectionId: true } },
  distributorOutlet: { select: { collectionId: true } },
} satisfies Prisma.AcquisitionBatchInclude
type Batch = Prisma.AcquisitionBatchGetPayload<{ include: typeof graph }>
async function view(db: DB, b: Batch, tz: string) {
  const {
    id,
    collectionId,
    orderNumber,
    currency,
    sellerId,
    sellerStorefrontId,
    distributorId,
    distributorOutletId,
    status,
  } = b
  if (
    b.acquisitionRecords.length > 50 ||
    b.items.length > 50 ||
    [b.receiptPhoto, b.seller, b.sellerStorefront, b.distributor, b.distributorOutlet].some(
      (x) => x && x.collectionId !== collectionId
    )
  )
    return fail(409, 'review_batch')
  const lines = b.acquisitionRecords.map((r) => {
    if (r.collectionId !== collectionId) return fail(409, 'review_batch')
    purchaseView(r, tz)
    return {
      id: r.id,
      definitionId: r.plantDefinitionId,
      quantity: r.quantity,
      unitPrice: r.price?.toFixed() ?? null,
      observationId: r.observationId,
      fulfillmentChoice: r.fulfillmentChoice,
      accessions: r.plantInstances.map((x) => ({ id: x.plantInstanceId, plantId: x.plantInstance.plantId })),
    }
  })
  for (const r of b.acquisitionRecords)
    if (
      r.observationId &&
      !(await db.plantObservation.findFirst({
        where: { id: r.observationId, collectionId, plantDefinitionId: r.plantDefinitionId },
        select: { id: true },
      }))
    )
      return fail(409, 'review_sighting')
  return {
    id,
    updatedAt: b.updatedAt.toISOString(),
    orderNumber,
    currency,
    sellerId,
    sellerStorefrontId,
    distributorId,
    distributorOutletId,
    status,
    acquiredDate: dateInputValue(b.acquisitionDate, tz),
    subtotal: b.subtotal?.toFixed() ?? null,
    shippingCost: b.shippingCost?.toFixed() ?? null,
    tax: b.tax?.toFixed() ?? null,
    totalCost: b.totalCost?.toFixed() ?? null,
    documents: await documents(db, collectionId, id),
    receiptOnFile: !!b.receiptPhotoId,
    lines,
  }
}
function localDay(value: string, tz: string) {
  const when = day(value, tz)
  return { gte: startOfDayInTimeZone(when, tz), lte: endOfDayInTimeZone(when, tz) }
}
export async function readOrderData(db: DB, ctx: Context, op: string, input: unknown) {
  if (op === 'botany.purchases.questions.read') {
    const p = s.questions.parse(input)
    const rows = await db.provenanceReconciliationItem.findMany({
      ...paging(p),
      where: { collectionId: p.collectionId, id: p.id, status: 'PENDING' },
      select: {
        id: true,
        entityType: true,
        entityId: true,
        legacyField: true,
        legacyValue: true,
        updatedAt: true,
      },
    })
    return page(
      rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() })),
      p.limit
    )
  }
  const p = s.orderQuery.parse(input),
    tz = await zone(db, ctx.user.id)
  const rows = await db.acquisitionBatch.findMany({
    ...paging(p),
    where: {
      collectionId: p.collectionId,
      id: p.id,
      orderNumber: p.orderNumber,
      acquisitionDate: p.acquiredDate ? localDay(p.acquiredDate, tz) : undefined,
      acquisitionRecords: p.definitionId
        ? { some: { collectionId: p.collectionId, plantDefinitionId: p.definitionId } }
        : undefined,
    },
    include: graph,
  })
  return {
    hasMore: rows.length > p.limit,
    items: await Promise.all(rows.slice(0, p.limit).map((r) => view(db, r, tz))),
  }
}

async function numberAvailable(
  db: DB,
  collectionId: string,
  orderNumber: string | null,
  v: Vendor,
  except?: string
) {
  if (
    orderNumber &&
    (await db.acquisitionBatch.findFirst({
      where: {
        collectionId,
        id: except ? { not: except } : undefined,
        orderNumber: { equals: orderNumber, mode: 'insensitive' },
        sellerId: v.sellerId ?? null,
        distributorId: v.sellerId ? undefined : v.distributorId ?? null,
      },
      select: { id: true },
    }))
  )
    return fail(409, 'duplicate_order_number')
}
async function create(db: DB, ctx: Context, p: Order): Promise<Proposal> {
  const { collectionId, lines, orderNumber } = p
  if (lines.reduce((n, l) => n + l.quantity, 0) > 50) return fail(400, 'purchase_limit')
  checkAmounts(p, lines)
  checkDocuments(p.documents)
  const { ids } = await parties(db, collectionId, p)
  await numberAvailable(db, collectionId, orderNumber, ids)
  const acquiredAt = localDay(p.acquiredDate, await zone(db, ctx.user.id))
  const matches = await db.acquisitionBatch.findMany({
    where: {
      collectionId,
      acquisitionDate: acquiredAt,
      orderNumber: orderNumber ? null : undefined,
      sellerId: ids.sellerId,
      distributorId: ids.sellerId ? undefined : ids.distributorId,
      acquisitionRecords: {
        some: { collectionId, plantDefinitionId: { in: lines.map((l) => l.definitionId) } },
      },
    },
    take: 21,
    orderBy: { id: 'asc' },
    select: { id: true, updatedAt: true, orderNumber: true },
  })
  const repeated = matches.filter((x) => !x.orderNumber || !orderNumber)
  if (
    matches.length > 20 ||
    JSON.stringify(repeated.map((x) => x.id)) !== JSON.stringify([...(p.reviewedDuplicates ?? [])].sort())
  )
    return fail(409, 'review_possible_duplicates')
  const prepared = await register(db, ctx, p)
  const choices = new Map<string, string>()
  const targets: {
    def: import('@prisma/client').PlantDefinition
    status: 'ACTIVELY_SEEKING' | 'FULFILLED'
  }[] = []
  const observations = []
  const summary = [amountText(p.currency, p), ...prepared.summary]
  for (const l of lines) {
    if (l.observationId) {
      const observation = await db.plantObservation.findFirstOrThrow({
        where: { id: l.observationId, collectionId, plantDefinitionId: l.definitionId },
      })
      if (
        (observation.sellerId && observation.sellerId !== ids.sellerId) ||
        (observation.sellerStorefrontId && observation.sellerStorefrontId !== ids.sellerStorefrontId) ||
        (observation.distributorId && observation.distributorId !== ids.distributorId) ||
        (observation.distributorOutletId && observation.distributorOutletId !== ids.distributorOutletId)
      )
        return fail(409, 'review_sighting_vendor')
      observations.push(observation)
      summary.push(
        'Linked historical sighting · ' + observation.id + ' · ' + observation.observedAt.toISOString()
      )
    }
    if (choices.has(l.definitionId)) {
      if (choices.get(l.definitionId) !== l.fulfillmentChoice) return fail(400, 'conflicting_fulfillment')
      continue
    }
    choices.set(l.definitionId, l.fulfillmentChoice)
    if (l.fulfillmentChoice === 'KEEP_ACTIVE') continue
    const def = await db.plantDefinition.findFirstOrThrow({ where: { collectionId, id: l.definitionId } })
    const status =
      l.fulfillmentChoice === 'FULFILLED' ? ('FULFILLED' as const) : ('ACTIVELY_SEEKING' as const)
    if (
      status === 'FULFILLED' &&
      !['WISHLIST', 'RESEARCHING', 'ACTIVELY_SEEKING', 'ON_HOLD'].includes(def.acquisitionStatus ?? '')
    )
      return fail(409, 'review_fulfillment')
    targets.push({ def, status })
    summary.push(
      'Wishlist · ' +
        def.id +
        ' · ' +
        (def.acquisitionStatus ?? 'unset') +
        ' → ' +
        status +
        (status === 'FULFILLED' ? ' · Stop matching Watch offers' : ' · Eligible for Watch when enabled')
    )
  }
  return {
    summary,
    state: [prepared.state, targets, observations, matches],
    warnings: [
      'Confirm only an actual purchase. No repotting or other physical care will be recorded.',
      ...(repeated.length
        ? ['Possible duplicate orders reviewed · ' + repeated.map((x) => x.id).join(', ')]
        : []),
    ],
    save: async (previewId) => {
      const saved = await prepared.save(previewId)
      for (const { def, status } of targets) {
        const previousStatus = def.acquisitionStatus
        if (status === previousStatus) continue
        const updated = await db.plantDefinition.update({
          where: { collectionId, id: def.id, updatedAt: def.updatedAt },
          data: { acquisitionStatus: status },
        })
        await emitDomainEvent(db, {
          collectionId,
          actor: { id: ctx.user.id, role: ctx.user.role },
          aggregateId: def.id,
          eventType:
            status === 'FULFILLED'
              ? 'wishlist.fulfilled'
              : previousStatus === 'FULFILLED'
              ? 'wishlist.reactivated'
              : previousStatus
              ? 'wishlist.status_changed'
              : 'wishlist.added',
          idempotencyKey: 'wishlist:' + def.id + ':status:' + updated.updatedAt.toISOString(),
          payload: { subjectId: def.id, displayName: plantName(def), previousStatus, status },
        })
        await auditIntent(
          db,
          ctx.user,
          collectionId,
          def,
          updated,
          'botany.purchases.orders.create',
          {},
          {},
          previewId
        )
      }
      await attach(db, ctx, collectionId, saved.id, previewId, p.documents)
      const after = await db.acquisitionBatch.findFirstOrThrow({
        where: { collectionId, id: saved.id },
        include: graph,
      })
      await audit(
        db,
        ctx,
        collectionId,
        saved.id,
        previewId,
        p.reason,
        null,
        await view(db, after, await zone(db, ctx.user.id))
      )
      return saved
    },
  }
}

type Fix = ReturnType<typeof s.orderCorrection.parse>
async function correct(db: DB, ctx: Context, p: Fix, preserveText = false): Promise<Proposal> {
  const { collectionId, id, fields: f } = p
  if (!Object.keys(f).length) return fail(400, 'empty_change')
  const b = await db.acquisitionBatch.findFirstOrThrow({ where: { id, collectionId }, include: graph })
  version(b, p.expectedUpdatedAt)
  const tz = await zone(db, ctx.user.id),
    prior = await view(db, b, tz)
  if (b.status !== 'COMPLETED' || !b.items.length || b.items.length !== b.acquisitionRecords.length)
    return fail(409, 'review_batch')
  const nextDate = f.acquiredDate ? day(f.acquiredDate, tz) : undefined
  const seller = f.commerce ? await parties(db, collectionId, f.commerce) : undefined
  if (f.commerce && !Object.keys(f.commerce).length) return fail(400, 'explicit_vendor_required')
  const orderNumber = f.orderNumber === undefined ? b.orderNumber : f.orderNumber
  await numberAvailable(db, collectionId, orderNumber, seller?.ids ?? b, id)
  const prices = new Map(f.prices?.map((l) => [l.id, l.unitPrice]))
  if (
    prices.size !== (f.prices?.length ?? 0) ||
    [...prices.keys()].some((key) => !prior.lines.some((l) => l.id === key))
  )
    return fail(400, 'review_price_lines')
  const charges = f.charges ?? prior
  checkAmounts(
    charges,
    prior.lines.map((l) => ({ ...l, unitPrice: prices.has(l.id) ? prices.get(l.id)! : l.unitPrice }))
  )
  checkDocuments([...prior.documents, ...(f.documents ?? [])])
  const plantIds: string[] = []
  const questions = await db.provenanceReconciliationItem.findMany({
    where: {
      collectionId,
      status: 'PENDING',
      entityId: {
        in: [
          id,
          ...b.acquisitionRecords.map((r) => r.id),
          ...prior.lines.flatMap((l) => l.accessions.map((a) => a.id)),
        ],
      },
      legacyField: { in: ['vendor', 'distributor', 'marketplaceOutlet'] },
    },
    take: 2,
    orderBy: { id: 'asc' },
  })
  if (seller && !preserveText && questions.length) return fail(409, 'pending_vendor_review')
  for (const r of b.acquisitionRecords) {
    const i = r.acquisitionBatchItem
    if (
      !i ||
      i.acquisitionBatchId !== id ||
      i.createdAcquisitionRecordId !== r.id ||
      i.plantDefinitionId !== r.plantDefinitionId ||
      r.quantity !== i.quantity ||
      i.unitPrice?.toFixed() !== r.price?.toFixed() ||
      r.currency !== b.currency ||
      i.potSize !== r.potSize ||
      i.specimenSize !== r.specimenSize ||
      i.observationId !== r.observationId ||
      i.fulfillmentChoice !== r.fulfillmentChoice ||
      r.acquiredAt.getTime() !== b.acquisitionDate.getTime() ||
      !sameVendor(b, r) ||
      r.plantInstances.length !== (i.createPlantInstances ? r.quantity : 0)
    )
      return fail(409, 'review_purchase_item')
    for (const { plantInstance: a } of r.plantInstances) {
      if (
        a.status !== 'ACTIVE' ||
        a.plantDefinitionId !== r.plantDefinitionId ||
        a.acquisitionDate?.getTime() !== r.acquiredAt.getTime() ||
        a.purchasePrice?.toFixed() !== r.price?.toFixed() ||
        (seller && !preserveText && a.distributor !== r.vendor)
      )
        return fail(409, 'review_plant_links')
      plantIds.push(a.id)
    }
  }
  if (
    plantIds.length > 50 ||
    new Set(plantIds).size !== plantIds.length ||
    (await db.plantAcquisitionRecordInstance.count({ where: { plantInstanceId: { in: plantIds } } })) !==
      plantIds.length
  )
    return fail(409, 'review_plant_links')
  const summary = [
    ...(seller && !preserveText
      ? [
          'Replace all supplier links and seller text across this purchase. Omitted links will be cleared.',
          ...b.acquisitionRecords.map((r) => 'Recorded supplier · ' + r.id + ' · ' + (r.vendor ?? 'unknown')),
        ]
      : []),
    ...(seller && prior.lines.some((l) => l.observationId)
      ? ['Supplier changes apply to the purchase only. Linked sightings retain the original supplier.']
      : []),
    'Order · ' + id + ' · ' + (b.orderNumber ?? 'unnumbered') + ' · ' + tz,
    'Before · ' + prior.acquiredDate + ' · ' + amountText(b.currency, prior),
    'After · ' + (f.acquiredDate ?? prior.acquiredDate) + ' · ' + amountText(b.currency, charges),
    ...prior.lines.map(
      (l) =>
        l.id +
        ' · ' +
        l.accessions.map((a) => a.plantId).join(', ') +
        ' · ' +
        (l.unitPrice ?? 'unknown') +
        (prices.has(l.id) ? ' → ' + (prices.get(l.id) ?? 'unknown') : '')
    ),
    ...(seller
      ? [
          'Supplier · ' +
            [b.sellerId, b.sellerStorefrontId, b.distributorId, b.distributorOutletId]
              .filter(Boolean)
              .join(' / ') +
            ' → ' +
            seller.summary,
        ]
      : []),
    'Preserve accession codes, prior observations, fulfillment, substrate and event history.',
  ]
  return {
    summary,
    state: [b, prior, seller, tz, questions],
    save: async (previewId) => {
      await db.acquisitionBatch.update({
        where: { id, collectionId, updatedAt: b.updatedAt },
        data: { ...seller?.ids, ...f.charges, orderNumber, acquisitionDate: nextDate, updatedAt: new Date() },
      })
      for (const r of b.acquisitionRecords) {
        const unitPrice = prices.get(r.id)
        if (!seller && !nextDate && unitPrice === undefined) continue
        const vendor = preserveText ? undefined : seller?.vendor
        await db.plantAcquisitionRecord.update({
          where: { collectionId, id: r.id, updatedAt: r.updatedAt },
          data: { ...seller?.ids, acquiredAt: nextDate, price: unitPrice, vendor },
        })
        if (unitPrice !== undefined)
          await db.acquisitionBatchItem.update({
            where: {
              id: r.acquisitionBatchItem!.id,
              updatedAt: r.acquisitionBatchItem!.updatedAt,
              createdAcquisitionRecordId: r.id,
            },
            data: { unitPrice },
          })
        if (r.plantInstances.length && (nextDate || unitPrice !== undefined || vendor !== undefined)) {
          const changed = await db.plantInstance.updateMany({
            where: {
              collectionId,
              status: 'ACTIVE',
              id: { in: r.plantInstances.map((x) => x.plantInstanceId) },
            },
            data: { purchasePrice: unitPrice, distributor: vendor, acquisitionDate: nextDate },
          })
          if (changed.count !== r.plantInstances.length) return fail(409, 'review_plant_links')
        }
      }
      await attach(db, ctx, collectionId, id, previewId, f.documents ?? [])
      const after = await db.acquisitionBatch.findFirstOrThrow({
        where: { collectionId, id },
        include: graph,
      })
      const evidence = (order: Batch) =>
        order.acquisitionRecords.map((r) => ({
          id: r.id,
          vendor: r.vendor,
          accessions: r.plantInstances.map(({ plantInstance: a }) => ({
            id: a.id,
            distributor: a.distributor,
          })),
        }))
      await audit(
        db,
        ctx,
        collectionId,
        id,
        previewId,
        p.reason,
        { ...prior, supplierText: evidence(b) },
        { ...(await view(db, after, tz)), supplierText: evidence(after) }
      )
      return { id }
    },
  }
}

async function resolve(db: DB, ctx: Context, p: ReturnType<typeof s.resolution.parse>): Promise<Proposal> {
  const { collectionId, id, decision, sourceId, commerce } = p
  const q = await db.provenanceReconciliationItem.findFirstOrThrow({
    where: { collectionId, id, status: 'PENDING' },
  })
  version(q, p.expectedUpdatedAt)
  const link = decision === 'LINK'
  if (link ? Boolean(sourceId) === Boolean(commerce) : Boolean(sourceId || commerce))
    return fail(400, 'select_one_resolution')
  const vendor = commerce ? await parties(db, collectionId, commerce) : undefined
  if (vendor && !vendor.vendor) return fail(400, 'explicit_vendor_required')
  const source = sourceId
    ? await db.source.findFirstOrThrow({
        where: { collectionId, id: sourceId, active: true, archivedAt: null },
        select: { id: true, name: true, updatedAt: true },
      })
    : null
  const summary = [
    decision +
      ' · ' +
      q.entityType +
      ' · ' +
      q.entityId +
      ' · ' +
      q.legacyField +
      ' · ' +
      JSON.stringify(q.legacyValue),
    vendor?.summary ?? source?.name ?? 'Dismiss this question only.',
    'Preserve original seller text, source annotations and listing evidence.',
  ]
  const state: unknown[] = [q, vendor, source]
  if (link && q.legacyField === 'marketplaceOutlet') {
    const original = await db.distributorOutlet.findFirst({
      where: { collectionId, id: q.suggestedDistributorOutletId ?? '', name: q.legacyValue },
    })
    if (!original || vendor?.ids.distributorOutletId === original.id) return fail(409, 'review_outlet')
    state.push(original)
  } else if (
    link &&
    q.entityType !== 'PlantInstance' &&
    (!['PlantAcquisitionRecord', 'PlantObservation'].includes(q.entityType) ||
      q.legacyField !== 'vendor' ||
      !vendor)
  )
    return fail(409, 'review_provenance_target')
  let apply: ((previewId: string) => Promise<unknown>) | undefined
  const where = { id: q.entityId, collectionId }
  const prior = (r: Vendor) => {
    state.push(r)
    summary.push(
      'Current links · ' +
        JSON.stringify({
          sellerId: r.sellerId,
          sellerStorefrontId: r.sellerStorefrontId,
          distributorId: r.distributorId,
          distributorOutletId: r.distributorOutletId,
        })
    )
    if (
      link &&
      q.legacyField === 'marketplaceOutlet' &&
      (!q.suggestedDistributorOutletId || q.suggestedDistributorOutletId !== r.distributorOutletId)
    )
      return fail(409, 'review_outlet')
  }
  let batchId: string | null = null
  if (q.entityType === 'PlantObservation') {
    const r = await db.plantObservation.findFirstOrThrow({ where })
    prior(r)
    if (link && q.legacyField === 'vendor' && r.vendor !== q.legacyValue)
      return fail(409, 'review_provenance_target')
    if (link && (!vendor || r.watchJobId || r.evidence || r.listingId))
      return fail(409, 'preserve_listing_evidence')
    if (vendor)
      apply = async () =>
        db.plantObservation.update({ where: { ...where, updatedAt: r.updatedAt }, data: vendor.ids })
  } else if (q.entityType === 'AcquisitionBatch') {
    const b = await db.acquisitionBatch.findFirstOrThrow({ where })
    prior(b)
    batchId = b.id
  } else if (q.entityType === 'PlantInstance' || q.entityType === 'PlantAcquisitionRecord') {
    let recordId = q.entityId
    if (q.entityType === 'PlantInstance') {
      const plant = await db.plantInstance.findFirstOrThrow({
        where,
        include: { acquisitionRecordLinks: { take: 2 } },
      })
      state.push(plant)
      summary.push(plant.plantId)
      if (
        link &&
        (source
          ? plant.source !== q.legacyValue
          : q.legacyField !== 'distributor' || plant.distributor !== q.legacyValue)
      )
        return fail(409, 'review_provenance_target')
      if (
        link &&
        (plant.acquisitionRecordLinks.length !== 1 ||
          plant.status !== 'ACTIVE' ||
          (q.legacyField === 'source') !== Boolean(source))
      )
        return fail(409, 'review_plant_links')
      recordId = plant.acquisitionRecordLinks[0]?.acquisitionRecordId
    }
    if (link) {
      const row = await db.plantAcquisitionRecord.findFirstOrThrow({
        where: { collectionId, id: recordId },
        include: links,
      })
      if (q.legacyField === 'vendor' && row.vendor !== q.legacyValue)
        return fail(409, 'review_provenance_target')
      const current = purchaseView(row, await zone(db, ctx.user.id))
      prior(row)
      summary.push(
        'Purchase · ' + row.id + ' · ' + row.plantInstances.map((a) => a.plantInstance.plantId).join(', ')
      )
      if (source) {
        if (
          current.sources.length >= 12 ||
          row.sources.some((r, i) => r.sortOrder !== i || r.sourceId === source.id)
        )
          return fail(409, 'review_source_links')
        apply = async () =>
          db.acquisitionSource.create({
            data: {
              collectionId,
              sourceId: source.id,
              acquisitionRecordId: row.id,
              sortOrder: row.sources.length,
              role: 'UNKNOWN',
              isPrimary: !row.sources.length,
            },
          })
      } else if (row.acquisitionBatchId) batchId = row.acquisitionBatchId
      else if (vendor)
        apply = async () =>
          db.plantAcquisitionRecord.update({
            where: { collectionId, id: row.id, updatedAt: row.updatedAt },
            data: vendor.ids,
          })
    }
  } else if (q.entityType === 'DistributorOutlet') {
    const outlet = await db.distributorOutlet.findFirstOrThrow({ where })
    state.push(outlet)
    if (link) {
      const refs = { distributorOutletId: q.entityId }
      if (
        outlet.id !== q.suggestedDistributorOutletId ||
        !vendor?.ids.sellerId ||
        vendor.ids.distributorOutletId ||
        !outlet.active ||
        outlet.archivedAt ||
        (await db.plantObservation.count({ where: refs })) ||
        (await db.plantAcquisitionRecord.count({ where: refs })) ||
        (await db.acquisitionBatch.count({ where: refs }))
      )
        return fail(409, 'review_outlet')
      summary.push(
        'Archive unused outlet · ' + outlet.name + ' · Record the replacement seller on the question.'
      )
      apply = async () =>
        db.distributorOutlet.update({
          where: { ...where, updatedAt: outlet.updatedAt },
          data: { active: false, archivedAt: new Date() },
        })
    }
  } else return fail(409, 'review_provenance_target')
  if (link && batchId && commerce) {
    const b = await db.acquisitionBatch.findFirstOrThrow({ where: { collectionId, id: batchId } })
    const change = await correct(
      db,
      ctx,
      {
        collectionId,
        id: batchId,
        fields: { commerce },
        expectedUpdatedAt: b.updatedAt.toISOString(),
        reason: p.reason,
        idempotencyKey: p.idempotencyKey,
      },
      true
    )
    state.push(change.state)
    summary.push('Update supplier links across this shared order.', ...change.summary)
    apply = change.save
  }
  if (link && !apply) return fail(409, 'review_provenance_target')
  return {
    state,
    summary,
    save: async (previewId) => {
      if (apply) await apply(previewId)
      const status = link ? 'RESOLVED' : 'DISMISSED'
      const resolutionJson = {
        ...vendor?.ids,
        sourceId: source?.id ?? null,
        legacyPreserved: true,
        previewId,
      }
      await db.provenanceReconciliationItem.update({
        where: { id, collectionId, status: 'PENDING', updatedAt: q.updatedAt },
        data: { status, resolutionJson, resolvedAt: new Date(), resolvedByUserId: ctx.user.id },
      })
      await audit(
        db,
        ctx,
        collectionId,
        id,
        previewId,
        p.reason,
        { status: q.status, summary },
        { status, resolutionJson },
        'PROVENANCE_RECONCILIATION'
      )
      await emitDomainEvent(db, {
        collectionId,
        actor: { id: ctx.user.id, role: ctx.user.role },
        aggregateId: id,
        eventType: 'provenance.reconciliation_resolved',
        idempotencyKey: 'provenance-reconciliation:' + id + ':' + previewId,
        payload: { subjectId: id, entityType: q.entityType, entityId: q.entityId, resolution: status },
      })
      return { id }
    },
  }
}
export async function reviewOrder(db: DB, ctx: Context, op: string, input: unknown) {
  if (op === 'botany.purchases.orders.create') return create(db, ctx, s.order.parse(input))
  if (op === 'botany.purchases.orders.correct') return correct(db, ctx, s.orderCorrection.parse(input))
  if (op === 'botany.purchases.questions.resolve') return resolve(db, ctx, s.resolution.parse(input))
  return fail(400, 'unknown_operation')
}
