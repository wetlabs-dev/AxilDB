import type { DB, Context } from './record-contracts'
import { type Proposal, page, paging, version, zone } from './record-review'
import * as s from './review-handoffs-contracts'
import { fail } from './contracts'
import { queue } from './workflows'
import { addCalendarDays, dateInputValue, endOfDayInTimeZone, parseDateLocal } from '../time'
import {
  createCareSheetRecord,
  isCareSheetPubliclyUsable,
  revokeCareSheetRecord,
  taskSnapshotFromQueueItem,
} from '../care-sheets'
import { createExhibitDraft, withdrawExhibit } from '../exhibit-lifecycle'
import { defaultExhibitSettings, isPublishedExhibitVisible } from '../exhibits'
import { digest } from '../protocols/store'
import { careOccurrence } from '../visible-care-service'

export async function read(db: DB, _ctx: Context, op: string, input: unknown) {
  const p = s.browse.parse(input)
  const where = { collectionId: p.collectionId, id: p.id }
  const dates = (row: { createdAt: Date; updatedAt: Date; expiresAt: Date | null }) => ({
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
  })
  if (op === 'documents.checklists.read') {
    const rows = page(
      await db.careSheet.findMany({
        where,
        ...paging(p),
        select: {
          id: true,
          mode: true,
          createdAt: true,
          updatedAt: true,
          startsAt: true,
          expiresAt: true,
          status: true,
          publicTokenHash: true,
          _count: { select: { plants: true, tasks: true } },
        },
      }),
      p.limit
    )
    const counts = await db.careSheetTask.groupBy({
      by: ['careSheetId', 'status'],
      where: { collectionId: p.collectionId, careSheetId: { in: rows.items.map((row) => row.id) } },
      _count: { _all: true },
    })
    return {
      hasMore: rows.hasMore,
      items: rows.items.map((row) => {
        const count = (name: string) =>
          counts.find((t) => t.careSheetId === row.id && t.status === name)?._count._all ?? 0
        return {
          id: row.id,
          ...dates(row),
          status: row.status,
          mode: row.mode,
          startsAt: row.startsAt?.toISOString() ?? null,
          plantCount: row._count.plants,
          taskCount: row._count.tasks,
          pending: count('PENDING'),
          completed: count('COMPLETED'),
          skipped: count('SKIPPED'),
          linkActive: !!row.publicTokenHash && isCareSheetPubliclyUsable(row),
        }
      }),
    }
  }
  if (op !== 'documents.exhibits.read') return fail(400, 'invalid_operation')
  const rows = page(
    await db.collectionExhibit.findMany({
      where,
      ...paging(p),
      select: {
        id: true,
        createdAt: true,
        updatedAt: true,
        expiresAt: true,
        status: true,
        token: true,
        accessMode: true,
        publishedAt: true,
        revokedAt: true,
        _count: { select: { plants: true } },
      },
    }),
    p.limit
  )
  return {
    hasMore: rows.hasMore,
    items: await Promise.all(
      rows.items.map(async (row) => ({
        id: row.id,
        ...dates(row),
        status: row.status,
        audience: row.accessMode,
        plantCount: row._count.plants,
        publishedAt: row.publishedAt?.toISOString() ?? null,
        revokedAt: row.revokedAt?.toISOString() ?? null,
        linkActive: await isPublishedExhibitVisible(row, row.token),
      }))
    ),
  }
}

async function selection(db: DB, collectionId: string, ids: string[]) {
  const rows = await db.plantInstance.findMany({
    where: { collectionId, id: { in: ids }, status: 'ACTIVE', plantDefinition: { collectionId } },
    select: {
      id: true,
      plantId: true,
      updatedAt: true,
      plantDefinition: {
        select: {
          id: true,
          genus: true,
          species: true,
          cultivarName: true,
          hybridNotation: true,
          updatedAt: true,
        },
      },
    },
  })
  if (rows.length !== ids.length) return fail(404, 'selection_unavailable')
  return ids.map((id) => rows.find((row) => row.id === id)!)
}

async function exhibitDraft(db: DB, ctx: Context, input: unknown): Promise<Proposal> {
  const p = s.draft.parse(input)
  const plants = await selection(db, p.collectionId, p.plantInstanceIds)
  const expiresAt = p.expiresAt ? new Date(p.expiresAt) : null
  if (expiresAt && expiresAt <= new Date()) return fail(400, 'invalid_expiry')
  // Set every optional flag explicitly. Native defaults include photos and location.
  const settingsJson = { ...defaultExhibitSettings }
  for (const key of Object.keys(settingsJson) as (keyof typeof settingsJson)[]) {
    if (key !== 'wishlistHeading' && key !== 'imageMode') settingsJson[key] = false
  }
  const fields = {
    collectionId: p.collectionId,
    title: p.title,
    description: p.description ?? null,
    slug: 'exhibit-' + digest([ctx.authorizationId, p.idempotencyKey]).slice(0, 24),
    accessMode: 'UNLISTED' as const,
    expiresAt,
    token: null,
    settingsJson,
    updateSettingsJson: { cadence: 'disabled', changes: {} },
  }
  return {
    state: { fields, plants },
    summary: [
      'Create an unlisted draft. Keep all optional disclosures and subscriber updates off.',
      ...plants.map((row, i) =>
        [String(i + 1), row.plantId, row.plantDefinition.genus, row.plantDefinition.species]
          .filter(Boolean)
          .join(' · ')
      ),
    ],
    warnings: [
      'No publication, link or delivery. A manager must review the contents and publish in AxilDB.',
    ],
    save: async () => {
      const { id } = await createExhibitDraft(
        db,
        { id: ctx.user.id, role: ctx.user.role },
        fields,
        p.plantInstanceIds
      )
      return { id }
    },
  }
}

async function carePlan(db: DB, ctx: Context, input: unknown): Promise<Proposal> {
  const p = s.checklist.parse(input)
  const { collectionId, plantInstanceIds, sections, mode, taskTypes, customTasks, onlyKeys } = p
  const plants = await selection(db, collectionId, plantInstanceIds)
  const unique = (values: string[]) => values.length === new Set(values).size
  if (!unique(sections) || !unique(taskTypes) || !unique(onlyKeys ?? []))
    return fail(400, 'duplicate_selection')
  if (customTasks.some((task) => !plantInstanceIds.includes(task.plantInstanceId)))
    return fail(400, 'custom_task_outside_selection')
  const guides = await db.plantHusbandryGuide.findMany({
    where: { collectionId, plantDefinitionId: { in: plants.map((row) => row.plantDefinition.id) } },
    select: { id: true, updatedAt: true, sourcePlantDefinitionId: true },
    orderBy: { id: 'asc' },
  })
  const inherited = await db.plantHusbandryGuide.findMany({
    where: {
      collectionId,
      plantDefinitionId: {
        in: guides.flatMap((row) => (row.sourcePlantDefinitionId ? [row.sourcePlantDefinitionId] : [])),
      },
    },
    select: { id: true, updatedAt: true },
    orderBy: { id: 'asc' },
  })
  const overrides = await db.plantHusbandryOverride.findMany({
    where: { collectionId, plantInstanceId: { in: plantInstanceIds } },
    select: { id: true, updatedAt: true },
    orderBy: { id: 'asc' },
  })
  const timezone = await zone(db, ctx.user.id)
  const now = new Date()
  const startsAt = parseDateLocal(p.from, timezone) ?? null
  const last = parseDateLocal(p.through, timezone)
  const expiresAt = last ? endOfDayInTimeZone(last, timezone) : null
  const snapshots: ReturnType<typeof taskSnapshotFromQueueItem>[] = []
  const occurrences: string[] = []
  if (mode === 'CARE_SHEET') {
    if (p.from || p.through || taskTypes.length || customTasks.length || onlyKeys)
      return fail(400, 'checklist_required')
  } else {
    if (
      !startsAt ||
      !expiresAt ||
      !p.from ||
      !p.through ||
      p.from > p.through ||
      p.from < dateInputValue(now, timezone) ||
      p.through > dateInputValue(addCalendarDays(now, 20, timezone), timezone) ||
      dateInputValue(startsAt, timezone) !== p.from ||
      dateInputValue(expiresAt, timezone) !== p.through
    )
      return fail(400, 'select_dates_within_next_21_days')
    const requested = new Set<string>(taskTypes)
    const items = taskTypes.length ? (await queue(db, ctx, collectionId)).items : []
    const chosen = items.filter(
      (i) =>
        i.source === 'derived' &&
        i.plantInstanceId &&
        plantInstanceIds.includes(i.plantInstanceId) &&
        requested.has(i.taskType) &&
        (!onlyKeys || onlyKeys.includes(i.key)) &&
        !i.completedAt &&
        !i.conditionId &&
        !i.reminderId &&
        !i.projected &&
        !i.schedulingConflict &&
        !(i.quietToday && i.dueAt <= endOfDayInTimeZone(now, timezone)) &&
        i.dueAt >= startsAt &&
        i.dueAt <= expiresAt
    )
    if (onlyKeys && chosen.length !== onlyKeys.length) return fail(409, 'task_selection_changed')
    if (!chosen.length && !customTasks.length) return fail(409, 'no_eligible_checklist_tasks')
    if (chosen.length > 50) return fail(422, 'narrow_checklist_selection')
    for (const item of chosen.sort(
      (a, b) => a.dueAt.getTime() - b.dueAt.getTime() || a.key.localeCompare(b.key)
    )) {
      occurrences.push(careOccurrence(item))
      snapshots.push(taskSnapshotFromQueueItem(item))
    }
  }
  const tasks = [
    ...snapshots,
    ...customTasks.map((t) => ({ ...t, taskType: 'CUSTOM', status: 'PENDING' })),
  ]
  return {
    state: { plants, guides, inherited, overrides, timezone, startsAt, expiresAt, tasks, occurrences },
    summary: [
      'Private to collection viewers · ' + timezone,
      ...plants.map((row) => row.plantId + ' · ' + row.id),
      ...snapshots.map(
        (t) => dateInputValue(t.dueAt, timezone) + ' · ' + t.title + ' · ' + t.sourceCareQueueKey
      ),
      ...customTasks.map((t) => 'Undated · ' + t.plantInstanceId + ' · ' + t.title),
    ],
    warnings: [
      'No link, recipient access or care events. Selected guidance reflects current records when viewed.',
      ...(mode === 'WEEKLY_CHECKLIST'
        ? [
            'Only the listed tasks are saved. No future recurrences, conflicted work, private reminders, treatments or workflow obligations are added.',
          ]
        : []),
    ],
    save: async () => {
      const { id } = await createCareSheetRecord(db, {
        collectionId,
        userId: ctx.user.id,
        title: p.title,
        mode,
        token: null,
        startsAt,
        expiresAt,
        sections,
        plants,
        tasks,
        settings: {
          customInstructions: p.instructions ?? null,
          emergencyContact: null,
          allowNotes: false,
          allowTaskCompletion: false,
          taskTypes,
          locations: [],
        },
      })
      return { id }
    },
  }
}

export async function review(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  if (op === 'documents.checklists.create') return carePlan(db, ctx, input)
  if (op === 'documents.exhibits.draft') return exhibitDraft(db, ctx, input)
  const { collectionId, id, expectedUpdatedAt } = s.revoke.parse(input)
  if (op === 'documents.checklists.revoke') {
    const row = await db.careSheet.findFirst({
      where: { collectionId, id, status: 'ACTIVE' },
      select: {
        id: true,
        collectionId: true,
        updatedAt: true,
        mode: true,
        status: true,
        startsAt: true,
        expiresAt: true,
        publicTokenHash: true,
      },
    })
    if (!row) return fail(404, 'active_sheet_unavailable')
    version(row, expectedUpdatedAt)
    return {
      state: row,
      summary: [
        'Revoke ' + row.mode + ' · ' + id,
        row.publicTokenHash ? 'Disable recipient access.' : 'This checklist has no recipient link.',
      ],
      warnings: ['Saved tasks and care history stay intact. Downloaded copies cannot be recalled.'],
      save: async () => {
        await revokeCareSheetRecord(db, row)
        return { id }
      },
    }
  }
  if (op !== 'documents.exhibits.withdraw') return fail(400, 'invalid_operation')
  const row = await db.collectionExhibit.findFirst({
    where: { collectionId, id, status: 'PUBLISHED', revokedAt: null },
    include: {
      plants: {
        select: { plantInstanceId: true, sortOrder: true, featured: true, customCaption: true },
        orderBy: { id: 'asc' },
        take: 501,
      },
      wishlistItems: { orderBy: { id: 'asc' }, take: 501 },
    },
  })
  if (!row) return fail(404, 'publication_unavailable')
  version(row, expectedUpdatedAt)
  if (row.plants.length > 500 || row.wishlistItems.length > 500) return fail(422, 'use_native_withdrawal')
  return {
    state: row,
    summary: [
      'Withdraw ' + row.accessMode + ' publication · ' + id,
      'Published · ' +
        (row.publishedAt?.toISOString() ?? 'unknown') +
        ' · ' +
        row.plants.length +
        ' accessions',
    ],
    warnings: [
      'Disable this publication and its QR code. Withdrawal persists across database restores. Temporary shares remain separate.',
    ],
    save: () => withdrawExhibit(db, { id: ctx.user.id, role: ctx.user.role }, row),
  }
}
