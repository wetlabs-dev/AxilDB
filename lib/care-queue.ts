import { authorizedRegimens } from './protocols/authority'
import { workflowMembership } from './protocols/plan-scope'
import { missedReviewAttention, sharedInspection } from './protocols/shared-care'
import { treatmentProgress } from './protocols/progress'
import { queueBatches,queueCareSettings } from './protocols/queue'
import { inspectionCadence } from '@/lib/inspections'
import { conditionPriority, conditionFollowUpDays } from '@/lib/care-queue-view'
import { cadenceActivities, cadenceDueAt, cadenceLabel, resolveInitialCareSchedule } from '@/lib/care-cadences'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { PlantImageFrame } from '@/components/PlantImage'
import { resolveCalendarPlan } from '@/lib/care-calendar-store'
import { reminderWindow } from './quiet-reminders'
import { locationParents } from './quiet-day-visibility'
import { calendarSchedule, type QuietDate, type ShiftRule } from '@/lib/care-calendar'
import { normalizeTimeZone } from '@/lib/time'
import { collectionPath } from '@/lib/collections'
import { effectiveFertilizerAssignment, fertilizerRecipeSummary } from '@/lib/fertilizers'
import { nextOccurrence, reminderCategoryLabel } from '@/lib/reminders'
import { addCalendarDays, calendarDayIndexInTimeZone, endOfDayInTimeZone, startOfDayInTimeZone, dateInputValue } from '@/lib/time'
import { plantDisplayName as formatPlantDisplayName } from '@/lib/utils'
import { defaultLifecycleDateForType, isTransitionalPlantInstanceType, plantInstanceTypeLabel } from '@/lib/plant-instance-types'
import { locationPathWithCodes, type LocationNode } from '@/lib/locations'

import { careTaskTypes } from './care-task-types'
export { careTaskTypes }

const latestCareEventTypes = [
  'WATERED',
  'PRUNED',
  'FERTILIZED',
  'REPOTTED',
  'PEST_CHECK',
  'HEALTH_CHECK',
  'PROPAGATION_CHECK',
  'BLOOM_CHECK',
] as const

export type CareTaskType = (typeof careTaskTypes)[number]
export type CareQueueFilter = 'today' | 'overdue' | 'water' | 'fertilize' | 'repot' | 'treatment' | 'propagation' | 'health' | 'pest' | 'bloom' | 'custom' | 'completed'

export type CareQueueItem = {
  lastCompletedCareAt?: Date | null
  notBeforeDate?: string
  scheduleAnchor?: string
  cadenceDays?: number
  recurrenceRule?: string | null
  recurrenceAnchor?: Date
  recurrenceCadence?: import('@/lib/care-cadences').Cadence
  schedulingConflict?: boolean
  quietToday?: boolean
  missingLocationLink?: boolean
  manualSchedule?: boolean
  manualDeconfliction?: boolean
  projected?: boolean
  key: string
  taskType: CareTaskType
  source: 'derived' | 'reminder' | 'treatment-plan' | 'protocol'
  enrollmentIds?: string[]
  workflows?: { label:string; href:string }[]
  workflowTiming?: { type: 'Evaluation' | 'Milestone' | 'Stage confirmation' | 'Review' | 'Treatment application'; eligibleAt: string | null }
  title: string
  reason: string
  dueAt: Date
  priority: number
  overdueDays: number
  plantInstanceId?: string
  plantId?: string
  plantName?: string
  locationId?: string | null
  locationName?: string | null
  locationPath?: string | null
  image?: PlantImageFrame
  href: string
  reminderId?: string
  conditionId?: string
  condition?: {
    id: string
    category: string
    severity: string
    status: string
    observedAt: Date
    updatedAt: Date
    followUpAt?: Date | null
    resolvedAt?: Date | null
    notes?: string | null
  }
  bloomEventId?: string
  completedAt?: Date | null
  snoozedUntil?: Date | null
  originalDueAt?: Date | null
  quietDayName?: string | null
  quietDayReason?: string | null
  quietDayShiftDirection?: string | null
  propagationAgeDays?: number
  fertilizerRecipeId?: string | null
  fertilizerRecipeName?: string | null
  fertilizerRecipeSummary?: string | null
  fertilizerStrength?: string | null
  fertilizerSource?: 'definition' | 'override'
  repottingPlanAvailable?: boolean
  currentSubstrate?: string | null
  recommendedSubstrateRecipeVersionId?: string | null
  recommendedSubstrate?: string | null
  recommendedSubstrateComposition?: Array<{ id: string; percentByVolume: number; component: any }>
  treatmentPlanId?: string
  treatmentPlanStepId?: string
  treatmentName?: string | null
  treatmentPlanTitle?: string | null
  treatmentProgress?: string | null
  treatmentSafetySummary?: string | null
}

function addDays(date: Date, days: number, timezone?: string) {
  return addCalendarDays(date, days, timezone)
}

function daysBetween(a: Date, b: Date, timezone?: string) {
  return calendarDayIndexInTimeZone(a, timezone) - calendarDayIndexInTimeZone(b, timezone)
}

function dayStart(date: Date, timezone?: string) {
  return startOfDayInTimeZone(date, timezone)
}

function clampPriority(value: number) {
  return Math.max(0, Math.min(999, Math.round(value)))
}


function taskPath(slug: string, instanceId?: string, bloomId?: string) {
  if (!instanceId) return collectionPath(slug, '/reminders')
  return collectionPath(slug, `/instances/${instanceId}${bloomId ? `#bloom-${bloomId}` : ''}`)
}

async function latestCareEvents(prisma: PrismaClient | Prisma.TransactionClient, collectionId: string, plantInstanceIds: string[]) {
  if (plantInstanceIds.length === 0) return []

  const latest = await prisma.plantCareEvent.groupBy({
    by: ['plantInstanceId', 'eventType'],
    where: {
      collectionId,
      plantInstanceId: { in: plantInstanceIds },
      eventType: { in: [...latestCareEventTypes] },
    },
    _max: { performedAt: true },
  })

  // Scheduling only needs the last timestamp for each pair. Fetching the
  // original events would build one OR predicate per accession and activity.
  return latest.flatMap(({plantInstanceId,eventType,_max}) =>
    _max.performedAt ? [{plantInstanceId,eventType,performedAt:_max.performedAt}] : [])
}

async function latestInstancePhotos(prisma: PrismaClient | Prisma.TransactionClient, collectionId: string, plantInstanceIds: string[]) {
  if (plantInstanceIds.length === 0) return []

  const [latestCoverPhotos, latestPhotos] = await Promise.all([
    prisma.photo.groupBy({
      by: ['entityId'],
      where: {
        collectionId,
        entityType: 'PLANT_INSTANCE',
        entityId: { in: plantInstanceIds },
        isCover: true,
      },
      _max: { createdAt: true },
    }),
    prisma.photo.groupBy({
      by: ['entityId'],
      where: {
        collectionId,
        entityType: 'PLANT_INSTANCE',
        entityId: { in: plantInstanceIds },
      },
      _max: { createdAt: true },
    }),
  ])
  const latestKeys = [...latestCoverPhotos, ...latestPhotos]
    .map((photo) => photo._max.createdAt ? {
      entityType: 'PLANT_INSTANCE',
      entityId: photo.entityId,
      createdAt: photo._max.createdAt,
    } : null)
    .filter((photo): photo is { entityType: string; entityId: string; createdAt: Date } => Boolean(photo))

  if (latestKeys.length === 0) return []

  return prisma.photo.findMany({
    where: {
      collectionId,
      OR: latestKeys,
    },
    orderBy: [{ isCover: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    select: {
      entityId: true,
      moderationStatus: true,
      nsfwFlagged: true,
      path: true,
      cropX: true,
      cropY: true,
      cropWidth: true,
      cropHeight: true,
      focalX: true,
      focalY: true,
    },
  })
}

function imageLookup(photos: Array<{ entityId: string } & PlantImageFrame>) {
  return photos.reduce<Record<string, PlantImageFrame>>((acc, photo) => {
    if (!acc[photo.entityId]) acc[photo.entityId] = photo
    return acc
  }, {})
}

function isSuppressed(adjustment: any, now: Date) {
  if (!adjustment) return false
  if (adjustment.disabled) return true
  return false
}

export async function getCareQueue(
  prisma: PrismaClient | Prisma.TransactionClient,
  {
    collectionId,
    collectionSlug,
    userId,
    now = new Date(),
    includeCompleted = false,
    internalWorkflows = false,
    scopedWorkflowReads = false,
    workflowSessionVerified = false,
    digestOnly = false,
    timezone,
    quietDayOverride,
    quietRuleOverride,
    persistQuietPlan = true,
  }: {
    collectionId: string
    collectionSlug: string
    userId?: string
    now?: Date
    includeCompleted?: boolean
    internalWorkflows?: boolean
    scopedWorkflowReads?: boolean
    workflowSessionVerified?: boolean
    digestOnly?: boolean
    timezone?: string
    quietDayOverride?: QuietDate[]
    quietRuleOverride?: ShiftRule[]
    persistQuietPlan?: boolean
  },
): Promise<CareQueueItem[]> {
  // Shared reads may run concurrently; calendar edits and queue mutations take the
  // exclusive form of this collection lock. Read config, care state and persist
  // decisions in one transaction so a stale reader cannot overwrite a new calendar.
  if ('$transaction' in prisma) {
    return prisma.$transaction(tx => getCareQueue(tx, { collectionId, collectionSlug, userId, now, includeCompleted, internalWorkflows, scopedWorkflowReads, workflowSessionVerified, digestOnly, timezone, quietDayOverride, quietRuleOverride, persistQuietPlan }), { maxWait: 15000, timeout: 30000 })
  }
  await prisma.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${`care-calendar:${collectionId}`}, 0))`
  timezone = normalizeTimeZone(timezone)
  // Elevated roles require MFA for Workflow reads. The digest runs without a
  // browser session and still checks the account's current MFA enrollment.
  const staff=internalWorkflows&&userId&&await prisma.collectionMembership.findFirst({
    where:{collectionId,...workflowMembership(userId,workflowSessionVerified||digestOnly)},select:{id:true}})
  const instanceInclude = {
      inspectionProfile: true, inspectionWatches: { where: { endedAt: null } }, careCadenceOverrides: true,
      repottingQueueItems: { where: { status: 'QUEUED' }, select:{sourceReminderId:true} },
      plantDefinition: {
        include: {
          inspectionProfile: true, careCadences: true,
          primaryRepottingWindow: true,
          alternateRepottingWindow: true,
          husbandryGuide: { include: { fertilizerRecipe: { include: { products: !digestOnly && { include: { product: true }, orderBy: { sortOrder: 'asc' as const } } } } } },
          substrateRecommendations: {
            where: { collectionId },
            include: { recipeVersion: { include: { recipe: true, components: { include: { component: true }, orderBy: { sortOrder: 'asc' } } } } },
            orderBy: { rank: 'asc' },
            take: 1,
          },
        },
      },
      husbandryOverride: { select: { fertilizationStrength:true, fertilizationFrequency:true, fertilizationCadenceDays:true, fertilizationPaused:true, fertilizerRecipe: { include: { products: !digestOnly && { include: { product: true }, orderBy: { sortOrder: 'asc' as const } } } } } },
      currentSubstrate: { include: { recipeVersion: { include: { recipe: true } } } },
      currentLocation: { include: { locationType: !digestOnly } },
    } as const
  // The reminder role does not need substrate composition or display-only relationships.
  const instances = digestOnly
    ? (await prisma.plantInstance.findMany({where:{collectionId,status:'ACTIVE'}, include: {
      ...instanceInclude, currentSubstrate:false,
      plantDefinition:{include:{...instanceInclude.plantDefinition.include, substrateRecommendations:false}},
    }})).map(row=>({...row,currentSubstrate:null,plantDefinition:{...row.plantDefinition,substrateRecommendations:[]}}))
    : await prisma.plantInstance.findMany({where:{collectionId,status:'ACTIVE'},include:instanceInclude})
  const activePlantInstanceIds = instances.map((instance) => instance.id)
  // Integrations retain ordinary task projections. A scope alone cannot
  // reveal linked plans or temporary settings to a nonmember.
  const hideLinked = internalWorkflows ? !staff : scopedWorkflowReads && (!userId ||
    !await prisma.collectionMembership.findFirst({
      where:{collectionId,...workflowMembership(userId,true)},select:{id:true}}))
  const settings = hideLinked ? null : await queueCareSettings(prisma,collectionId,now)
  const [careEvents, conditions, adjustments, photos, openBlooms, activeQuarantines, reminders, quietDays, quietRules, treatmentSteps, locations] = await Promise.all([
    latestCareEvents(prisma, collectionId, activePlantInstanceIds),
    prisma.plantCondition.findMany({
      where: { collectionId, plantInstanceId: { in: activePlantInstanceIds }, status: { in: ['OPEN', 'IMPROVING'] } },
      orderBy: [{ severity: 'desc' }, { observedAt: 'desc' }],
    }),
    prisma.plantCareAdjustment.findMany({ where: { collectionId, plantInstanceId: { in: activePlantInstanceIds } } }),
    latestInstancePhotos(prisma, collectionId, activePlantInstanceIds),
    prisma.bloomEvent.findMany({
      where: { collectionId, bloomEndDate: null, plantInstance: { collectionId, status: 'ACTIVE' } },
      include: { plantInstance: { include: { plantDefinition: true, currentLocation: { include: { locationType: !digestOnly } } } } },
      orderBy: { bloomStartDate: 'desc' },
    }),
    prisma.plantQuarantine.findMany({
      where: { collectionId, status: 'ACTIVE', plantInstance: { collectionId, status: 'ACTIVE' } },
      include: { plantInstance: { include: { plantDefinition: true, currentLocation: { include: { locationType: !digestOnly } } } } },
      orderBy: { targetReleaseDate: 'asc' },
    }),
    userId
      ? prisma.reminder.findMany({
          where: {
            collectionId,
            userId,
            pausedAt: null,
            ...(includeCompleted ? {} : { completedAt: null }),
          },
          orderBy: [{ completedAt: 'desc' }, { nextSendAt: 'asc' }, { dueAt: 'asc' }],
        })
      : Promise.resolve([]),
    prisma.collectionQuietDay.findMany({
      where: { collectionId, active: true },
      orderBy: [{ quietType: 'asc' }, { date: 'asc' }, { dayOfWeek: 'asc' }],
    }),
    prisma.collectionQuietDayShiftRule.findMany({ where: { collectionId, active: true } }),
    prisma.treatmentPlanStep.findMany({
      where: { collectionId, status: 'PENDING', plan: { collectionId, status: 'ACTIVE', plantInstance: { collectionId, status: 'ACTIVE' }, ...(hideLinked?{protocolEnrollment:null}:{}) } },
      include: { treatment: !digestOnly, plan: { include: { plantInstance: { include: { plantDefinition: true, currentLocation: { include: { locationType: !digestOnly } } } }, protocolEnrollment:{select:{id:true,context:true}}, steps: { select: { status: true } } } } },
      orderBy: [{ scheduledAt: 'asc' }, { sortOrder: 'asc' }],
    }),
    prisma.location.findMany({
      where: { collectionId },
      include: { locationType: !digestOnly },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    }),
  ])

  const locationNodes = locations as LocationNode[]
  const itemLocation = (instance?: { currentLocationId?: string | null; currentLocation?: { name: string } | null } | null) => ({
    locationId: instance?.currentLocationId || null,
    locationName: instance?.currentLocation?.name || null,
    locationPath: instance?.currentLocationId ? locationPathWithCodes(instance.currentLocationId, locationNodes) : null,
  })

  const latestCadenceEventByKey = new Map<string, Date>()
  for (const event of careEvents) {
    const key = `${event.plantInstanceId}:${event.eventType}`
    const previous = latestCadenceEventByKey.get(key)
    if (!previous || event.performedAt > previous) latestCadenceEventByKey.set(key, event.performedAt)
  }
  const photosByInstance = imageLookup(photos)
  const instanceById = new Map(instances.map((instance) => [instance.id, instance]))
  const openBloomById = new Map(openBlooms.map((bloom) => [bloom.id, bloom]))
  const conditionsByPlant = new Map<string, typeof conditions>()
  for (const row of conditions) {
    const group = conditionsByPlant.get(row.plantInstanceId) ?? []
    group.push(row)
    conditionsByPlant.set(row.plantInstanceId,group)
  }
  const adjustmentMap = new Map<string, any>()
  for (const adjustment of adjustments) {
    adjustmentMap.set(`${adjustment.plantInstanceId}:${adjustment.taskType}`, adjustment)
  }
  const quietAdjusted = (dueAt: Date, _careType: string, _plantInstanceId?: string) => ({ dueAt: dayStart(dueAt, timezone), originalDueAt: null as Date | null, quietDayName: null as string | null, quietDayReason: null as string | null, quietDayShiftDirection: null as string | null })

  const items: CareQueueItem[] = []
  const settingReviews: CareQueueItem[] = []

  const pushDerived = (item: Omit<CareQueueItem, 'source' | 'href' | 'overdueDays' | 'priority'> & { basePriority: number }) => {
    const adjustment = item.plantInstanceId ? adjustmentMap.get(`${item.plantInstanceId}:${item.taskType}`) : null
    if (isSuppressed(adjustment, now)) return
    const fixedTiming = Boolean(item.conditionId || item.taskType === 'QUARANTINE_REVIEW')
    const rawDueAt = fixedTiming ? item.dueAt : adjustment?.nextDueAt || item.dueAt
    const adjusted = quietAdjusted(dayStart(rawDueAt, timezone), item.taskType, item.plantInstanceId)
    const snooze = !fixedTiming && adjustment?.snoozedUntil && dayStart(adjustment.snoozedUntil, timezone) >= adjusted.dueAt ? adjustment.snoozedUntil : null
    const dueAt = snooze ? dayStart(snooze, timezone) : adjusted.dueAt
    const overdueDays = Math.max(0, daysBetween(now, dueAt, timezone))
    items.push({
      ...item,
      scheduleAnchor: [item.scheduleAnchor || item.dueAt.toISOString(), adjustment?.nextDueAt?.toISOString(), adjustment?.snoozedUntil?.toISOString()].join(':'),
      manualSchedule: item.manualSchedule || Boolean(adjustment?.nextDueAt || snooze),
      reason: snooze ? item.reason.replace(/; based on [^.]+\./i, ' · Snoozed.') : item.reason,
      source: 'derived',
      dueAt,
      href: taskPath(collectionSlug, item.plantInstanceId, item.bloomEventId),
      overdueDays,
      priority: clampPriority(item.basePriority + overdueDays * 9),
      snoozedUntil: snooze,
      originalDueAt: adjusted.originalDueAt || null,
      quietDayName: adjusted.quietDayName || null,
      quietDayReason: adjusted.quietDayReason || null,
      quietDayShiftDirection: adjusted.quietDayShiftDirection || null,
    })
  }

  for (const instance of instances) {
    const guide = { ...(instance.plantDefinition.husbandryGuide || {}), ...(instance.husbandryOverride || {}) } as any
    const plantDisplayName = formatPlantDisplayName(instance.plantDefinition)
    const baseDate = instance.propagationDate || instance.acquisitionDate || instance.createdAt
    const image = photosByInstance[instance.id]
    const contributions = settings?.get(instance.id)
    // Keep member instructions out of ordinary connector, public and email summaries.
    const guidance=staff&&!digestOnly?contributions?.find(c=>c.dimension==='GUIDANCE')?.value:null
    const instruction=guidance&&typeof guidance==='object'&&'text' in guidance&&typeof guidance.text==='string'
      ? guidance.text : null
    const cadenceInput = contributions ? { ...instance, protocolEnrollments: [{visits:[{contributions}]}] } : instance
    const instanceConditions = conditionsByPlant.get(instance.id) ?? []

    const fertilizer = effectiveFertilizerAssignment(instance.plantDefinition.husbandryGuide, instance.husbandryOverride)
    for (const { activity, label, task, event } of cadenceActivities) {
      const { cadence, activatedAt, source } = inspectionCadence(activity, cadenceInput, now, timezone)
      if (!cadence) continue
      if (task === 'REPOT' && instance.repottingQueueItems.length) continue
      if(activity==='FERTILIZING'&&source==='Workflow'&&
        (fertilizer.paused||!fertilizer.recipe?.active||fertilizer.recipe.collectionId!==collectionId)){
        if(staff){
          const dueAt=activatedAt??now
          settingReviews.push({key:'PROTOCOL:FERTILIZING:'+instance.id,source:'protocol',taskType:'REMINDER',
            title:'Review fertilization · '+instance.plantId,reason:fertilizer.paused
              ? 'Workflow fertilization is on hold because feeding is paused.'
              : 'Workflow fertilization needs an active recipe for this accession.',
            manualSchedule:true,workflowTiming:{type:'Review',eligibleAt:null},dueAt,priority:90,
            overdueDays:Math.max(0,daysBetween(now,dueAt,timezone)),plantInstanceId:instance.id,
            plantId:instance.plantId,plantName:plantDisplayName,...itemLocation(instance),image,
            href:collectionPath(collectionSlug,'/instances/'+encodeURIComponent(instance.id)+'#active-workflows')})
        }
        continue
      }
      if (activity === 'FERTILIZING' && !fertilizer.recipe?.active) continue
      if (activity === 'PEST_INSPECTION' && instanceConditions.some(row => row.category === 'PESTS')) continue
      if (activity === 'GENERAL_INSPECTION' && instanceConditions.some(row => row.category !== 'PESTS')) continue
      const latest = latestCadenceEventByKey.get(`${instance.id}:${event}`)
      const adjustment = adjustmentMap.get(`${instance.id}:${task}`)
      const schedule = resolveInitialCareSchedule({ cadence, activatedAt, lastCompleted: latest, lifecycleDate: baseDate, createdAt: instance.createdAt, initialAnchorAt: adjustment?.initialAnchorAt, nextDueAt: adjustment?.nextDueAt, timezone })
      const dueAt = schedule.dueAt
      if (!dueAt) continue
      const recommendation = instance.plantDefinition.substrateRecommendations[0]
      const current = instance.currentSubstrate
      pushDerived({
        key: `${task}:${instance.id}`, taskType: task, title: `${label}: ${instance.plantId}`,
        reason: `${source==='Workflow'?'Workflow · ':''}${cadenceLabel(cadence)}; ${schedule.basis.toLowerCase()}.`+
          (activity==='WATERING'&&instruction?' Workflow guidance · '+instruction:''),
        scheduleAnchor: `${schedule.anchor?.toISOString() || 'initial'}:${JSON.stringify(cadence)}`,
        notBeforeDate: dateInputValue(latest ? addCalendarDays(dayStart(latest, timezone), 1, timezone) : dayStart(schedule.anchor!, timezone), timezone),
        cadenceDays: Math.max(1, daysBetween(cadenceDueAt(schedule.anchor,cadence,timezone) || dueAt, schedule.anchor!, timezone)),
        recurrenceCadence: cadence,
        lastCompletedCareAt: latest || null,
        dueAt, basePriority: 55, plantInstanceId: instance.id, plantId: instance.plantId,
        plantName: plantDisplayName, ...itemLocation(instance), image,
        ...(task === 'FERTILIZE' ? {
          fertilizerRecipeId: fertilizer.recipe?.id || null,
          fertilizerRecipeName: fertilizer.recipe?.name || null,
          fertilizerRecipeSummary: !digestOnly && fertilizer.recipe ? fertilizerRecipeSummary(fertilizer.recipe) : null,
          fertilizerStrength: (instance.plantDefinition.husbandryGuide?.sourcePlantDefinitionId ? instance.husbandryOverride?.fertilizationStrength : guide.fertilizationStrength) || fertilizer.recipe?.strengthLabel || null,
          fertilizerSource: fertilizer.source,
        } : {}),
        ...(task === 'REPOT' ? {
          repottingPlanAvailable: Boolean(instance.plantDefinition.primaryRepottingWindow?.isActive || instance.plantDefinition.alternateRepottingWindow?.isActive),
          currentSubstrate: current?.recipeVersion?.recipe.name || current?.substrateMode || null,
          recommendedSubstrateRecipeVersionId: recommendation?.substrateRecipeVersionId || null,
          recommendedSubstrate: recommendation ? `${recommendation.recipeVersion.recipe.name} v${recommendation.recipeVersion.versionNumber}` : null,
          recommendedSubstrateComposition: recommendation?.recipeVersion.components.map(row => ({ id: row.id, percentByVolume: Number(row.percentByVolume), component: row.component })) || [],
        } : {}),
      })
    }

    if ((['PROPAGATION', 'ACQUIRED_PROPAGATION'].includes(instance.instanceType) || isTransitionalPlantInstanceType(instance.instanceType)) && !instance.propagationEstablishedAt && !instance.establishedAt) {
      const start = defaultLifecycleDateForType(instance) as Date
      const ageDays = Math.max(0, daysBetween(now, start, timezone))
      const cadence = ageDays <= 30 ? 3 : ageDays <= 90 ? 7 : null
      if (cadence) {
        const lastCheck = latestCadenceEventByKey.get(instance.id + ':PROPAGATION_CHECK') || start
        const dueAt = addDays(lastCheck, cadence, timezone)
        const label = plantInstanceTypeLabel(instance.instanceType)
        const titlePrefix = instance.instanceType === 'SEED'
          ? 'Germination check'
          : instance.instanceType === 'CORM'
            ? 'Corm condition check'
            : instance.instanceType === 'TISSUE_CULTURE'
              ? 'TC acclimation check'
              : 'Check propagation'
        pushDerived({
          key: `PROPAGATION_CHECK:${instance.id}`,
          taskType: 'PROPAGATION_CHECK',
          title: `${titlePrefix} ${instance.plantId}`,
          reason: `${label} day ${ageDays}; check every ${cadence} days while establishing.`,
          dueAt,
          basePriority: ageDays <= 30 ? 105 : 75,
          plantInstanceId: instance.id,
          plantId: instance.plantId,
          plantName: plantDisplayName,
          ...itemLocation(instance),
          image,
          propagationAgeDays: ageDays,
        })
      }
    }

    for (const condition of instanceConditions) {
      const severityDays = conditionFollowUpDays(condition.severity)
      const conditionTaskType = condition.category === 'PESTS' ? 'PEST_CHECK' : 'HEALTH_CHECK'
      const lastConditionCheck = conditionTaskType === 'PEST_CHECK'
        ? latestCadenceEventByKey.get(instance.id + ':PEST_CHECK')
        : latestCadenceEventByKey.get(instance.id + ':HEALTH_CHECK')
      const baseline = lastConditionCheck && lastConditionCheck > condition.observedAt ? lastConditionCheck : condition.observedAt
      pushDerived({
        key: `${conditionTaskType}:${condition.id}`,
        taskType: conditionTaskType,
        title: `Follow up: ${condition.category.replaceAll('_', ' ').toLowerCase()}`,
        reason: `${condition.severity.toLowerCase()} ${condition.category.replaceAll('_', ' ').toLowerCase()} is ${condition.status.toLowerCase()}.`,
        dueAt: condition.followUpAt || addDays(baseline, severityDays, timezone),
        basePriority: conditionPriority(condition.severity),
        plantInstanceId: instance.id,
        plantId: instance.plantId,
        plantName: plantDisplayName,
        ...itemLocation(instance),
        image,
        manualSchedule: true,
        conditionId: condition.id,
        condition: {
          id: condition.id,
          category: condition.category,
          severity: condition.severity,
          status: condition.status,
          observedAt: condition.observedAt,
          updatedAt: condition.updatedAt,
          followUpAt: condition.followUpAt,
          resolvedAt: condition.resolvedAt,
          notes: condition.notes,
        },
      })
    }
  }

  for (const bloom of openBlooms) {
    const lastCheck = latestCadenceEventByKey.get(bloom.plantInstanceId + ':BLOOM_CHECK') || bloom.peakBloomDate || bloom.bloomStartDate
    const cadence = bloom.peakBloomDate ? 7 : 4
    pushDerived({
      key: `BLOOM_CHECK:${bloom.id}`,
      taskType: 'BLOOM_CHECK',
      title: `Check bloom ${bloom.plantInstance.plantId}`,
      reason: bloom.peakBloomDate ? 'Bloom is past peak; check whether it should be closed.' : 'Bloom is open; check for peak timing and photos.',
      dueAt: addDays(lastCheck, cadence, timezone),
      basePriority: 70,
      plantInstanceId: bloom.plantInstanceId,
      plantId: bloom.plantInstance.plantId,
      plantName: formatPlantDisplayName(bloom.plantInstance.plantDefinition),
      ...itemLocation(bloom.plantInstance),
      image: photosByInstance[bloom.plantInstanceId],
      bloomEventId: bloom.id,
    })
  }

  for (const quarantine of activeQuarantines) {
    const overdueDays = Math.max(0, daysBetween(now, quarantine.targetReleaseDate, timezone))
    pushDerived({
      manualSchedule: true,
      key: `QUARANTINE_REVIEW:${quarantine.id}`,
      taskType: 'QUARANTINE_REVIEW',
      title: `Review quarantine ${quarantine.plantInstance.plantId}`,
      reason: `${quarantine.riskLevel.toLowerCase()} risk quarantine target release date${overdueDays > 0 ? ` is ${overdueDays} day${overdueDays === 1 ? '' : 's'} overdue` : ' is due soon'}.`,
      dueAt: quarantine.targetReleaseDate,
      basePriority: 160,
      plantInstanceId: quarantine.plantInstanceId,
      plantId: quarantine.plantInstance.plantId,
      plantName: formatPlantDisplayName(quarantine.plantInstance.plantDefinition),
      ...itemLocation(quarantine.plantInstance),
      image: photosByInstance[quarantine.plantInstanceId],
    })
  }

  const activeRegimens=await authorizedRegimens(prisma,collectionId,
    treatmentSteps.flatMap(step=>step.plan.protocolEnrollment?[step.plan.protocolEnrollment.id]:[]))
  for (const step of treatmentSteps) {
    if(step.plan.protocolEnrollment&&!activeRegimens.has(step.plan.protocolEnrollment.id)) continue
    const instance = step.plan.plantInstance
    const adjusted = quietAdjusted(dayStart(step.scheduledAt, timezone), 'TREATMENT', instance.id)
    const dueAt = adjusted.dueAt
    const overdueDays = Math.max(0, daysBetween(now, dueAt, timezone))
    const snapshot = step.treatmentSnapshotJson && typeof step.treatmentSnapshotJson === 'object' && !Array.isArray(step.treatmentSnapshotJson)
      ? step.treatmentSnapshotJson as Record<string, any>
      : null
    const safety = snapshot?.safety || null
    const safetySummary = [
      safety?.requiresQuarantine ? 'quarantine required' : null,
      safety?.ventilationRequired ? 'ventilation required' : null,
      safety?.reentryIntervalHours ? `${safety.reentryIntervalHours}h re-entry` : null,
    ].filter(Boolean).join(' · ')
    items.push({
      manualSchedule: true,
      key: `TREATMENT:${step.id}`,
      taskType: 'TREATMENT',
      source: 'treatment-plan',
      ...(staff && step.plan.protocolEnrollment ? { enrollmentIds: [step.plan.protocolEnrollment.id], workflowTiming: {
        type: 'Treatment application' as const, eligibleAt: step.scheduledAt.toISOString()
      }} : {}),
      title: step.title,
      reason: step.instructions || `Continue ${step.plan.title}.`,
      dueAt,
      priority: clampPriority(120 + overdueDays * 10),
      overdueDays,
      plantInstanceId: instance.id,
      plantId: instance.plantId,
      plantName: formatPlantDisplayName(instance.plantDefinition),
      ...itemLocation(instance),
      image: photosByInstance[instance.id],
      href: collectionPath(collectionSlug, `/treatments/plans/${step.plan.id}#step-${step.id}`),
      treatmentPlanId: step.plan.id,
      treatmentPlanStepId: step.id,
      treatmentName: step.treatment?.name || snapshot?.name || null,
      treatmentPlanTitle: step.plan.title,
      treatmentProgress: `${treatmentProgress(step.plan)} complete`,
      treatmentSafetySummary: safetySummary || null,
      originalDueAt: adjusted.originalDueAt || null,
      quietDayName: adjusted.quietDayName || null,
      quietDayReason: adjusted.quietDayReason || null,
      quietDayShiftDirection: adjusted.quietDayShiftDirection || null,
    })
  }

  // A reminder may outlive an open bloom or an active accession. Keep its location
  // without reintroducing that accession into the routine care list.
  const missingPlants = reminders.flatMap(r => r.entityType === 'PLANT_INSTANCE' && r.entityId && !instanceById.has(r.entityId) ? [r.entityId] : [])
  const missingBlooms = reminders.flatMap(r => r.entityType === 'BLOOM_EVENT' && r.entityId && !openBloomById.has(r.entityId) ? [r.entityId] : [])
  const reminderSelect = {id:true,plantId:true,currentLocationId:true,currentLocation:{select:{name:true}},plantDefinition:true} as const
  const linkedPlants = new Map(missingPlants.length ? (await prisma.plantInstance.findMany({
    where:{collectionId,id:{in:missingPlants}},select:reminderSelect
  })).map(p=>[p.id,p]) : [])
  const linkedBlooms = new Map(missingBlooms.length ? (await prisma.bloomEvent.findMany({
    where:{collectionId,id:{in:missingBlooms},plantInstance:{collectionId}},select:{id:true,plantInstance:{select:reminderSelect}}
  })).map(b=>[b.id,b.plantInstance]) : [])
  for (const reminder of reminders) {
    if (instances.some(i => i.repottingQueueItems.some(q => q.sourceReminderId === reminder.id))) continue
    const reminderAdjustment = reminder.entityType === 'PLANT_INSTANCE' && reminder.entityId
      ? adjustmentMap.get(`${reminder.entityId}:REMINDER`)
      : null
    if (isSuppressed(reminderAdjustment, now)) continue
    const {dueAt:reminderDueAt, snoozedUntil} = reminderWindow(reminder.nextSendAt || reminder.dueAt,reminderAdjustment,reminder.lastSentAt)
    const adjusted = quietAdjusted(reminderDueAt, 'REMINDER', reminder.entityType === 'PLANT_INSTANCE' ? reminder.entityId || undefined : undefined)
    const adjustedDueAt = adjusted.dueAt
    const overdueDays = Math.max(0, daysBetween(now, adjustedDueAt, timezone))
    const reminderInstance = reminder.entityType === 'PLANT_INSTANCE' && reminder.entityId
      ? instanceById.get(reminder.entityId) ?? linkedPlants.get(reminder.entityId)
      : reminder.entityType === 'BLOOM_EVENT' && reminder.entityId
        ? openBloomById.get(reminder.entityId)?.plantInstance ?? linkedBlooms.get(reminder.entityId)
        : null
    const path = reminder.entityType === 'PLANT_INSTANCE' && reminder.entityId
      ? taskPath(collectionSlug, reminder.entityId)
      : reminder.entityType === 'BLOOM_EVENT' && reminder.entityId
        ? collectionPath(collectionSlug, `/reminders`)
        : collectionPath(collectionSlug, '/reminders')
    items.push({
      missingLocationLink: Boolean(!reminderInstance && reminder.entityId && ['PLANT_INSTANCE','BLOOM_EVENT'].includes(reminder.entityType || '')),
      manualSchedule: true,
      recurrenceRule: reminder.rrule,
      recurrenceAnchor: dayStart(reminder.nextSendAt || reminder.dueAt, timezone),
      key: `REMINDER:${reminder.id}`,
      taskType: 'REMINDER',
      source: 'reminder',
      title: reminder.title,
      reason: `${reminderCategoryLabel(reminder.category)}${reminder.body ? `: ${reminder.body}` : ''}`,
      dueAt: adjustedDueAt,
      priority: reminder.completedAt ? 0 : clampPriority(60 + overdueDays * 8),
      overdueDays,
      href: path,
      reminderId: reminder.id,
      plantInstanceId: reminderInstance?.id || (reminder.entityType === 'PLANT_INSTANCE' ? reminder.entityId || undefined : undefined),
      plantId: reminderInstance?.plantId,
      plantName: reminderInstance ? formatPlantDisplayName(reminderInstance.plantDefinition) : undefined,
      ...itemLocation(reminderInstance),
      image: reminderInstance ? photosByInstance[reminderInstance.id] : undefined,
      completedAt: reminder.completedAt,
      snoozedUntil,
      originalDueAt: adjusted.originalDueAt || null,
      quietDayName: adjusted.quietDayName || null,
      quietDayReason: adjusted.quietDayReason || null,
      quietDayShiftDirection: adjusted.quietDayShiftDirection || null,
    })
  }

  const calendar = { quietDays: quietDayOverride || quietDays, rules: quietRuleOverride || quietRules, timezone, parents: locationParents(locations) }
  const plan = await resolveCalendarPlan(prisma, collectionId, [...new Map(items.map(item => [item.key, item])).values()], calendar, now, persistQuietPlan)
  const scheduledCount = plan.length
  if(staff){
    for(const review of settingReviews) plan.push({...review,quietDayReason:null})
    // The daily digest counts the whole local day. Group the same occurrences
    // it counts, while keeping interactive evidence links gated to this instant.
    const through=digestOnly?endOfDayInTimeZone(now,timezone):now
    const plants=new Map(instances.map(i=>[i.id,i]))
    const routine=new Map(plan.filter(i=>i.source==='derived'&&!i.conditionId&&!i.completedAt&&i.key===i.taskType+':'+i.plantInstanceId)
      .map(i=>[i.key,i]))
    // Bloom tasks are keyed by bloom ID. A plant-level check cannot choose
    // among multiple open blooms, even when only one is scheduled today.
    const bloomsByPlant=new Map<string,number>()
    for(const bloom of openBlooms)
      bloomsByPlant.set(bloom.plantInstanceId,(bloomsByPlant.get(bloom.plantInstanceId)??0)+1)
    for(const item of plan){
      if(item.taskType==='BLOOM_CHECK'&&item.source==='derived'&&!item.completedAt&&item.plantInstanceId&&
          item.bloomEventId&&bloomsByPlant.get(item.plantInstanceId)===1)
        routine.set('BLOOM_CHECK:'+item.plantInstanceId,item)
    }
    for await(const prepared of queueBatches(prisma,collectionId,[...plants.keys()])){
      const groups=new Map<string,Parameters<typeof sharedInspection>[0]>()
      const held=new Set<string>()
      for(const {e,visit,stage} of prepared){
        // Only missed-work holds still compete for evidence in the event consumer.
        if(e.status!=='ACTIVE' && !(e.status==='BLOCKED' && e.attention===missedReviewAttention)) continue
        for(const task of visit?.obligations??[]){
          if(task.eligibleAt>through) continue
          const key=task.kind+':'+e.plantInstanceId
          if(e.attention) held.add(key)
          const group=groups.get(key)??[]
          const action=stage?.actions.find(a=>a.key===task.actionKey)
          group.push({enrollmentId:e.id,timezone:e.timezone,dueAt:task.dueAt,kind:task.kind,
            title:action?.title??'',instructions:action?.instructions,stageInstructions:stage?.instructions})
          groups.set(key,group)
        }
      }
      const combined=new Map<string,CareQueueItem>()
      for(const {e,visit,def,stage} of prepared){
        const instance=plants.get(e.plantInstanceId)
        if(!instance) continue
        const tasks=e.attention?[{kind:'REVIEW',dueAt:e.updatedAt,eligibleAt:null,id:e.id,actionKey:''}]:visit?.obligations??[]
        for(const task of tasks){
          const dueAt=task.dueAt
          const title=e.attention??stage?.actions.find(a=>a.key===task.actionKey)?.title??
            (task.kind==='EVALUATE'?stage?.evaluation?.question:'Review stage')??'Review workflow'
          const key=task.kind+':'+instance.id
          const group=groups.get(key)??[]
          const compatible=!held.has(key) && task.dueAt<=through && (group.length===1 || sharedInspection(group))
          const candidate=routine.get(key)
          const routineMatch=compatible && candidate && !candidate.schedulingConflict && ['WATER','FERTILIZE','HEALTH_CHECK','PEST_CHECK','PROPAGATION_CHECK','BLOOM_CHECK'].includes(task.kind) &&
            dateInputValue(candidate.dueAt,timezone)===dateInputValue(dueAt,timezone) ? candidate : undefined
          const shared=compatible ? routineMatch??combined.get(key) : undefined
          const href=collectionPath(collectionSlug,'/workflows/accessions/'+e.id)
          if(shared){
            shared.enrollmentIds ??= []
            shared.enrollmentIds.push(e.id)
            shared.workflows ??= []
            shared.workflows.push({label:def.name+' · '+title,href})
            continue
          }
          const overdueDays=Math.max(0,daysBetween(now,dueAt,timezone))
          const item:(typeof plan)[number]={key:'PROTOCOL:'+task.id,enrollmentIds:[e.id],source:'protocol',quietDayReason:null,taskType:'REMINDER',title,manualSchedule:true,
            workflowTiming:{type:task.kind==='REVIEW'?'Review':task.kind==='EVALUATE'?'Evaluation':
              task.kind==='ADVANCE'?'Stage confirmation':'Milestone',eligibleAt:task.eligibleAt?.toISOString()??null},
            reason:'Workflow · '+def.name+' · '+(stage?.title??'Review'),dueAt,overdueDays,priority:clampPriority(90+overdueDays*10),
            plantInstanceId:instance.id,plantId:instance.plantId,plantName:formatPlantDisplayName(instance.plantDefinition),
            ...itemLocation(instance),image:photosByInstance[instance.id],href}
          plan.push(item)
          if(compatible) combined.set(key,item)
        }
      }
    }
  }
  // Standalone protocol obligations retain their instants and authoritative deadlines.
  for (let i = scheduledCount; i < plan.length; i++) {
    const original = plan[i]
    const [checked] = calendarSchedule([original], calendar, now)
    plan[i] = { ...checked, dueAt: original.dueAt }
  }
  return plan.sort((a, b) => {
    if (Boolean(a.completedAt) !== Boolean(b.completedAt)) return a.completedAt ? 1 : -1
    return b.priority - a.priority || a.dueAt.getTime() - b.dueAt.getTime()
  })
}

export { filterCareQueue, careQueueSummary, careTaskLabel } from '@/lib/care-queue-view'

export function nextReminderDate(reminder: { dueAt: Date; nextSendAt: Date | null; rrule: string | null }, timezone?: string) {
  const next = nextOccurrence(reminder.nextSendAt || reminder.dueAt, reminder.rrule, timezone)
  return next
}
