import { visiblePlans } from './protocols/plan-scope'
import type { Prisma } from '@prisma/client'
import type { z } from 'zod'
import { issueCatalog } from './issue-catalog'
import { issueInput, monitoringInput } from './issue-contracts'

type Tx = Prisma.TransactionClient
type Links = {
  photoId?: string
  treatmentId?: string
  eventIds?: string[]
  observedAt?: Date
}
export const openStatuses = ['Open', 'Monitoring', 'Recurring']
export const plantPhoto = (collectionId: string, entityId: string) => ({
  collectionId,
  entityId,
  entityType: 'PLANT_INSTANCE',
  moderationStatus: 'APPROVED',
  nsfwFlagged: false,
})
export async function observeIssue(
  tx: Tx,
  userId: string,
  input: z.infer<typeof issueInput>,
  links: Links = {}
) {
  const {
    collectionId,
    plantInstanceId,
    title,
    issueId,
    version,
    status,
    ...details
  } = issueInput.parse(input)
  const plant = { id: plantInstanceId, collectionId, status: 'ACTIVE' }
  await tx.$queryRaw`SELECT id FROM "PlantInstance" WHERE id=${plantInstanceId} AND "collectionId"=${collectionId} FOR UPDATE`
  await tx.plantInstance.findFirstOrThrow({
    where: plant,
    select: { id: true },
  })
  const { photoId, treatmentId, eventIds = [], observedAt = new Date() } = links
  if (observedAt > new Date())
    throw new Error('Choose an observation date through today.')
  if (photoId)
    await tx.photo.findFirstOrThrow({
      where: { ...plantPhoto(collectionId, plantInstanceId), id: photoId },
      select: { id: true },
    })
  if (treatmentId)
    await tx.treatmentPlan.findFirstOrThrow({
      where: { ...visiblePlans(userId), collectionId, plantInstanceId, id: treatmentId },
      select: { id: true },
    })
  if (
    eventIds.length &&
    (await tx.plantCareEvent.count({
      where: { collectionId, plantInstanceId, id: { in: eventIds } },
    })) !== eventIds.length
  )
    throw new Error('Invalid care link.')
  if (
    openStatuses.includes(status) &&
    (await tx.plantIssue.findFirst({
      where: {
        plantInstanceId,
        title: { equals: title, mode: 'insensitive' },
        status: { in: openStatuses },
        ...(issueId ? { id: { not: issueId } } : {}),
      },
    }))
  )
    throw new Error('Update the existing issue for this plant.')
  const category =
    Object.keys(issueCatalog).find((k) => issueCatalog[k].includes(title)) ||
    'Other'
  if (!!issueId !== !!version || (!issueId && status !== 'Open'))
    throw new Error('Check the issue version and status.')
  const issue = issueId
    ? await tx.plantIssue.update({
        where: { id: issueId, plantInstanceId, version, title },
        data: { status, version: { increment: 1 } },
      })
    : await tx.plantIssue.create({
        data: { plantInstanceId, title, category, status },
      })
  await tx.issueObservation.create({
    data: {
      ...details,
      issueId: issue.id,
      userId,
      status,
      observedAt,
      eventIds,
      photoId,
      treatmentId,
    },
  })
  await tx.auditLog.create({
    data: {
      collectionId,
      userId,
      action: issueId ? 'UPDATE' : 'CREATE',
      entityType: 'PLANT_ISSUE',
      entityId: issue.id,
      summary: status,
      metadata: JSON.stringify({ version: issue.version }),
    },
  })
  return { id: issue.id, version: issue.version }
}

export async function startMonitoring(
  tx: Tx,
  userId: string,
  input: z.infer<typeof monitoringInput>
) {
  const {
    collectionId,
    plantInstanceId,
    activity,
    interval,
    unit,
    reason,
    issueId,
    ...dates
  } = monitoringInput.parse(input)
  const startsAt = new Date(dates.startsAt),
    endsAt = dates.endsAt ? new Date(dates.endsAt) : undefined,
    reviewAt = dates.reviewAt ? new Date(dates.reviewAt) : undefined
  if (
    (endsAt && endsAt <= startsAt) ||
    (reviewAt && (reviewAt < startsAt || (endsAt && reviewAt >= endsAt)))
  )
    throw new Error('Check monitoring dates.')
  await tx.plantInstance.findFirstOrThrow({
    where: { id: plantInstanceId, collectionId, status: 'ACTIVE' },
    select: { id: true },
  })
  if (issueId)
    await tx.plantIssue.findFirstOrThrow({
      where: { id: issueId, plantInstanceId },
    })
  const watch = await tx.inspectionWatch.create({
    data: {
      plantInstanceId,
      startsAt,
      endsAt,
      reviewAt,
      interval,
      unit,
      activity,
      reason,
      issueId,
    },
  })
  await tx.auditLog.create({
    data: {
      collectionId,
      userId,
      entityType: 'INSPECTION',
      entityId: watch.id,
      action: 'watch',
      metadata: JSON.stringify(watch),
    },
  })
  return { id: watch.id }
}
