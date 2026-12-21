import { visibleApplications } from '@/lib/protocols/plan-scope'
import { defaultLabelOrientation } from '../plant-labels'
import { recordQrUrl } from '../qr-labels'
import { labelLocations, exportKinds } from './report-access'
import { csvCell, domainExport } from './report-exports'
import { eventStatus, photoDetails } from './photo-details'
import { projectCareOccurrences } from '../care-calendar'
import { careSheetSectionOptions, sectionValuesForInstance } from '../care-sheets'
import type { Prisma } from '@prisma/client'
import PDFDocument from 'pdfkit'
import { registerBotanicalPdfFont, drawBotanicalLine } from '../pdf-botanical'
import { plantLabelNameLines } from '../plant-labels'
import { renderLabels } from '../label-render'
import { deconflictionState } from '../care-deconfliction'
import { timeZoneForPreference, dateInputValue, addCalendarDays } from '../time'
import { ResourceSlots } from '../image-processing'
import { graph } from './botanical'
import { graph as lineage } from './botanical-contracts'
import { fail } from './contracts'
import { requestHash } from './mutations'
import type { IntegrationContext } from './authorization'
import { binary, jpeg, safePhoto } from './media'
import * as s from './media-contracts'
const slots = new ResourceSlots(2)
type Source = ReturnType<typeof s.manifestEntry.parse>
export async function verifyManifest(
  db: Prisma.TransactionClient,
  ctx: IntegrationContext,
  collectionId: string,
  manifest: unknown
) {
  const entries = s.manifestEntry.array().parse(manifest)
  const labels = entries.filter((row) => row.kind === 'location' && row.sourceId)
  if (labels.length) {
    const places = await labelLocations(
      db,
      ctx,
      collectionId,
      labels.map((x) => x.sourceId!),
      'documents.report.generate'
    )
    if (
      labels.some(
        (label) =>
          !places.some(
            (place) =>
              place.id === label.sourceId &&
              label.pathHash === requestHash([place.ancestors, place.labelPath])
          )
      )
    )
      return fail(409, 'document_evidence_changed')
  }
  const linkedPlants = [
    ...new Set(entries.flatMap((r) => (r.fromId && r.toId ? [r.fromId, r.toId] : []))),
  ]
  if (
    linkedPlants.length &&
    (await db.plantInstance.count({ where: { collectionId, id: { in: linkedPlants } } })) !==
      linkedPlants.length
  )
    return fail(409, 'document_evidence_changed')
  const outcomes = entries.filter((row) => row.kind === 'outcome' && row.sourceId)
  if (outcomes.length) {
    const current = await db.treatmentApplicationOutcome.findMany({
      where: { collectionId, id: { in: outcomes.map((o) => o.sourceId!) } },
      select: { id: true, correctedAt: true, treatmentApplicationId: true },
    })
    if (
      outcomes.some(
        (e) =>
          !current.some(
            (r) =>
              r.id === e.sourceId &&
              e.linkedId === r.treatmentApplicationId &&
              e.correctedAt === (r.correctedAt?.toISOString() ?? null)
          )
      )
    )
      return fail(409, 'document_evidence_changed')
  }
  const treatments = entries.filter((row) => row.kind === 'treatment' && row.sourceId)
  if (treatments.length) {
    const rows = await db.treatmentApplication.findMany({
      where: {
        collectionId,
        voidedAt: null,
        ...visibleApplications(ctx.user.id),
        id: { in: treatments.map((x) => x.sourceId!) },
      },
      select: { id: true, plantInstanceId: true, correctedAt: true },
    })
    if (
      treatments.some(
        (e) =>
          !rows.some(
            (r) =>
              r.id === e.sourceId &&
              e.plantInstanceId === r.plantInstanceId &&
              e.correctedAt === (r.correctedAt?.toISOString() ?? null)
          )
      )
    )
      return fail(409, 'document_evidence_changed')
  }
  const photos = entries.filter((row) => row.kind === 'photo' && row.sourceId)
  if (photos.length) {
    const metadata = await photoDetails(db, collectionId)
    const images = await db.photo.findMany({
      where: {
        collectionId,
        ...safePhoto,
        entityType: 'PLANT_INSTANCE',
        id: { in: photos.map((r) => r.sourceId!) },
      },
      select: { id: true, entityId: true },
    })
    if (
      photos.some(
        (p) =>
          metadata.get(p.sourceId!)?.archived ||
          !images.some((i) => i.id === p.sourceId && i.entityId === p.plantInstanceId)
      )
    )
      return fail(409, 'document_evidence_changed')
  }
  const linked = entries.filter((row) => row.kind === 'photo' && row.linkedId)
  if (linked.length) {
    const records = await photoDetails(db, collectionId)
    for (const row of linked) {
      const event = records.get(row.sourceId!)?.event
      if (
        !event ||
        event.kind !== row.linkedKind ||
        event.id !== row.linkedId ||
        (await eventStatus(db, collectionId, row.plantInstanceId!, event, ctx.user.id)) !==
          'CURRENT'
      )
        return fail(409, 'document_evidence_changed')
    }
  }
}
export async function reportPdf(
  lines: string[],
  photos: Map<string, Buffer>,
  edges = new Map<number, string[]>()
) {
  const doc = new PDFDocument({ margin: 48, size: 'A4' })
  registerBotanicalPdfFont(doc)
  doc.registerFont('AxilDBReport', process.cwd() + '/public/fonts/Inter-400.ttf')
  const chunks: Buffer[] = []
  const ready = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (x) => chunks.push(x))
    doc.on('error', reject)
    doc.on('end', () => resolve(Buffer.concat(chunks)))
  })
  for (const [index, line] of lines.entries()) {
    const edge = edges.get(index)
    if (edge) {
      const [parent, role, method, child] = edge
      if (doc.y > 720) doc.addPage()
      const y = doc.y
      doc.font('AxilDBReport').fontSize(10).fillColor('#234c37')
      for (const [x, label] of [
        [48, parent],
        [374, child],
      ] as const) {
        doc.roundedRect(x, y, 156, 34, 5).stroke('#59876a')
        doc.text(label, x + 6, y + 9, {
          width: 144,
          align: 'center',
          lineBreak: false,
        })
      }
      doc
        .moveTo(204, y + 23)
        .lineTo(374, y + 23)
        .lineTo(368, y + 19)
        .moveTo(374, y + 23)
        .lineTo(368, y + 27)
        .stroke()
      doc.text(role + ' · ' + method, 206, y + 5, {
        width: 165,
        align: 'center',
        lineBreak: false,
      })
      doc.x = 48
      doc.y = y + 47
      continue
    }
    const photo = photos.get(line)
    if (doc.y > (photo ? 605 : 740)) doc.addPage()
    if (photo) {
      doc.image(photo, 48, doc.y, { fit: [260, 145] })
      doc.x = 48
    }
    if (line.startsWith('Botanical name · ')) {
      const y = doc.y
      drawBotanicalLine(doc, line.slice('Botanical name · '.length), 48, y, 490, 15)
      doc.x = 48
      doc.y = y + 23
    } else {
      doc
        .font('AxilDBReport')
        .fontSize(index ? 11 : 21)
        .fillColor(index ? '#233932' : '#1e6346')
        .text(line, 48, doc.y, { width: 490, lineGap: 3 })
        .moveDown(0.45)
    }
  }
  doc.end()
  return ready
}
export async function documentReport(
  db: Prisma.TransactionClient,
  ctx: IntegrationContext,
  collection: { slug: string; name: string },
  op: string,
  input: Record<string, unknown>
) {
  const release = slots.acquire()
  if (!release) return fail(429, 'report_busy')
  try {
    const { previewHash, ...raw } = input
    const q = s.report.parse(raw)
    const { collectionId, plantInstanceIds: ids, kind } = q
    if (
      q.includePhotos &&
      (!['dossier', 'health', 'sitter', 'propagation'].includes(kind) || ids.length > 4)
    )
      return fail(400, 'invalid_photo_selection')
    if (
      kind !== 'sitter' &&
      (q.from || q.through || (q.locationIds && kind !== 'labels') || q.excludeTasks.length)
    )
      return fail(400, 'filters_require_sitter')
    if (
      (q.since || q.until) &&
      !['dossier', 'health', 'care', 'propagation', 'lineage'].includes(kind)
    )
      return fail(400, 'history_range_unsupported')
    const manifest: Source[] = []
    if (exportKinds.includes(kind)) {
      const { lines, columns } = await domainExport(db, ctx.user.id, q, manifest)
      if (kind !== 'treatments')
        for (const sourceId of q.recordIds ?? ids) manifest.push({ kind, sourceId })
      const mimeType = 'text/csv'
      const hash = requestHash([q, lines, columns, manifest])
      if (op === 'documents.report.preview')
        return { lines, columns, manifest, photoIds: [], previewHash: hash, mimeType }
      if (hash !== previewHash) return fail(409, 'preview_changed')
      return binary(Buffer.from(lines.join('\r\n')), mimeType)
    }
    const plants = await db.plantInstance.findMany({
      where: {
        collectionId,
        id: { in: ids },
        plantDefinition: { collectionId },
      },
      include: {
        plantDefinition: { include: { husbandryGuide: true } },
        husbandryOverride: true,
      },
      orderBy:
        kind !== 'labels'
          ? { id: 'asc' }
          : q.sort === 'added-newest'
          ? [{ createdAt: 'desc' }, { plantId: 'asc' }, { id: 'asc' }]
          : q.sort === 'added-oldest'
          ? [{ createdAt: 'asc' }, { plantId: 'asc' }, { id: 'asc' }]
          : [{ plantId: 'asc' }, { id: 'asc' }],
    })
    if (plants.length !== ids.length) return fail(404, 'selection_unavailable')
    const lines = ['AxilDB · ' + kind]
    const edges = new Map<number, string[]>()
    const records = q.includePhotos ? await photoDetails(db, collectionId) : null
    const archived = records ? [...records].filter(([, d]) => d.archived).map(([id]) => id) : []
    const photos = new Map<string, Buffer>()
    const photoIds: string[] = []
    const columns = {
      accession: 'Accession',
      name: 'Botanical name',
      status: 'Status',
      type: 'Instance type',
    }
    const csv = [q.fields.map((f) => columns[f]).join(',')]
    const range = {
      gte: q.since ? new Date(q.since) : undefined,
      lt: q.until ? new Date(q.until) : undefined,
    }
    if (range.gte && range.lt && range.gte >= range.lt) return fail(400, 'invalid_history_range')
    if (kind === 'labels') {
      const orientation = q.orientation ?? defaultLabelOrientation(q.format)
      const locations = await labelLocations(db, ctx, collectionId, q.locationIds ?? [], op)
      const items = [...plants, ...locations]
      lines.push(collection.name, q.format + ' · ' + orientation)
      for (const item of items) {
        const target = 'labelPath' in item ? 'location' : 'plant'
        const url = recordQrUrl(target, collection.slug, item.id)
        manifest.push({
          kind: target,
          sourceId: item.id,
          ...('labelPath' in item
            ? { pathHash: requestHash([item.ancestors, item.labelPath]) }
            : {}),
        })
        lines.push(
          ...('labelPath' in item
            ? [item.code, item.locationType.name, item.name, item.labelPath]
            : [item.plantId, ...plantLabelNameLines(item.plantDefinition)]),
          url
        )
      }
      if (lines.some((l) => l.length > 1000)) return fail(413, 'reduce_selection')
      const hash = requestHash([
        q,
        lines,
        manifest,
        locations.map((l) => l.ancestors),
        plants.map((p) => [p.currentLocationId, p.plantDefinitionId]),
      ])
      const mimeType = 'application/pdf'
      if (op === 'documents.report.preview')
        return { lines, manifest, photoIds: [], previewHash: hash, mimeType }
      if (hash !== previewHash) return fail(409, 'preview_changed')
      return binary(await renderLabels(items, collection, q.format, orientation), mimeType)
    }
    if (kind === 'sitter') {
      const userId = ctx.user.id
      const timezone = timeZoneForPreference(
        await db.emailPreference.findUnique({ where: { userId } })
      )
      const now = new Date()
      if (
        !q.from ||
        !q.through ||
        q.from > q.through ||
        q.from < dateInputValue(now, timezone) ||
        q.through > dateInputValue(addCalendarDays(now, 20, timezone), timezone)
      )
        return fail(400, 'select_dates_within_next_21_days')
      if (
        q.locationIds &&
        plants.some((p) => !p.currentLocationId || !q.locationIds!.includes(p.currentLocationId))
      )
        return fail(400, 'selection_outside_locations')
      const state = await deconflictionState(db, {
        collectionId,
        collectionSlug: collection.slug,
        userId,
        timezone,
        now,
      })
      lines.push(
        q.from + ' – ' + q.through + ' · ' + timezone,
        'Projected tasks only. Check conditions before acting. Contact the owner about conflicts or treatment decisions.'
      )
      if (q.excludeTasks.length) lines.push('Excluded tasks · ' + q.excludeTasks.join(', '))
      for (const item of projectCareOccurrences(state.items, state.config, now, 21)) {
        const day = dateInputValue(item.dueAt, timezone)
        if (
          item.plantInstanceId &&
          ids.includes(item.plantInstanceId) &&
          day >= q.from &&
          day <= q.through &&
          !q.excludeTasks.includes(item.taskType)
        )
          lines.push(
            [day, item.plantId, item.taskType, item.schedulingConflict ? 'Review conflict' : '']
              .filter(Boolean)
              .join(' · ')
          )
      }
    }
    for (const p of plants) {
      const plantInstanceId = p.id
      const name = plantLabelNameLines(p.plantDefinition).join(' ')
      if (kind === 'inventory') {
        const fields = {
          accession: p.plantId,
          name,
          status: p.status,
          type: p.instanceType,
        }
        csv.push(q.fields.map((f) => csvCell(fields[f])).join(','))
        lines.push(csv[csv.length - 1])
        continue
      }
      lines.push(...(kind === 'exhibit' ? [] : [p.plantId]), 'Botanical name · ' + name)
      if (kind === 'care') {
        const sections = sectionValuesForInstance(
          p,
          careSheetSectionOptions.map((section) => section.key)
        )
        if (!sections.length) lines.push('No husbandry guidance recorded.')
        for (const section of sections) {
          lines.push(section.title)
          for (const field of section.fields)
            lines.push(field.label + (field.overridden ? ' (override)' : '') + ' · ' + field.value)
        }
      }
      const show = (id: string) => (q.includeSourceIds ? ' · ID ' + id : '')
      const section = <T>(kind: string, rows: T[], limit = q.historyLimit) => {
        const truncated = rows.length > limit
        manifest.push({ kind, plantInstanceId, truncated })
        if (truncated) lines.push('Partial ' + kind + ' history · showing ' + limit)
        return rows.slice(0, limit)
      }
      const take = q.historyLimit + 1
      const filter = { collectionId, plantInstanceId }
      if (kind === 'dossier')
        lines.push(
          p.instanceType +
            ' · ' +
            p.status +
            ' · acquired ' +
            (p.acquisitionDate?.toISOString().slice(0, 10) ?? 'unknown')
        )
      if (['dossier', 'health', 'care', 'lineage', 'propagation'].includes(kind)) {
        lines.push(
          'History · up to ' +
            q.historyLimit +
            ' per category · UTC · ' +
            (q.since || 'earliest') +
            ' to ' +
            (q.until ? q.until + ' (exclusive)' : 'latest')
        )
      }
      if (kind === 'dossier') {
        for (const a of section(
          'acquisition',
          await db.plantAcquisitionRecord.findMany({
            where: {
              collectionId,
              plantDefinition: { collectionId },
              acquiredAt: range,
              plantInstances: { some: { plantInstanceId } },
            },
            select: { id: true, acquiredAt: true },
            orderBy: [{ acquiredAt: 'desc' }, { id: 'asc' }],
            take,
          })
        )) {
          manifest.push({
            kind: 'acquisition',
            sourceId: a.id,
            plantInstanceId,
            at: a.acquiredAt.toISOString(),
          })
          lines.push('Acquisition · ' + a.acquiredAt.toISOString() + show(a.id))
        }
      }
      if (['dossier', 'health', 'care'].includes(kind)) {
        for (const e of section(
          'care',
          await db.plantCareEvent.findMany({
            where: { ...filter, performedAt: range },
            orderBy: [{ performedAt: 'desc' }, { id: 'desc' }],
            take,
          })
        )) {
          manifest.push({
            kind: 'care',
            plantInstanceId,
            sourceId: e.id,
            at: e.performedAt.toISOString(),
          })
          lines.push(e.performedAt.toISOString() + ' · ' + e.eventType + show(e.id))
        }
        for (const e of section(
          'issue',
          await db.plantIssue.findMany({
            where: { plantInstanceId, createdAt: range },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take,
          })
        )) {
          manifest.push({
            kind: 'issue',
            plantInstanceId,
            sourceId: e.id,
            at: e.createdAt.toISOString(),
          })
          lines.push(
            e.createdAt.toISOString() + ' · issue · ' + e.category + ' · ' + e.status + show(e.id)
          )
        }
        for (const e of section(
          'treatment',
          await db.treatmentApplication.findMany({
            where: {
              ...filter,
              voidedAt: null,
              ...visibleApplications(ctx.user.id),
              appliedAt: range,
            },
            orderBy: [{ appliedAt: 'desc' }, { id: 'desc' }],
            take,
          })
        )) {
          manifest.push({
            kind: 'treatment',
            plantInstanceId,
            sourceId: e.id,
            at: e.appliedAt.toISOString(),
            correctedAt: e.correctedAt?.toISOString() ?? null,
          })
          lines.push(
            e.appliedAt.toISOString() +
              ' · ' +
              e.treatmentNameSnapshot +
              (e.correctedAt ? ' · corrected ' + e.correctedAt.toISOString() : '') +
              show(e.id)
          )
        }
        if (kind === 'dossier')
          for (const e of section(
            'bloom',
            await db.bloomEvent.findMany({
              where: { ...filter, bloomStartDate: range },
              orderBy: [{ bloomStartDate: 'desc' }, { id: 'asc' }],
              take,
            })
          )) {
            manifest.push({
              kind: 'bloom',
              plantInstanceId,
              sourceId: e.id,
              at: e.bloomStartDate.toISOString(),
            })
            lines.push('Bloom · ' + e.bloomStartDate.toISOString() + show(e.id))
          }
      }
      if (['lineage', 'propagation', 'dossier'].includes(kind)) {
        const g = lineage.parse(
          await graph(db, {
            collectionId,
            plantInstanceId,
            direction: 'both',
            depth: kind === 'lineage' ? q.depth : 1,
          })
        )
        const label = (id: string) => g.nodes.find((n) => n.id === id)?.plantId
        const edgesInRange = g.edges.filter(
          (e) =>
            (!range.gte || new Date(e.date) >= range.gte) &&
            (!range.lt || new Date(e.date) < range.lt)
        )
        const truncated = g.truncated || edgesInRange.length > q.historyLimit
        lines.push('Recorded relationships' + (truncated ? ' · partial graph' : ''))
        manifest.push({ kind: 'lineage', plantInstanceId, truncated })
        if (!edgesInRange.length) lines.push('No recorded relationships found in this window.')
        for (const e of edgesInRange.slice(0, q.historyLimit)) {
          manifest.push({
            kind: 'lineage',
            plantInstanceId,
            sourceId: e.eventId,
            fromId: e.parentId,
            toId: e.childId,
            at: e.date,
          })
          const link = [label(e.parentId)!, e.role, e.method, label(e.childId)!]
          if (!q.includeSourceIds && link.every((v) => v && v.length <= 16) && kind === 'lineage')
            edges.set(lines.length, link)
          lines.push([link[0], e.role, e.method, '→', link[3]].join('  ') + show(e.eventId))
        }
        if (kind !== 'lineage')
          for (const e of section(
            'propagation',
            await db.propagationEvent.findMany({
              where: {
                collectionId,
                date: range,
                parents: { every: { parentPlantInstance: { collectionId } } },
                children: { every: { childPlantInstance: { collectionId } } },
                OR: [
                  {
                    parents: { some: { parentPlantInstanceId: plantInstanceId } },
                  },
                  {
                    children: { some: { childPlantInstanceId: plantInstanceId } },
                  },
                ],
              },
              orderBy: [{ date: 'desc' }, { id: 'desc' }],
              take,
            })
          )) {
            manifest.push({
              kind: 'propagation',
              plantInstanceId,
              sourceId: e.id,
              at: e.date.toISOString(),
            })
            lines.push(
              e.date.toISOString() + ' · ' + e.method + ' · ' + e.successStatus + show(e.id)
            )
          }
      }
      if (q.includePhotos) {
        const images = await db.photo.findMany({
          where: {
            collectionId,
            ...safePhoto,
            createdAt: range,
            id: { notIn: archived },
            entityType: 'PLANT_INSTANCE',
            entityId: p.id,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: kind === 'sitter' ? 2 : 4,
        })
        for (const photo of section('photo', images, kind === 'sitter' ? 1 : 3).reverse()) {
          const event = q.includeSourceIds ? records?.get(photo.id)?.event : null
          const link =
            event &&
            (await eventStatus(db, collectionId, plantInstanceId, event, ctx.user.id)) === 'CURRENT'
              ? event
              : null
          manifest.push({
            kind: 'photo',
            plantInstanceId,
            sourceId: photo.id,
            at: photo.createdAt.toISOString(),
            ...(link ? { linkedKind: link.kind, linkedId: link.id } : {}),
          })
          const caption =
            (link
              ? 'Documented link · ' + link.kind + ' ' + link.id + ' · '
              : 'Specimen image · ') +
            'Uploaded ' +
            photo.createdAt.toISOString() +
            ' · image ' +
            (photos.size + 1) +
            show(photo.id)
          photos.set(caption, await jpeg(photo, 480))
          lines.push(caption)
          photoIds.push(photo.id)
        }
      }
    }
    if (lines.length > 500 || lines.some((l) => l.length > 500))
      return fail(413, 'reduce_selection')
    const mimeType = kind === 'inventory' ? 'text/csv' : 'application/pdf'
    const hash = requestHash([
      q,
      lines,
      photoIds,
      Array.from(photos.values(), (b) => binary(b, 'image/jpeg').sha256),
      manifest,
    ])
    if (op === 'documents.report.preview')
      return {
        lines,
        photoIds,
        manifest,
        ...(kind === 'inventory' ? { columns: q.fields.map((f) => columns[f]) } : {}),
        previewHash: hash,
        mimeType,
      }
    if (hash !== previewHash) return fail(409, 'preview_changed')
    return binary(
      kind === 'inventory' ? Buffer.from(csv.join('\r\n')) : await reportPdf(lines, photos, edges),
      mimeType
    )
  } finally {
    release()
  }
}
