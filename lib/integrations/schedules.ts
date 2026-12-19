import { filterAuthorizedCare } from '@/lib/protocols/authority'
import { activeProtocolCare } from '@/lib/inspections'
import type { Prisma } from '@prisma/client'
import {
  cadenceActivities,
  resolveInitialCareSchedule,
  validateCadenceState,
} from '../care-cadences'
import { configureDefinitionCadence } from '../care-cadence-service'
import { inspectionCadence } from '../inspections'
import { effectiveFertilizerAssignment } from '../fertilizers'
import { timeZoneForPreference, dateInputValue } from '../time'
import { fail } from './contracts'
import type { scheduleChange, scheduleQuery } from './audit-contracts'

type DB = Prisma.TransactionClient
type Input = ReturnType<typeof scheduleChange.parse>
function decision(p: Input) {
  const status =
    p.change === 'SET'
      ? 'SCHEDULED'
      : p.change === 'NOT_APPLICABLE'
      ? p.change
      : 'NOT_SCHEDULED'
  if (p.target === 'DEFINITION' && p.change === 'DISABLE')
    return fail(400, 'use_clear_for_default')
  try {
    validateCadenceState(p.activity, status, p.interval, p.unit)
  } catch {
    return fail(400, 'invalid_schedule')
  }
  return {
    activity: p.activity,
    status,
    interval: p.interval ?? null,
    unit: p.unit ?? null,
  }
}
function override(p: Input) {
  const { activity, interval, unit } = decision(p)
  return {
    activity,
    interval,
    unit,
    mode:
      p.change === 'SET'
        ? 'OVERRIDE'
        : p.change === 'DISABLE'
        ? 'DISABLED'
        : 'NOT_APPLICABLE',
  }
}
export async function inspectSchedule(
  db: DB,
  userId: string,
  p: Input | ReturnType<typeof scheduleQuery.parse>,
  proposedLastCompletion?: Date
) {
  const { collectionId, activity, targetId } = p
  const change = 'change' in p ? p : null
  const next = change ? decision(change) : null
  const byDefinition = p.target === 'DEFINITION'
  const now = new Date(),
    timezone = timeZoneForPreference(
      await db.emailPreference.findUnique({ where: { userId } })
    )
  const { event, task } = cadenceActivities.find(
    (a) => a.activity === activity
  )!
  const definition = await db.plantDefinition.findFirst({
    where: {
      collectionId,
      ...(byDefinition
        ? { id: targetId }
        : {
            instances: {
              some: { id: targetId, collectionId, status: 'ACTIVE' },
            },
          }),
    },
    select: {
      id: true,
      updatedAt: true,
      inspectionProfile: true,
      inspectionAssignedAt: true,
      careCadences: { where: { activity } },
      husbandryGuide: { include: { fertilizerRecipe: true } },
    },
  })
  if (!definition) return fail(404, 'target_unavailable')
  const plants = await db.plantInstance.findMany({
    where: {
      collectionId,
      status: 'ACTIVE',
      plantDefinitionId: definition.id,
      ...(byDefinition ? {} : { id: targetId }),
    },
    orderBy: { id: 'asc' },
    take: 51,
    select: {
      id: true,
      plantId: true,
      updatedAt: true,
      createdAt: true,
      propagationDate: true,
      acquisitionDate: true,
      inspectionProfile: true,
      inspectionAssignedAt: true,
      inspectionWatches: { where: { endedAt: null }, orderBy: { id: 'asc' } },
      protocolEnrollments: activeProtocolCare, careCadenceOverrides: { where: { activity } },
      careAdjustments: {
        where: { collectionId, taskType: task },
        orderBy: { id: 'asc' },
      },
      husbandryOverride: { include: { fertilizerRecipe: true } },
    },
  })
  await filterAuthorizedCare(db,collectionId,plants)
  if (plants.length > 50) return fail(422, 'impact_too_large')
  const history = await db.plantCareEvent.groupBy({
    by: ['plantInstanceId'],
    where: {
      collectionId,
      eventType: event,
      plantInstanceId: { in: plants.map((v) => v.id) },
    },
    _max: { performedAt: true },
    orderBy: { plantInstanceId: 'asc' },
  })
  if (
    (definition.inspectionProfile &&
      definition.inspectionProfile.collectionId !== collectionId) ||
    plants.some(
      (plant) =>
        plant.inspectionProfile &&
        plant.inspectionProfile.collectionId !== collectionId
    )
  )
    return fail(404, 'profile_unavailable')
  const current = definition.careCadences[0]
  const defaults = current
    ? { status: current.status, interval: current.interval, unit: current.unit }
    : null
  const summary = [
    activity + ' · ' + p.target + ' · ' + targetId,
    'Current default · ' + JSON.stringify(defaults),
  ]
  const items = plants.map((plant) => {
    const adjustment = plant.careAdjustments[0]
    const lastCompleted = proposedLastCompletion ?? history.find((h) => h.plantInstanceId === plant.id)
      ?._max.performedAt
    const hasRecipe = Boolean(
      effectiveFertilizerAssignment(
        definition.husbandryGuide,
        plant.husbandryOverride
      ).recipe?.active
    )
    const old = plant.careCadenceOverrides[0]
    const calculate = (proposed: boolean) => {
      const rows =
        proposed && byDefinition && change && next
          ? change.change === 'CLEAR'
            ? []
            : [
                {
                  ...next,
                  activatedAt:
                    current?.status === 'SCHEDULED' ? current.activatedAt : now,
                },
              ]
          : definition.careCadences
      const overrides =
        proposed && !byDefinition && change
          ? change.change === 'CLEAR'
            ? []
            : [
                {
                  ...override(change),
                  activatedAt: old?.mode === 'OVERRIDE' ? old.activatedAt : now,
                },
              ]
          : plant.careCadenceOverrides
      const resolved = inspectionCadence(
        activity,
        {
          ...plant,
          careCadenceOverrides: overrides,
          plantDefinition: { ...definition, careCadences: rows },
        },
        now,
        timezone
      )
      const { dueAt, basis } = resolveInitialCareSchedule({
        ...resolved,
        lastCompleted,
        lifecycleDate: plant.propagationDate || plant.acquisitionDate,
        createdAt: plant.createdAt,
        initialAnchorAt: adjustment?.initialAnchorAt,
        nextDueAt: adjustment?.nextDueAt,
        snoozedUntil: adjustment?.snoozedUntil,
        disabled: adjustment?.disabled,
        hasRecipe,
        timezone,
      })
      return {
        status: resolved.status,
        source: resolved.source,
        interval: resolved.cadence?.interval ?? null,
        unit: resolved.cadence?.unit ?? null,
        dueDate: dueAt ? dateInputValue(dueAt, timezone) : null,
        basis,
      }
    }
    const effective = calculate(false)
    if (change) {
      const after = calculate(true)
      if (
        activity === 'FERTILIZING' &&
        change.change === 'SET' &&
        !hasRecipe &&
        (!byDefinition || !old)
      )
        return fail(409, 'fertilizer_recipe_required')
      summary.push(
        plant.plantId +
          ' (' +
          plant.id +
          ') ' +
          (old && byDefinition ? 'Override preserved · ' : '') +
          JSON.stringify(effective) +
          ' → ' +
          JSON.stringify(after)
      )
    }
    return {
      id: plant.id,
      plantId: plant.plantId,
      override: old
        ? { status: old.mode, interval: old.interval, unit: old.unit }
        : null,
      effective,
    }
  })
  return {
    lastCompleted: history[0]?._max.performedAt,
    result: {
      definitionId: definition.id,
      activity,
      timezone,
      defaults,
      items,
    },
    summary,
    state: [definition, plants, history, summary, timezone],
  }
}
export async function applySchedule(db: DB, p: Input) {
  if (p.target === 'DEFINITION') {
    await configureDefinitionCadence(db, {
      definitionId: p.targetId,
      ...decision(p),
    })
  } else {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(186104, 1)`
    const key = { plantInstanceId: p.targetId, activity: p.activity }
    const where = { plantInstanceId_activity: key }
    if (p.change === 'CLEAR')
      await db.plantInstanceCareCadenceOverride.deleteMany({ where: key })
    else {
      const old = await db.plantInstanceCareCadenceOverride.findUnique({
        where,
      })
      const data = {
        ...override(p),
        activatedAt:
          old?.mode === 'OVERRIDE' && p.change === 'SET'
            ? old.activatedAt
            : new Date(),
      }
      await db.plantInstanceCareCadenceOverride.upsert({
        where,
        create: { ...key, ...data },
        update: data,
      })
    }
  }
  return { id: p.targetId }
}
