import { filterAuthorizedCare } from '@/lib/protocols/authority'
import { activeProtocolCare } from '@/lib/inspections'
import type { Prisma } from '@prisma/client'
import {
  cadenceActivities,
  resolveInitialCareSchedule,
  validateCadenceState,
} from '../care-cadences'
import {
  configureDefinitionCadence,
  reconcileCareAdjustment,
} from '../care-cadence-service'
import { inspectionCadence } from '../inspections'
import { effectiveFertilizerAssignment } from '../fertilizers'
import { parseDateLocal, timeZoneForPreference, dateInputValue } from '../time'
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
export function override(p: Input) {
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
  proposedLastCompletion?: Date,
  projected?: { plantDefinitionId: string; plantId: string; acquisitionDate: Date }
) {
  const { collectionId, activity, targetId } = p
  const change = 'change' in p ? p : null
  const next = change ? decision(change) : null
  const byDefinition = p.target === 'DEFINITION'
  if (projected && (byDefinition || proposedLastCompletion || targetId !== 'new-accession'))
    return fail(400, 'invalid_schedule_projection')
  const now = new Date(),
    timezone = timeZoneForPreference(
      await db.emailPreference.findUnique({ where: { userId } })
    )
  if (
    change?.initialDate !== undefined &&
    (byDefinition || !['CLEAR', 'SET'].includes(change.change))
  )
    return fail(400, 'invalid_initial_date')
  const initial = change?.initialDate
    ? parseDateLocal(change.initialDate, timezone)
    : null
  if (
    change?.initialDate &&
    (!initial || dateInputValue(initial, timezone) !== change.initialDate)
  )
    return fail(400, 'invalid_initial_date')
  const { event, task } = cadenceActivities.find(
    (a) => a.activity === activity
  )!
  const definition = await db.plantDefinition.findFirst({
    where: {
      collectionId,
      ...(projected
        ? { id: projected.plantDefinitionId }
        : byDefinition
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
  const plants = projected ? [] : await db.plantInstance.findMany({
    where: {
      collectionId,
      status: 'ACTIVE',
      plantDefinitionId: definition.id,
      ...(byDefinition ? {} : { id: targetId }),
    },
    orderBy: { id: 'asc' },
    take: 501,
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
      protocolEnrollments: {
        ...activeProtocolCare,
        orderBy: { id: 'asc' },
        select: {
          id: true,
          visits: {
            where: { exitedAt: null },
            orderBy: { id: 'asc' },
            select: {
              contributions: {
                where: { endsAt: null },
                select: {
                  id: true,
                  dimension: true,
                  value: true,
                  startsAt: true,
                },
                orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
              },
            },
          },
        },
      },
      careCadenceOverrides: { where: { activity } },
      careAdjustments: {
        where: { collectionId, taskType: task },
        orderBy: { id: 'asc' },
      },
      husbandryOverride: { include: { fertilizerRecipe: true } },
    },
  })
  // No new row is written during preview. Model the exact purchase defaults,
  // then require matching schedule evidence on the saved accession at commit.
  if (projected) {
    plants.push({
      id: targetId, plantId: projected.plantId,
      acquisitionDate: projected.acquisitionDate, propagationDate: null,
      createdAt: now, updatedAt: now,
      inspectionProfile: null, inspectionAssignedAt: null, inspectionWatches: [],
      protocolEnrollments: [], careCadenceOverrides: [], careAdjustments: [], husbandryOverride: null,
    })
  } else await filterAuthorizedCare(db, collectionId, plants)
  // Resolve ties across different visits in the same order as queueCareSettings.
  for (const plant of plants)
    plant.protocolEnrollments.sort((a, b) => {
      const first = (row: typeof a) =>
        row.visits
          .flatMap((v) => v.contributions)
          .filter(
            (c) =>
              c.dimension === activity ||
              (c.dimension === 'PROFILE' && activity.endsWith('_INSPECTION'))
          )[0]
      const x = first(a),
        y = first(b)
      return x && y
        ? +x.startsAt - +y.startsAt || x.id.localeCompare(y.id)
        : x
        ? -1
        : y
        ? 1
        : a.id.localeCompare(b.id)
    })
  if (plants.length > 500) return fail(422, 'impact_too_large')
  const history = projected ? [] : await db.plantCareEvent.groupBy({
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
  if (change && !byDefinition)
    summary.push(
      'Reset legacy cadence and disabled flags.' +
        (['DISABLE', 'NOT_APPLICABLE'].includes(change.change)
          ? ' Clear pending dates and snoozes.'
          : change.initialDate === undefined
          ? ' Preserve pending dates and snoozes.'
          : ' Initial due date · ' + (change.initialDate ?? 'clear'))
    )
  if(change&&activity==='FERTILIZING') summary.push('Fertilizer pause settings and legacy intervals stay unchanged. Review those separately.')
  const items = plants.map((plant) => {
    const adjustment = plant.careAdjustments[0]
    const lastCompleted =
      proposedLastCompletion ??
      history.find((h) => h.plantInstanceId === plant.id)?._max.performedAt
    const assignment = effectiveFertilizerAssignment(
      definition.husbandryGuide,
      plant.husbandryOverride
    )
    if (assignment.recipe && assignment.recipe.collectionId !== collectionId)
      return fail(404, 'recipe_unavailable')
    const hasRecipe = Boolean(
      !assignment.paused &&
        assignment.recipe?.active &&
        !assignment.recipe.archivedAt &&
        !assignment.recipe.draft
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
      const reset = proposed && !byDefinition && change
      const disabled =
        reset && ['DISABLE', 'NOT_APPLICABLE'].includes(change.change)
      const { dueAt, basis } = resolveInitialCareSchedule({
        ...resolved,
        lastCompleted,
        lifecycleDate: plant.propagationDate || plant.acquisitionDate,
        createdAt: plant.createdAt,
        initialAnchorAt: adjustment?.initialAnchorAt,
        nextDueAt: disabled
          ? null
          : reset && change.initialDate !== undefined
          ? initial
          : adjustment?.nextDueAt,
        snoozedUntil: disabled ? null : adjustment?.snoozedUntil,
        disabled: reset ? false : adjustment?.disabled,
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
    plants,
    now,
    definition,
    state: [definition, plants, history, summary, timezone],
  }
}
export async function applySchedule(db: DB, p: Input, userId: string) {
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
    const taskType = cadenceActivities.find(
      (a) => a.activity === p.activity
    )!.task
    const keyAdj = {
      collectionId: p.collectionId,
      plantInstanceId: p.targetId,
      taskType,
    }
    const timezone = timeZoneForPreference(
      await db.emailPreference.findUnique({ where: { userId } })
    )
    await reconcileCareAdjustment(
      db,
      keyAdj,
      userId,
      ['DISABLE', 'NOT_APPLICABLE'].includes(p.change),
      typeof p.initialDate === 'string'
        ? parseDateLocal(p.initialDate, timezone)
        : p.initialDate
    )
  }
  return { id: p.targetId }
}
