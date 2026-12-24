import type { Prisma } from '@prisma/client'
import { resolveCadence, type CadenceOverride } from '../care-cadences'
import { inspectionCadence } from '../inspections'
import type { DB } from './store'

const routineSelection = (collectionId: string) =>
  ({
    id: true,
    plantId: true,
    currentLocation: { select: { id: true, collectionId: true, name: true } },
    inspectionProfile: true,
    inspectionAssignedAt: true,
    inspectionWatches: { where: { endedAt: null } },
    careCadenceOverrides: true,
    currentSubstrate: {
      select: {
        collectionId: true,
        substrateMode: true,
        recipeVersion: {
          select: {
            id: true,
            collectionId: true,
            versionNumber: true,
            recipe: { select: { name: true, collectionId: true } },
          },
        },
      },
    },
    plantDefinition: {
      select: {
        inspectionProfile: true,
        inspectionAssignedAt: true,
        careCadences: true,
        substrateRecommendations: {
          where: {
            collectionId,
            suitability: 'RECOMMENDED',
            recipeVersion: {
              collectionId,
              status: 'ACTIVE',
              activeForRecipe: { collectionId, archivedAt: null },
              recipe: { collectionId, archivedAt: null },
            },
          },
          orderBy: [{ rank: 'asc' }, { id: 'asc' }],
          take: 2,
          select: {
            rank: true,
            recipeVersion: {
              select: {
                id: true,
                versionNumber: true,
                recipe: { select: { name: true } },
              },
            },
          },
        },
      },
    },
  } satisfies Prisma.PlantInstanceSelect)
type Source = Prisma.PlantInstanceGetPayload<{ select: ReturnType<typeof routineSelection> }>
type Settings = Omit<Source, 'careCadenceOverrides'> & { careCadenceOverrides: CadenceOverride[] }

// Never include protocolEnrollments here. Routine settings must exclude every
// workflow contribution, including those from other concurrent enrollments.
export async function routineContexts(db: DB, collectionId: string, ids: string[], now: Date, zone: string) {
  if (ids.length > 100) throw Error('Review at most 100 accessions.')
  const rows = await db.plantInstance.findMany({
    where: { collectionId, id: { in: ids }, plantDefinition: { collectionId } },
    select: routineSelection(collectionId),
  })
  if (rows.length !== ids.length) throw Error('Review the accession and its definition in this collection.')
  return summarize(collectionId, rows, now, zone)
}

// Only the proposed purchase supplies the accession fields. Read definitions,
// active recipes and locations from this collection using the normal selectors.
export type IncomingPlant = {
  id: string
  plantId: string
  plantDefinitionId: string
  currentLocationId: string | null
  substrate: { mode: string; recipeVersionId?: string | null }
  overrides: CadenceOverride[]
}
export async function incomingContexts(
  db: DB,
  collectionId: string,
  plants: IncomingPlant[],
  now: Date,
  zone: string
) {
  const select = routineSelection(collectionId)
  const definitions = await db.plantDefinition.findMany({
    where: { collectionId, id: { in: plants.map((p) => p.plantDefinitionId) } },
    select: { id: true, ...select.plantDefinition.select },
  })
  const locations = await db.location.findMany({
    where: {
      collectionId,
      status: 'ACTIVE',
      id: { in: plants.flatMap((p) => (p.currentLocationId ? [p.currentLocationId] : [])) },
    },
    select: select.currentLocation.select,
  })
  const versions = await db.substrateRecipeVersion.findMany({
    where: {
      collectionId,
      status: 'ACTIVE',
      id: { in: plants.flatMap((p) => (p.substrate.recipeVersionId ? [p.substrate.recipeVersionId] : [])) },
    },
    select: select.currentSubstrate.select.recipeVersion.select,
  })
  const rows = plants.map((p) => {
    const plantDefinition = definitions.find((d) => d.id === p.plantDefinitionId)
    const currentLocation = locations.find((l) => l.id === p.currentLocationId) ?? null
    const recipeVersion = versions.find((v) => v.id === p.substrate.recipeVersionId) ?? null
    if (
      !plantDefinition ||
      (p.currentLocationId && !currentLocation) ||
      (p.substrate.mode === 'RECIPE') !== !!recipeVersion
    )
      throw Error('Review incoming accession settings.')
    return {
      id: p.id,
      plantId: p.plantId,
      plantDefinition,
      currentLocation,
      currentSubstrate: { collectionId, substrateMode: p.substrate.mode, recipeVersion },
      inspectionProfile: null,
      inspectionAssignedAt: null,
      inspectionWatches: [],
      careCadenceOverrides: p.overrides,
    }
  })
  return summarize(collectionId, rows, now, zone)
}

function summarize(collectionId: string, rows: Settings[], now: Date, zone: string) {
  return new Map(
    rows.map((row) => {
      const def = row.plantDefinition
      const substrate = row.currentSubstrate
      const version = substrate?.recipeVersion
      for (const ref of [
        row.currentLocation,
        def.inspectionProfile,
        row.inspectionProfile,
        substrate,
        version,
        version?.recipe,
      ]) {
        if (ref && ref.collectionId !== collectionId)
          throw Error('Review the accession’s collection references.')
      }
      const [first, second] = def.substrateRecommendations
      const recommended = first && first.rank !== second?.rank ? first.recipeVersion : null
      const profile = (value: typeof row.inspectionProfile) =>
        value
          ? {
              id: value.id,
              name: value.name,
              version: value.version,
              archived: value.archived,
            }
          : null
      const summary = (result: ReturnType<typeof inspectionCadence>) => ({
        status: result.status,
        source: result.source,
        cadence: result.cadence,
      })
      const recipe = (v: typeof recommended) =>
        v ? { id: v.id, name: v.recipe.name, version: v.versionNumber } : null
      return [
        row.id,
        {
          plantId: row.plantId,
          location: row.currentLocation
            ? { id: row.currentLocation.id, name: row.currentLocation.name }
            : null,
          substrateMode: substrate?.substrateMode ?? null,
          current: recipe(version ?? null),
          recommended: recipe(recommended),
          recommendationAmbiguous: !!first && !recommended,
          accessionProfile: profile(row.inspectionProfile),
          definitionProfile: profile(def.inspectionProfile),
          definitionWatering: summary(resolveCadence('WATERING', def.careCadences)),
          watering: summary(resolveCadence('WATERING', def.careCadences, row.careCadenceOverrides)),
          health: summary(inspectionCadence('GENERAL_INSPECTION', row, now, zone)),
          pest: summary(inspectionCadence('PEST_INSPECTION', row, now, zone)),
        },
      ] as const
    })
  )
}
export type RoutineContext = Awaited<ReturnType<typeof routineContexts>> extends Map<string, infer T>
  ? T
  : never
