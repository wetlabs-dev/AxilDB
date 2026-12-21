import type { Prisma } from '@prisma/client'
import { reviewDigest } from './protocols/store'

import { validAcquiredPotSize } from './acquired-pot-size'

type DB = Prisma.TransactionClient

// A pot at acquisition belongs to the purchase line, never to a care event.
// Avoid selecting any price, vendor, address, notes, photos or other provenance.
export async function acquiredPot(db: DB, collectionId: string, plantInstanceId: string) {
  const records = await db.plantAcquisitionRecord.findMany({
    where: { collectionId, plantInstances: { some: { plantInstanceId } } },
    take: 2,
    select: {
      id: true,
      potSize: true,
      updatedAt: true,
      quantity: true,
      plantDefinitionId: true,
      plantDefinition: { select: { collectionId: true, isValidated: true } },
      acquisitionBatch: { select: { id: true, collectionId: true, status: true, updatedAt: true } },
      acquisitionBatchItem: {
        select: {
          id: true,
          acquisitionBatchId: true,
          plantDefinitionId: true,
          quantity: true,
          potSize: true,
          updatedAt: true,
        },
      },
      plantInstances: {
        take: 51,
        orderBy: { plantInstanceId: 'asc' },
        select: {
          id: true,
          plantInstance: {
            select: {
              id: true,
              plantId: true,
              collectionId: true,
              plantDefinitionId: true,
              status: true,
              updatedAt: true,
              _count: { select: { acquisitionRecordLinks: true } },
            },
          },
        },
      },
    },
  })
  if (!records.length) return { status: 'UNRECORDED' as const }
  const row = records[0],
    item = row.acquisitionBatchItem,
    batch = row.acquisitionBatch
  if (
    records.length !== 1 ||
    row.quantity > 50 ||
    row.quantity !== row.plantInstances.length ||
    (row.plantDefinition.collectionId !== collectionId &&
      !(row.plantDefinition.collectionId === null && row.plantDefinition.isValidated)) ||
    Boolean(item) !== Boolean(batch) ||
    (batch && (batch.collectionId !== collectionId || batch.status !== 'COMPLETED')) ||
    (item &&
      (item.acquisitionBatchId !== batch?.id ||
        item.plantDefinitionId !== row.plantDefinitionId ||
        item.quantity !== row.quantity)) ||
    row.plantInstances.some(
      ({ plantInstance: p }) =>
        p.collectionId !== collectionId ||
        p.status !== 'ACTIVE' ||
        p.plantDefinitionId !== row.plantDefinitionId ||
        p._count.acquisitionRecordLinks !== 1
    )
  )
    return { status: 'BLOCKED' as const }

  const version = await reviewDigest(db, ['acquired-pot', collectionId, plantInstanceId, row])
  const plants = row.plantInstances.map(({ plantInstance: p }) => ({ id: p.id, plantId: p.plantId }))
  const view = {
    id: row.id,
    version,
    plants,
    potSize: row.potSize,
    hasReceiptLine: !!item,
    receiptPotSize: item?.potSize ?? null,
    conflict: !!item && item.potSize !== row.potSize,
  }
  return { status: 'RECORDED' as const, row, view }
}
type Current = Extract<Awaited<ReturnType<typeof acquiredPot>>, { status: 'RECORDED' }>

export function validPotChange(current: Current, value: string | null, reconcile: boolean) {
  const { view } = current
  return (
    (value === null || validAcquiredPotSize(value)) &&
    reconcile === view.conflict &&
    (view.conflict || view.potSize !== value)
  )
}

export async function saveAcquiredPot(
  db: DB,
  current: Current,
  change: {
    userId: string
    collectionId: string
    reason: string
    potSize: string | null
    reconcile: boolean
    previewId?: string
  }
) {
  const { row, view } = current,
    item = row.acquisitionBatchItem
  const { userId, collectionId, reason, potSize, reconcile, previewId } = change
  if (!validPotChange(current, potSize, reconcile) || !reason.trim() || reason.length > 500)
    throw Error('Review the acquired pot size and the reason for this correction.')
  await db.plantAcquisitionRecord.update({
    where: { id: row.id, collectionId, updatedAt: row.updatedAt },
    data: { potSize, updatedAt: new Date() },
  })
  if (item)
    await db.acquisitionBatchItem.update({
      where: { id: item.id, updatedAt: item.updatedAt, createdAcquisitionRecordId: row.id },
      data: { potSize },
    })
  await db.auditLog.create({
    data: {
      collectionId,
      userId,
      action: 'UPDATE',
      entityType: 'PLANT_ACQUISITION_RECORD',
      entityId: row.id,
      summary: 'Corrected pot size at acquisition',
      metadata: JSON.stringify({
        previewId,
        reason,
        prior: view.potSize,
        priorReceipt: item?.potSize,
        potSize,
        reconcile,
        plants: view.plants.map((p) => p.id),
      }),
    },
  })
  return { id: row.id }
}
