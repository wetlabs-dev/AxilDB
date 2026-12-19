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
export const activeProtocolCare = {
  where: { status:'ACTIVE', endedAt:null },
  select: { id:true, visits:{where:{exitedAt:null},select:{contributions:{
    where:{endsAt:null},select:{dimension:true,value:true,startsAt:true}
  }}}}
} as const

type Plant = Assignment & {
  protocolEnrollments?: Array<{visits:Array<{contributions:Array<{dimension:string;value:unknown;startsAt:Date}>}>}>
  plantDefinition: Assignment & { careCadences: Cadence[] }
  careCadenceOverrides: CadenceOverride[]
  inspectionWatches: InspectionWatch[]
}
export const inspectionInclude = {
  protocolEnrollments: activeProtocolCare,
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
  const contribution=plant.protocolEnrollments?.flatMap(e=>e.visits.flatMap(v=>v.contributions))
    .filter(c=>c.startsAt<=now && (c.dimension===activity ||
      (c.dimension==='PROFILE'&&inspectionActivities.some(a=>a===activity))))
    .sort((a,b)=>+a.startsAt-+b.startsAt)[0]
  const value=contribution?.value as {interval?:number;profile?:InspectionProfile}|undefined
  const health = activity === inspectionActivities[0]
  const profileValue=value?.profile
  const temporary=contribution && value ? {
    status:'SCHEDULED' as const, source:'Workflow', activatedAt:contribution.startsAt,
    cadence:{activity,interval:profileValue?(health?profileValue.health:profileValue.pest):value.interval!,
      unit:profileValue?(health?profileValue.healthUnit:profileValue.pestUnit):'DAY'}
  }:null
  const base = temporary ?? resolveCadence(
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
  const result = temporary ?? (profile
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
    : base)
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
