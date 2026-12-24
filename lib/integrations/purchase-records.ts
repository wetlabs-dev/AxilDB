import { acquiredPot, saveAcquiredPot, validPotChange } from '../acquired-pot'
import type { Context, DB } from './record-contracts'
import * as s from './record-contracts'
import { fail } from './contracts'
import { day, zone, version, page, paging, type Proposal } from './record-review'
import { normalizeProvenanceName, validateCommerceSelection, validateSourceRows } from '../provenance'
import { generatePlantId } from '../plant-id'
import { requireSubstrateRecipeVersion, setPlantSubstrate } from '../substrates'
import { dateInputValue } from '../time'
import { plantName } from '../utils'
import { emitDomainEvent } from '../events/emit'

type Purchase = ReturnType<typeof s.purchase.parse>
type Sources = Purchase['lines'][number]['sources']
export const links = {
  plantInstances: { take: 51, orderBy: { id: 'asc' }, include: { plantInstance: true } },
  sources: {
    take: 13,
    orderBy: [{ sortOrder: 'asc' as const }, { id: 'asc' as const }],
    include: { source: true },
  },
  plantDefinition: true,
  seller: true,
  sellerStorefront: true,
  distributor: true,
  distributorOutlet: true,
  acquisitionBatch: true,
  acquisitionBatchItem: true,
} satisfies import('@prisma/client').Prisma.PlantAcquisitionRecordInclude
type RecordRow = import('@prisma/client').Prisma.PlantAcquisitionRecordGetPayload<{ include: typeof links }>
async function pendingVendor(db: DB, collectionId: string, entityId: string) {
  return db.provenanceReconciliationItem.findFirst({
    where: {
      collectionId,
      entityType: 'PlantAcquisitionRecord',
      entityId,
      legacyField: 'vendor',
      status: 'PENDING',
    },
  })
}
export function purchaseView(row: RecordRow, tz: string) {
  const {
    collectionId,
    id,
    updatedAt,
    quantity,
    currency,
    vendor,
    sellerId,
    sellerStorefrontId,
    distributorId,
    distributorOutletId,
    potSize,
    specimenSize,
  } = row
  if (
    row.plantInstances.length > 50 ||
    row.sources.length > 12 ||
    row.plantInstances.some((r) => r.plantInstance.collectionId !== collectionId) ||
    row.sources.some((r) => r.collectionId !== collectionId || r.source.collectionId !== collectionId) ||
    [
      row.plantDefinition,
      row.seller,
      row.sellerStorefront,
      row.distributor,
      row.distributorOutlet,
      row.acquisitionBatch,
    ].some((v) => v && v.collectionId !== collectionId)
  )
    return fail(409, 'review_purchase_links')
  return {
    id,
    updatedAt: updatedAt.toISOString(),
    definitionId: row.plantDefinitionId,
    quantity,
    currency,
    vendor,
    sellerId,
    sellerStorefrontId,
    distributorId,
    distributorOutletId,
    potSize,
    specimenSize,
    unitPrice: row.price?.toFixed() ?? null,
    acquiredDate: dateInputValue(row.acquiredAt, tz),
    batchId: row.acquisitionBatchId,
    sources: row.sources.map(({ sourceId, role, isPrimary }) => ({ sourceId, role, isPrimary })),
    plantInstanceIds: row.plantInstances.map((r) => r.plantInstanceId),
  }
}
export async function readCommerce(db: DB, ctx: Context, op: string, input: unknown) {
  if (op === 'botany.purchases.pot.read') {
    const { collectionId, plantInstanceId } = s.potQuery.parse(input)
    if (
      !(await db.plantInstance.findFirst({
        where: { id: plantInstanceId, collectionId, status: 'ACTIVE' },
        select: { id: true },
      }))
    )
      return fail(404, 'resource_not_found')
    const pot = await acquiredPot(db, collectionId, plantInstanceId)
    return { status: pot.status, line: pot.status === 'RECORDED' ? pot.view : null }
  }
  if (op === 'botany.directory.read') {
    const p = s.directory.parse(input),
      { collectionId } = p
    const filter = { collectionId, ...(p.includeInactive ? {} : { active: true, archivedAt: null }) }
    const name = p.q ? { contains: p.q, mode: 'insensitive' as const } : undefined
    const args = { ...paging(p), where: { ...filter, name } }
    const base = { id: true, updatedAt: true, active: true } as const
    const entry = (
      r: { id: string; updatedAt: Date; active: boolean },
      name: string,
      classification: string,
      parentId: string | null = null
    ) => ({
      id: r.id,
      updatedAt: r.updatedAt.toISOString(),
      active: r.active,
      name,
      classification,
      parentId,
    })
    switch (p.kind) {
      case 'SOURCE':
        return page(
          (await db.source.findMany({ ...args, select: { ...base, name: true, sourceType: true } })).map(
            (r) => entry(r, r.name, r.sourceType)
          ),
          p.limit
        )
      case 'SELLER':
        return page(
          (await db.seller.findMany({ ...args, select: { ...base, name: true, kind: true } })).map((r) =>
            entry(r, r.name, r.kind)
          ),
          p.limit
        )
      case 'STOREFRONT':
        return page(
          (
            await db.sellerStorefront.findMany({
              ...args,
              where: { ...filter, handleOrName: name, seller: filter },
              select: { ...base, handleOrName: true, storefrontType: true, sellerId: true },
            })
          ).map((r) => entry(r, r.handleOrName, r.storefrontType, r.sellerId)),
          p.limit
        )
      case 'DISTRIBUTOR':
        return page(
          (
            await db.distributor.findMany({ ...args, select: { ...base, name: true, distributorType: true } })
          ).map((r) => entry(r, r.name, r.distributorType)),
          p.limit
        )
      case 'OUTLET':
        return page(
          (
            await db.distributorOutlet.findMany({
              ...args,
              where: { ...args.where, distributor: filter },
              select: { ...base, name: true, outletType: true, distributorId: true },
            })
          ).map((r) => entry(r, r.name, r.outletType, r.distributorId)),
          p.limit
        )
    }
  }
  const p = s.purchases.parse(input),
    tz = await zone(db, ctx.user.id)
  const rows = await db.plantAcquisitionRecord.findMany({
    ...paging(p),
    where: {
      collectionId: p.collectionId,
      id: p.id,
      acquisitionBatchId: p.batchId,
      ...(p.plantInstanceId ? { plantInstances: { some: { plantInstanceId: p.plantInstanceId } } } : {}),
    },
    include: links,
  })
  const pending = await db.provenanceReconciliationItem.findMany({
    where: {
      collectionId: p.collectionId,
      entityType: 'PlantAcquisitionRecord',
      entityId: { in: rows.map((r) => r.id) },
      legacyField: 'vendor',
      status: 'PENDING',
    },
    select: { id: true, entityId: true, updatedAt: true },
  })
  return page(
    rows.map((r) => {
      const review = pending.find((v) => v.entityId === r.id)
      return {
        ...purchaseView(r, tz),
        pendingVendor: review ? { id: review.id, updatedAt: review.updatedAt.toISOString() } : null,
      }
    }),
    p.limit
  )
}

async function directoryChange(db: DB, ctx: Context, input: unknown): Promise<Proposal> {
  const { collectionId, entry, target } = s.business.parse(input)
  const data = {
    name: entry.name,
    normalizedName: normalizeProvenanceName(entry.name),
    kind: entry.partyKind,
  }
  const where = { collectionId, id: target?.id, active: true, archivedAt: null }
  const duplicate = {
    collectionId,
    normalizedName: data.normalizedName,
    id: target ? { not: target.id } : undefined,
  }
  const source = entry.kind === 'SOURCE'
  if (
    !data.normalizedName ||
    (source ? await db.source.count({ where: duplicate }) : await db.seller.count({ where: duplicate }))
  )
    return fail(409, 'duplicate_directory_entry')
  const prior = target
    ? source
      ? await db.source.findFirstOrThrow({ where })
      : await db.seller.findFirstOrThrow({ where })
    : null
  if (prior && target) version(prior, target.expectedUpdatedAt)
  const create = { collectionId, createdByUserId: ctx.user.id, ...data }
  return {
    state: prior,
    summary: [
      prior
        ? 'Revise ' +
          prior.name +
          ' · Linked purchases will display the revised name. Vendor snapshots stay unchanged.'
        : 'Create directory entry',
    ],
    save: async () => {
      if (entry.kind === 'SOURCE') {
        const row = target
          ? await db.source.update({
              where: { collectionId, id: target.id },
              data: { ...data, sourceType: entry.sourceType },
            })
          : await db.source.create({ data: { ...create, sourceType: entry.sourceType } })
        return { id: row.id }
      }
      const row = target
        ? await db.seller.update({ where: { collectionId, id: target.id }, data })
        : await db.seller.create({ data: create })
      return { id: row.id }
    },
  }
}

export async function parties(db: DB, collectionId: string, p: Parameters<typeof validateCommerceSelection>[2]) {
  const { seller, storefront, distributor, outlet } = await validateCommerceSelection(
    db,
    collectionId,
    p
  ).catch(() => fail(400, 'invalid_commerce_selection'))
  const channel = storefront?.salesChannelTypeId
    ? await db.salesChannelType.findFirstOrThrow({
        where: { collectionId, id: storefront.salesChannelTypeId },
      })
    : null
  const state = [seller, storefront, distributor, outlet, channel]
  if (state.some((v) => v && (!v.active || v.archivedAt))) return fail(409, 'inactive_party')
  const ids = {
    sellerId: seller?.id ?? null,
    sellerStorefrontId: storefront?.id ?? null,
    distributorId: distributor?.id ?? null,
    distributorOutletId: outlet?.id ?? null,
  }
  return {
    state,
    ids,
    vendor: seller?.name ?? distributor?.name ?? null,
    summary:
      state
        .map((v) => v && ('name' in v ? v.name : v.handleOrName))
        .filter(Boolean)
        .join(' · ') || 'No vendor',
  }
}
export async function checkSources(db: DB, collectionId: string, rows: Sources) {
  const sources = await validateSourceRows(db, collectionId, rows).catch(() =>
    fail(400, 'invalid_source_selection')
  )
  const active = await db.source.findMany({
    where: { collectionId, id: { in: sources.map((v) => v.id) }, active: true, archivedAt: null },
    orderBy: { id: 'asc' },
    select: { id: true, name: true, updatedAt: true },
  })
  if (active.length !== sources.length) return fail(409, 'inactive_source')
  return active
}
async function linkSources(db: DB, collectionId: string, acquisitionRecordId: string, rows: Sources) {
  if (rows.length)
    await db.acquisitionSource.createMany({
      data: rows.map((r, sortOrder) => ({ ...r, collectionId, acquisitionRecordId, sortOrder })),
    })
}
type ExtendedLine = ReturnType<typeof s.order.parse>['lines'][number]
type Registration = Proposal & {
  plannedAccessions: { plantId: string; plantDefinitionId: string; currentLocationId: string | null }[]
}
export async function register(db: DB, ctx: Context, p: Purchase | ReturnType<typeof s.order.parse>): Promise<Registration> {
  const order = 'documents' in p ? p : undefined
  const { collectionId, currency, lines } = p
  const actor = { id: ctx.user.id, role: ctx.user.role },
    createdByUserId = actor.id
  const tz = await zone(db, actor.id),
    acquiredAt = day(p.acquiredDate, tz)
  const seller = await parties(db, collectionId, p)
  if (lines.reduce((n, l) => n + l.quantity, 0) > (order ? 50 : 12)) return fail(400, 'purchase_limit')
  const state: unknown[] = [seller.state, tz, acquiredAt]
  const summary = [
    seller.summary,
    'Confirmed acquisition · ' + p.acquiredDate + ' · ' + tz,
    order ? 'Create active accessions. Existing care history stays unchanged.' : 'Create active accessions. Wishlist and care history stay unchanged.',
  ]
  const plan: { line: Purchase['lines'][number]; codes: string[] }[] = []
  const next = new Map<string, number>()
  for (const line of lines) {
    const { definitionId, instanceType, locationId, substrate } = line
    const definition = await db.plantDefinition.findFirstOrThrow({
      where: { collectionId, id: definitionId },
    })
    const location = locationId
      ? await db.location.findFirstOrThrow({ where: { collectionId, id: locationId, status: 'ACTIVE' } })
      : null
    const sources = await checkSources(db, collectionId, line.sources)
    if ((substrate.mode === 'RECIPE') !== !!substrate.recipeVersionId) return fail(400, 'invalid_substrate')
    const recipe = await requireSubstrateRecipeVersion(db, collectionId, substrate.recipeVersionId)
    if (
      recipe &&
      (recipe.recipe.collectionId !== collectionId ||
        recipe.recipe.archivedAt ||
        recipe.recipe.activeVersionId !== recipe.id ||
        recipe.status !== 'ACTIVE' ||
        recipe.components.some((c) => c.component.collectionId !== collectionId))
    )
      return fail(409, 'invalid_recipe')
    const first = await generatePlantId(db, {
      collectionId,
      plantDefinitionId: definitionId,
      instanceType,
      date: acquiredAt,
    })
    const prefix = first.slice(0, first.lastIndexOf('-') + 1)
    const start = next.get(prefix) ?? Number(first.slice(prefix.length))
    const codes = Array.from({ length: line.quantity }, (_, i) => prefix + String(start + i).padStart(3, '0'))
    next.set(prefix, start + line.quantity)
    plan.push({ line, codes })
    state.push([definition, location, sources, recipe, codes])
    summary.push(
      [
        plantName(definition),
        codes.join(', '),
        ...(order ? [(line as ExtendedLine).fulfillmentChoice] : []),
        location?.name ?? 'Unplaced',
        recipe?.recipe.name ?? substrate.mode,
        line.unitPrice === null ? 'Price unknown' : line.unitPrice + ' ' + currency + ' each',
        ...sources.map((a) => a.name + ' (' + a.id + ')'),
      ].join(' · ')
    )
  }
  return {
    // The save loop returns the same ordered accession codes. Make the selection
    // available to the plan reviewer without reserving identifiers or writing rows.
    plannedAccessions: plan.flatMap(({ line, codes }) =>
      codes.map((plantId) => ({
        plantId,
        plantDefinitionId: line.definitionId,
        currentLocationId: line.locationId,
      }))
    ),
    state,
    summary,
    save: async (previewId) => {
      const batch = await db.acquisitionBatch.create({
        data: {
          collectionId,
          ...seller.ids,
          ...(order && {orderNumber: order.orderNumber, subtotal:order.subtotal, shippingCost:order.shippingCost, tax:order.tax, totalCost:order.totalCost}),
          acquisitionDate: acquiredAt,
          currency,
          idempotencyKey: 'integration:' + previewId,
          status: 'COMPLETED',
          createdByUserId,
        },
      })
      const batchEvent = { collectionId, actor, aggregateId: batch.id }
      const payload = {
        subjectId: batch.id,
        recordId: batch.id,
        recordType: 'AcquisitionBatch',
        itemCount: lines.length,
      }
      await emitDomainEvent(db, {
        ...batchEvent,
        eventType: 'acquisition.batch_created',
        idempotencyKey: 'acquisition-batch:' + batch.id + ':created',
        payload: { ...payload, title: 'Acquisition batch created' },
      })
      const accessions: { id: string; plantId: string }[] = []
      for (const { line, codes } of plan) {
        const {
          quantity,
          unitPrice,
          potSize,
          specimenSize,
          locationId,
          definitionId,
          instanceType,
          substrate,
        } = line
        const common = {
          acquisitionBatchId: batch.id,
          plantDefinitionId: definitionId,
          initialLocationId: locationId,
          quantity,
          potSize,
          specimenSize,
          fulfillmentChoice: order ? (line as ExtendedLine).fulfillmentChoice : 'KEEP_ACTIVE' as const,
          observationId: order ? (line as ExtendedLine).observationId : undefined,
        }
        const record = await db.plantAcquisitionRecord.create({
          data: {
            ...common,
            collectionId,
            createdByUserId,
            ...seller.ids,
            vendor: seller.vendor,
            price: unitPrice,
            currency,
            acquiredAt,
          },
        })
        await db.acquisitionBatchItem.create({
          data: { ...common, createPlantInstances: true, unitPrice, createdAcquisitionRecordId: record.id },
        })
        await linkSources(db, collectionId, record.id, line.sources)
        for (const plantId of codes) {
          const { id } = await db.plantInstance.create({
            data: {
              collectionId,
              plantDefinitionId: definitionId,
              plantId,
              instanceType,
              currentLocationId: locationId,
              acquisitionDate: acquiredAt,
              distributor: seller.vendor,
              purchasePrice: unitPrice,
              acquisitionLabel: line.label,
              stockNumber: line.stockNumber,
            },
          })
          await db.plantAcquisitionRecordInstance.create({
            data: { acquisitionRecordId: record.id, plantInstanceId: id },
          })
          const sub = await setPlantSubstrate(db, {
            collectionId,
            plantInstanceId: id,
            ...substrate,
            startedAt: acquiredAt,
            changedByUserId: actor.id,
            reason: 'Initial substrate from purchase',
          })
          const base = { collectionId, actor, aggregateId: id, occurredAt: acquiredAt },
            plant = { subjectId: id, plantInstanceId: id, plantId }
          await emitDomainEvent(db, {
            ...base,
            eventType: 'acquisition.instance_created',
            idempotencyKey: 'acquisition-batch:' + batch.id + ':instance:' + id,
            payload: { ...plant, recordId: batch.id, recordType: 'AcquisitionBatch' },
          })
          await emitDomainEvent(db, {
            ...base,
            eventType: 'plant.substrate_assigned',
            idempotencyKey: 'plant:' + id + ':substrate:' + sub.history.id,
            payload: {
              ...plant,
              recordId: sub.history.id,
              recordType: 'PlantSubstrateHistory',
              newMode: substrate.mode,
              displayName: substrate.mode,
            },
          })
          accessions.push({ id, plantId })
        }
      }
      await emitDomainEvent(db, {
        ...batchEvent,
        eventType: 'acquisition.batch_completed',
        idempotencyKey: 'acquisition-batch:' + batch.id + ':completed',
        payload: { ...payload, title: 'Acquisition batch completed', instanceCount: accessions.length },
      })
      return { id: batch.id, accessions }
    },
  }
}

async function correct(db: DB, ctx: Context, p: ReturnType<typeof s.correction.parse>): Promise<Proposal> {
  const { collectionId, id, fields } = p
  if (!Object.keys(fields).length) return fail(400, 'empty_change')
  const row = await db.plantAcquisitionRecord.findFirstOrThrow({
    where: { id, collectionId },
    include: links,
  })
  version(row, p.expectedUpdatedAt)
  const tz = await zone(db, ctx.user.id),
    prior = purchaseView(row, tz)
  const { unitPrice, potSize, specimenSize, acquiredDate, commerce, sources, vendorReview } = fields
  const pending = await pendingVendor(db, collectionId, id)
  if (vendorReview) {
    if (!pending || pending.id !== vendorReview.id || pending.legacyValue !== row.vendor)
      return fail(409, 'vendor_review_changed')
    version(pending, vendorReview.expectedUpdatedAt)
    if (vendorReview.decision === 'DISMISS' && Object.keys(fields).length !== 1)
      return fail(400, 'dismiss_separately')
    if (
      vendorReview.decision === 'LINK' &&
      (!commerce || !(commerce.sellerId || commerce.distributorId) || row.sellerId || row.distributorId)
    )
      return fail(409, 'review_vendor_links')
  } else if (pending && commerce) return fail(409, 'pending_vendor_review')
  if (commerce && Object.keys(commerce).length === 0) return fail(400, 'explicit_vendor_required')
  const item = row.acquisitionBatchItem,
    batch = row.acquisitionBatch
  if (
    batch &&
    (!item ||
      batch.status !== 'COMPLETED' ||
      batch.currency !== row.currency ||
      acquiredDate ||
      commerce ||
      (unitPrice !== undefined && (batch.totalCost !== null || batch.subtotal !== null)))
  )
    return fail(409, 'review_shared_purchase')
  if (
    item &&
    (item.acquisitionBatchId !== batch?.id ||
      item.plantDefinitionId !== row.plantDefinitionId ||
      item.quantity !== row.quantity ||
      item.unitPrice?.toFixed() !== row.price?.toFixed() ||
      item.potSize !== row.potSize ||
      item.specimenSize !== row.specimenSize)
  )
    return fail(409, 'review_purchase_item')
  if (
    row.plantInstances.length !== row.quantity ||
    row.plantInstances.some(
      ({ plantInstance: r }) =>
        r.status !== 'ACTIVE' ||
        r.plantDefinitionId !== row.plantDefinitionId ||
        r.acquisitionDate?.getTime() !== row.acquiredAt.getTime() ||
        r.purchasePrice?.toFixed() !== row.price?.toFixed() ||
        (commerce && r.distributor !== row.vendor)
    ) ||
    (await db.plantAcquisitionRecordInstance.count({
      where: { plantInstanceId: { in: prior.plantInstanceIds }, acquisitionRecordId: { not: id } },
    }))
  )
    return fail(409, 'review_plant_links')
  const acquiredAt = acquiredDate ? day(acquiredDate, tz) : undefined
  const seller = commerce ? await parties(db, collectionId, commerce) : undefined
  const selected = sources ? await checkSources(db, collectionId, sources) : undefined
  if (sources && row.sources.some((r) => r.notes)) return fail(409, 'preserve_source_notes')
  const summary = [
    plantName(row.plantDefinition) +
      ' · ' +
      row.plantInstances.map((r) => r.plantInstance.plantId).join(', '),
    'Before · ' + JSON.stringify(prior),
    'Calendar · ' + tz,
    'Existing event dates and accession codes remain unchanged.',
  ]
  if (vendorReview)
    summary.push(
      'Keep the original vendor text and ' +
        (seller ? 'link the selected directory entries.' : 'dismiss this pending vendor question.')
    )
  if (seller) summary.push('Replace all seller and distributor links · ' + seller.summary)
  if (selected)
    summary.push(
      'Replace all sources · ' + (selected.map((r) => r.name + ' (' + r.id + ')').join(', ') || 'None')
    )
  return {
    state: [row, tz, seller, selected, pending],
    summary,
    save: async (previewId) => {
      await db.plantAcquisitionRecord.update({
        where: { collectionId, id, updatedAt: row.updatedAt },
        data: {
          price: unitPrice,
          potSize,
          specimenSize,
          acquiredAt,
          ...seller?.ids,
          vendor: vendorReview ? undefined : seller?.vendor,
          updatedAt: new Date(),
        },
      })
      if (item)
        await db.acquisitionBatchItem.update({
          where: { id: item.id, updatedAt: item.updatedAt, createdAcquisitionRecordId: id },
          data: { unitPrice, potSize, specimenSize },
        })
      if (unitPrice !== undefined || acquiredAt || (seller && !vendorReview)) {
        const result = await db.plantInstance.updateMany({
          where: { collectionId, id: { in: prior.plantInstanceIds }, status: 'ACTIVE' },
          data: {
            purchasePrice: unitPrice,
            acquisitionDate: acquiredAt,
            distributor: vendorReview ? undefined : seller?.vendor,
          },
        })
        if (result.count !== row.quantity) return fail(409, 'review_plant_links')
      }
      if (pending && vendorReview)
        await db.provenanceReconciliationItem.update({
          where: { id: pending.id, collectionId, status: 'PENDING', updatedAt: pending.updatedAt },
          data: {
            status: vendorReview.decision === 'DISMISS' ? 'DISMISSED' : 'RESOLVED',
            resolvedByUserId: ctx.user.id,
            resolvedAt: new Date(),
            resolutionJson: { ...seller?.ids, legacyPreserved: true, previewId },
          },
        })
      if (sources) {
        await db.acquisitionSource.deleteMany({ where: { collectionId, acquisitionRecordId: id } })
        await linkSources(db, collectionId, id, sources)
      }
      await db.auditLog.create({
        data: {
          collectionId,
          userId: ctx.user.id,
          action: 'UPDATE',
          entityType: 'PLANT_ACQUISITION_RECORD',
          entityId: id,
          summary: 'Reviewed purchase correction',
          metadata: JSON.stringify({
            previewId,
            reason: p.reason,
            prior,
            ...(potSize !== undefined ? { potSize } : {}),
          }),
        },
      })
      return { id }
    },
  }
}
export async function reviewCommerce(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  if (op === 'botany.purchases.pot.edit') {
    const p = s.potChange.parse(input)
    const current = await acquiredPot(db, p.collectionId, p.plantInstanceId)
    if (
      current.status !== 'RECORDED' ||
      current.view.id !== p.id ||
      current.view.version !== p.expectedVersion
    )
      return fail(409, 'review_purchase_links')
    if (!validPotChange(current, p.potSize, p.reconcile)) return fail(409, 'review_pot_size')
    const { view } = current
    const size = (value: string | null) => (value === null ? 'Unknown' : JSON.stringify(value))
    return {
      state: view,
      summary: [
        'Applies to every accession on this line · ' + view.plants.map((r) => r.plantId).join(', '),
        'Acquired pot · ' + size(view.potSize) + ' → ' + size(p.potSize),
        ...(view.hasReceiptLine
          ? ['Receipt line · ' + size(view.receiptPotSize) + ' → ' + size(p.potSize)]
          : []),
      ],
      warnings: [
        ...(view.conflict
          ? ['The two stored sizes disagree. Verify the original evidence before replacing both.']
          : []),
        'This corrects purchase history only. Current container, substrate and care history stay unchanged.',
      ],
      save: (previewId) => saveAcquiredPot(db, current, { ...p, userId: ctx.user.id, previewId }),
    }
  }
  if (op === 'botany.directory.edit') return directoryChange(db, ctx, input)
  if (op === 'botany.purchases.register') return register(db, ctx, s.purchase.parse(input))
  if (op === 'botany.purchases.correct') return correct(db, ctx, s.correction.parse(input))
  return fail(400, 'unknown_operation')
}
