import { openStatuses } from '@/lib/plant-issues'
import type { Prisma } from '@prisma/client'
import * as s from './audit-contracts'
import { inspectSchedule } from './schedules'
import { percentTotal, validRecipeTotal } from '../substrates'
import { fail } from './contracts'
type DB = Prisma.TransactionClient
export async function operationalRead(
  db: DB,
  userId: string,
  handler: string,
  input: unknown
) {
  if (handler === 'reminderList') {
    const { collectionId, offset, limit } = s.reminderList.parse(input)
    const rows = await db.reminder.findMany({
      where: {
        collectionId,
        userId,
        completedAt: null,
        rrule: null,
        category: 'GENERAL',
        entityType: null,
        entityId: null,
      },
      select: { id: true, title: true, dueAt: true, pausedAt: true },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      skip: offset,
      take: limit + 1,
    })
    return {
      hasMore: rows.length > limit,
      items: rows
        .slice(0, limit)
        .map((r) => ({
          id: r.id,
          title: r.title,
          dueAt: r.dueAt.toISOString(),
          paused: !!r.pausedAt,
          overdue: !r.pausedAt && r.dueAt < new Date(),
        })),
    }
  }
  if (handler === 'plantQuery') {
    const { collectionId, locationId, genus, history, openIssues, offset, limit } =
      s.plantQuery.parse(input)
    if (!(await db.location.count({ where: { id: locationId, collectionId } })))
      return fail(404, 'location_unavailable')
    if (history) {
      const duration = Date.parse(history.until) - Date.parse(history.from)
      if (!(duration > 0 && duration <= 366 * 86400000))
        return fail(400, 'invalid_history_window')
    }
    const activeIssue = { status: { in: openStatuses } }
    const event = history && {
      collectionId,
      eventType: history.event,
      performedAt: { gte: new Date(history.from), lt: new Date(history.until) },
    }
    const where: Prisma.PlantInstanceWhereInput = {
      issues: openIssues === undefined ? undefined : openIssues ? { some: activeIssue } : { none: activeIssue },
      careEvents: !history ? undefined : history.match === 'ANY' ? { some: event } : { none: event },
      collectionId,
      status: 'ACTIVE',
      currentLocationId: locationId,
      plantDefinition: {
        collectionId,
        genus: { equals: genus, mode: 'insensitive' as const },
      },
    }
    const total = await db.plantInstance.count({ where })
    const rows = await db.plantInstance.findMany({
      where,
      orderBy: [{ plantId: 'asc' }, { id: 'asc' }],
      skip: offset,
      take: limit,
      select: {
        id: true,
        plantId: true,
        plantDefinitionId: true,
        issues: {
          where: activeIssue,
          select: { id: true, title: true, status: true },
          orderBy: { id: 'asc' },
          take: 6,
        },
      },
    })
    const items = []
    for (const row of rows) {
      const { result, lastCompleted } = await inspectSchedule(db, userId, {
        collectionId,
        target: 'ACCESSION',
        targetId: row.id,
        activity: 'WATERING',
      })
      items.push({
        id: row.id,
        plantId: row.plantId,
        definitionId: row.plantDefinitionId,
        watering: result.items[0].effective,
        lastWatered: lastCompleted?.toISOString() ?? null,
        openIssues: row.issues.slice(0, 5),
        moreIssues: row.issues.length > 5,
      })
    }
    return { total, items, hasMore: offset + items.length < total }
  }
  if (handler === 'substrateList') {
    const { collectionId, offset, limit } = s.substrateList.parse(input)
    const rows = await db.substrateRecipe.findMany({
      where: {
        collectionId,
        archivedAt: null,
        activeVersion: { collectionId, status: 'ACTIVE' },
      },
      select: {
        id: true,
        name: true,
        activeVersion: {
          select: { id: true, versionNumber: true, substrateRecipeId: true },
        },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      skip: offset,
      take: limit + 1,
    })
    return {
      hasMore: rows.length > limit,
      items: rows.slice(0, limit).map((r) => {
        if (!r.activeVersion || r.activeVersion.substrateRecipeId !== r.id)
          return fail(409, 'invalid_version')
        return {
          id: r.id,
          name: r.name,
          versionId: r.activeVersion.id,
          version: r.activeVersion.versionNumber,
        }
      }),
    }
  }
  const { collectionId, versionId, volume, unit } = s.scaleMix.parse(input)
  const version = await db.substrateRecipeVersion.findFirst({
    where: {
      id: versionId,
      collectionId,
      status: 'ACTIVE',
      recipe: { collectionId, activeVersionId: versionId, archivedAt: null },
    },
    select: {
      components: {
        take: 51,
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        include: { component: { select: { name: true, collectionId: true } } },
      },
    },
  })
  if (!version) return fail(404, 'recipe_unavailable')
  const rows = version.components
  if (
    rows.length > 50 ||
    !validRecipeTotal(percentTotal(rows)) ||
    rows.some(
      (r) =>
        r.collectionId !== collectionId ||
        r.component.collectionId !== collectionId ||
        !(Number(r.percentByVolume) > 0)
    )
  )
    return fail(409, 'invalid_composition')
  return {
    versionId,
    volume,
    unit,
    assumption:
      'Nominal loose component volumes rounded to 0.001 mL. Settled yield can differ.',
    components: rows.map((r) => ({
      name: r.component.name,
      percent: Number(r.percentByVolume),
      milliliters: Number(
        (
          (volume * (unit === 'L' ? 1000 : 1) * Number(r.percentByVolume)) /
          100
        ).toFixed(3)
      ),
      instructions: r.notes,
    })),
  }
}
