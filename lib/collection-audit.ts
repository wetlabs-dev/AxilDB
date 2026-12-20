import { openStatuses } from '@/lib/plant-issues'
import { filterAuthorizedCare } from '@/lib/protocols/authority'
import { activeProtocolCare } from '@/lib/inspections'
import type { Prisma } from '@prisma/client'
import { createHash } from 'node:crypto'
import { cadenceActivities } from './care-cadences'
import { inspectionCadence } from './inspections'
import { effectiveFertilizerAssignment } from './fertilizers'
import { fail } from './integrations/contracts'
import * as s from './integrations/audit-contracts'
import { timeZoneForPreference } from './time'
type DB = Prisma.TransactionClient
const bounds = {
  environmentTemperatureMinC: true,
  environmentTemperatureMaxC: true,
  environmentHumidityMinPercent: true,
  environmentHumidityMaxPercent: true,
}
const feed = {
  fertilizationPaused: true,
  fertilizationFrequency: true,
  fertilizationCadenceDays: true,
  fertilizerRecipe: {
    select: {
      id: true,
      collectionId: true,
      frequencyDays: true,
      frequencyNotes: true,
    },
  },
}
export const digest = (x: unknown) =>
  createHash('sha256').update(JSON.stringify(x)).digest('hex')
export async function comparisons(db: DB, collectionId: string) {
  const where = { collectionId, status: 'ACTIVE' }
  const [plants, locations] = await Promise.all([
    db.plantInstance.findMany({
      where,
      take: 5001,
      orderBy: { id: 'asc' },
      select: {
        id: true,
        plantId: true,
        currentLocationId: true,
        plantDefinitionId: true,
        husbandryOverride: { select: { collectionId: true, ...bounds } },
        plantDefinition: {
          select: {
            genus: true,
            species: true,
            cultivarName: true,
            collectionId: true,
            husbandryGuide: {
              select: {
                collectionId: true,
                sourcePlantDefinitionId: true,
                ...bounds,
              },
            },
            validatedPlantDefinition: {
              select: { husbandryGuide: { select: bounds } },
            },
          },
        },
      },
    }),
    db.location.findMany({
      where: { collectionId },
      take: 5001,
      select: {
        id: true,
        parentLocationId: true,
        environmentProfile: {
          select: {
            collectionId: true,
            temperatureMinC: true,
            temperatureMaxC: true,
            humidityMinPercent: true,
            humidityMaxPercent: true,
          },
        },
      },
    }),
  ])
  if (plants.length > 5000 || locations.length > 5000)
    return fail(422, 'audit_scope_too_large')
  const links = plants.flatMap((p) =>
    p.plantDefinition.husbandryGuide?.sourcePlantDefinitionId
      ? [p.plantDefinition.husbandryGuide.sourcePlantDefinitionId]
      : []
  )
  const guides = await db.plantHusbandryGuide.findMany({
    where: {
      plantDefinitionId: { in: links },
      OR: [{ collectionId }, { collectionId: null }],
    },
    select: { plantDefinitionId: true, ...bounds },
  })
  const byGuide = new Map(guides.map((g) => [g.plantDefinitionId, g]))
  const byId = new Map(locations.map((l) => [l.id, l]))
  const rows = plants.map((p) => {
    const local = p.plantDefinition.husbandryGuide
    if (
      p.plantDefinition.collectionId !== collectionId ||
      (local?.collectionId && local.collectionId !== collectionId) ||
      (p.husbandryOverride?.collectionId &&
        p.husbandryOverride.collectionId !== collectionId)
    )
      return fail(409, 'scope_changed')
    const linked = local?.sourcePlantDefinitionId
      ? byGuide.get(local.sourcePlantDefinitionId)
      : undefined
    const validated = p.plantDefinition.validatedPlantDefinition?.husbandryGuide
    const chain: typeof locations = []
    const seen = new Set<string>()
    let cursor = p.currentLocationId
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor)
      const l = byId.get(cursor)
      if (
        !l ||
        (l.environmentProfile &&
          l.environmentProfile.collectionId !== collectionId)
      )
        return fail(409, 'scope_changed')
      chain.push(l)
      cursor = l.parentLocationId
    }
    function compare(humidity: boolean) {
      const sources: string[] = []
      const required = (
        humidity
          ? ([
              'environmentHumidityMinPercent',
              'environmentHumidityMaxPercent',
            ] as const)
          : ([
              'environmentTemperatureMinC',
              'environmentTemperatureMaxC',
            ] as const)
      ).map((k) => {
        const options = [p.husbandryOverride, linked ?? local, validated]
        const i = options.findIndex((g) => g?.[k] != null)
        sources.push(
          ['override', linked ? 'linked' : 'definition', 'validated'][i] ??
            'missing'
        )
        return options[i]?.[k] ?? null
      })
      const observed = (
        humidity
          ? (['humidityMinPercent', 'humidityMaxPercent'] as const)
          : (['temperatureMinC', 'temperatureMaxC'] as const)
      ).map((k) => {
        const src = chain.find((l) => l.environmentProfile?.[k] != null)
        sources.push(src?.id ?? 'missing')
        return src?.environmentProfile?.[k] ?? null
      })
      const [a, b] = required,
        [c, d] = observed
      const reason = !chain.length
        ? 'No placement'
        : a == null || b == null
        ? 'Incomplete guide'
        : c == null || d == null
        ? 'Incomplete location'
        : a > b || c > d
        ? 'Invalid range'
        : a > d || b < c
        ? 'Disjoint ranges'
        : 'Overlapping ranges'
      return {
        required,
        observed,
        sources,
        result:
          reason === 'Disjoint ranges'
            ? 'affected'
            : reason === 'Overlapping ranges'
            ? 'matched'
            : 'excluded',
        reason,
      }
    }
    return {
      genus: p.plantDefinition.genus,
      species: p.plantDefinition.species,
      cultivarName: p.plantDefinition.cultivarName,
      id: p.id,
      plantId: p.plantId,
      definitionId: p.plantDefinitionId,
      locationId: p.currentLocationId,
      temperature: compare(false),
      humidity: compare(true),
    }
  })
  return { rows, fingerprint: digest([collectionId, rows]) }
}
export async function drill(
  db: DB,
  userId: string,
  input: ReturnType<typeof s.drill.parse>
) {
  const { collectionId, metric, offset, limit, result } = input
  const now = new Date()
  const timezone = timeZoneForPreference(
    await db.emailPreference.findUnique({ where: { userId } })
  )
  const empty = { cadences: [], recipeId: null, profileId: null, paused: false }
  async function records() {
    if (metric === 'temperature' || metric === 'humidity') {
      const { rows, fingerprint } = await comparisons(db, collectionId)
      return {
        fingerprint,
        items: rows.map(({ temperature, humidity, ...p }) => ({
          ...empty,
          ...p,
          ...(metric === 'humidity' ? humidity : temperature),
        })),
      }
    }
    const plants = await db.plantInstance.findMany({
      where: { collectionId, status: 'ACTIVE' },
      orderBy: { id: 'asc' },
      take: 5001,
      select: {
        id: true,
        plantId: true,
        currentLocationId: true,
        plantDefinitionId: true,
        isSportCandidate: true,
        issues: {
          where: { status: { in: openStatuses } },
          select: { id: true },
          take: 1,
        },
        repottingQueueItems: {
          where: { status: 'QUEUED' },
          select: { id: true },
          take: 1,
        },
        inspectionAssignedAt: true,
        inspectionProfile: true,
        inspectionWatches: { where: { endedAt: null } },
        protocolEnrollments: activeProtocolCare, careCadenceOverrides: true,
        husbandryOverride: { select: { collectionId: true, ...feed } },
        plantDefinition: {
          select: {
            genus: true,
            species: true,
            cultivarName: true,
            collectionId: true,
            inspectionAssignedAt: true,
            inspectionProfile: true,
            careCadences: true,
            husbandryGuide: {
              select: {
                collectionId: true,
                sourcePlantDefinitionId: true,
                ...feed,
              },
            },
          },
        },
      },
    })
    if (plants.length > 5000) return fail(422, 'audit_scope_too_large')
    await filterAuthorizedCare(db,collectionId,plants)
    const items = plants.map((p) => {
      const d = p.plantDefinition
      const f = effectiveFertilizerAssignment(
        d.husbandryGuide,
        p.husbandryOverride
      )
      if (
        d.collectionId !== collectionId ||
        [
          p.inspectionProfile,
          d.inspectionProfile,
          f.recipe,
          p.husbandryOverride,
          d.husbandryGuide,
        ].some((v) => v?.collectionId && v.collectionId !== collectionId)
      )
        return fail(409, 'scope_changed')
      const profileId =
        p.inspectionProfile?.id ?? d.inspectionProfile?.id ?? null
      const cadences = cadenceActivities.map(({ activity }) => {
        const r = inspectionCadence(activity, p, now, timezone)
        return {
          activity,
          status: r.status,
          source: r.source,
          interval: r.cadence?.interval ?? null,
          unit: r.cadence?.unit ?? null,
        }
      })
      const affected = {
        issues: !!p.issues.length,
        repotting: !!p.repottingQueueItems.length,
        sports: p.isSportCandidate,
        placement: !p.currentLocationId,
        profile: !profileId,
        fertilizer: !f.paused && !f.recipe,
        configuration: cadences.some((c) => c.status === 'NOT_SCHEDULED'),
      }[metric]
      return {
        genus: p.plantDefinition.genus,
        species: p.plantDefinition.species,
        cultivarName: p.plantDefinition.cultivarName,
        id: p.id,
        plantId: p.plantId,
        definitionId: p.plantDefinitionId,
        locationId: p.currentLocationId,
        profileId,
        cadences,
        recipeId: f.recipe?.id ?? null,
        paused: f.paused,
        required: [],
        observed: [],
        sources: [f.source],
        result:
          metric === 'fertilizer' && f.paused
            ? 'excluded'
            : affected
            ? 'affected'
            : 'matched',
        reason: metric === 'fertilizer' && f.paused ? 'Paused' : metric,
      }
    })
    return { items, fingerprint: digest([collectionId, metric, items]) }
  }
  const selection = await records()
  const items = selection.items
  const fingerprint = [
    'profile',
    'issues',
    'repotting',
    'sports',
    'placement',
  ].includes(metric)
    ? await attentionFingerprint(db, collectionId)
    : selection.fingerprint
  if (input.fingerprint && input.fingerprint !== fingerprint)
    return fail(409, 'assessment_changed')
  const matching = items.filter((r) => result === 'all' || r.result === result)
  return {
    fingerprint,
    total: matching.length,
    hasMore: matching.length > offset + limit,
    items: matching.slice(offset, offset + limit),
  }
}
export async function pest(
  db: DB,
  input: Record<string, unknown>,
  write: boolean
) {
  const q = write ? s.observe.parse(input) : s.observations.parse(input)
  const { collectionId, locationId } = q
  if (
    !(await db.location.findFirst({
      where: { id: locationId, collectionId },
      select: { id: true },
    }))
  )
    return fail(404, 'location_unavailable')
  const where = {
    collectionId,
    entityType: 'AREA_PEST_OBSERVATION',
    entityId: locationId,
  }
  if ('observedAt' in q) {
    if (Date.parse(q.observedAt) > Date.now())
      return fail(400, 'future_observation')
    const data = {
      locationId,
      pest: q.pest,
      evidence: q.evidence,
      observedAt: new Date(q.observedAt).toISOString(),
    }
    const row = await db.note.create({
      data: { ...where, note: JSON.stringify(data) },
    })
    return { ...data, id: row.id }
  }
  const rows = await db.note.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    skip: q.offset,
    take: q.limit + 1,
  })
  return {
    items: rows
      .slice(0, q.limit)
      .map((r) =>
        s.observed.parse({ ...JSON.parse(r.note), locationId, id: r.id })
      ),
    hasMore: rows.length > q.limit,
  }
}

export async function attentionFingerprint(db: DB, collectionId: string) {
  const rows = await db.plantInstance.findMany({
    where: { collectionId, status: 'ACTIVE' },
    orderBy: { id: 'asc' },
    take: 5001,
    select: {
      id: true,
      currentLocationId: true,
      isSportCandidate: true,
      inspectionProfileId: true,
      plantDefinition: { select: { inspectionProfileId: true } },
      issues: {
        where: { status: { in: openStatuses } },
        select: { id: true, updatedAt: true },
        orderBy: { id: 'asc' },
        take: 51,
      },
      repottingQueueItems: {
        where: { status: 'QUEUED' },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: 51,
      },
    },
  })
  if (
    rows.length > 5000 ||
    rows.some((r) => r.issues.length > 50 || r.repottingQueueItems.length > 50)
  )
    return fail(422, 'scope_too_large')
  return digest([collectionId, rows])
}
export async function missingSources(db: DB, c: string) {
  const records = await db.plantAcquisitionRecord.findMany({
    where: {
      collectionId: c,
      vendor: null,
      distributorId: null,
      distributorOutletId: null,
      sellerId: null,
      sellerStorefrontId: null,
      sources: { none: {} },
    },
    take: 5001,
    orderBy: { id: 'asc' },
    select: {
      id: true,
      plantDefinitionId: true,
      plantInstances: {
        where: { plantInstance: { collectionId: c } },
        select: { plantInstanceId: true },
        orderBy: { plantInstanceId: 'asc' },
        take: 51,
      },
    },
  })
  if (
    records.length > 5000 ||
    records.some((r) => r.plantInstances.length > 50)
  )
    return fail(422, 'scope_too_large')
  return {
    fingerprint: digest([c, records]),
    items: records.map((r) => ({
      id: r.id,
      definitionId: r.plantDefinitionId,
      plantInstanceIds: r.plantInstances.map((p) => p.plantInstanceId),
    })),
  }
}

// The report fingerprint identifies the aggregate. Bind continuation to the
// full ordered denominator as well, so an equal-count substitution invalidates it.
export function memberPage<
  T extends { id: string; included: boolean; plantInstanceId?: string | null }
>(
  input: {
    collectionId: string
    group: unknown
    offset: number
    limit: number
    fingerprint?: string
    reportFingerprint?: string
  },
  report: { fingerprint: string },
  rows: T[],
  sampleDefinition: string,
  population = rows.length,
  distinctPlants: number | null = new Set(
    rows.flatMap((r) => (r.plantInstanceId ? [r.plantInstanceId] : []))
  ).size
) {
  if (rows.length > 50000) return fail(422, 'audit_scope_too_large')
  const { offset, limit, reportFingerprint, fingerprint: expected, ...selection } = input
  if (offset && !expected) return fail(400, 'fingerprint_required')
  const fingerprint = digest([selection, report.fingerprint, population, rows])
  if (
    (expected && expected !== fingerprint) ||
    (reportFingerprint && reportFingerprint !== report.fingerprint)
  )
    return fail(409, 'assessment_changed')
  const hasMore = offset + limit < rows.length
  return {
    group: input.group,
    fingerprint,
    reportFingerprint: report.fingerprint,
    sampleDefinition,
    count: rows.filter((r) => r.included).length,
    sample: rows.length,
    population,
    truncated: rows.length < population,
    distinctPlants,
    hasMore,
    nextOffset: hasMore ? offset + limit : null,
    items: rows.slice(offset, offset + limit),
  }
}
