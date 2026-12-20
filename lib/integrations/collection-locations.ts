import { fail, grantsSchema } from './contracts'
import { version, type Proposal } from './record-review'
import type { Context, DB } from './record-contracts'
import { movePlantsService } from '../plant-movement-service'
import {
  getEffectiveLocationEnvironment,
  getEffectivePlantEnvironmentRequirements,
  evaluatePlantLocationCompatibility,
} from '../location-compatibility'
import { nextLocationCode } from '../locations'
import { parseLightInput, parseTemperatureInput } from '../units'
import { emitDomainEvent } from '../events/emit'
import { guardAccessions } from '../protocols/retention'
import * as s from './collection-contracts'

async function tree(db: DB, collectionId: string) {
  const where = { collectionId },
    options = { where, take: 501, orderBy: { id: 'asc' as const } }
  const types = await db.locationType.findMany(options)
  const locations = await db.location.findMany({ ...options, include: { environmentProfile: true } })
  if (
    types.length > 500 ||
    locations.length > 500 ||
    locations.some(
      (l) =>
        (l.environmentProfile && l.environmentProfile.collectionId !== collectionId) ||
        !types.some((t) => t.id === l.locationTypeId) ||
        (l.parentLocationId && !locations.some((p) => p.id === l.parentLocationId))
    )
  )
    return fail(409, 'review_tree')
  return { types, locations }
}
export async function readPlaces(db: DB, op: string, input: unknown) {
  if (op === 'collection.locations.read') {
    const { types, locations } = await tree(db, s.scope.parse(input).collectionId)
    return {
      types: types.map(({ id, name, abbreviation, description, status, sortOrder, updatedAt }) => ({
        id,
        name,
        abbreviation,
        description,
        status,
        sortOrder,
        updatedAt: updatedAt.toISOString(),
      })),
      locations: locations.map(
        ({
          id,
          name,
          code,
          locationTypeId,
          description,
          parentLocationId,
          status,
          sortOrder,
          updatedAt,
          environmentProfile: e,
        }) => ({
          id,
          name,
          code,
          locationTypeId,
          description,
          parentLocationId,
          status,
          sortOrder,
          updatedAt: updatedAt.toISOString(),
          environment: e
            ? {
                updatedAt: e.updatedAt.toISOString(),
                temperatureMinC: e.temperatureMinC,
                temperatureMaxC: e.temperatureMaxC,
                nighttimeTemperatureMinC: e.nighttimeTemperatureMinC,
                nighttimeTemperatureMaxC: e.nighttimeTemperatureMaxC,
                lightMinLux: e.lightMinLux,
                lightMaxLux: e.lightMaxLux,
                humidityMinPercent: e.humidityMinPercent,
                humidityMaxPercent: e.humidityMaxPercent,
                photoperiodHours: e.photoperiodHours,
              }
            : null,
        })
      ),
    }
  }
  if (op === 'collection.locations.compare') {
    const { collectionId, id, kind, locationId } = s.compare.parse(input)
    await db.location.findFirstOrThrow({ where: { id: locationId, collectionId, status: 'ACTIVE' } })
    if (kind === 'PLANT')
      await db.plantInstance.findFirstOrThrow({
        where: { collectionId, id, plantDefinition: { collectionId } },
      })
    else await db.plantDefinition.findFirstOrThrow({ where: { collectionId, id } })
    await tree(db, collectionId)
    const plantRequirements = await getEffectivePlantEnvironmentRequirements(
      db,
      collectionId,
      kind === 'PLANT' ? { plantInstanceId: id } : { plantDefinitionId: id }
    )
    const locationEnvironment = await getEffectiveLocationEnvironment(db, collectionId, locationId)
    const { overallStatus, summary, missingData } = evaluatePlantLocationCompatibility({
      plantRequirements,
      locationEnvironment,
    })
    return { overallStatus, summary, missingData }
  }
  const { collectionId, id } = s.lookup.parse(input)
  await db.plantInstance.findFirstOrThrow({ where: { collectionId, id } })
  const moves = await db.plantLocationMove.findMany({
    where: { collectionId, plantInstanceId: id },
    take: 501,
    orderBy: [{ movedAt: 'desc' }, { id: 'asc' }],
  })
  const ids = [
    ...new Set(moves.flatMap((m) => [m.fromLocationId, m.toLocationId]).filter((i): i is string => !!i)),
  ]
  if (
    moves.length > 500 ||
    (await db.location.count({ where: { collectionId, id: { in: ids } } })) !== ids.length
  )
    return fail(409, 'review_moves')
  return {
    items: moves.map(({ id, movedAt, fromLocationId, toLocationId }) => ({
      id,
      movedAt: movedAt.toISOString(),
      fromLocationId,
      toLocationId,
    })),
  }
}
async function checkGrants(db: DB, old: Set<string>, next: Set<string>) {
  const rows = await db.integrationAuthorization.findMany({
    where: { revokedAt: null, expiresAt: { gt: new Date() } },
    select: { grantsJson: true },
    take: 501,
  })
  if (rows.length > 500) return fail(409, 'review_grants')
  for (const row of rows)
    for (const scope of Object.values(grantsSchema.parse(JSON.parse(row.grantsJson))).flat()) {
      if (
        scope.type === 'location' &&
        scope.includeDescendants &&
        scope.ids.some((i) => old.has(i) !== next.has(i))
      )
        return fail(409, 'descendant_grant_changed')
    }
}
export async function changePlace(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  if (op === 'collection.movement.unassign') {
    const { id, collectionId, fromLocationId, expectedUpdatedAt, reason } = s.unassign.parse(input)
    const collection = await db.collection.findUniqueOrThrow({ where: { id: collectionId } })
    const plant = await db.plantInstance.findFirstOrThrow({
      where: {
        id,
        collectionId,
        status: 'ACTIVE',
        currentLocationId: fromLocationId,
        mergeConstituent: null,
      },
    })
    version(plant, expectedUpdatedAt)
    const from = await db.location.findFirstOrThrow({ where: { collectionId, id: fromLocationId } })
    await guardAccessions(db, collectionId, [id])
    return {
      state: [plant, from, collection.slug],
      summary: [plant.plantId + ' · ' + from.code + ' → Unassigned'],
      save: async () => {
        await movePlantsService(
          db,
          { user: ctx.user, collection },
          {
            collectionSlug: collection.slug,
            plantInstanceIds: [id],
            destinationLocationId: null,
            note: reason,
          }
        )
        return { id }
      },
    }
  }
  if (op === 'collection.locations.types') {
    const { collectionId, target, abbreviation, name, status, description, sortOrder } =
      s.typeEdit.parse(input)
    const state = await tree(db, collectionId)
    const data = { abbreviation: abbreviation.toUpperCase(), name, status, description, sortOrder }
    if (
      state.types.some(
        (t) =>
          t.id !== target?.id &&
          (t.abbreviation.toUpperCase() === data.abbreviation || t.name.toLowerCase() === name.toLowerCase())
      )
    )
      return fail(409, 'duplicate_type')
    const old = state.types.find((t) => t.id === target?.id)
    if (target) {
      if (
        !old ||
        (status === 'ARCHIVED' &&
          state.locations.some((l) => l.locationTypeId === target.id && l.status === 'ACTIVE'))
      )
        return fail(409, 'review_type')
      version(old, target.expectedUpdatedAt)
    }
    return {
      state,
      summary: [
        old ? 'Edit ' + old.name + ' · existing location codes remain unchanged' : 'New location type',
      ],
      save: async () =>
        target
          ? db.locationType.update({ where: { collectionId, id: target.id }, data, select: { id: true } })
          : db.locationType.create({ data: { collectionId, ...data }, select: { id: true } }),
    }
  }
  const climate = op === 'collection.locations.climate'
  const p = climate ? s.climate.parse(input) : s.location.parse(input)
  const { collectionId, id } = p,
    state = await tree(db, collectionId)
  const row = state.locations.find((l) => l.id === id)
  if (!row || !Object.keys(p.fields).length) return fail(409, 'review_location')
  version(row, p.expectedUpdatedAt)
  const parents = new Map(state.locations.map((l) => [l.id, l.parentLocationId]))
  function path(root: string | null) {
    const ids = new Set<string>()
    while (root) {
      if (ids.has(root) || !parents.has(root)) return fail(409, 'location_cycle')
      ids.add(root)
      root = parents.get(root) ?? null
    }
    return ids
  }
  const affected = state.locations.filter((l) => path(l.id).has(id)).map((l) => l.id)
  const occupants = await db.plantInstance.findMany({
    where: { currentLocationId: { in: affected } },
    select: { id: true, collectionId: true, currentLocationId: true, status: true },
    orderBy: { id: 'asc' },
    take: 501,
  })
  if (occupants.length > 500 || occupants.some((r) => r.collectionId !== collectionId))
    return fail(409, 'review_occupants')
  const snapshot = [state, occupants],
    summary = [
      row.code + ' · ' + row.name,
      affected.length + ' locations · ' + occupants.length + ' accessions',
    ]
  if ('temperatureUnit' in p) {
    const data: Record<string, number | null> = {}
    for (const [key, value] of Object.entries(p.fields)) {
      if (value === undefined) continue
      const temp = key.toLowerCase().includes('temperature'),
        light = key.startsWith('light')
      const canonical =
        value === null
          ? null
          : temp
          ? parseTemperatureInput(String(value), p.temperatureUnit)
          : light
          ? parseLightInput(String(value), p.lightUnit)
          : value
      if (
        canonical !== null &&
        ((temp && (canonical < -60 || canonical > 80)) || (light && (canonical < 0 || canonical > 500000)))
      )
        return fail(400, 'invalid_range')
      data[key + (temp ? 'C' : light ? 'Lux' : '')] =
        light && canonical !== null ? Math.round(canonical) : canonical
    }
    const values = { ...row.environmentProfile, ...data } as Record<string, unknown>
    for (const key of Object.keys(values).filter((k) => k.includes('Min'))) {
      const min = values[key],
        max = values[key.replace('Min', 'Max')]
      if (typeof min === 'number' && typeof max === 'number' && min > max) return fail(400, 'invalid_range')
    }
    return {
      state: snapshot,
      summary: [...summary, JSON.stringify(data)],
      save: async (previewId) => {
        const change = { ...data, measurementSource: 'UNKNOWN', measuredAt: null, confidence: null }
        const saved = await db.locationEnvironmentProfile.upsert({
          where: { locationId: id },
          update: change,
          create: { collectionId, locationId: id, ...change },
        })
        await emitDomainEvent(db, {
          eventType: 'location.environment_updated',
          collectionId,
          aggregateId: id,
          actor: { id: ctx.user.id, role: ctx.user.role },
          idempotencyKey: 'location:' + previewId,
          payload: {
            subjectId: id,
            displayName: row.name,
            code: row.code,
            measurementSource: saved.measurementSource,
          },
        })
        return { id }
      },
      warnings: [
        'This edit resets the measurement source, date and confidence. Child locations can inherit these ranges.',
      ],
    }
  }
  const { regenerateCode, ...data } = p.fields
  const parent = data.parentLocationId === undefined ? row.parentLocationId : data.parentLocationId
  const ancestors = path(parent)
  if (ancestors.has(id)) return fail(409, 'location_cycle')
  if (parent !== row.parentLocationId) await checkGrants(db, path(row.parentLocationId), ancestors)
  const type = state.types.find((t) => t.id === (data.locationTypeId ?? row.locationTypeId))
  if (
    !type ||
    type.status !== 'ACTIVE' ||
    state.locations.some((l) => ancestors.has(l.id) && l.status !== 'ACTIVE')
  )
    return fail(409, 'inactive_parent')
  if (
    (data.status ?? row.status) === 'ARCHIVED' &&
    (occupants.length ||
      state.locations.some((l) => l.id !== id && affected.includes(l.id) && l.status === 'ACTIVE'))
  )
    return fail(409, 'occupied_location')
  const code = regenerateCode ? await nextLocationCode(db, collectionId, type.abbreviation) : row.code
  return {
    state: [snapshot, code],
    summary: [...summary, 'Resulting code · ' + code],
    save: async () =>
      db.location.update({ where: { id, collectionId }, data: { ...data, code }, select: { id: true } }),
  }
}
