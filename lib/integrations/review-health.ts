import type { DB, Context } from './record-contracts'
import { day, page, version, zone, type Proposal } from './record-review'
import { fail } from './contracts'
import { lookup, change } from './care-review-spec'
import * as s from './review-health-contracts'
import { visiblePlans } from '../protocols/plan-scope'
import { openStatuses, plantPhoto } from '../plant-issues'
import { recordInspection } from '../inspection-session'
import { findSameDayCareRecords } from '../bulk-care'
import { collectionContext } from './mutations'
import { profileImpact } from '../inspection-impact'
import { inspectionActivities, starters } from '../inspections'
import {
  readHealthRecords,
  reviewHealthRecord,
  attribution,
} from './health-records'

async function observationPage(db: DB, ctx: Context, input: unknown) {
  const { collectionId, plantInstanceId, issueId, after, limit } =
    s.observations.parse(input)
  const where = { collectionId, plantInstanceId }
  const issue = await db.plantIssue.findFirst({
    where: { id: issueId, plantInstanceId, plant: { collectionId } },
    select: { id: true },
  })
  if (!issue) return fail(404, 'issue_unavailable')
  if (
    after &&
    !(await db.issueObservation.findFirst({
      where: { id: after, issueId },
      select: { id: true },
    }))
  )
    return fail(400, 'invalid_cursor')
  const rows = await db.issueObservation.findMany({
    where: { issueId },
    orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
  })
  const ids = (values: (string | null)[]) => ({
    in: values.filter((v): v is string => !!v),
  })
  const select = { id: true }
  const photos = await db.photo.findMany({
    where: {
      ...plantPhoto(collectionId, plantInstanceId),
      id: ids(rows.map((r) => r.photoId)),
    },
    select,
  })
  const plans = await db.treatmentPlan.findMany({
    where: {
      ...where,
      ...visiblePlans(ctx.user.id),
      id: ids(rows.map((r) => r.treatmentId)),
    },
    select,
  })
  const events = await db.plantCareEvent.findMany({
    where: { ...where, id: ids(rows.flatMap((r) => r.eventIds)) },
    select,
  })
  return {
    nextCursor: rows.length > limit ? rows[limit - 1].id : null,
    items: rows.slice(0, limit).map((r) => {
      const photoId = photos.some((p) => p.id === r.photoId) ? r.photoId : null
      const treatmentId = plans.some((p) => p.id === r.treatmentId)
        ? r.treatmentId
        : null
      const eventIds = r.eventIds.filter((id) =>
        events.some((e) => e.id === id)
      )
      return {
        id: r.id,
        actor: attribution(ctx, r.userId),
        recordedAt: r.recordedAt.toISOString(),
        observedAt: r.observedAt.toISOString(),
        status: r.status,
        severity: r.severity,
        trend: r.trend,
        certainty: r.certainty,
        structures: r.structures ?? undefined,
        extent: r.extent ?? undefined,
        evidence: r.evidence ?? undefined,
        notes: r.notes ?? undefined,
        photoId,
        treatmentId,
        eventIds,
        linksUnavailable:
          photoId !== r.photoId ||
          treatmentId !== r.treatmentId ||
          eventIds.length !== r.eventIds.length,
      }
    }),
  }
}

const selected = {
  inspectionProfileId: true,
  inspectionAssignedAt: true,
  updatedAt: true,
  inspectionProfile: { select: { collectionId: true } },
}
type Assignment = {
  inspectionProfileId: string | null
  inspectionAssignedAt: Date | null
  updatedAt: Date
  inspectionProfile: { collectionId: string } | null
}
function assignment(row: Assignment, collectionId: string) {
  if (
    row.inspectionProfileId &&
    row.inspectionProfile?.collectionId !== collectionId
  )
    return fail(404, 'profile_unavailable')
  return {
    profileId: row.inspectionProfileId,
    assignedAt: row.inspectionAssignedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  }
}

export async function read(
  db: DB,
  ctx: Context,
  op: string,
  input: unknown
): Promise<unknown> {
  if (op === 'health.observations.read') return observationPage(db, ctx, input)
  if (op === 'health.profile.read') {
    const { collectionId, id } = lookup.parse(input)
    const profile = await db.inspectionProfile.findFirst({
      where: { collectionId, id },
    })
    if (!profile) return fail(404, 'profile_unavailable')
    const { definitions, targets } = await profileImpact(db, collectionId, id)
    return {
      version: profile.version,
      definitions,
      assigned: targets.length,
      affected: targets.filter((t) => t.activities.length).length,
    }
  }
  if (op === 'health.assignments.read') {
    const { collectionId, definitionId, plantInstanceId } =
      s.assignment.parse(input)
    const definition = await db.plantDefinition.findFirst({
      where: { id: definitionId, collectionId },
      select: {
        ...selected,
        collection: { select: { inspectionCombined: true } },
      },
    })
    if (!definition?.collection) return fail(404, 'definition_unavailable')
    const where = {
      collectionId,
      plantDefinitionId: definitionId,
      status: 'ACTIVE',
    }
    const plant = plantInstanceId
      ? await db.plantInstance.findFirst({
          where: { ...where, id: plantInstanceId },
          select: selected,
        })
      : null
    if (plantInstanceId && !plant) return fail(404, 'plant_unavailable')
    return {
      combined: definition.collection.inspectionCombined,
      definition: assignment(definition, collectionId),
      plant: plant ? assignment(plant, collectionId) : null,
      activePlants: await db.plantInstance.count({ where }),
      inheritingPlants: await db.plantInstance.count({
        where: { ...where, inspectionProfileId: null },
      }),
    }
  }
  if (op === 'health.watches.read') {
    const { collectionId, plantInstanceId, offset, limit } =
      s.history.parse(input)
    const watches = await db.inspectionWatch.findMany({
      where: { plantInstanceId, plant: { collectionId } },
      include: { issue: { select: { plantInstanceId: true } } },
      orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
      skip: offset,
      take: limit + 1,
    })
    return page(
      watches.map(({ issue, plantInstanceId: _plant, ...r }) => {
        if (r.issueId && issue?.plantInstanceId !== plantInstanceId)
          return fail(404, 'issue_unavailable')
        return {
          ...r,
          startsAt: r.startsAt.toISOString(),
          endsAt: r.endsAt?.toISOString() ?? null,
          endedAt: r.endedAt?.toISOString() ?? null,
          reviewAt: r.reviewAt?.toISOString() ?? null,
        }
      }),
      limit
    )
  }
  return readHealthRecords(db, ctx, op, input)
}

async function sessionReview(
  db: DB,
  ctx: Context,
  input: unknown
): Promise<Proposal> {
  const p = s.session.parse(input)
  const {
    collectionId,
    plantInstanceId,
    checks,
    issues,
    photoId,
    treatmentId,
    eventId,
  } = p
  if (
    (!checks.length && (!issues.length || p.careNotes)) ||
    (!issues.length && (photoId || treatmentId || eventId)) ||
    new Set(checks).size !== checks.length ||
    new Set(issues.map((i) => i.title.toLowerCase())).size !== issues.length
  )
    return fail(400, 'invalid_session')
  const actor = await collectionContext(db, ctx, collectionId, 'GARDENER')
  const timezone = await zone(db, ctx.user.id)
  const observedAt = day(p.observedOn, timezone)
  const where = { collectionId, plantInstanceId }
  const plant = await db.plantInstance.findFirst({
    where: { collectionId, id: plantInstanceId, status: 'ACTIVE' },
    select: { plantId: true, updatedAt: true },
  })
  if (!plant) return fail(404, 'plant_unavailable')
  for (const careType of checks) {
    if (
      (
        await findSameDayCareRecords(db, {
          collectionId,
          plantInstanceIds: [plantInstanceId],
          careType,
          referenceDate: observedAt,
          timezone,
        })
      ).length
    )
      return fail(409, 'duplicate_check')
  }
  const adjustments = await db.plantCareAdjustment.findMany({
    where: { ...where, taskType: { in: checks } },
    orderBy: { id: 'asc' },
  })
  const photo = photoId
    ? await db.photo.findFirst({
        where: { ...plantPhoto(collectionId, plantInstanceId), id: photoId },
        select: {
          id: true,
          createdAt: true,
          moderationCheckedAt: true,
          path: true,
        },
      })
    : null
  const plan = treatmentId
    ? await db.treatmentPlan.findFirst({
        where: { ...where, ...visiblePlans(ctx.user.id), id: treatmentId },
        select: { id: true, title: true, updatedAt: true },
      })
    : null
  const event = eventId
    ? await db.plantCareEvent.findFirst({
        where: { ...where, id: eventId },
        select: {
          id: true,
          eventType: true,
          performedAt: true,
          createdAt: true,
        },
      })
    : null
  if ((photoId && !photo) || (treatmentId && !plan) || (eventId && !event))
    return fail(404, 'evidence_unavailable')
  const previous = []
  for (const issue of issues) {
    const { issueId, version, title, status } = issue
    if (!!issueId !== !!version || (!issueId && status !== 'Open'))
      return fail(400, 'invalid_issue')
    if (issueId) {
      const row = await db.plantIssue.findFirst({
        where: { id: issueId, plantInstanceId, version, title },
      })
      if (!row) return fail(409, 'issue_changed')
      previous.push(row)
    }
    if (
      openStatuses.includes(status) &&
      (await db.plantIssue.findFirst({
        where: {
          plantInstanceId,
          title: { equals: title, mode: 'insensitive' },
          status: { in: openStatuses },
          ...(issueId ? { id: { not: issueId } } : {}),
        },
      }))
    )
      return fail(409, 'duplicate_issue')
  }
  return {
    state: { plant, timezone, adjustments, photo, plan, event, previous },
    summary: [
      'Accession · ' + plant.plantId,
      'Observation date · ' + p.observedOn + ' · ' + timezone,
      ...previous.map(
        (r) => r.title + ' · ' + r.status + ' · version ' + r.version
      ),
      ...(plan
        ? ['Plan · ' + plan.title + ' · ' + plan.updatedAt.toISOString()]
        : []),
      ...(event
        ? [event.eventType + ' · ' + event.performedAt.toISOString()]
        : []),
    ],
    warnings: [
      issues.length
        ? 'Every supplied issue receives the same evidence links and any new check events.'
        : 'No findings supplied. The presence or absence of issues remains unknown.',
      ...(adjustments.length
        ? ['These checks clear corresponding snoozes and due date adjustments.']
        : []),
    ],
    save: async () => {
      const result = await recordInspection(db, actor, {
        ...p,
        observedAt,
        performedOn: p.observedOn,
        requireNewChecks: true,
      })
      return { id: result.issueIds[0] ?? result.eventIds[0] }
    },
  }
}

export async function review(
  db: DB,
  ctx: Context,
  op: string,
  input: unknown
): Promise<Proposal> {
  if (op === 'health.session') return sessionReview(db, ctx, input)
  if (op === 'health.starters') {
    const { collectionId } = change.parse(input)
    const names = starters.map(([name]) => name)
    const existing = await db.inspectionProfile.findMany({
      where: {
        collectionId,
        OR: [{ starter: { in: names } }, { name: { in: names } }],
      },
      orderBy: { id: 'asc' },
    })
    const data = starters
      .filter(
        ([name]) =>
          !existing.some((row) => row.name === name || row.starter === name)
      )
      .map(([name, health, pest]) => ({
        collectionId,
        name,
        health,
        pest,
        starter: name,
      }))
    if (!data.length) return fail(409, 'no_missing_starters')
    return {
      state: { existing, data },
      summary: data.map(
        (r) =>
          r.name +
          ' · health every ' +
          r.health +
          ' days · pests every ' +
          r.pest +
          ' days'
      ),
      save: async () => {
        await db.inspectionProfile.createMany({ data })
        return { id: collectionId }
      },
    }
  }
  if (op === 'health.combine') {
    const { collectionId: id, previous, combined } = s.combine.parse(input)
    const row = await db.collection.findUniqueOrThrow({
      where: { id },
      select: { inspectionCombined: true, updatedAt: true },
    })
    if (row.inspectionCombined !== previous || previous === combined)
      return fail(409, 'preference_changed')
    return {
      state: row,
      summary: [
        combined
          ? 'Combine compatible inspection checks.'
          : 'Show inspection checks separately.',
      ],
      save: () =>
        db.collection.update({
          where: { id, inspectionCombined: previous, updatedAt: row.updatedAt },
          data: { inspectionCombined: combined },
          select: { id: true },
        }),
    }
  }
  if (op === 'health.definition') {
    const {
      collectionId,
      id,
      expectedUpdatedAt,
      previousProfileId,
      profileId,
    } = s.definition.parse(input)
    const filter = {
      where: { activity: { in: [...inspectionActivities] } },
      orderBy: { activity: 'asc' as const },
    }
    const before = await db.plantDefinition.findFirst({
      where: { collectionId, id },
      select: { ...selected, careCadences: filter },
    })
    if (!before) return fail(404, 'definition_unavailable')
    version(before, expectedUpdatedAt)
    if (
      assignment(before, collectionId).profileId !== previousProfileId ||
      profileId === previousProfileId
    )
      return fail(409, 'assignment_changed')
    const profile = profileId
      ? await db.inspectionProfile.findFirst({
          where: { collectionId, id: profileId, archived: false },
        })
      : null
    if (profileId && !profile) return fail(404, 'profile_unavailable')
    const plants = await db.plantInstance.findMany({
      where: {
        collectionId,
        plantDefinitionId: id,
        status: 'ACTIVE',
        inspectionProfileId: null,
      },
      select: {
        id: true,
        plantId: true,
        careCadenceOverrides: filter,
        inspectionWatches: {
          where: { endedAt: null },
          orderBy: { id: 'asc' },
          select: { id: true },
        },
      },
      take: 101,
      orderBy: { id: 'asc' },
    })
    if (plants.length > 100) return fail(422, 'impact_too_large')
    return {
      state: { before, plants, profile },
      summary: [
        profile?.name ?? 'Clear inherited profile',
        ...plants.map((p) => p.plantId + ' · ' + p.id),
      ],
      warnings: [
        'This affects future plants as well. Explicit cadences, overrides and monitoring periods remain in place.',
      ],
      save: () =>
        db.plantDefinition.update({
          where: {
            id,
            collectionId,
            inspectionProfileId: previousProfileId,
            updatedAt: before.updatedAt,
          },
          data: {
            inspectionProfileId: profileId,
            inspectionAssignedAt: profileId ? new Date() : null,
          },
          select: { id: true },
        }),
    }
  }
  return reviewHealthRecord(db, ctx, op, input)
}
