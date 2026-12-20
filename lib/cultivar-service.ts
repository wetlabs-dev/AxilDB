import type { Prisma } from '@prisma/client'
import { normalizePlantDefinitionIdentity } from './plant-identity'
import { activeParent } from './botanical-lifecycle'

type DB = Prisma.TransactionClient
type Candidate = {
  collectionId: string
  plantInstanceId: string
  cultivarName: string
}
// Review the complete bounded record. Filtering observations before the
// decision could hide contradictory results or a changed parent.
export const sportEvidence = {
  take: 101,
  orderBy: { id: 'asc' },
  select: {
    id: true,
    generationNumber: true,
    propagatedTrue: true,
    propagationEventId: true,
    propagationEvent: {
      select: {
        id: true,
        collectionId: true,
        method: true,
        successStatus: true,
        updatedAt: true,
        parents: {
          take: 3,
          orderBy: { id: 'asc' },
          select: {
            id: true,
            parentPlantInstanceId: true,
            parentRole: true,
            parentPlantInstance: { select: { collectionId: true } },
          },
        },
        children: {
          take: 51,
          orderBy: { id: 'asc' },
          select: {
            childPlantInstanceId: true,
            childPlantInstance: { select: { collectionId: true } },
          },
        },
      },
    },
  },
} as const

export async function cultivarEvidence(db: DB, data: Candidate) {
  const { collectionId, plantInstanceId, cultivarName } = data
  const plant = await db.plantInstance.findFirstOrThrow({
    where: {
      collectionId,
      id: plantInstanceId,
      status: 'ACTIVE',
      isSportCandidate: true,
      sportStatus: { notIn: ['REGISTERED', 'REVERTED'] },
      plantDefinition: { collectionId },
    },
    select: {
      id: true,
      plantId: true,
      updatedAt: true,
      sportStatus: true,
      plantDefinition: {
        select: {
          id: true,
          updatedAt: true,
          genus: true,
          species: true,
          hybridNotation: true,
          authority: true,
          inspectionProfileId: true,
        },
      },
      sportRecords: sportEvidence,
    },
  })
  const positive = plant.sportRecords.filter((r) => r.propagatedTrue)
  if (
    plant.sportRecords.length > 100 ||
    plant.sportRecords.some(
      ({ propagatedTrue, propagationEvent: e }) =>
        !propagatedTrue ||
        e.collectionId !== collectionId ||
        e.successStatus === 'FAILED' ||
        e.method === 'SEED' ||
        e.parents.length !== 1 ||
        e.parents[0].parentPlantInstanceId !== plantInstanceId ||
        e.parents[0].parentRole !== 'SOURCE_PARENT' ||
        !e.children.length ||
        e.children.length > 50 ||
        e.children.some(
          (c) =>
            c.childPlantInstance.collectionId !== collectionId ||
            c.childPlantInstanceId === plantInstanceId
        )
    ) ||
    !(
      positive.some((r) => r.generationNumber >= 3) ||
      new Set(positive.map((r) => r.propagationEventId)).size >= 3
    )
  )
    throw new Error('Review the propagation evidence')
  const duplicate = await db.plantDefinition.findFirst({
    where: {
      collectionId,
      genus: { equals: plant.plantDefinition.genus, mode: 'insensitive' },
      cultivarName: { equals: cultivarName, mode: 'insensitive' },
    },
    select: { id: true },
  })
  if (duplicate)
    throw new Error(
      'Review a potential duplicate cultivar before creating another definition.'
    )
  return plant
}
export async function promoteCultivar(
  db: DB,
  userId: string,
  data: Candidate,
  extras: {
    authority?: string
    description?: string
    taxonomicAuthorityId?: string
    cultivarRegistrationNumber?: string
    previewId?: string
  } = {}
) {
  const { collectionId, plantInstanceId, cultivarName } = data
  if (!cultivarName?.trim() || cultivarName.length > 120)
    throw new Error('Specify a cultivar name.')
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
    'care-calendar:' + collectionId
  },0))`
  await activeParent(db, collectionId, plantInstanceId)
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
    'cultivar:' + collectionId
  },0))`
  const plant = await cultivarEvidence(db, data)
  const previous = plant.plantDefinition
  if (extras.taxonomicAuthorityId)
    await db.taxonomicAuthority.findFirstOrThrow({
      where: { id: extras.taxonomicAuthorityId, collectionId },
    })
  const identity = normalizePlantDefinitionIdentity({
    genus: previous.genus,
    species: previous.species,
    cultivarName,
  })
  if (identity.identificationStatus !== 'IDENTIFIED')
    throw new Error('Resolve the plant identity before promotion.')
  const def = await db.plantDefinition.create({
    data: {
      ...identity,
      collectionId,
      cultivarName,
      hybridNotation: previous.hybridNotation,
      authority: extras.authority ?? previous.authority,
      description: extras.description,
      cultivarRegistrationNumber: extras.cultivarRegistrationNumber,
      taxonomicAuthorityId: extras.taxonomicAuthorityId,
      taxonomicAuthoritySource: extras.taxonomicAuthorityId ? 'MANUAL' : 'AUTO',
    },
  })
  await db.plantInstance.update({
    where: { id: plantInstanceId, collectionId },
    data: {
      plantDefinitionId: def.id,
      sportStatus: 'STABLE',
      isSportCandidate: false,
    },
  })
  await db.auditLog.create({
    data: {
      collectionId,
      userId,
      action: 'PROMOTE_CULTIVAR',
      entityId: plantInstanceId,
      entityType: 'PLANT_INSTANCE',
      summary: 'Created a cultivar definition after evidence review',
      metadata: JSON.stringify({
        previousDefinitionId: previous.id,
        definitionId: def.id,
        previousSportStatus: plant.sportStatus,
        previewId: extras.previewId,
        evidence: plant.sportRecords.map((r) => r.id),
      }),
    },
  })
  return def.id
}
