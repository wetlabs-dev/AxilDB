import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { inspectionActivities } from './inspections'

// Bind the review to affected accessions, explicit overrides and existing assignments.
export async function profileImpact(
  tx: Prisma.TransactionClient,
  collectionId: string,
  id: string
) {
  const where = { collectionId, inspectionProfileId: id }
  const filter = {
    where: { activity: { in: [...inspectionActivities] } },
    orderBy: { activity: 'asc' as const },
  }
  const definitions = await tx.plantDefinition.findMany({
    where,
    orderBy: { id: 'asc' },
    select: { id: true, careCadences: filter },
  })
  const plants = await tx.plantInstance.findMany({
    where: {
      collectionId,
      status: 'ACTIVE',
      OR: [
        { inspectionProfileId: id },
        {
          inspectionProfileId: null,
          plantDefinitionId: { in: definitions.map((d) => d.id) },
        },
      ],
    },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      plantId: true,
      plantDefinitionId: true,
      inspectionProfileId: true,
      careCadenceOverrides: filter,
      inspectionWatches: {
        where: { endedAt: null },
        select: { id: true },
        orderBy: { id: 'asc' },
      },
    },
  })
  const targets = plants.map((p) => ({
    plantId: p.plantId,
    activities: inspectionActivities.filter(
      (activity) =>
        !p.careCadenceOverrides.some((c) => c.activity === activity) &&
        (p.inspectionProfileId ||
          !definitions
            .find((d) => d.id === p.plantDefinitionId)
            ?.careCadences.some((c) => c.activity === activity))
    ),
  }))
  return {
    targets,
    definitions: definitions.length,
    hash: createHash('sha256')
      .update(JSON.stringify([definitions, plants]))
      .digest('hex'),
  }
}
