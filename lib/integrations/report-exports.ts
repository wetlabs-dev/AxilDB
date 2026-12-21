import type { Prisma, PrismaClient } from '@prisma/client'
import { plantName } from '../utils'
import { compactRecipeComposition } from '../substrates'
import { acquisitionProvenanceDisplay, sourceChainDisplay } from '../provenance'
import {
  resolveUnitPreferences,
  lightInputValue,
  lightSymbol,
  temperatureInputValue,
  temperatureSymbol,
} from '../units'
import { evaluatePlantDefinitionCompletenessBatch } from '../plant-definition-completeness'
import { activeWishlistStatuses, wishlistEnvironmentSummary, wishlistPriceRange } from '../wishlist'
import { visibleApplications } from '../protocols/plan-scope'
import { fail } from './contracts'
import type { report, manifestEntry } from './media-contracts'

type DB = Prisma.TransactionClient
type Selection = ReturnType<typeof report.parse>
export function csvCell(raw: unknown) {
  const value = (raw instanceof Date ? raw.toISOString() : String(raw ?? '')).replace(
    /[\u0000-\u001f]/g,
    ' '
  )
  return '"' + (/^\s*[=+@\-]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"'
}
const unavailable = () => fail(404, 'selection_unavailable')
const tooMany = () => fail(413, 'reduce_selection')
function table(rows: Record<string, unknown>[]) {
  if (!rows.length) return unavailable()
  if (rows.length > 500) return tooMany()
  const columns = Object.keys(rows[0])
  const lines = [columns.join(','), ...rows.map((r) => columns.map((c) => csvCell(r[c])).join(','))]
  if (Buffer.byteLength(lines.join('\r\n')) > 150000) return tooMany()
  return { lines, columns }
}
const recipe = {
  include: {
    recipe: true,
    components: {
      include: { component: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      take: 51,
    },
  },
} satisfies Prisma.SubstrateRecipeVersionDefaultArgs
const ranked = [
  { sortOrder: 'asc' },
  { id: 'asc' },
] satisfies Prisma.SubstrateRecipeComponentOrderByWithRelationInput[]
const alphabetical = [
  { plantTag: { name: 'asc' } },
  { id: 'asc' },
] satisfies Prisma.PlantDefinitionTagOrderByWithRelationInput[]

export async function domainExport(
  db: DB,
  userId: string,
  q: Selection,
  manifest: ReturnType<typeof manifestEntry.parse>[]
) {
  const { kind, collectionId, includeFinancial } = q
  const ids = q.recordIds ?? q.plantInstanceIds
  const where = { collectionId, id: { in: ids } }
  const check = (rows: unknown[]) => {
    if (rows.length !== ids.length) return unavailable()
  }
  const local = (...rows: ({ collectionId: string | null } | null | undefined)[]) => {
    if (rows.some((r) => r && r.collectionId !== collectionId)) return unavailable()
  }
  function validateVersion(v?: Prisma.SubstrateRecipeVersionGetPayload<typeof recipe> | null) {
    if (!v) return
    if (v.components.length > 50) return tooMany()
    local(v, v.recipe)
    for (const row of v.components) local(row, row.component)
  }
  if (kind === 'substrate-recipes') {
    const versions = await db.substrateRecipeVersion.findMany({
      where,
      ...recipe,
      orderBy: [{ recipe: { name: 'asc' } }, { versionNumber: 'desc' }, { id: 'asc' }],
    })
    check(versions)
    return table(
      versions.flatMap((v) => {
        validateVersion(v)
        if (!v.components.length) return fail(409, 'recipe_has_no_components')
        return v.components.map(({ component: c, percentByVolume }) => ({
          recipe_id: v.recipe.id,
          recipe_name: v.recipe.name,
          version_id: v.id,
          version: v.versionNumber,
          status: v.status,
          active_version: v.recipe.activeVersionId === v.id,
          total_percent: v.totalPercent,
          component: c.name,
          category: c.category,
          percent_by_volume: percentByVolume,
          particle_size: c.particleSize,
          organicity: c.organicity,
          water_retention: c.waterRetention,
          aeration: c.aeration,
          drainage: c.drainage,
          ph_tendency: c.phTendency,
        }))
      })
    )
  }
  if (kind === 'plant-substrates') {
    const rows = await db.plantInstance.findMany({
      where,
      orderBy: { plantId: 'asc' },
      include: {
        plantDefinition: {
          include: {
            substrateRecommendations: {
              where: { collectionId },
              orderBy: [{ rank: 'asc' }, { id: 'asc' }],
              take: 1,
              include: { recipeVersion: { include: { recipe: true } } },
            },
          },
        },
        currentLocation: true,
        currentSubstrate: { include: { recipeVersion: recipe } },
        substrateHistory: {
          where: { collectionId },
          orderBy: [{ changedAt: 'desc' }, { id: 'asc' }],
          take: 51,
          include: { newRecipeVersion: recipe },
        },
        careEvents: {
          where: { collectionId, eventType: 'REPOTTED' },
          orderBy: { performedAt: 'desc' },
          take: 1,
        },
      },
    })
    check(rows)
    return table(
      rows.flatMap((p) => {
        if (p.substrateHistory.length > 50) return tooMany()
        const recommended = p.plantDefinition.substrateRecommendations[0]?.recipeVersion,
          c = p.currentSubstrate
        local(p.plantDefinition, p.currentLocation, c, recommended, recommended?.recipe)
        return [
          { current: true, date: c?.startedAt, mode: c?.substrateMode, v: c?.recipeVersion },
          ...p.substrateHistory.map((h) => ({
            current: false,
            date: h.changedAt,
            mode: h.newMode,
            v: h.newRecipeVersion,
          })),
        ].map(({ current, date, mode, v }) => {
          validateVersion(v)
          return {
            plant_id: p.plantId,
            plant_name: plantName(p.plantDefinition),
            status: p.status,
            location_code: p.currentLocation?.code,
            record_type: current ? 'current' : 'history',
            current,
            changed_at: date,
            last_repotted_at: p.careEvents[0]?.performedAt,
            mode,
            recipe_name: v?.recipe.name,
            recipe_version: v?.versionNumber,
            composition: compactRecipeComposition(v),
            recommended_recipe: recommended?.recipe.name,
            recommended_recipe_version: recommended?.versionNumber,
          }
        })
      })
    )
  }
  if (kind === 'treatments') {
    const rows = await db.treatmentApplication.findMany({
      where: { ...where, voidedAt: null, ...visibleApplications(userId) },
      include: {
        plantInstance: { include: { plantDefinition: true, currentLocation: true } },
        condition: true,
        outcomes: {
          where: { collectionId },
          orderBy: [{ observedAt: 'desc' }, { id: 'desc' }],
          take: 1,
        },
      },
      orderBy: [{ appliedAt: 'desc' }, { id: 'asc' }],
    })
    check(rows)
    return table(
      rows.map((a) => {
        manifest.push({
          kind: 'treatment',
          sourceId: a.id,
          plantInstanceId: a.plantInstanceId,
          at: a.appliedAt.toISOString(),
          correctedAt: a.correctedAt?.toISOString() ?? null,
        })
        const outcome = a.outcomes[0]
        if (outcome)
          manifest.push({
            kind: 'outcome',
            sourceId: outcome.id,
            linkedKind: 'treatment',
            linkedId: a.id,
            at: outcome.observedAt.toISOString(),
            correctedAt: outcome.correctedAt?.toISOString() ?? null,
          })
        const p = a.plantInstance
        local(p, p.plantDefinition, p.currentLocation, a.condition)
        if (a.condition && a.condition.plantInstanceId !== p.id) return unavailable()
        return {
          application_id: a.id,
          applied_at: a.appliedAt,
          plant_id: p.plantId,
          genus: p.plantDefinition.genus,
          species: p.plantDefinition.species,
          location_code: p.currentLocation?.code,
          condition_type: a.condition?.category,
          treatment: a.treatmentNameSnapshot,
          product: a.productNameSnapshot,
          dose_amount: a.doseAmount,
          dose_unit: a.doseUnit,
          water_volume_ml: a.waterVolumeMl,
          strength: a.strength,
          method: a.applicationMethod,
          target_area: a.targetArea,
          adverse_reaction: a.adverseReaction,
          latest_outcome: a.outcomes[0]?.outcome,
          latest_effectiveness: a.outcomes[0]?.effectiveness,
          corrected_at: a.correctedAt,
          outcome_corrected_at: a.outcomes[0]?.correctedAt,
        }
      })
    )
  }
  if (kind === 'acquisition-provenance') {
    const rows = await db.plantAcquisitionRecord.findMany({
      where,
      orderBy: [{ acquiredAt: 'desc' }, { id: 'asc' }],
      include: {
        plantDefinition: true,
        seller: true,
        sellerStorefront: true,
        distributor: true,
        distributorOutlet: true,
        acquisitionBatch: { select: { collectionId: true } },
        sources: { include: { source: true }, orderBy: ranked, take: 13 },
        plantInstances: { include: { plantInstance: true }, orderBy: { id: 'asc' }, take: 51 },
      },
    })
    check(rows)
    return table(
      rows.map((a) => {
        if (a.sources.length > 12 || a.plantInstances.length > 50) return tooMany()
        local(
          a.plantDefinition,
          a.acquisitionBatch,
          ...a.sources,
          a.seller,
          a.sellerStorefront,
          a.distributor,
          a.distributorOutlet,
          ...a.sources.map((s) => s.source),
          ...a.plantInstances.map((p) => p.plantInstance)
        )
        const primary = a.sources.find((s) => s.isPrimary) ?? a.sources[0]
        return {
          acquisitionId: a.id,
          plantDefinitionId: a.plantDefinitionId,
          plantName: plantName(a.plantDefinition),
          acquiredAt: a.acquiredAt,
          quantity: a.quantity,
          ...(includeFinancial ? { price: a.price, currency: a.currency } : {}),
          primarySourceId: primary?.sourceId,
          primarySource: primary?.source.name,
          orderedSourceChain: sourceChainDisplay(a.sources),
          sourceRoles: a.sources.map((s) => s.role).join('; '),
          sellerId: a.sellerId,
          seller: a.seller?.name,
          sellerStorefrontId: a.sellerStorefrontId,
          sellerStorefront: a.sellerStorefront?.handleOrName,
          distributorId: a.distributorId,
          distributor: a.distributor?.name,
          distributorType: a.distributor?.distributorType,
          distributorOutletId: a.distributorOutletId,
          distributorOutlet: a.distributorOutlet?.name,
          provenanceDisplay: acquisitionProvenanceDisplay({
            seller: a.seller,
            storefront: a.sellerStorefront,
            distributor: a.distributor,
            outlet: a.distributorOutlet,
          }),
          plantIds: a.plantInstances.map((p) => p.plantInstance.plantId).join('; '),
        }
      })
    )
  }
  const tags = {
    where: { collectionId, plantTag: { collectionId } },
    include: { plantTag: true },
    orderBy: alphabetical,
    take: 101,
  }
  const common = {
    tags,
    husbandryGuide: true,
    _count: { select: { instances: { where: { collectionId } } } },
  } as const
  if (kind === 'wishlist') {
    const rows = await db.plantDefinition.findMany({
      where: { ...where, acquisitionStatus: { in: [...activeWishlistStatuses, 'FULFILLED'] } },
      orderBy: [{ acquisitionPriority: 'desc' }, { id: 'asc' }],
      include: {
        ...common,
        desiredLocation: true,
        preferredSellers: {
          where: { collectionId },
          include: { seller: true, sellerStorefront: true },
          orderBy: ranked,
          take: 51,
        },
        preferredDistributors: {
          where: { collectionId },
          include: { distributor: true },
          orderBy: ranked,
          take: 51,
        },
        plantObservations: {
          where: { collectionId },
          orderBy: [{ observedAt: 'desc' }, { id: 'desc' }],
          take: 20,
        },
      },
    })
    check(rows)
    return table(
      rows.map((w) => {
        if (
          w.tags.length > 100 ||
          w.preferredSellers.length > 50 ||
          w.preferredDistributors.length > 50
        )
          return tooMany()
        local(
          w.desiredLocation,
          w.husbandryGuide,
          ...w.preferredSellers.flatMap((s) => [s.seller, s.sellerStorefront]),
          ...w.preferredDistributors.map((d) => d.distributor)
        )
        const priced = w.plantObservations.filter((o) => o.observedPrice != null)
        const ranges = [...new Set(priced.map((o) => o.currency))].map((currency) => {
          const range = wishlistPriceRange(priced.filter((o) => o.currency === currency))!
          return range.low + '-' + range.high + ' ' + currency
        })
        return {
          name: plantName(w),
          status: w.acquisitionStatus,
          priority: w.acquisitionPriority,
          catSafety: w.husbandryGuide?.toxicityPets,
          difficulty: w.husbandryGuide?.propagationDifficulty,
          desiredSize: w.desiredSpecimenSize,
          environment: wishlistEnvironmentSummary(w.husbandryGuide),
          owned: w._count.instances,
          ...(includeFinancial
            ? {
                idealPrice: w.idealPurchasePrice,
                maximumPrice: w.maximumPurchasePrice,
                observedRange: ranges.join('; '),
              }
            : {}),
          latestObservation: w.plantObservations[0]?.observedAt,
          plannedLocation: w.desiredLocation?.name,
          preferredSellers: w.preferredSellers.map((s) => s.seller.name).join('; '),
          preferredStorefronts: w.preferredSellers
            .flatMap((s) => (s.sellerStorefront ? [s.sellerStorefront.handleOrName] : []))
            .join('; '),
          preferredDistributors: w.preferredDistributors.map((d) => d.distributor.name).join('; '),
          tags: w.tags.map((t) => t.plantTag.name).join('; '),
        }
      })
    )
  }
  if (kind !== 'plant-definitions') return fail(400, 'invalid_export')
  const rows = await db.plantDefinition.findMany({
    where,
    orderBy: [{ genus: 'asc' }, { species: 'asc' }, { cultivarName: 'asc' }, { id: 'asc' }],
    include: {
      ...common,
      taxonomicAuthority: true,
      aliases: {
        where: { collectionId },
        orderBy: [{ aliasType: 'asc' }, { name: 'asc' }, { id: 'asc' }],
        take: 101,
      },
    },
  })
  check(rows)
  const { temperatureUnit: t, lightUnit: l } = resolveUnitPreferences(
    await db.emailPreference.findUnique({ where: { userId } })
  )
  const scores = await evaluatePlantDefinitionCompletenessBatch(db as PrismaClient, {
    collectionId,
    definitionIds: ids,
  })
  return table(
    rows.map((d) => {
      if (d.tags.length > 100 || d.aliases.length > 100) return tooMany()
      local(d.husbandryGuide)
      if (d.taxonomicAuthority?.collectionId) local(d.taxonomicAuthority)
      const score = scores.get(d.id)!,
        guide = d.husbandryGuide
      const category = (key: string) => score.categories.find((c) => c.key === key)?.score
      return {
        id: d.id,
        name: plantName(d),
        genus: d.genus,
        species: d.species,
        hybridNotation: d.hybridNotation,
        cultivarName: d.cultivarName,
        authority: d.authority,
        cultivarRegistrationNumber: d.cultivarRegistrationNumber,
        taxonomicAuthority: d.taxonomicAuthority?.name,
        taxonomicAuthorityAbbreviation: d.taxonomicAuthority?.abbreviation,
        confidence: d.confidence,
        identificationStatus: d.identificationStatus,
        provisionalTaxon: d.provisionalTaxon,
        wikipediaUrl: d.wikipediaUrl,
        inaturalistUrl: d.inaturalistUrl,
        powoUrl: d.powoUrl,
        gbifUrl: d.gbifUrl,
        description: d.description,
        aliases: d.aliases.map((a) => a.aliasType + ':' + a.name).join('; '),
        tagNames: d.tags.map((a) => a.plantTag.name).join('; '),
        tagCategories: d.tags.map((a) => a.plantTag.category || 'OTHER').join('; '),
        tagIds: d.tags.map((a) => a.plantTagId).join('; '),
        instanceCount: d._count.instances,
        completenessPercent: score.overallScore,
        readinessStatus: score.statusLabel,
        missingCriticalItems: score.criticalMissing.map((a) => a.label).join('; '),
        missingRecommendedItems: score.recommendedNextActions.map((a) => a.label).join('; '),
        taxonomyScore: category('taxonomy'),
        husbandryScore: category('husbandry'),
        imageScore: category('images'),
        authorityScore: category('authority'),
        substrateScore: category('substrate'),
        fertilizerScore: category('fertilizer'),
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
        ['temperatureMinimum (' + temperatureSymbol(t) + ')']: temperatureInputValue(
          guide?.environmentTemperatureMinC,
          t
        ),
        ['temperatureMaximum (' + temperatureSymbol(t) + ')']: temperatureInputValue(
          guide?.environmentTemperatureMaxC,
          t
        ),
        ['nightTemperatureMinimum (' + temperatureSymbol(t) + ')']: temperatureInputValue(
          guide?.environmentNightTemperatureMinC,
          t
        ),
        ['nightTemperatureMaximum (' + temperatureSymbol(t) + ')']: temperatureInputValue(
          guide?.environmentNightTemperatureMaxC,
          t
        ),
        ['measuredLightMinimum (' + lightSymbol(l) + ')']: lightInputValue(
          guide?.environmentLightMinLux,
          l
        ),
        ['measuredLightMaximum (' + lightSymbol(l) + ')']: lightInputValue(
          guide?.environmentLightMaxLux,
          l
        ),
      }
    })
  )
}
