import type { InspectionProfile, InspectionWatch } from '@prisma/client'
import {
  cadenceDueAt,
  resolveCadence,
  type Cadence,
  type CadenceOverride,
} from './care-cadences'

export const inspectionActivities = [
  'GENERAL_INSPECTION',
  'PEST_INSPECTION',
] as const
export const starters = [
  ['Establishment', 7, 14],
  ['Sensitive', 14, 14],
  ['Standard', 28, 28],
  ['Resilient', 42, 28],
] as const
type Assignment = {
  inspectionProfile: InspectionProfile | null
  inspectionAssignedAt: Date | null
}
type Plant = Assignment & {
  plantDefinition: Assignment & { careCadences: Cadence[] }
  careCadenceOverrides: CadenceOverride[]
  inspectionWatches: InspectionWatch[]
}
export const inspectionInclude = {
  inspectionProfile: true,
  inspectionWatches: { where: { endedAt: null } },
  careCadenceOverrides: true,
  plantDefinition: { include: { inspectionProfile: true, careCadences: true } },
} as const

export function inspectionCadence(
  activity: string,
  plant: Plant,
  now: Date,
  timezone?: string
) {
  const definition = plant.plantDefinition
  const base = resolveCadence(
    activity,
    definition.careCadences,
    plant.careCadenceOverrides
  )
  if (!inspectionActivities.some((a) => a === activity)) return base
  const owner = plant.careCadenceOverrides.some((c) => c.activity === activity)
    ? null
    : plant.inspectionProfile
    ? plant
    : definition.careCadences.some((c) => c.activity === activity)
    ? null
    : definition
  const profile = owner?.inspectionProfile
  const health = activity === inspectionActivities[0]
  const result = profile
    ? {
        status: 'SCHEDULED' as const,
        source:
          (owner === plant ? 'Instance' : 'Definition') +
          ' profile · ' +
          profile.name,
        activatedAt: owner?.inspectionAssignedAt,
        cadence: {
          activity,
          interval: health ? profile.health : profile.pest,
          unit: health ? profile.healthUnit : profile.pestUnit,
        },
      }
    : base
  const due = (c: Cadence | null) =>
    cadenceDueAt(now, c, timezone)?.getTime() ?? Infinity
  const watch = plant.inspectionWatches
    .filter(
      (w) =>
        !w.endedAt &&
        w.startsAt <= now &&
        (!w.endsAt || now < w.endsAt) &&
        (w.activity === activity || w.activity === 'BOTH')
    )
    .sort((a, b) => due(a) - due(b) || a.id.localeCompare(b.id))[0]
  if (!watch || due(watch) >= due(result.cadence)) return result
  return {
    status: 'SCHEDULED' as const,
    source: 'Temporary monitoring',
    activatedAt: watch.startsAt,
    cadence: { activity, interval: watch.interval, unit: watch.unit },
  }
}
