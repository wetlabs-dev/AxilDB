import { hasAuthority } from '@/lib/protocols/store'
import {WatchPanel,SightingEvidence} from '@/components/WishlistWatch'
import {settings as watchSettings,policy as watchPolicy} from '@/lib/wishlist-watch/domain'
import {verifiedSession,historicalStock,access as watchAccess} from '@/lib/wishlist-watch/listings'
import { BotanicalName } from '@/components/BotanicalName'
import { formatTypography } from '@/lib/typography'
import { plantDisplayName, taxonomyLabel } from '@/lib/utils'
import Link from 'next/link'
import {
  createAcquisitionResearchEntry,
  createAcquisitionTarget,
  createPlantAcquisitionRecord,
  createPlantObservation,
  updateAcquisitionIntent,
} from '@/app/acquisition-actions'
import { Button, Card, Field, Select, TextArea, LinkButton } from '@/components/ui'
import { PlantImage } from '@/components/PlantImage'
import { PlantLocationCompatibilityPanel } from '@/components/PlantLocationCompatibilityPanel'
import { LocationCompatibilitySelect } from '@/components/LocationCompatibilitySelect'
import { LifecycleDateFields } from '@/components/LifecycleDateFields'
import { PlantInstanceTypeSelect } from '@/components/PlantInstanceTypeSelect'
import { AcquisitionSourceChainFields } from '@/components/AcquisitionSourceChainFields'
import { DistributorFields } from '@/components/DistributorFields'
import { collectionPath, requireCollectionViewer, canCreateInCollection } from '@/lib/collections'
import { locationPath } from '@/lib/locations'
import {
  evaluatePlantLocationCompatibility,
  getEffectiveLocationEnvironment,
  getEffectivePlantEnvironmentRequirements,
} from '@/lib/location-compatibility'
import { prisma } from '@/lib/prisma'
import { formatDate, dateInputValue } from '@/lib/time'
import { cn, plantName, plantNeedsIdentification } from '@/lib/utils'
import { Receipt, money, partyLabel } from './receipts'
import { receipts, parties, identity } from './receipt-query'
import { PipelineForm, InstanceOptions } from './PipelineForm'
import styles from './pipeline.module.css'
import { BookOpen, Binoculars, ReceiptText, ArrowLeft, Leaf } from 'lucide-react'
import { getUserUnitPreferences } from '@/lib/units'
import { substrateLabel, substrateModes } from '@/lib/substrates'

const acquisitionStatuses = [
  ['RESEARCHING', 'Researching'],
  ['WISHLIST', 'Wishlist'],
  ['ACTIVELY_SEEKING', 'Actively seeking'],
  ['ON_HOLD', 'On hold'],
  ['FULFILLED', 'Fulfilled'],
  ['NO_LONGER_INTERESTED', 'No longer interested'],
] as const

const availabilities = [
  ['UNKNOWN', 'Unknown'],
  ['PLENTY', 'Plenty'],
  ['LIMITED', 'Limited'],
  ['LAST_ONE', 'Last one'],
  ['SOLD_OUT', 'Sold out'],
] as const

function statusLabel(status?: string | null) {
  return acquisitionStatuses.find(([value]) => value === status)?.[1] || 'No intent'
}

function stars(priority?: number | null) {
  const count = Math.max(0, Math.min(5, Number(priority || 0)))
  return '★'.repeat(count) + '☆'.repeat(5 - count)
}

function preferredVendors(value: unknown) {
  return Array.isArray(value) ? value.map((item) => String(item)).filter(Boolean) : []
}

function PreferredProvenanceFields({
  sellers,
  defaultSellerIds = [],
  distributors,
  defaultDistributorIds = [],
  defaultStorefrontIds = [],
}: {
  sellers: Array<{
    id: string
    name: string
    storefronts: Array<{ id: string; handleOrName: string; distributor: { name: string } | null }>
  }>
  distributors: Array<{ id: string; name: string }>
  defaultSellerIds?: string[]
  defaultStorefrontIds?: string[]
  defaultDistributorIds?: string[]
}) {
  return (
    <div className="grid gap-3 rounded-lg border border-stone-200 bg-white/45 p-3 col-span-full sm:grid-cols-2">
      <label className="grid gap-1 text-sm font-medium">
        Preferred sellers
        <select
          name="preferredSellerId"
          multiple
          defaultValue={defaultSellerIds}
          className="min-h-28 rounded-md border border-stone-300 ax-control px-3 py-2"
        >
          {sellers.map((seller) => (
            <option key={seller.id} value={seller.id}>
              {seller.name}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm font-medium">
        Preferred sales channels
        <select
          name="preferredStorefrontId"
          multiple
          defaultValue={defaultStorefrontIds}
          className="min-h-28 rounded-md border border-stone-300 ax-control px-3 py-2"
        >
          {sellers.flatMap((seller) =>
            seller.storefronts.map((storefront) => (
              <option key={storefront.id} value={storefront.id}>
                {seller.name} · {storefront.handleOrName}
              </option>
            ))
          )}
        </select>
      </label>
      <input type="hidden" name="provenancePresent" value="yes" />
      <label className="grid min-w-0 gap-1 text-sm font-medium md:col-span-2">
        Preferred distributors
        <select
          name="preferredDistributorId"
          multiple
          defaultValue={defaultDistributorIds}
          className="ax-control min-h-20 rounded-md border px-3 py-2"
        >
          {distributors.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-stone-600 md:col-span-2">
        Use Command or Control to select several entries. A sales-channel preference already identifies its seller.
      </p>
    </div>
  )
}

function urlList(value: unknown) {
  return Array.isArray(value) ? value.map((item) => String(item)).filter(Boolean) : []
}

const sorting = [
  ['priority', 'Priority'],
  ['name', 'Botanical name'],
  ['common', 'Common name'],
  ['added', 'Date added'],
  ['updated', 'Recently updated'],
  ['ideal', 'Ideal price'],
  ['price', 'Maximum price'],
  ['recent', 'Latest sighting'],
  ['status', 'Status'],
  ['acquired', 'Latest acquisition'],
]
const pageNumber = (raw?: string) => Math.min(100000, Math.max(1, Math.trunc(Number(raw)) || 1))
const messages: Record<string, string> = {
  intent: 'Acquisition intent saved.',
  record: 'Acquisition recorded. See acquisition records below for details.',
  journal: 'Journal entry saved.',
  sighting: 'Sighting saved.',
}
const errors: Record<string, string> = {
  stale: 'This target changed. Review its latest values before saving again.',
  budget: 'Review the prices. The maximum must cover the ideal price.',
  invalid: 'Review the required fields before saving again.',
}

function Pages({ page, more, href }: { page: number; more: boolean; href: (page: number) => string }) {
  return page > 1 || more ? (
    <div className="flex items-center justify-between gap-2 py-2 text-sm">
      {page > 1 ? (
        <Link className="underline" href={href(page - 1)}>
          Previous
        </Link>
      ) : (
        <span />
      )}
      <span>Page {page}</span>
      {more ? (
        <Link className="underline" href={href(page + 1)}>
          Next
        </Link>
      ) : (
        <span />
      )}
    </div>
  ) : null
}

export default async function AcquisitionPipelinePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const context = await requireCollectionViewer()
  const { collection, user } = context
  const canEdit = canCreateInCollection(user, context)
  const path = (route: string) => collectionPath(collection.slug, route)
  const canViewPipeline =
    canEdit ||
    (context.membership?.status === 'ACTIVE' &&
      (collection.acquisitionVisibility === 'MEMBERS' ||
        (collection.acquisitionVisibility === 'PUBLIC' && collection.visibility === 'PUBLIC')))
  if (!canViewPipeline)
    return (
      <Card>
        <h2 className="text-3xl font-bold">Acquisition Pipeline</h2>
        <p className="my-3">The private acquisition journal requires collection access.</p>
        <LinkButton href={path('/wishlist')}>Plant Wishlist</LinkButton>
      </Card>
    )
  const watchDays=(await watchSettings(prisma)).days
  const showWatch=verifiedSession(context)
  const canViewEvidence = user?.twoFactorVerifiedAt ? await hasAuthority(prisma, {collectionId:collection.id,userId:user.id}, 'MANAGER') : false
  const watchManager=user&&showWatch?await watchAccess(prisma,collection.id,user.id,true):false
  const sp = Object.fromEntries(
    Object.entries(await searchParams).filter((p): p is [string, string] => typeof p[1] === 'string')
  )
  const statusFilter = acquisitionStatuses.find(([value]) => value === sp.status)?.[0]
  const priority = /^[1-5]$/.test(sp.priority) ? Number(sp.priority) : null
  const q = (sp.q || '').trim().slice(0, 150)
  const sort = sorting.find(([v]) => v === sp.sort)?.[0] || 'priority'
  const collectionWhere = { collectionId: collection.id }
  const pageSize = 16
  const chapterSize = 10
  const journalPage = pageNumber(sp.journal),
    sightingPage = pageNumber(sp.sightings),
    recordPage = pageNumber(sp.records),
    historyPage = pageNumber(sp.history)
  const historyKind = ['single', 'batch'].includes(sp.kind) ? sp.kind : ''
  const [definitions, locations, sources, distributors, sellers, substrateVersions, history, unitPreferences] =
    await Promise.all([
      prisma.plantDefinition.findMany({
        where: {
          ...collectionWhere,
          ...(priority ? { acquisitionPriority: priority } : {}),
          ...(statusFilter ? { acquisitionStatus: statusFilter } : { acquisitionStatus: { not: null } }),
          ...(q
            ? {
                OR: [
                  { aliases: { some: { name: { contains: q, mode: 'insensitive' } } } },
                  { genus: { contains: q, mode: 'insensitive' } },
                  { species: { contains: q, mode: 'insensitive' } },
                  { cultivarName: { contains: q, mode: 'insensitive' } },
                  { provisionalTaxon: { contains: q, mode: 'insensitive' } },
                  { instances: { some: { acquisitionLabel: { contains: q, mode: 'insensitive' } } } },
                  { acquisitionInterestNotes: { contains: q, mode: 'insensitive' } },
                  { acquisitionResearchSummary: { contains: q, mode: 'insensitive' } },
                  {
                    plantObservations: {
                      some: {
                        OR: [
                          { vendor: { contains: q, mode: 'insensitive' } },
                          {
                            seller: {
                              OR: [
                                { name: { contains: q, mode: 'insensitive' } },
                                { websiteUrl: { contains: q, mode: 'insensitive' } },
                              ],
                            },
                          },
                          {
                            sellerStorefront: {
                              OR: [
                                { handleOrName: { contains: q, mode: 'insensitive' } },
                                { profileUrl: { contains: q, mode: 'insensitive' } },
                              ],
                            },
                          },
                          { distributor: { name: { contains: q, mode: 'insensitive' } } },
                          { distributorOutlet: { name: { contains: q, mode: 'insensitive' } } },
                        ],
                      },
                    },
                  },
                  {
                    acquisitionRecords: {
                      some: {
                        OR: [
                          { vendor: { contains: q, mode: 'insensitive' } },
                          {
                            seller: {
                              OR: [
                                { name: { contains: q, mode: 'insensitive' } },
                                { websiteUrl: { contains: q, mode: 'insensitive' } },
                              ],
                            },
                          },
                          {
                            sellerStorefront: {
                              OR: [
                                { handleOrName: { contains: q, mode: 'insensitive' } },
                                { profileUrl: { contains: q, mode: 'insensitive' } },
                              ],
                            },
                          },
                          { distributor: { name: { contains: q, mode: 'insensitive' } } },
                          { distributorOutlet: { name: { contains: q, mode: 'insensitive' } } },
                          {
                            sources: {
                              some: {
                                source: {
                                  OR: [
                                    { name: { contains: q, mode: 'insensitive' } },
                                    { websiteUrl: { contains: q, mode: 'insensitive' } },
                                  ],
                                },
                              },
                            },
                          },
                        ],
                      },
                    },
                  },
                ],
              }
            : {}),
        },

        select: {
          ...identity,
          createdAt: true,
          updatedAt: true,
          acquisitionPriority: true,
          idealPurchasePrice: true,
          maximumPurchasePrice: true,
          aliases: {
            where: { aliasType: 'COMMON_NAME' },
            select: { name: true },
            orderBy: { name: 'asc' },
            take: 1,
          },
          _count: { select: { instances: { where: { status: 'ACTIVE', ...collectionWhere } } } },
          plantObservations: {
            where: collectionWhere,
            select: { observedAt: true },
            orderBy: { observedAt: 'desc' },
            take: 1,
          },
          acquisitionRecords: {
            where: collectionWhere,
            select: { acquiredAt: true },
            orderBy: { acquiredAt: 'desc' },
            take: 1,
          },
        },
      }),
      prisma.location.findMany({
        where: { collectionId: collection.id, status: 'ACTIVE' },
        include: { locationType: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      prisma.source.findMany({
        select: { id: true, name: true, sourceType: true },
        where: { collectionId: collection.id, active: true },
        orderBy: { name: 'asc' },
      }),
      prisma.distributor.findMany({
        where: collectionWhere,
        select: {
          id: true,
          name: true,
          distributorType: true,
          outlets: {
            where: { active: true },
            select: { id: true, name: true, outletType: true },
            orderBy: { name: 'asc' },
          },
        },
        orderBy: { name: 'asc' },
      }),
      prisma.seller.findMany({
        where: collectionWhere,
        select: {
          id: true,
          name: true,
          kind: true,
          rating: true,
          active: true,
          storefronts: {
            where: collectionWhere,
            select: {
              id: true,
              handleOrName: true,
              storefrontType: true,
              distributorId: true,
              active: true,
              distributor: { select: { name: true } },
              salesChannelType: { select: { name: true } },
            },
            orderBy: { handleOrName: 'asc' },
          },
        },
        orderBy: { name: 'asc' },
      }),
      prisma.substrateRecipeVersion.findMany({
        where: { collectionId: collection.id, status: 'ACTIVE', recipe: { archivedAt: null } },
        include: { recipe: true },
        orderBy: { recipe: { name: 'asc' } },
      }),

      receipts(collection.id, historyPage, undefined, historyKind),
      getUserUnitPreferences(prisma, user?.id),
    ])
  const locationNodes = locations
  type Row = (typeof definitions)[number]
  const numeric = (r: Row) => {
    switch (sort) {
      case 'added':
        return -r.createdAt.getTime()
      case 'updated':
        return -r.updatedAt.getTime()
      case 'ideal':
        return r.idealPurchasePrice == null ? Infinity : Number(r.idealPurchasePrice)
      case 'price':
        return r.maximumPurchasePrice == null ? Infinity : Number(r.maximumPurchasePrice)
      case 'recent':
        return r.plantObservations.length ? -r.plantObservations[0].observedAt.getTime() : Infinity
      case 'acquired':
        return r.acquisitionRecords.length ? -r.acquisitionRecords[0].acquiredAt.getTime() : Infinity
      case 'priority':
        return -(r.acquisitionPriority || 0)
      default:
        return 0
    }
  }
  definitions.sort((a, b) => {
    if (sort === 'common') {
      const aa = a.aliases[0]?.name,
        bb = b.aliases[0]?.name
      const order = aa && bb ? aa.localeCompare(bb) : Number(!aa) - Number(!bb)
      if (order) return order
    }
    if (sort === 'status') {
      const order = statusLabel(a.acquisitionStatus).localeCompare(statusLabel(b.acquisitionStatus))
      if (order) return order
    }
    return numeric(a) - numeric(b) || plantName(a).localeCompare(plantName(b)) || a.id.localeCompare(b.id)
  })
  const index = sp.definition ? definitions.findIndex((d) => d.id === sp.definition) : 0
  const selectedId = definitions[index]?.id
  const page = sp.page
    ? Math.min(pageNumber(sp.page), Math.ceil(definitions.length / pageSize) || 1)
    : Math.max(1, Math.floor(index / pageSize) + 1)
  const rows = definitions.slice((page - 1) * pageSize, page * pageSize)
  const [photos, selected, records, prices] = await Promise.all([
    prisma.photo.findMany({
      where: {
        ...collectionWhere,
        entityType: 'PLANT_DEFINITION',
        entityId: { in: [...rows.map((r) => r.id), ...(selectedId ? [selectedId] : [])] },
        nsfwFlagged: false,
        moderationStatus: { notIn: ['CENSORED', 'REMOVED'] },
      },
      orderBy: [{ isType: 'desc' }, { createdAt: 'desc' }],
      distinct: ['entityId'],
    }),
    selectedId
      ? prisma.plantDefinition.findFirst({
          where: { ...collectionWhere, id: selectedId, acquisitionStatus: { not: null } },
          include: {
            desiredLocation: { select: { name: true, collectionId: true } },
            instances: {
              where: { ...collectionWhere, status: 'ACTIVE' },
              select: { plantId: true, id: true },
              take: 20,
            },
            preferredSellers: { include: { seller: true, sellerStorefront: true }, orderBy: { sortOrder: 'asc' } },
            preferredDistributors: { include: { distributor: true }, orderBy: { sortOrder: 'asc' } },
            acquisitionResearchEntries: {
              where: collectionWhere,
              orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
              skip: (journalPage - 1) * chapterSize,
              take: chapterSize + 1,
            },
            plantObservations: {
              where: collectionWhere,
              include: {...parties,listing:true},
              orderBy: [{ observedAt: 'desc' }, { id: 'desc' }],
              skip: (sightingPage - 1) * chapterSize,
              take: chapterSize + 1,
            },
            _count: {
              select: { acquisitionResearchEntries: true, plantObservations: true, acquisitionRecords: true },
            },
          },
        })
      : null,
    selectedId ? receipts(collection.id, recordPage, selectedId) : null,
    selectedId
      ? prisma.plantObservation.groupBy({
          by: ['currency'],
          where: { ...collectionWhere, plantDefinitionId: selectedId, observedPrice: { not: null } },
          _min: { observedPrice: true },
          _avg: { observedPrice: true },
          orderBy: { currency: 'asc' },
          take: 10,
        })
      : [],
  ])
  const photo = (id: string) => photos.find((p) => p.entityId === id)
  const selectedObservation =
    selected && sp.observation
      ? await prisma.plantObservation.findFirst({
          where: { ...collectionWhere, id: sp.observation, plantDefinitionId: selected.id },
          include: parties,
        })
      : null
  const active = definitions.filter(
    (d) => !['FULFILLED', 'NO_LONGER_INTERESTED'].includes(d.acquisitionStatus!)
  ).length
  const fulfilled = definitions.filter((d) => d.acquisitionStatus === 'FULFILLED').length
  const desired = selected?.desiredLocation?.collectionId === collection.id ? selected.desiredLocation.name : null
  const compatibility =
    selected?.desiredLocationId && desired
      ? evaluatePlantLocationCompatibility({
          plantRequirements: await getEffectivePlantEnvironmentRequirements(prisma, collection.id, {
            plantDefinitionId: selected.id,
          }),
          locationEnvironment: await getEffectiveLocationEnvironment(
            prisma,
            collection.id,
            selected.desiredLocationId
          ),
        })
      : null
  const suitability = compatibility
    ? {
        GOOD_MATCH: 'Good match',
        CAUTION: 'Review recommended',
        POOR_MATCH: 'Poor match',
        INSUFFICIENT_DATA: 'Not enough data',
      }[compatibility.overallStatus]
    : 'Not assessed'
  const preferences = selected
    ? [
        ...selected.preferredSellers.map((p) =>
          [...new Set([p.seller.name, p.sellerStorefront?.handleOrName].filter(Boolean))].join(' · ')
        ),
        ...selected.preferredDistributors.map((p) => p.distributor.name),
        ...preferredVendors(selected.preferredVendorsJson),
      ]
    : []
  const returnQuery = new URLSearchParams(sp.returnQuery?.slice(0, 2000))
  const href = (changes: Record<string, string | number | undefined> = {}, section = '') => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries({
      definition: sp.definition || selectedId,
      q,
      sort,
      status: statusFilter,
      priority,
      returnQuery: returnQuery.toString(),
      ...changes,
    })) {
      if (value) params.set(key, String(value))
    }
    return path('/acquisitions?' + params.toString() + (section ? '#' + section : ''))
  }
  const back = (saved: string) => href({ saved })
  const today = dateInputValue(new Date())
  const activeSellers = sellers
    .filter((s) => s.active)
    .map((s) => ({ ...s, storefronts: s.storefronts.filter((c) => c.active) }))
  const locationOptions = locationNodes.map((l) => ({ id: l.id, label: locationPath(l.id, locationNodes) }))

  const fields = (saved: string) =>
    selected && (
      <>
        <input type="hidden" name="collectionSlug" value={collection.slug} />
        <input type="hidden" name="plantDefinitionId" value={selected.id} />
        <input type="hidden" name="expectedUpdatedAt" value={selected.updatedAt.toISOString()} />
        <input type="hidden" name="back" value={back(saved)} />
      </>
    )
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-serif text-3xl font-bold">Acquisition Pipeline</h2>
          <p className="mt-1 text-sm text-[var(--ax-muted)]">
            Research plants, compare sightings and record additions to your collection.
          </p>
        </div>
        <Link
          className="inline-flex items-center gap-2 rounded-md border px-4 py-2.5 text-sm font-semibold"
          href={path('/wishlist?' + returnQuery.toString())}
        >
          <Leaf size={16} />
          Plant Wishlist
        </Link>
      </header>
      {errors[sp.error] && typeof errors[sp.error] === 'string' ? (
        <p role="alert" className="rounded-lg bg-[var(--ax-warning-soft)] p-4 text-[var(--ax-warning)]">
          {errors[sp.error]}
        </p>
      ) : messages[sp.saved] && typeof messages[sp.saved] === 'string' ? (
        <p role="status" className="rounded-lg bg-[var(--ax-success-soft)] p-4 text-[var(--ax-success)]">
          {messages[sp.saved]}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-4 text-sm font-semibold">
        <p className="flex items-center gap-2">
          <span className="font-serif text-2xl text-[var(--ax-primary)]">{active}</span> {active === 1 ? 'Active target' : 'Active targets'}
        </p>
        <p className="flex items-center gap-2">
          <span className="font-serif text-2xl text-[var(--ax-primary)]">{fulfilled}</span> Fulfilled
        </p>
        {(q || priority || statusFilter) && <span>Filtered results</span>}
        {canEdit && (
          <div className="sm:ml-auto max-w-full has-[details[open]]:w-full">
            <PipelineForm
              action={createAcquisitionTarget}
              id="new-target"
              summary="Add acquisition target"
              label="Add target"
              primary
            >
              <div className="grid gap-3 md:grid-cols-4">
                <input type="hidden" name="collectionSlug" value={collection.slug} />
                <Field label="Genus" help="Required unless you provide a provisional taxon." name="genus" />
                <Field
                  label="Species"
                  help="Species epithet. Leave blank when the accepted horticultural name intentionally omits species (for example, Begonia ‘Looking Glass’). Use sp. only when the species is genuinely unknown."
                  name="species"
                  autoCapitalize="none"
                />
                <Field label="Cultivar" name="cultivarName" />
                <Field
                  label="Provisional / working taxon"
                  help="Use an unresolved seller name or suspected identity. It will be displayed prominently and marked for identification review."
                  name="provisionalTaxon"
                />
                <Select label="Status" name="acquisitionStatus" defaultValue="WISHLIST">
                  {acquisitionStatuses.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
                <Select label="Priority" name="acquisitionPriority" defaultValue="3">
                  {[5, 4, 3, 2, 1].map((value) => (
                    <option key={value} value={value}>
                      {stars(value)} {value}
                    </option>
                  ))}
                </Select>
                <Field label="Desired size" name="desiredSpecimenSize" placeholder="4″, plug, mature" />
                <Field
                  label="Ideal price"
                  name="idealPurchasePrice"
                  type="number"
                  step="0.01"
                  min="0"
                  max="999999999.99"
                />
                <Field
                  label="Maximum price"
                  name="maximumPurchasePrice"
                  type="number"
                  step="0.01"
                  min="0"
                  max="999999999.99"
                />
                <Select
                  label="Desired location"
                  name="desiredLocationId"
                  defaultValue=""
                  wrapperClassName="md:col-span-2"
                >
                  <option value="">No desired location</option>
                  {locationNodes.map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.code} · {locationPath(location.id, locationNodes)}
                    </option>
                  ))}
                </Select>
                <PreferredProvenanceFields sellers={sellers} distributors={distributors} />
                <Field
                  label="Other preferred vendor notes"
                  name="preferredVendors"
                  placeholder="Unlisted sellers or useful buying notes"
                  wrapperClassName="md:col-span-2"
                />
                <TextArea
                  label="Interest notes"
                  name="acquisitionInterestNotes"
                  wrapperClassName="md:col-span-2"
                />
                <TextArea
                  label="Research summary"
                  name="acquisitionResearchSummary"
                  wrapperClassName="md:col-span-2"
                />
              </div>
            </PipelineForm>
          </div>
        )}
      </div>
      <div className={styles.layout} data-selected={!!sp.definition && !!selected}>
        <aside id="targets" className="ax-surface overflow-hidden rounded-lg border">
          <div className="shrink-0 border-b p-4">
            <h3 className="mb-3 font-serif text-xl font-semibold">Targets · {definitions.length}</h3>
            <form key={href()} className="grid grid-cols-2 items-end gap-2">
              {selected && <input type="hidden" name="definition" value={selected.id} />}
              {sp.returnQuery && <input type="hidden" name="returnQuery" value={returnQuery.toString()} />}
              <Field
                label="Search"
                name="q"
                defaultValue={q}
                maxLength={150}
                wrapperClassName="col-span-2"
                placeholder="Plant, vendor or note"
              />
              <Select label="Sort by" name="sort" defaultValue={sort}>
                {sorting.map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </Select>
              <Select label="Status" name="status" defaultValue={statusFilter || ''}>
                <option value="">All statuses</option>
                {acquisitionStatuses.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
              <Select label="Priority" name="priority" defaultValue={priority || ''}>
                <option value="">All priorities</option>
                {[5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>
                    {n} of 5
                  </option>
                ))}
              </Select>
              <Button>Apply</Button>
            </form>
            {sp.definition && !selected && (
              <p role="status" className="mt-3 text-sm">
                Selected target unavailable in these results.{' '}
                <Link className="underline" href={path('/acquisitions')}>
                  Reset filters
                </Link>
              </p>
            )}
          </div>
          <nav className={styles.targets} aria-label="Acquisition targets">
            {rows.map((d) => (
              <Link
                key={d.id}
                prefetch={false}
                aria-current={selected?.id === d.id ? 'true' : undefined}
                href={href({ definition: d.id }, 'target')}
                className={cn(
                  'flex items-start gap-3 border-b border-l-4 p-3 text-xs hover:bg-[var(--ax-primary-wash)]',
                  selected?.id === d.id
                    ? 'border-l-[var(--ax-primary)] bg-[var(--ax-primary-soft)]'
                    : 'border-l-transparent'
                )}
              >
                <div className="size-12 shrink-0 overflow-hidden rounded-md">
                  <PlantImage src={photo(d.id)} alt="" />
                </div>
                <div className="grid min-w-0 flex-1 gap-1">
                  <h4 className="font-serif text-base font-semibold leading-tight">
                    <BotanicalName value={d} />
                  </h4>
                  {d.aliases[0] && <p>{d.aliases[0].name}</p>}
                  <div className="flex flex-wrap justify-between gap-1 font-semibold text-[var(--ax-primary)]">
                    <span
                      aria-label={d.acquisitionPriority ? d.acquisitionPriority + ' of 5 priority' : 'No priority'}
                    >
                      {stars(d.acquisitionPriority)}
                    </span>
                    <span>Max {money(d.maximumPurchasePrice)}</span>
                  </div>
                  <p className="text-[var(--ax-muted-strong)]">
                    {statusLabel(d.acquisitionStatus)} · {d._count.instances ? 'Owned' : 'Not owned'}
                  </p>
                </div>
              </Link>
            ))}
            {!rows.length && <p className="p-4 text-sm">No targets match these filters.</p>}
          </nav>
          <div className="shrink-0 px-4">
            <Pages
              page={page}
              more={page * pageSize < definitions.length}
              href={(n) => href({ page: n }, 'targets')}
            />
          </div>
        </aside>
        {selected && records ? (
          <div
            id="target"
            className={cn(styles.workspace, 'grid min-w-0 grid-cols-1 gap-4')}
            key={selected.id + ':' + selected.updatedAt.toISOString()}
          >
            <a
              className={cn(styles.mobile, 'flex items-center gap-2 text-sm font-semibold underline')}
              href="#targets"
            >
              <ArrowLeft size={16} />
              Back to targets
            </a>
            <Card>
              <div className="flex flex-wrap items-start gap-4">
                <div className="aspect-[4/5] w-20 shrink-0 overflow-hidden rounded-lg sm:w-36">
                  <PlantImage src={photo(selected.id)} alt={plantDisplayName(selected)} />
                </div>
                <div className="min-w-0 flex-[1_1_11rem]">
                  <p className="text-xs font-bold uppercase tracking-widest text-[var(--ax-primary)]">
                    {statusLabel(selected.acquisitionStatus)} · {stars(selected.acquisitionPriority)}
                  </p>
                  <h3 className="mt-1 font-serif text-2xl font-semibold leading-tight sm:text-3xl">
                    <BotanicalName value={selected} />
                  </h3>
                  <p className="mt-1 text-sm text-[var(--ax-muted)]">
                    {plantNeedsIdentification(selected) ? (
                      <>
                        Identification review · <BotanicalName value={selected} accepted />
                      </>
                    ) : (
                      <>Identification · {taxonomyLabel(selected.confidence)}</>
                    )}{' '}
                    · {definitions[index]._count.instances || 'No'}{' '}
                    {definitions[index]._count.instances === 1 ? 'active specimen' : 'active specimens'}
                  </p>
                  <dl className="mt-4 flex flex-wrap gap-4 sm:gap-8 tabular-nums">
                    <div>
                      <dt className="text-sm text-[var(--ax-muted)]">Ideal price</dt>
                      <dd className="text-lg sm:text-xl font-semibold">{money(selected.idealPurchasePrice)}</dd>
                    </div>
                    <div>
                      <dt className="text-sm text-[var(--ax-muted)]">Maximum</dt>
                      <dd className="text-lg sm:text-xl font-semibold text-[var(--ax-primary)]">
                        {money(selected.maximumPurchasePrice)}
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-sm underline">
                    <Link href={path('/plants/' + selected.id + '/edit')}>Open definition</Link>
                    {selected.acquisitionStatus !== 'NO_LONGER_INTERESTED' && (
                      <Link
                        href={path(
                          '/wishlist' +
                            (selected.acquisitionStatus === 'FULFILLED' ? '?status=FULFILLED' : '') +
                            '#wish-' +
                            selected.id
                        )}
                      >
                        View wishlist entry
                      </Link>
                    )}
                  </div>
                </div>
              </div>
              {canEdit && (
                <div className="mt-4 flex flex-wrap gap-3 [&_details[open]]:w-full">
                  <PipelineForm
                    key={selectedObservation?.id || sp.action || 'record'}
                    id="acquire"
                    summary="Record acquisition"
                    label="Confirm acquisition"
                    action={createPlantAcquisitionRecord}
                    primary
                    open={sp.action === 'acquire' || !!selectedObservation}
                  >
                    {fields('record')}
                    <h4 className="font-serif text-xl font-semibold">
                      Acquire <BotanicalName value={selected} />
                    </h4>
                    <p className="text-sm text-[var(--ax-muted)]">
                      Record only confirmed facts. Leave unknown prices blank and enter 0 for a free plant. Add
                      gift, trade or purchase details in Notes.
                    </p>
                    {selectedObservation && (
                      <>
                        <input type="hidden" name="observationId" value={selectedObservation.id} />
                        <p className="rounded-md bg-[var(--ax-primary-wash)] p-3 text-sm">
                          Linked sighting · {partyLabel(selectedObservation)} ·{' '}
                          {money(selectedObservation.observedPrice, selectedObservation.currency)} ·{' '}
                          {formatDate(selectedObservation.observedAt)}{' '}
                          <Link href={href({ action: 'acquire' }, 'acquire')} className="underline">
                            Unlink
                          </Link>
                        </p>
                      </>
                    )}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field
                        label="Acquisition date (required)"
                        name="acquiredAt"
                        type="date"
                        max={today}
                        required
                      />
                      <Field label="Quantity (required)" name="quantity" type="number" min="1" max="50" required />
                      <Field
                        label="Price per specimen"
                        name="price"
                        type="number"
                        step="0.01"
                        min="0"
                        max="999999999.99"
                      />
                      <Field
                        label="Currency"
                        name="currency"
                        defaultValue={selectedObservation?.currency || 'USD'}
                        pattern="[A-Za-z]{3}"
                        maxLength={3}
                        required
                      />
                    </div>
                    {preferences.length > 0 && (
                      <p className="text-sm">Preferences only · {preferences.join(', ')}</p>
                    )}
                    <DistributorFields distributors={distributors} sellers={activeSellers} />
                    <AcquisitionSourceChainFields sources={sources} />
                    <h5 className="font-semibold">Specimen details</h5>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field
                        label="Specimen size"
                        name="specimenSize"
                        placeholder={selectedObservation?.specimenSize || selected.desiredSpecimenSize || ''}
                      />
                      <Field label="Pot size" name="potSize" />
                    </div>
                    {desired && (
                      <p className="text-sm">
                        Desired location · {desired}. Confirm the actual placement separately.
                      </p>
                    )}
                    <LocationCompatibilitySelect
                      collectionSlug={collection.slug}
                      name="initialLocationId"
                      label="Initial location"
                      plantDefinitionId={selected.id}
                      locations={locationOptions}
                    />
                    <InstanceOptions>
                      <Field
                        label="Acquisition label"
                        name="acquisitionLabel"
                        help="Saved on each created specimen."
                      />
                      <PlantInstanceTypeSelect />
                      <LifecycleDateFields includeAcquisitionDate={false} />
                      <Select label="Initial substrate" name="substrateMode" defaultValue="RECEIVED_SUBSTRATE">
                        {substrateModes.map((mode) => (
                          <option key={mode} value={mode}>
                            {substrateLabel(mode)}
                          </option>
                        ))}
                      </Select>
                      <Select label="Substrate recipe version" name="substrateRecipeVersionId" defaultValue="">
                        <option value="">Choose when using Recipe</option>
                        {substrateVersions.map((version) => (
                          <option key={version.id} value={version.id}>
                            {version.recipe.name} v{version.versionNumber}
                          </option>
                        ))}
                      </Select>
                      <Field label="Received/custom substrate description" name="receivedSubstrateDescription" />
                      <Field label="Substrate notes" name="substrateNotes" />
                    </InstanceOptions>
                    <Select label="After acquisition (required)" name="fulfillmentChoice" defaultValue="" required>
                      <option value="">Choose an outcome</option>
                      <option value="FULFILLED">Mark intent fulfilled</option>
                      <option value="KEEP_ACTIVE">Leave intent unchanged</option>
                      <option value="REPEAT_PURCHASE">Seek another specimen</option>
                    </Select>
                    <TextArea
                      label="Notes"
                      name="notes"
                      placeholder="How you acquired it, condition and other details"
                    />
                    <label className="flex items-start gap-2 text-sm font-medium">
                      <input type="checkbox" className="mt-1" name="confirmAcquisition" value="yes" required />
                      <span>
                        I confirm this acquisition and reviewed the quantity, accession and fulfillment choices.
                      </span>
                    </label>
                  </PipelineForm>
                  <PipelineForm
                    id="intent"
                    summary="Edit acquisition intent"
                    label="Save intent"
                    action={updateAcquisitionIntent}
                  >
                    {fields('intent')}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Select
                        label="Status"
                        name="acquisitionStatus"
                        defaultValue={selected.acquisitionStatus || ''}
                      >
                        <option value="">No acquisition intent</option>
                        {acquisitionStatuses.map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </Select>
                      <Select
                        label="Priority"
                        name="acquisitionPriority"
                        defaultValue={String(selected.acquisitionPriority ?? '')}
                      >
                        <option value="">No priority</option>
                        {[5, 4, 3, 2, 1].map((value) => (
                          <option key={value} value={value}>
                            {stars(value)} {value}
                          </option>
                        ))}
                      </Select>
                      <Field
                        label="Desired size"
                        name="desiredSpecimenSize"
                        defaultValue={selected.desiredSpecimenSize}
                      />
                      <Field
                        label="Ideal price"
                        name="idealPurchasePrice"
                        type="number"
                        step="0.01"
                        min="0"
                        max="999999999.99"
                        defaultValue={selected.idealPurchasePrice ? String(selected.idealPurchasePrice) : ''}
                      />
                      <Field
                        label="Maximum price"
                        name="maximumPurchasePrice"
                        type="number"
                        step="0.01"
                        min="0"
                        max="999999999.99"
                        defaultValue={selected.maximumPurchasePrice ? String(selected.maximumPurchasePrice) : ''}
                      />
                      <div className="sm:col-span-2">
                        {selected.desiredLocationId && !locationNodes.some((l) => l.id === selected.desiredLocationId) && (
                          <label className="mb-2 flex items-start gap-2 text-sm">
                            <input type="checkbox" className="mt-1" required />
                            The previous location is inactive. I confirm clearing it or choosing a different location.
                          </label>
                        )}
                        <LocationCompatibilitySelect
                          collectionSlug={collection.slug}
                          name="desiredLocationId"
                          label="Desired location"
                          defaultValue={selected.desiredLocationId}
                          plantDefinitionId={selected.id}
                          locations={locationNodes.map((location) => ({
                            id: location.id,
                            label: `${location.code} · ${locationPath(location.id, locationNodes)}`,
                          }))}
                        />
                      </div>
                      <PreferredProvenanceFields
                        sellers={sellers}
                        distributors={distributors}
                        defaultSellerIds={selected.preferredSellers
                          .filter((preference) => !preference.sellerStorefrontId)
                          .map((preference) => preference.sellerId)}
                        defaultStorefrontIds={selected.preferredSellers.flatMap((preference) =>
                          preference.sellerStorefrontId ? [preference.sellerStorefrontId] : []
                        )}
                        defaultDistributorIds={selected.preferredDistributors.map(
                          (preference) => preference.distributorId
                        )}
                      />
                      <TextArea
                        label="Other preferred vendor notes"
                        name="preferredVendors"
                        defaultValue={preferredVendors(selected.preferredVendorsJson).join('\n')}
                        wrapperClassName="sm:col-span-2"
                      />
                      <TextArea
                        label="Interest notes"
                        name="acquisitionInterestNotes"
                        defaultValue={selected.acquisitionInterestNotes}
                        wrapperClassName="sm:col-span-2"
                      />
                      <TextArea
                        label="Research summary"
                        name="acquisitionResearchSummary"
                        defaultValue={selected.acquisitionResearchSummary}
                        wrapperClassName="sm:col-span-2"
                      />
                    </div>
                  </PipelineForm>
                </div>
              )}
              <section className="mt-5 space-y-2 border-t pt-4 text-sm">
                <h4 className="font-serif text-xl font-semibold">Acquisition intent</h4>
                {selected.desiredSpecimenSize && (
                  <p>
                    <strong>Desired size</strong> ·{' '}
                    {formatTypography(selected.desiredSpecimenSize, { mode: 'measurement' })}
                  </p>
                )}
                {preferences.length > 0 && (
                  <p>
                    <strong>Preferred sources</strong> · {preferences.join(', ')}
                  </p>
                )}
                {selected.acquisitionInterestNotes && (
                  <p className="whitespace-pre-wrap">{formatTypography(selected.acquisitionInterestNotes)}</p>
                )}
                {selected.acquisitionResearchSummary && (
                  <div className="rounded-lg bg-[var(--ax-primary-wash)] p-3">
                    <p className="mb-1 font-bold text-[var(--ax-primary)]">Research summary</p>
                    <p className="whitespace-pre-wrap">{formatTypography(selected.acquisitionResearchSummary)}</p>
                  </div>
                )}
                {compatibility ? (
                  <details>
                    <summary className="cursor-pointer font-semibold text-[var(--ax-primary)]">
                      {desired} · {suitability}
                    </summary>
                    <PlantLocationCompatibilityPanel
                      result={{
                        ...compatibility,
                        checks: compatibility.checks.filter((c) => c.status !== 'UNKNOWN'),
                      }}
                      title="Desired location"
                      unitPreferences={unitPreferences}
                    />
                    {compatibility.checks.some((c) => c.status === 'UNKNOWN') && (
                      <details>
                        <summary className="cursor-pointer">View missing comparisons</summary>
                        <PlantLocationCompatibilityPanel
                          result={{
                            ...compatibility,
                            checks: compatibility.checks.filter((c) => c.status === 'UNKNOWN'),
                          }}
                          title="Missing comparisons"
                          unitPreferences={unitPreferences}
                        />
                      </details>
                    )}
                  </details>
                ) : (
                  <p className="text-[var(--ax-muted)]">No desired location selected.</p>
                )}
              </section>
            </Card>
            <nav
              aria-label="Target sections"
              className="flex flex-wrap justify-around gap-2 text-sm font-semibold text-[var(--ax-primary)]"
            >
              <a className="p-2" href="#journal">
                Journal · {selected._count.acquisitionResearchEntries}
              </a>
              <a className="p-2" href="#sightings">
                Sightings · {selected._count.plantObservations}
              </a>
              <a className="p-2" href="#records">
                Records · {selected._count.acquisitionRecords}
              </a>
            </nav>

            <Card id="journal">
              <h4 className="mb-3 flex items-center gap-2 font-serif text-xl font-semibold">
                <BookOpen size={20} /> Research journal
              </h4>
              {canEdit && (
                <PipelineForm
                  key={selected._count.acquisitionResearchEntries}
                  id="research"
                  summary="Add journal entry"
                  label="Save entry"
                  action={createAcquisitionResearchEntry}
                >
                  {fields('journal')}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Entry date" name="occurredAt" type="date" max={today} defaultValue={today} />
                    <Field label="Title" name="title" />
                  </div>
                  <TextArea label="Research notes (required)" name="body" required />
                  <Field label="Source citation" name="sourceCitation" />
                  <TextArea label="URLs" name="urls" placeholder="One reference link per line" />
                </PipelineForm>
              )}
              {selected.acquisitionResearchEntries.slice(0, chapterSize).map((entry) => (
                <article
                  key={entry.id}
                  className="mt-5 space-y-2 border-l-2 border-[var(--ax-primary)] pl-4 text-sm"
                >
                  <p className="text-xs font-semibold text-[var(--ax-primary)]">
                    {formatDate(entry.occurredAt)} · <BotanicalName value={selected} />
                    {entry.createdByUserId && entry.createdByUserId === user?.id ? ' · By you' : ''}
                  </p>
                  <h5 className="font-serif text-xl font-semibold">{formatTypography(entry.title)}</h5>
                  <p className="whitespace-pre-wrap leading-relaxed">{formatTypography(entry.body)}</p>
                  {entry.sourceCitation && <p className="text-[var(--ax-muted)]">{entry.sourceCitation}</p>}
                  {urlList(entry.urlsJson).map((url, i) =>
                    /^https?:\/\//i.test(url) ? (
                      <a key={i} className="block underline" href={url} target="_blank" rel="noreferrer">
                        {url}
                      </a>
                    ) : (
                      <span key={i} className="block">
                        {url}
                      </span>
                    )
                  )}
                </article>
              ))}
              {!selected._count.acquisitionResearchEntries && (
                <p className="mt-3 text-sm text-[var(--ax-muted)]">No research entries yet.</p>
              )}
              <Pages
                page={journalPage}
                more={selected.acquisitionResearchEntries.length > chapterSize}
                href={(n) => href({ journal: n }, 'journal')}
              />
            </Card>
            <Card id="sightings" className="scroll-mt-20">
              <h4 className="mb-3 flex items-center gap-2 font-serif text-xl font-semibold">
                <Binoculars size={20} /> Seller sightings
              </h4>
              {user&&showWatch&&<WatchPanel plant={selected} slug={collection.slug} userId={user.id}/>}
              {prices.map((p) => (
                <p key={p.currency} className="mb-3 text-sm text-[var(--ax-muted)]">
                  Observed · {p.currency} · Low {money(p._min.observedPrice, p.currency)} · Average{' '}
                  {money(p._avg.observedPrice, p.currency)}
                </p>
              ))}
              {canEdit && (
                <PipelineForm
                  key={selected._count.plantObservations}
                  id="sighting"
                  summary="Add sighting"
                  label="Save sighting"
                  action={createPlantObservation}
                >
                  {fields('sighting')}
                  <Field label="Date observed" name="observedAt" type="date" defaultValue={today} max={today} />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <p className="text-sm sm:col-span-2">Use public product details only. Monitoring may share seller names, listing URLs and variants with the research provider.</p>
                    <Field label="Listing URL" name="listingUrl" type="url" maxLength={1500} placeholder="https://…" />
                    <Field label="Product variant (optional)" name="variant" maxLength={120}/>
                    <Field label="Seller name (if unlisted)"  name="vendor" />
                    <Select label="Availability when seen" name="availability" defaultValue="UNKNOWN">
                      {availabilities.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </Select>
                    <Field label="Observed price" name="observedPrice" type="number" step="0.01" min="0" />
                    <Field
                      label="Currency"
                      name="currency"
                      defaultValue="USD"
                      pattern="[A-Za-z]{3}"
                      maxLength={3}
                      required
                    />
                    <Field label="Specimen size" name="specimenSize" />
                    <Field label="Condition" name="condition" />
                  </div>
                  <DistributorFields distributors={distributors} sellers={activeSellers} />
                  <TextArea label="Notes" name="notes" />
                  <label className="flex items-start gap-2 text-sm">
                    <input className="mt-1" type="checkbox" name="isPublic" />
                    <span>
                      <strong>Public observation</strong> · Allow date, price, size, condition and availability in
                      public summaries. Seller and channel visibility follow collection settings.
                    </span>
                  </label>
                </PipelineForm>
              )}
              {selected.plantObservations.slice(0, chapterSize).map((o) => (
                <article key={o.id} className="mt-4 space-y-2 border-t pt-4 text-sm">
                  <p className="text-xs font-semibold text-[var(--ax-primary)]">
                    {formatDate(o.observedAt)} · {historicalStock(o.evidence)??availabilities.find(([v]) => v === o.availability)?.[1]} when seen{o.isPublic ? ' · Public observation' : ''}
                  </p>
                  <div className="flex flex-wrap justify-between gap-2">
                    <h5 className="font-serif text-lg font-semibold">{partyLabel(o)}</h5>
                    <strong className="tabular-nums">
                      {o.observedPrice == null
                        ? 'Price unknown'
                        : money(o.observedPrice, o.currency) + ' ' + o.currency}
                    </strong>
                  </div>
                  {(o.specimenSize || o.condition) && (
                    <p>
                      {formatTypography(o.specimenSize, { mode: 'measurement' })} {formatTypography(o.watchJobId?o.condition?.toLowerCase().replaceAll('_',' '):o.condition)}
                    </p>
                  )}
                  {showWatch&&<SightingEvidence item={o} slug={collection.slug} manage={watchManager} days={watchPolicy(selected).days??watchDays}/>}
                  {o.notes && <p className="whitespace-pre-wrap">{formatTypography(o.notes)}</p>}
                  {canEdit && (
                    <Link
                      className="inline-block py-1 font-semibold text-[var(--ax-primary)] underline"
                      href={href({ action: 'acquire', observation: o.id }, 'acquire')}
                    >
                      Acquire from this sighting
                    </Link>
                  )}
                </article>
              ))}
              {!selected._count.plantObservations && (
                <p className="mt-3 text-sm text-[var(--ax-muted)]">No sightings yet.</p>
              )}
              <Pages
                page={sightingPage}
                more={selected.plantObservations.length > chapterSize}
                href={(n) => href({ sightings: n }, 'sightings')}
              />
            </Card>
            <Card id="records">
              <h4 className="mb-3 flex items-center gap-2 font-serif text-xl font-semibold">
                <ReceiptText size={20} /> Acquisition records
              </h4>
              {records.groups.map((lines) => (
                <Receipt canViewEvidence={canViewEvidence} key={lines[0].id} lines={lines} collection={collection} />
              ))}
              {!records.groups.length && (
                <p className="text-sm text-[var(--ax-muted)]">No recorded acquisitions on this page.</p>
              )}
              <Pages page={recordPage} more={records.more} href={(n) => href({ records: n }, 'records')} />
              {selected.instances.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-sm font-semibold">
                    Active specimens of this plant
                  </summary>
                  <div className="flex flex-wrap gap-3 text-sm">
                    {selected.instances.map((instance) => (
                      <Link
                        className="font-mono underline"
                        key={instance.id}
                        href={path('/instances/' + instance.id)}
                      >
                        {instance.plantId}
                      </Link>
                    ))}
                  </div>
                </details>
              )}
            </Card>
          </div>
        ) : (
          <Card>
            <p>
              {sp.definition
                ? 'Choose a matching acquisition target.'
                : 'Add an acquisition target to start your journal.'}
            </p>
          </Card>
        )}
      </div>
      <details className="ax-surface rounded-lg border p-4 [overflow-wrap:anywhere]" open={!!sp.history}>
        <summary className="cursor-pointer py-2 font-serif text-xl font-semibold">Purchase history</summary>
        <div id="history" className="scroll-mt-24">
          <h3 className="font-serif text-xl font-semibold">All acquisition records</h3>
          <p className="mt-1 text-sm text-[var(--ax-muted)]">
            Includes purchases, gifts and transfers. The acquisition method is preserved in the recorded notes when
            provided.
          </p>
          <nav className="my-3 flex flex-wrap gap-2 text-sm">
            {[
              ['', 'All'],
              ['single', 'Individual records'],
              ['batch', 'Batches'],
            ].map(([kind, label]) => (
              <Link
                key={label}
                href={href({ history: 1, kind }, 'history')}
                className={cn(
                  'rounded-md border px-3 py-2',
                  historyKind === kind && 'bg-[var(--ax-primary-soft)] font-semibold'
                )}
              >
                {label}
              </Link>
            ))}
          </nav>
          {history.groups.map((lines) => (
            <Receipt canViewEvidence={canViewEvidence} key={lines[0].id} lines={lines} collection={collection} />
          ))}
          {!history.groups.length && <p>No matching acquisition records.</p>}
          <Pages
            page={historyPage}
            more={history.more}
            href={(n) => href({ history: n, kind: historyKind }, 'history')}
          />
        </div>
      </details>
    </div>
  )
}
