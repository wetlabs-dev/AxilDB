import { Prisma, type PlantCareAdjustment } from '@prisma/client'

// Expand selections before review. The integration caller supplies exact pairs, never a Cartesian product.
export async function saveScheduleSync(
  tx: Prisma.TransactionClient,
  {
    collectionId,
    userId,
    email,
    locationId,
    includeNested,
    targetDueAt,
    timezone,
    careTypes,
    syncCadence,
    createMissing,
    cadenceDays,
    notes,
    targets,
    adjustmentByKey,
  }: {
    collectionId: string
    userId: string
    email: string
    locationId: string | null
    includeNested: boolean
    targetDueAt: Date
    timezone: string
    careTypes: string[]
    syncCadence: boolean
    createMissing: boolean
    cadenceDays: number
    notes: string | null
    targets: { plant: { id: string }; careType: string }[]
    adjustmentByKey: Map<string, PlantCareAdjustment>
  }
) {
  const createdBatch = await tx.careScheduleSyncBatch.create({
    data: {
      collectionId: collectionId,
      createdByUserId: userId,
      locationId,
      includeNested,
      targetDueAt,
      timezone,
      selectedCareTypesJson: careTypes as unknown as Prisma.InputJsonValue,
      mode: syncCadence ? 'ALIGN_NEXT_DUE_AND_CADENCE' : 'ALIGN_NEXT_DUE',
      createMissing,
      syncCadence,
      cadenceDays: syncCadence ? cadenceDays : null,
      notes: notes,
    },
  })
  for (const { plant, careType } of targets) {
    const existing = adjustmentByKey.get(`${plant.id}:${careType}`)
    if (!existing && !createMissing) {
      await tx.careScheduleSyncItem.create({
        data: {
          batchId: createdBatch.id,
          collectionId: collectionId,
          plantInstanceId: plant.id,
          careType,
          action: 'SKIPPED',
          skipReason:
            'Missing schedule and create missing schedules was disabled.',
        },
      })
      continue
    }
    const adjustedDueAt = targetDueAt
    await tx.plantCareAdjustment.upsert({
      where: {
        collectionId_plantInstanceId_taskType: {
          collectionId: collectionId,
          plantInstanceId: plant.id,
          taskType: careType,
        },
      },
      create: {
        collectionId: collectionId,
        plantInstanceId: plant.id,
        userId: userId,
        taskType: careType,
        nextDueAt: adjustedDueAt,
        cadenceOverrideDays: syncCadence ? cadenceDays : null,
        disabled: false,
        notes: `Care schedule synced by ${email}.`,
      },
      update: {
        userId: userId,
        nextDueAt: adjustedDueAt,
        ...(syncCadence ? { cadenceOverrideDays: cadenceDays } : {}),
        disabled: false,
        snoozedUntil: null,
      },
    })
    await tx.careScheduleSyncItem.create({
      data: {
        batchId: createdBatch.id,
        collectionId: collectionId,
        plantInstanceId: plant.id,
        careType,
        previousDueAt: existing?.nextDueAt || null,
        newDueAt: adjustedDueAt,
        previousCadenceJson: existing?.cadenceOverrideDays
          ? { cadenceOverrideDays: existing.cadenceOverrideDays }
          : Prisma.JsonNull,
        newCadenceJson: syncCadence
          ? { cadenceOverrideDays: cadenceDays }
          : Prisma.JsonNull,
        action: existing ? 'UPDATED' : 'CREATED',
      },
    })
  }
  return createdBatch
}
