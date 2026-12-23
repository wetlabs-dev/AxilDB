import { normalizeTypographySearch } from '@/lib/typography'
import { plantName } from '@/lib/utils'
import type { AcquisitionStatus, PrismaClient } from '@prisma/client'
import { collectionRoleAtLeast, isServerAdminRole } from '@/lib/roles'

export const activeWishlistStatuses = ['RESEARCHING', 'WISHLIST', 'ACTIVELY_SEEKING', 'ON_HOLD'] as const

export type WishlistPublicSettings = {
  showPriority: boolean
  showCatSafety: boolean
  showTags: boolean
  showDifficulty: boolean
  showDesiredSize: boolean
  showPublicResearchSummary: boolean
  showOwnedCount: boolean
  showObservedPriceRange: boolean
  showLatestPublicObservation: boolean
  showPlannedLocationCategory: boolean
  showFulfilled: boolean
}

export const defaultWishlistPublicSettings: WishlistPublicSettings = {
  showPriority: false,
  showCatSafety: false,
  showTags: false,
  showDifficulty: false,
  showDesiredSize: false,
  showPublicResearchSummary: false,
  showOwnedCount: false,
  showObservedPriceRange: false,
  showLatestPublicObservation: false,
  showPlannedLocationCategory: false,
  showFulfilled: false,
}

export const wishlistPublicSettingLabels: Array<[keyof WishlistPublicSettings, string]> = [
  ['showPriority', 'Show priority'],
  ['showCatSafety', 'Show cat safety'],
  ['showTags', 'Show public plant tags'],
  ['showDifficulty', 'Show difficulty'],
  ['showDesiredSize', 'Show desired size'],
  ['showPublicResearchSummary', 'Show public research summary'],
  ['showOwnedCount', 'Show owned specimen count'],
  ['showObservedPriceRange', 'Show public observed price range'],
  ['showLatestPublicObservation', 'Show latest public observation'],
  ['showPlannedLocationCategory', 'Show planned location category'],
  ['showFulfilled', 'Include fulfilled items'],
]

export function normalizeWishlistPublicSettings(raw: unknown): WishlistPublicSettings {
  const value = raw && typeof raw === 'object' ? (raw as Partial<WishlistPublicSettings>) : {}
  return Object.fromEntries(
    wishlistPublicSettingLabels.map(([key]) => [
      key,
      typeof value[key] === 'boolean' ? value[key] : defaultWishlistPublicSettings[key],
    ])
  ) as WishlistPublicSettings
}

export function canBrowseWishlist(input: {
  acquisitionVisibility: string
  collectionVisibility: string
  membershipRole?: string | null
  userRole?: string | null
  membershipStatus?: string | null
}) {
  if (isServerAdminRole(input.userRole)) return true
  if (input.acquisitionVisibility === 'PUBLIC' && input.collectionVisibility === 'PUBLIC') return true
  return (
    input.membershipStatus === 'ACTIVE' &&
    (input.acquisitionVisibility === 'MEMBERS' || collectionRoleAtLeast(input.membershipRole, 'LOGGER'))
  )
}

export function isPublicWishlistVisitor(input: {
  userRole?: string | null
  membershipStatus?: string | null
}) {
  return !isServerAdminRole(input.userRole) && input.membershipStatus !== 'ACTIVE'
}

export async function loadWishlistEntries(
  prisma: PrismaClient,
  collectionId: string,
  options: { includeFulfilled?: boolean; publicOnly?: boolean } = {}
) {
  const statuses: AcquisitionStatus[] = options.includeFulfilled
    ? [...activeWishlistStatuses, 'FULFILLED']
    : [...activeWishlistStatuses]
  const definitions = await prisma.plantDefinition.findMany({
    where: { collectionId, acquisitionStatus: { in: statuses } },
    select: {
      id: true,
      genus: true,
      species: true,
      hybridNotation: true,
      cultivarName: true,
      provisionalTaxon: true,
      identificationStatus: true,
      acquisitionStatus: true,
      acquisitionPriority: true,
      acquisitionResearchSummary: true,
      acquisitionInterestNotes: true,
      desiredSpecimenSize: true,
      maximumPurchasePrice: true,
      idealPurchasePrice: true,
      createdAt: true,
      aliases: { where: { collectionId }, select: { name: true }, orderBy: { name: 'asc' } },
      tags: {
        where: options.publicOnly ? { plantTag: { publicVisible: true, active: true } } : undefined,
        include: { plantTag: true },
        orderBy: { plantTag: { name: 'asc' } },
      },
      husbandryGuide: {
        select: {
          summaryLight: true,
          humidityRange: true,
          temperatureUsdaZone: true,
          toxicityPets: true,
          propagationDifficulty: true,
        },
      },
      desiredLocation: {
        select: { collectionId: true, name: true, locationType: { select: { name: true } } },
      },
      instances: { where: { collectionId, status: 'ACTIVE' }, select: { id: true } },
      preferredSellers: {
        where: {
          collectionId,
          seller: { collectionId },
          OR: [{ sellerStorefrontId: null }, { sellerStorefront: { collectionId } }],
        },
        select: {
          seller: { select: { name: true } },
          sellerStorefront: { select: { handleOrName: true, distributor: { select: { name: true } } } },
        },
        orderBy: { sortOrder: 'asc' },
      },
      preferredDistributors: {
        where: { collectionId, distributor: { collectionId } },
        select: { distributor: { select: { name: true } } },
        orderBy: { sortOrder: 'asc' },
      },
      plantObservations: {
        where: options.publicOnly ? { isPublic: true, collectionId } : { collectionId },
        select: { observedPrice: true, currency: true, observedAt: true, availability: true,evidence: !options.publicOnly },
        orderBy: { observedAt: 'desc' },
        take: 20,
      },
    },
    orderBy: [{ acquisitionPriority: 'desc' }, { createdAt: 'desc' }],
  })
  // Visibility of the list is not a grant to publish definition photos.
  const photos =
    !options.publicOnly && definitions.length
      ? await prisma.photo.findMany({
          where: {
            collectionId,
            entityType: 'PLANT_DEFINITION',
            entityId: { in: definitions.map((definition) => definition.id) },
            nsfwFlagged: false,
            moderationStatus: { notIn: ['CENSORED', 'REMOVED'] },
            OR: [{ plantDetected: null }, { plantDetected: true }],
          },
          select: {
            entityId: true,
            filename: true,
            path: true,
            source: true,
            moderationStatus: true,
            focalX: true,
            focalY: true,
            cropX: true,
            cropY: true,
            cropWidth: true,
            cropHeight: true,
          },
          orderBy: [{ isType: 'desc' }, { isCover: 'desc' }, { createdAt: 'desc' }],
        })
      : []
  const photoByDefinition = new Map<string, (typeof photos)[number]>()
  for (const photo of photos) {
    if (
      !/^[^/\\?#%]+\.(?:jpg|jpeg|webp|png|gif|avif)$/i.test(photo.filename) ||
      photo.path !== '/uploads/' + photo.filename
    )
      continue
    if (!photoByDefinition.has(photo.entityId)) photoByDefinition.set(photo.entityId, photo)
  }
  return definitions.map((definition) => ({
    ...definition,
    desiredLocation:
      definition.desiredLocation?.collectionId === collectionId ? definition.desiredLocation : null,
    tags: definition.tags.filter((tag) => tag.plantTag.collectionId === collectionId),
    coverPhoto: photoByDefinition.get(definition.id) || null,
  }))
}

export function wishlistPriceRange(observations: Array<{ observedPrice: unknown; currency: string }>) {
  const priced = observations.filter(
    (item) =>
      item.observedPrice != null && item.observedPrice !== '' && Number.isFinite(Number(item.observedPrice))
  )
  // A missing value is not zero. Never combine unrelated currencies into a range.
  if (new Set(priced.map((item) => item.currency)).size !== 1) return null
  const prices = priced.map((item) => Number(item.observedPrice))
  if (!prices.length) return null
  return { low: Math.min(...prices), high: Math.max(...prices), currency: priced[0].currency }
}

export function wishlistEnvironmentSummary(
  guide?: {
    summaryLight?: string | null
    humidityRange?: string | null
    temperatureUsdaZone?: string | null
  } | null
) {
  if (!guide) return null
  return (
    [guide.summaryLight, guide.humidityRange, guide.temperatureUsdaZone].filter(Boolean).join(' · ') || null
  )
}

export type WishlistEntry = Awaited<ReturnType<typeof loadWishlistEntries>>[number]
export const wishlistStatusLabels: Record<string, string> = {
  RESEARCHING: 'Researching',
  WISHLIST: 'Wishlist',
  ACTIVELY_SEEKING: 'Actively seeking',
  ON_HOLD: 'On hold',
  FULFILLED: 'Fulfilled',
}

export const wishlistFilterNames = [
  'q',
  'status',
  'priority',
  'sort',
  'genus',
  'owned',
  'catSafety',
  'difficulty',
  'size',
  'locationType',
  'recent',
  'tag',
] as const
export type WishlistFilters = Partial<Record<(typeof wishlistFilterNames)[number], string>>

// Visibility applies to predicates, ordering and exports as well as the card itself.
export function wishlistFilters(
  query: Record<string, string | string[] | undefined>,
  visibility?: WishlistPublicSettings
) {
  const filters: WishlistFilters = {}
  for (const key of wishlistFilterNames) {
    const value = query[key]
    if (value && typeof value === 'string') filters[key] = value
  }
  if (visibility) {
    if (!visibility.showPriority) delete filters.priority
    if (!visibility.showOwnedCount) delete filters.owned
    if (!visibility.showDesiredSize) delete filters.size
    if (!visibility.showPlannedLocationCategory) delete filters.locationType
    if (!visibility.showCatSafety) delete filters.catSafety
    if (!visibility.showDifficulty) delete filters.difficulty
    if (!visibility.showTags) delete filters.tag
    if (!visibility.showLatestPublicObservation && filters.sort === 'observed') delete filters.sort
    if (!visibility.showObservedPriceRange && filters.sort === 'price') delete filters.sort
    if (!visibility.showPriority && (!filters.sort || filters.sort === 'priority')) filters.sort = 'name'
  }
  return filters
}

export function filterWishlist(
  entries: WishlistEntry[],
  sp: WishlistFilters,
  visibility?: WishlistPublicSettings
) {
  const query = normalizeTypographySearch((sp.q || '').trim().toLowerCase())
  const recentSince = Date.now() - 90 * 86400000
  const filtered = entries.filter((entry) => {
    const haystack = [
      plantName(entry),
      entry.provisionalTaxon,
      ...entry.aliases.map((alias) => alias.name),
      (!visibility || visibility.showDesiredSize) && entry.desiredSpecimenSize,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    if (query && !normalizeTypographySearch(haystack).includes(query)) return false
    if (
      sp.status === 'ACTIVE'
        ? entry.acquisitionStatus === 'FULFILLED'
        : sp.status && entry.acquisitionStatus !== sp.status
    )
      return false
    if (sp.priority && entry.acquisitionPriority !== Number(sp.priority)) return false
    if (sp.genus && entry.genus.toLowerCase() !== sp.genus.toLowerCase()) return false
    if (sp.catSafety && entry.husbandryGuide?.toxicityPets !== sp.catSafety) return false
    if (sp.difficulty && entry.husbandryGuide?.propagationDifficulty !== sp.difficulty) return false
    if (sp.size && entry.desiredSpecimenSize !== sp.size) return false
    if (sp.locationType && entry.desiredLocation?.locationType.name !== sp.locationType) return false
    if (sp.recent === '1' && entry.createdAt.getTime() < recentSince) return false
    if (sp.tag && !entry.tags.some((item) => item.plantTagId === sp.tag)) return false
    if (sp.owned === 'yes' && entry.instances.length === 0) return false
    if (sp.owned === 'no' && entry.instances.length > 0) return false
    return true
  })
  const compare = (a: WishlistEntry, b: WishlistEntry) => {
    if (sp.sort === 'newest') return b.createdAt.getTime() - a.createdAt.getTime()
    if (sp.sort === 'observed')
      return (
        (b.plantObservations[0]?.observedAt.getTime() || 0) -
        (a.plantObservations[0]?.observedAt.getTime() || 0)
      )
    if (sp.sort === 'price') {
      const first = wishlistPriceRange(a.plantObservations)
      const second = wishlistPriceRange(b.plantObservations)
      if (!first || !second) return Number(!!second) - Number(!!first)
      return first.currency.localeCompare(second.currency) || first.low - second.low
    }
    if (sp.sort === 'status') return String(a.acquisitionStatus).localeCompare(String(b.acquisitionStatus))
    if (sp.sort === 'name' || (visibility && !visibility.showPriority)) return 0
    return Number(b.acquisitionPriority || 0) - Number(a.acquisitionPriority || 0)
  }
  return filtered.sort(
    (a, b) => compare(a, b) || plantName(a).localeCompare(plantName(b)) || a.id.localeCompare(b.id)
  )
}
