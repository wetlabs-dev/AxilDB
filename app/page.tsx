import { IllustrationNotice } from '@/components/IllustrationNotice'
import { UpdateBanner } from '@/components/UpdateBanner'
import { visiblePlans } from '@/lib/protocols/plan-scope'
import { formatTypography } from '@/lib/typography'
import { PlantImage, type PlantImageFrame } from '@/components/PlantImage'
import { Card } from '@/components/ui'
import { researchReviewQueues, type OpenReviewItem } from '@/lib/dashboard-reviews'
import { OpenReviewItems } from '@/components/OpenReviewItems'
import { hasAuthority } from '@/lib/protocols/store'
import { DashboardMetric } from '@/components/DashboardMetric'
import { DashboardCare } from '@/components/DashboardCare'
import { careQueueLocationSections } from '@/lib/care-queue-locations'
import type { SemanticColor } from '@/lib/care-category-presentation'
import { filterCareQueue, getCareQueue } from '@/lib/care-queue'
import { canCreateInCollection, canEditInCollection, canManageCollection, collectionPath, requireCollectionViewer } from '@/lib/collections'
import { loadCareForecast } from '@/lib/care-forecast-service'
import { addCalendarDays, formatDate, parseDateLocal, startOfDayInTimeZone } from '@/lib/time'
import { recentCollectionUpdates } from '@/lib/collection-updates'
import { prisma } from '@/lib/prisma'
import { isServerAdminRole } from '@/lib/roles'
import { allowedEventVisibilities } from '@/lib/events/visibility'
import { resolveSunshineTarget, sunshineCountLabel, sunshineCounts, sunshineKey } from '@/lib/sunshine'
import { cn, fmtDate, plantName } from '@/lib/utils'
import { plantInstanceTypeLabel, transitionalPlantInstanceTypes } from '@/lib/plant-instance-types'
import { Archive, Heart, Flower2, GalleryHorizontal, GitBranch, Leaf, MapPin, Plus, Search, ShieldCheck, Sparkles, Sprout, Sun } from 'lucide-react'
import Link from 'next/link'

type PhotoLookup = Record<string, PlantImageFrame | undefined>
type DashboardStat = [label: string, value: number, Icon: typeof Leaf, color: SemanticColor, href: string]
type ActivityKind = 'propagation' | 'bloom' | 'sport' | 'acquired' | 'archive' | 'sunshine' | 'location' | 'condition' | 'exhibit'
type ActivityItem = {
  id: string
  kind: ActivityKind
  href: string
  date: Date
  title: string
  subtitle: string
  detail?: string | null
  image?: PlantImageFrame
}

function coverFor(photos: PhotoLookup, id?: string | null) {
  return id ? photos[id] : undefined
}

const activityStyles: Record<ActivityKind, { label: string; className: string; imageClassName: string; icon: typeof Leaf }> = {
  propagation: {
    label: 'Propagation',
    icon: GitBranch,
    className: 'border-[#b7caa9] bg-[#f4f8ed]',
    imageClassName: 'bg-[#d6dfc9]/65 text-[#2f6b45]',
  },
  bloom: {
    label: 'Bloom',
    icon: Flower2,
    className: 'border-[#e8c4b7] bg-[#fff4ee]',
    imageClassName: 'bg-[#f3d5ca]/55 text-[#9a4f3b]',
  },
  sport: {
    label: 'Sport review',
    icon: Sparkles,
    className: 'border-[#d8c3e9] bg-[#fbf4ff]',
    imageClassName: 'bg-[#e9d8f3]/55 text-[#72508a]',
  },
  acquired: {
    label: 'New plant',
    icon: Leaf,
    className: 'border-[#c7d5b9] bg-[#f7f8ee]',
    imageClassName: 'bg-[#e2ead7]/65 text-[#2f6b45]',
  },
  archive: {
    label: 'Archived',
    icon: Archive,
    className: 'border-stone-300 bg-stone-100/70 opacity-80',
    imageClassName: 'bg-stone-200 text-stone-500 grayscale',
  },
  sunshine: {
    label: 'Sunshine',
    icon: Sun,
    className: 'activity-sunshine-card border-[#ead486] bg-[#fff9df]',
    imageClassName: 'activity-sunshine-image bg-[#f4e7aa]/55 text-[#7a5a00]',
  },
  location: { label: 'Location move', icon: MapPin, className: 'border-sky-200 bg-sky-50', imageClassName: 'bg-sky-100 text-sky-800' },
  condition: { label: 'Condition resolved', icon: ShieldCheck, className: 'ax-status-success', imageClassName: 'ax-status-success' },
  exhibit: { label: 'Exhibit', icon: GalleryHorizontal, className: 'ax-status-rose', imageClassName: 'ax-status-rose' },
}
const activityKinds = Object.keys(activityStyles) as ActivityKind[]

function activityHref(slug: string, activityTake: number, history: boolean, includedKinds?: ActivityKind[]) {
  const params = new URLSearchParams(history ? { history: '1' } : {})
  const normalizedKinds = includedKinds
    ? activityKinds.filter((kind) => includedKinds.includes(kind))
    : activityKinds
  if (normalizedKinds.length !== activityKinds.length) {
    params.set('type', normalizedKinds.length ? normalizedKinds.join(',') : 'none')
  }
  if (activityTake !== 12) params.set('activity', String(activityTake))
  const qs = params.toString()
  const path = qs ? `/?${qs}` : '/'
  return collectionPath(slug, path) + '#recent-activity'
}

function parseActivityKinds(value?: string) {
  if (!value) return activityKinds
  if (value === 'none') return []
  const selected = value
    .split(',')
    .filter((kind): kind is ActivityKind => activityKinds.includes(kind as ActivityKind))
  return Array.from(new Set(selected))
}

function toggleActivityKind(includedKinds: ActivityKind[], kind: ActivityKind) {
  return includedKinds.includes(kind)
    ? includedKinds.filter((item) => item !== kind)
    : activityKinds.filter((item) => includedKinds.includes(item) || item === kind)
}

function ActivityCard({
  item,
  timezone,
}: {
  item: ActivityItem
  timezone?: string | null
}) {
  const style = activityStyles[item.kind]
  const Icon = style.icon

  return (
    <Link
      href={item.href}
      className={cn(
        'ax-activity-card group grid overflow-hidden rounded-lg border shadow-[0_8px_24px_rgba(47,38,24,0.06)] transition hover:-translate-y-0.5 hover:shadow-[0_14px_34px_rgba(47,38,24,0.10)] sm:h-36 sm:grid-cols-[8.5rem_1fr]',
        style.className,
      )}
    >
      <div className="h-40 overflow-hidden sm:h-full">
        <PlantImage src={item.image} alt="" className={cn('transition duration-300 group-hover:scale-[1.03]', style.imageClassName)} />
      </div>
      <div className="min-h-0 min-w-0 overflow-hidden p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-current/20 bg-white/55 px-2 py-0.5 text-[0.68rem] font-bold uppercase tracking-[0.14em] text-stone-700">
            <Icon className="h-3.5 w-3.5" />
            {style.label}
          </span>
          <span className="text-xs font-medium text-stone-500">{fmtDate(item.date, timezone)}</span>
        </div>
        <h4 className="mt-2 truncate font-serif text-lg leading-tight">{formatTypography(item.title)}</h4>
        <p className="mt-1 truncate text-sm text-stone-700">{item.subtitle}</p>
        {item.detail && <p className="mt-2 line-clamp-2 text-xs leading-5 text-stone-600">{item.detail}</p>}
      </div>
    </Link>
  )
}

export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<{ activity?: string; type?: string; history?: string }>
}) {
  const sp = await searchParams
  const context = await requireCollectionViewer()
  const { collection } = context
  const collectionWhere = { collectionId: collection.id }
  const showHistory = sp.history === '1'
  const activityTake = Math.min(Math.max(Number(sp.activity || 12) || 12, 12), 48)
  const includedActivityKinds = parseActivityKinds(sp.type)
  const includesActivityKind = (kind: ActivityKind) => includedActivityKinds.includes(kind)
  const queryTake = includedActivityKinds.length === activityKinds.length ? activityTake : Math.max(activityTake * 4, 48)
  const preferences = context.user
    ? await prisma.emailPreference.findUnique({ where: { userId: context.user.id } })
    : null
  const canViewCollectionUpdates = canEditInCollection(context.user, context)
  const planScope = visiblePlans(context.user?.id, !!context.user?.twoFactorVerifiedAt)
  const canViewTreatmentRecords = Boolean(context.user && (context.membership?.status === 'ACTIVE' || isServerAdminRole(context.user.role)))
  const canReviewCollectionWork = canEditInCollection(context.user, context)
  const canManageReviews = canManageCollection(context.user, context)
  const canReviewServerWork = Boolean(context.user && isServerAdminRole(context.user.role))
  const now = new Date()
  const todayStart = startOfDayInTimeZone(now, preferences?.timezone)
  const tomorrowStart = addCalendarDays(todayStart, 1, preferences?.timezone)
  const careScope = { workflowSessionVerified: !!context.user?.twoFactorVerifiedAt, collectionId: collection.id, collectionSlug: collection.slug, userId: context.user?.id, timezone: preferences?.timezone ?? undefined, now }
  const careHref = collectionPath(collection.slug, '/care')
  const forecastHref = `${careHref}#care-forecast`
  const activityPageHref = collectionPath(collection.slug, '/activity')
  const treatmentHref = collectionPath(collection.slug, '/treatments/reports')
  const canResumeWorkflow = !showHistory && context.user?.twoFactorVerifiedAt
    ? await hasAuthority(prisma, { collectionId: collection.id, userId: context.user.id }, 'GARDENER')
    : false
  const [
    active,
    propagationEvents,
    acquiredPropagations,
    bloomCount,
    sportCandidates,
    recentProps,
    blooms,
    sports,
    acquired,
    archived,
    careItems,
    locations,
    recentSunshine,
    domainActivityEvents,
  ] = await Promise.all([
    prisma.plantInstance.count({ where: { ...collectionWhere, status: 'ACTIVE' } }),
    prisma.propagationEvent.count({ where: collectionWhere }),
    prisma.plantInstance.count({ where: { ...collectionWhere, status: { not: 'ARCHIVED' }, instanceType: { in: ['ACQUIRED_PROPAGATION', ...transitionalPlantInstanceTypes] } } }),
    prisma.bloomEvent.count({ where: collectionWhere }),
    prisma.plantInstance.count({ where: { ...collectionWhere, OR: [{ isSportCandidate: true }, { sportStatus: { not: 'NONE' } }] } }),
    prisma.propagationEvent.findMany({
      where: collectionWhere,
      take: includesActivityKind('propagation') ? queryTake : 0,
      orderBy: { date: 'desc' },
      include: {
        parents: { include: { parentPlantInstance: { include: { plantDefinition: true } } } },
        children: { include: { childPlantInstance: { include: { plantDefinition: true } } } },
      },
    }),
    prisma.bloomEvent.findMany({
      where: collectionWhere,
      take: includesActivityKind('bloom') ? queryTake : 0,
      orderBy: { bloomStartDate: 'desc' },
      include: { plantInstance: { include: { plantDefinition: true } } },
    }),
    prisma.plantInstance.findMany({
      where: { ...collectionWhere, OR: [{ isSportCandidate: true }, { sportStatus: { not: 'NONE' } }] },
      take: includesActivityKind('sport') ? queryTake : 0,
      include: { plantDefinition: true, currentLocation: true },
      orderBy: { updatedAt: 'desc' },
    }),
    prisma.plantInstance.findMany({
      where: { ...collectionWhere, instanceType: { in: ['MOTHER', 'ACQUIRED_PROPAGATION', ...transitionalPlantInstanceTypes] } },
      take: includesActivityKind('acquired') || includesActivityKind('propagation') ? queryTake : 0,
      orderBy: [{ acquisitionDate: 'desc' }, { createdAt: 'desc' }],
      include: { plantDefinition: true, currentLocation: true },
    }),
    prisma.plantInstance.findMany({
      where: { ...collectionWhere, status: 'ARCHIVED' },
      take: includesActivityKind('archive') ? queryTake : 0,
      orderBy: { archiveDate: 'desc' },
      include: { plantDefinition: true },
    }),
    getCareQueue(prisma, { ...careScope, internalWorkflows: true }),
    showHistory ? [] : prisma.location.findMany({
      where: { collectionId: collection.id, status: 'ACTIVE' },
      select: { id: true, name: true, code: true, sortOrder: true, parentLocationId: true, status: true,
        locationType: { select: { name: true, abbreviation: true } } },
    }),
    prisma.sunshine.findMany({
      where: { ...collectionWhere, targetType: 'PLANT_INSTANCE' },
      orderBy: { createdAt: 'desc' },
      take: includesActivityKind('sunshine') ? queryTake : 0,
      select: { id: true, targetType: true, targetId: true, createdAt: true },
    }),
    prisma.domainEvent.findMany({
      where: {
        collectionId: collection.id,
        visibility: { in: allowedEventVisibilities({ siteRole: context.user?.role, collectionRole: context.membership?.role, publicCollection: collection.visibility === 'PUBLIC' }) },
        redactedAt: null,
        eventType: { in: ['plant.created', 'plant.archived', 'plant.restored', 'plant.location_moved', 'condition.resolved', 'bloom.started', 'bloom.peaked', 'propagation.started', 'propagation.succeeded', 'exhibit.published'] },
      },
      orderBy: { occurredAt: 'desc' },
      take: queryTake,
    }),
  ])
  const [forecast, activeTreatment, adverseTreatmentApplications, activeWorkflow, collectionUpdates] = await Promise.all([
    showHistory ? null : loadCareForecast(prisma, careScope, careItems).catch((error: unknown) => {
      console.error('Dashboard forecast unavailable', error)
      return null
    }),
    !showHistory && canViewTreatmentRecords ? prisma.treatmentPlan.findFirst({
      where: { ...planScope, collectionId: collection.id, status: 'ACTIVE' },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      select: { id: true, title: true },
    }) : null,
    !showHistory && canViewTreatmentRecords ? prisma.treatmentApplication.count({
      where: { OR: [{ treatmentPlanId: null }, { plan: planScope }], collectionId: collection.id, voidedAt: null, adverseReaction: true, appliedAt: { gte: addCalendarDays(todayStart, -29, preferences?.timezone), lt: tomorrowStart } },
    }) : 0,
    canResumeWorkflow ? prisma.protocolEnrollment.findFirst({
      where: { collectionId: collection.id, status: 'ACTIVE', endedAt: null, assigneeId: context.user!.id },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      select: { id: true, plant: { select: { plantId: true } } },
    }) : null,
    !showHistory && canViewCollectionUpdates ? recentCollectionUpdates(prisma, collection.id, collection.slug, 5) : [],
  ])
  const due = filterCareQueue(careItems, 'today', now, careScope.timezone)
  const overdue = due.filter(item => item.dueAt < todayStart).length
  const sections = showHistory ? [] : careQueueLocationSections(due, locations, 'parent', 'items')
  const projectedDays = forecast?.days.slice(1) ?? []
  const peak = projectedDays.slice(1).reduce<typeof projectedDays[number] | undefined>(
    (highest, day) => !highest || day.total > highest.total ? day : highest, undefined,
  )
  const conflicts = new Set(forecast?.days.flatMap(day => day.conflicts.map(conflict => conflict.key))).size
  const overdueQuarantines = careItems.filter(item => item.taskType === 'QUARANTINE_REVIEW' && !item.completedAt && item.dueAt < todayStart)
  const overdueTreatment = careItems.filter(item => item.taskType === 'TREATMENT' && !item.completedAt && item.dueAt < todayStart)
  const affectedUpdate = collectionUpdates.find(update =>
    update.changedAt >= addCalendarDays(todayStart, -6, preferences?.timezone) &&
    update.rows.some(row => ['Genus', 'Species', 'Cultivar name', 'Hybrid notation'].includes(row.field) || row.field.startsWith('Husbandry: ')),
  )
  const exceptions = [
    adverseTreatmentApplications ? { title: `${adverseTreatmentApplications} reported adverse treatment reaction${adverseTreatmentApplications === 1 ? '' : 's'}`, detail: 'Reported in the last 30 days', href: treatmentHref } : null,
    conflicts ? { title: `${conflicts} care scheduling conflict${conflicts === 1 ? '' : 's'}`, detail: 'Review the Quiet Day forecast', href: forecastHref } : null,
    overdueTreatment.length ? { title: `${overdueTreatment.length} overdue treatment follow-up${overdueTreatment.length === 1 ? '' : 's'}`, detail: 'Review the next overdue step', href: overdueTreatment[0].href } : null,
    overdueQuarantines.length ? { title: `${overdueQuarantines.length} overdue quarantine review${overdueQuarantines.length === 1 ? '' : 's'}`, detail: 'Check the next plant awaiting review', href: `${overdueQuarantines[0].href}#quarantine` } : null,
    affectedUpdate ? { title: `Validated definition updated · ${affectedUpdate.affectedCount} linked plant${affectedUpdate.affectedCount === 1 ? '' : 's'}`, detail: 'Compare the recorded changes', href: `${affectedUpdate.definitionUrl}-changes` } : null,
  ].filter(item => item !== null).slice(0, 3)
  const [
    pendingMembers,
    pendingConnections,
    pendingPlantTransfers,
    pendingDefinitionShares,
    accountImageReviews,
    serverImageReviews,
    researchReviews,
    blockedWorkflows,
  ] = await Promise.all([
    canManageReviews ? prisma.collectionMembership.count({ where: { collectionId: collection.id, status: 'PENDING' } }) : Promise.resolve(0),
    canReviewCollectionWork ? prisma.collectionTransferConnection.count({ where: { status: 'PENDING', OR: [{ sourceCollectionId: collection.id }, { targetCollectionId: collection.id }] } }) : Promise.resolve(0),
    canReviewCollectionWork ? prisma.plantTransferRequest.count({ where: { status: 'PENDING', OR: [{ sourceCollectionId: collection.id }, { targetCollectionId: collection.id }] } }) : Promise.resolve(0),
    canReviewCollectionWork ? prisma.plantDefinitionShareRequest.count({ where: { status: 'PENDING', OR: [{ sourceCollectionId: collection.id }, { targetCollectionId: collection.id }] } }) : Promise.resolve(0),
    context.user ? prisma.imageModerationReview.count({ where: { uploaderUserId: context.user.id, reviewType: { in: ['NO_PLANT_DETECTED', 'UNCERTAIN_PLANT_CONTENT'] }, status: 'PENDING' } }) : Promise.resolve(0),
    canReviewServerWork ? prisma.imageModerationReview.count({ where: { collectionId: collection.id, reviewType: 'NSFW', status: 'PENDING' } }) : Promise.resolve(0),
    researchReviewQueues(prisma, collection.id, collection.slug, canReviewServerWork),
    canResumeWorkflow
      ? prisma.protocolEnrollment.count({
          where: { collectionId: collection.id, status: 'BLOCKED', endedAt: null },
        })
      : 0,
  ])
  const pendingTransfers = pendingConnections + pendingPlantTransfers + pendingDefinitionShares
  const reviewItems: OpenReviewItem[] = [
    ...researchReviews,
    blockedWorkflows ? {
      label: 'Blocked workflows', count: blockedWorkflows,
      href: collectionPath(collection.slug, '/workflows') + '?status=BLOCKED',
      description: 'Review accession enrollments that need a decision before they can continue.',
    } : null,
    canReviewCollectionWork ? { label: 'Sport review', count: sportCandidates, href: collectionPath(collection.slug, '/sports'), description: 'Plants marked as sport candidates or under sport tracking.' } : null,
    canReviewCollectionWork ? { label: 'Transfers and shares', count: pendingTransfers, href: collectionPath(collection.slug, '/transfers'), description: 'Collection connections, plant transfers, and definition shares.' } : null,
    canManageReviews ? { label: 'Member requests', count: pendingMembers, href: collectionPath(collection.slug, '/members'), description: 'People waiting for access to this collection.' } : null,
    context.user ? { label: 'Image checks', count: accountImageReviews, href: '/account', description: 'Your uploads needing plant-content confirmation.' } : null,
    canReviewServerWork ? { label: 'Hidden image moderation', count: serverImageReviews, href: '/server/image-moderation', description: 'Hidden images awaiting server review.' } : null,
  ].filter((item): item is OpenReviewItem => Boolean(item))
  const domainActivityPlantIds = domainActivityEvents.map((event) => {
    const payload = event.payloadJson && typeof event.payloadJson === 'object' && !Array.isArray(event.payloadJson) ? event.payloadJson as Record<string, unknown> : {}
    return typeof payload.plantInstanceId === 'string' ? payload.plantInstanceId : null
  }).filter((id): id is string => Boolean(id))
  const instanceIds = Array.from(new Set([
    ...domainActivityPlantIds,
    ...recentProps.flatMap((event) => [
      ...event.children.map((child) => child.childPlantInstanceId),
      ...event.parents.map((parent) => parent.parentPlantInstanceId),
    ]),
    ...blooms.map((bloom) => bloom.plantInstanceId),
    ...sports.map((sport) => sport.id),
    ...acquired.map((item) => item.id),
    ...archived.map((item) => item.id),
    ...recentSunshine.map((item) => item.targetId),
  ]))
  const bloomIds = blooms.map((bloom) => bloom.id)

  const [coverPhotos, bloomPhotos] = await Promise.all([
    prisma.photo.findMany({
      where: { ...collectionWhere, entityType: 'PLANT_INSTANCE', entityId: { in: instanceIds } },
      orderBy: [{ isCover: 'desc' }, { createdAt: 'desc' }],
    }),
    prisma.photo.findMany({
      where: { ...collectionWhere, entityType: 'BLOOM_EVENT', entityId: { in: bloomIds } },
      orderBy: { createdAt: 'desc' },
    }),
  ])
  const coverPhotosByInstance = coverPhotos.reduce<PhotoLookup>((acc, photo) => {
    if (!acc[photo.entityId]) acc[photo.entityId] = photo
    return acc
  }, {})
  const bloomPhotosByEvent = bloomPhotos.reduce<PhotoLookup>((acc, photo) => {
    if (!acc[photo.entityId]) acc[photo.entityId] = photo
    return acc
  }, {})
  const recentSunshineTargets = recentSunshine
    .map((item) => ({
      targetType: 'PLANT_INSTANCE' as const,
      targetId: item.targetId,
    }))
  const recentSunshineCounts = await sunshineCounts(
    prisma,
    collection.id,
    recentSunshineTargets,
  )
  const recentSunshineItems = (await Promise.all(recentSunshine.map(async (item) => {
    const target = await resolveSunshineTarget(prisma, collection.id, collection.slug, item.targetType, item.targetId)
    return target ? { ...item, target, count: recentSunshineCounts.get(sunshineKey(item.targetType, item.targetId)) || 0 } : null
  }))).filter((item): item is NonNullable<typeof item> => item !== null)

  const representedRecords = new Set(domainActivityEvents.map((event) => {
    const payload = event.payloadJson && typeof event.payloadJson === 'object' && !Array.isArray(event.payloadJson) ? event.payloadJson as Record<string, unknown> : {}
    return `${String(payload.recordType || event.aggregateType)}:${String(payload.recordId || payload.subjectId || event.aggregateId)}`
  }))
  const domainActivity: ActivityItem[] = domainActivityEvents.map((event) => {
    const payload = event.payloadJson && typeof event.payloadJson === 'object' && !Array.isArray(event.payloadJson) ? event.payloadJson as Record<string, unknown> : {}
    const summary = event.summaryJson && typeof event.summaryJson === 'object' && !Array.isArray(event.summaryJson) ? event.summaryJson as Record<string, unknown> : {}
    const plantInstanceId = typeof payload.plantInstanceId === 'string' ? payload.plantInstanceId : null
    const kind: ActivityKind = event.eventType.startsWith('bloom.') ? 'bloom'
      : event.eventType.startsWith('propagation.') ? 'propagation'
        : event.eventType === 'plant.location_moved' ? 'location'
          : event.eventType === 'condition.resolved' ? 'condition'
              : event.eventType.startsWith('exhibit.') ? 'exhibit'
                : event.eventType === 'plant.archived' ? 'archive' : 'acquired'
    const href = plantInstanceId ? collectionPath(collection.slug, `/instances/${plantInstanceId}`)
        : kind === 'exhibit' ? collectionPath(collection.slug, `/exhibits/${event.aggregateId}`) : collectionPath(collection.slug)
    const destination = payload.toLocation
    const destinationName = destination && typeof destination === 'object' && 'name' in destination && typeof destination.name === 'string'
      ? destination.name : null
    return {
      id: event.id, kind, href, date: event.occurredAt,
      title: String(payload.plantId || summary.displayName || summary.title || event.eventType),
      subtitle: String(summary.title || event.eventType.replaceAll('.', ' · ').replaceAll('_', ' ')),
      detail: [kind === 'location' && destinationName ? `Moved to ${destinationName}` : String(summary.summary || payload.summary || ''), event.reconstructed ? 'Reconstructed' : ''].filter(Boolean).join(' · '),
      image: coverFor(coverPhotosByInstance, plantInstanceId),
    }
  })

  const activity: ActivityItem[] = [
    ...domainActivity,
    ...recentProps.filter((event) => !representedRecords.has(`PropagationEvent:${event.id}`)).map((event) => {
      const firstChild = event.children[0]?.childPlantInstance
      const firstParent = event.parents[0]?.parentPlantInstance
      const children = event.children.map((child) => child.childPlantInstance.plantId)
      const parents = event.parents.map((parent) => parent.parentPlantInstance.plantId)
      return {
        id: event.id,
        kind: 'propagation' as const,
        href: firstChild ? collectionPath(collection.slug, `/instances/${firstChild.id}`) : collectionPath(collection.slug, '/propagations'),
        date: event.date,
        title: firstChild?.plantId || event.method,
        subtitle: `${event.method.replaceAll('_', ' ')} · ${event.successStatus.toLowerCase()}`,
        detail: `Children: ${children.join(', ') || '—'}${parents.length ? ` · Parents: ${parents.join(', ')}` : ''}`,
        image: coverFor(coverPhotosByInstance, firstChild?.id) || coverFor(coverPhotosByInstance, firstParent?.id),
      }
    }),
    ...blooms.filter((bloom) => !representedRecords.has(`BloomEvent:${bloom.id}`)).map((bloom) => ({
      id: bloom.id,
      kind: 'bloom' as const,
      href: collectionPath(collection.slug, `/instances/${bloom.plantInstanceId}`),
      date: bloom.bloomStartDate,
      title: bloom.plantInstance.plantId,
      subtitle: plantName(bloom.plantInstance.plantDefinition),
      detail: [bloom.firstBloom ? 'First bloom' : null, bloom.flowerCount ? `${bloom.flowerCount} flower${bloom.flowerCount === 1 ? '' : 's'}` : null, bloom.notes].filter(Boolean).join(' · '),
      image: coverFor(bloomPhotosByEvent, bloom.id) || coverFor(coverPhotosByInstance, bloom.plantInstanceId),
    })),
    ...sports.map((sport) => ({
      id: sport.id,
      kind: 'sport' as const,
      href: collectionPath(collection.slug, `/instances/${sport.id}`),
      date: sport.updatedAt,
      title: sport.plantId,
      subtitle: `${sport.sportStatus.replaceAll('_', ' ').toLowerCase()} · ${plantName(sport.plantDefinition)}`,
      detail: sport.sportDescription,
      image: coverFor(coverPhotosByInstance, sport.id),
    })),
    ...acquired.filter((item) => !representedRecords.has(`PlantInstance:${item.id}`)).map((item) => {
      const isAcquiredPropagation = item.instanceType === 'ACQUIRED_PROPAGATION'
      const isTransitional = (transitionalPlantInstanceTypes as readonly string[]).includes(item.instanceType)
      return {
        id: item.id,
        kind: isAcquiredPropagation || isTransitional ? 'propagation' as const : 'acquired' as const,
        href: collectionPath(collection.slug, `/instances/${item.id}`),
        date: item.acquisitionDate || item.createdAt,
        title: item.plantId,
        subtitle: isAcquiredPropagation || isTransitional ? `${plantInstanceTypeLabel(item.instanceType).toUpperCase()} · ${plantName(item.plantDefinition)}` : plantName(item.plantDefinition),
        detail: [item.source, item.distributor, item.currentLocation?.name].filter(Boolean).join(' · '),
        image: coverFor(coverPhotosByInstance, item.id),
      }
    }),
    ...archived.filter((item) => !representedRecords.has(`PlantInstance:${item.id}`)).map((item) => ({
      id: item.id,
      kind: 'archive' as const,
      href: collectionPath(collection.slug, `/instances/${item.id}`),
      date: item.archiveDate || item.updatedAt,
      title: item.plantId,
      subtitle: item.archiveReason || plantName(item.plantDefinition),
      detail: item.archiveNotes,
      image: coverFor(coverPhotosByInstance, item.id),
    })),
    ...recentSunshineItems.map((item) => ({
      id: item.id,
      kind: 'sunshine' as const,
      href: item.target.href,
      date: item.createdAt,
      title: item.target.label,
      subtitle: 'Received sunshine',
      detail: `${sunshineCountLabel(item.count)} · Givers stay private`,
      image: coverFor(coverPhotosByInstance, item.targetId),
    })),
  ]
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .filter((item) => includesActivityKind(item.kind))
    .slice(0, activityTake)
  const wishlistCount = await prisma.plantDefinition.count({ where: { ...collectionWhere, acquisitionStatus: { in: ['RESEARCHING', 'WISHLIST', 'ACTIVELY_SEEKING', 'ON_HOLD'] } } })
  const stats: DashboardStat[] = [
    ['Active plants', active, Leaf, 'fern', collectionPath(collection.slug, '/instances')],
    ['Propagations', propagationEvents + acquiredPropagations, GitBranch, 'sky', activityHref(collection.slug, 12, false, ['propagation'])],
    ['Recorded blooms', bloomCount, Flower2, 'rose', collectionPath(collection.slug, '/blooms')],
    ['Sport candidates', sportCandidates, Sprout, 'violet', collectionPath(collection.slug, '/sports')],
    ['Wishlist', wishlistCount, Heart, 'coral', collectionPath(collection.slug, '/wishlist')],
  ]
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-3xl font-bold">{showHistory ? 'Collection activity archive' : 'Dashboard'}</h2>
        {showHistory && <Link className="underline" href={collectionPath(collection.slug)}>Dashboard</Link>}
        {!showHistory && <div className="flex flex-wrap gap-x-4">
          <Link className="inline-flex min-h-11 items-center gap-2 text-sm underline" href={collectionPath(collection.slug, '/search')}>
            <Search aria-hidden="true" className="h-4 w-4" /> Search
          </Link>
          {canCreateInCollection(context.user, context) && <Link className="inline-flex min-h-11 items-center gap-2 text-sm underline" href={collectionPath(collection.slug, '/instances?add=1#add-plant-instance')}>
            <Plus aria-hidden="true" className="h-4 w-4" /> Add specimen
          </Link>}
        </div>}
      </div>

      {!showHistory && <>
        {context.user?.twoFactorVerifiedAt && isServerAdminRole(context.user.role) && <IllustrationNotice userId={context.user.id} />}
        {context.user && <UpdateBanner userId={context.user.id} />}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6" role="group" aria-label="Collection overview">
          <OpenReviewItems items={reviewItems} />
          {stats.map(([label, value, Icon, color, href]) => (
            <Link key={label} href={href} className="group rounded-lg">
              <DashboardMetric label={label} value={value} icon={Icon} color={color} />
            </Link>
          ))}
        </div>
        <Card className="grid items-center gap-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <div className="space-y-2">
            <h3 className="font-serif text-2xl font-semibold">Care today</h3>
            <p className="flex flex-wrap items-baseline gap-2">
              <strong className="font-serif text-4xl text-[var(--ax-primary)]">{due.length}</strong>
              {due.length === 1 ? 'task due' : 'tasks due'}
              {overdue > 0 && <Link href={`${careHref}?filter=overdue`} className="text-sm font-semibold text-[var(--ax-danger)] underline">{overdue} overdue</Link>}
            </p>
            {projectedDays[0] ? <p className="text-sm text-[var(--ax-muted)]">
              Tomorrow · {projectedDays[0].total} projected
              {peak && peak.total > projectedDays[0].total && <span className="block">Peak · {formatDate(parseDateLocal(peak.date, forecast?.timezone), forecast?.timezone, { weekday: 'short', month: 'short', day: 'numeric' })} ({peak.total})</span>}
            </p> : <p className="text-sm text-[var(--ax-muted)]">Forecast unavailable here</p>}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <Link href={careHref} className="inline-flex min-h-11 items-center rounded-md bg-[var(--ax-action)] px-3 font-semibold text-[var(--ax-action-text)] hover:bg-[var(--ax-action-hover)]">Open Care Queue</Link>
              <Link href={forecastHref} className="inline-flex min-h-11 items-center underline">View forecast</Link>
            </div>
          </div>
          <DashboardCare sections={sections} href={careHref} />
        </Card>

        {exceptions.length > 0 && <section aria-labelledby="dashboard-attention" className="rounded-lg border-l-4 border-[var(--ax-warning-border)] bg-[var(--ax-warning-soft)] px-4 py-3">
          <h3 id="dashboard-attention" className="flex items-center gap-2 font-serif text-xl font-semibold"><ShieldCheck className="h-5 w-5 text-[var(--ax-warning)]" aria-hidden="true" />Needs attention</h3>
          <ul className="divide-y divide-[var(--ax-border)]">
            {exceptions.map(item => <li key={item.title}>
              <Link href={item.href} className="flex min-h-11 flex-wrap items-center gap-x-3 py-2 text-sm">
                <span className="font-semibold underline">{item.title}</span>
                <span className="text-[var(--ax-muted)]">{item.detail}</span>
              </Link>
            </li>)}
          </ul>
        </section>}

        {(activeWorkflow || activeTreatment) && <section aria-labelledby="dashboard-in-progress">
          <h3 id="dashboard-in-progress" className="flex items-center gap-2 font-serif text-xl font-semibold"><Sprout className="h-5 w-5 text-[var(--ax-primary)]" aria-hidden="true" />In progress</h3>
          <ul className="flex flex-wrap gap-x-6">
            {activeWorkflow && <li className="min-w-0"><Link className="inline-flex min-h-11 items-center break-words text-sm underline" href={collectionPath(collection.slug, `/workflows/accessions/${activeWorkflow.id}`)}>Resume workflow · {activeWorkflow.plant.plantId}</Link></li>}
            {activeTreatment && <li className="min-w-0"><Link className="inline-flex min-h-11 items-center break-words text-sm underline" href={collectionPath(collection.slug, `/treatments/plans/${activeTreatment.id}`)}>Open treatment plan · {formatTypography(activeTreatment.title)}</Link></li>}
          </ul>
        </section>}

      </>}

      <Card id="recent-activity" className="scroll-mt-24">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="font-serif text-2xl font-semibold">Recent activity</h3>
          </div>
          <Link className="inline-flex min-h-11 items-center text-sm font-semibold underline" href={activityPageHref}>View collection activity</Link>
          <div className="flex w-full flex-wrap gap-2 text-xs">
            {includedActivityKinds.length !== activityKinds.length && (
              <Link
                href={activityHref(collection.slug, activityTake, showHistory)}
                className="rounded-full border border-stone-300 bg-white/70 px-2 py-1 font-medium text-stone-700 transition hover:bg-white"
              >
                All activity
              </Link>
            )}
            {Object.entries(activityStyles).map(([kind, style]) => (
              <Link
                key={kind}
                href={activityHref(collection.slug, activityTake, showHistory, toggleActivityKind(includedActivityKinds, kind as ActivityKind))}
                aria-pressed={includedActivityKinds.includes(kind as ActivityKind)}
                className={cn(
                  'ax-activity-filter rounded-full border px-2 py-1 font-medium transition hover:-translate-y-0.5 hover:shadow-sm',
                  style.className,
                  includedActivityKinds.includes(kind as ActivityKind) ? 'ring-2 ring-[#2f6b45]/35' : 'opacity-45 hover:opacity-80',
                )}
              >
                {style.label}
              </Link>
            ))}
          </div>
        </div>
        <div className="mt-4 grid gap-3 xl:grid-cols-2 2xl:grid-cols-3">
          {activity.map(item => <ActivityCard key={`${item.kind}-${item.id}`} item={item} timezone={preferences?.timezone} />)}
          {activity.length === 0 && <p className="text-sm text-stone-600">No recent activity yet.</p>}
        </div>
        {activity.length >= activityTake && activityTake < 48 && (
          <div className="mt-5 flex justify-center">
            <Link className="rounded-md border border-stone-300 bg-white/60 px-4 py-2 text-sm font-medium text-stone-800 transition hover:bg-white" href={activityHref(collection.slug, activityTake + 12, showHistory, includedActivityKinds)}>
              Load 12 more
            </Link>
          </div>
        )}
      </Card>
    </div>
  )
}
