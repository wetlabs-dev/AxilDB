import {
  careSheetSectionOptions,
  sectionValuesForInstance,
} from '../care-sheets'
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
function csvCell(raw: string) {
  const value = raw.replace(/[\u0000-\u001f]/g, ' ')
  return (
    '"' +
    (/^\s*[=+@\-]/.test(value) ? "'" : '') +
    value.replaceAll('"', '""') +
    '"'
  )
}
export async function reportPdf(
  lines: string[],
  photos: Map<string, Buffer>,
  edges = new Map<number, string[]>()
) {
  const doc = new PDFDocument({ margin: 48, size: 'A4' })
  registerBotanicalPdfFont(doc)
  doc.registerFont(
    'AxilDBReport',
    process.cwd() + '/public/fonts/Inter-400.ttf'
  )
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
      drawBotanicalLine(
        doc,
        line.slice('Botanical name · '.length),
        48,
        y,
        490,
        15
      )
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
      (!['dossier', 'health', 'sitter', 'propagation'].includes(kind) ||
        ids.length > 4)
    )
      return fail(400, 'invalid_photo_selection')
    if (
      kind !== 'sitter' &&
      (q.from || q.through || q.locationIds || q.excludeTasks.length)
    )
      return fail(400, 'filters_require_sitter')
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
      orderBy: { id: 'asc' },
    })
    if (plants.length !== ids.length) return fail(404, 'selection_unavailable')
    const lines = ['AxilDB · ' + kind]
    const edges = new Map<number, string[]>()
    const photos = new Map<string, Buffer>()
    const photoIds: string[] = []
    const csv = ['Accession,Botanical name,Status']
    if (kind === 'labels')
      lines.push(collection.name, q.format + ' · ' + q.orientation)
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
        q.through > dateInputValue(addCalendarDays(now, 6, timezone), timezone)
      )
        return fail(400, 'select_dates_within_next_seven_days')
      if (
        q.locationIds &&
        plants.some(
          (p) =>
            !p.currentLocationId ||
            !q.locationIds!.includes(p.currentLocationId)
        )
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
      if (q.excludeTasks.length)
        lines.push('Excluded tasks · ' + q.excludeTasks.join(', '))
      for (const item of state.occurrences) {
        const day = dateInputValue(item.dueAt, timezone)
        if (
          item.plantInstanceId &&
          ids.includes(item.plantInstanceId) &&
          day >= q.from &&
          day <= q.through &&
          !q.excludeTasks.includes(item.taskType)
        )
          lines.push(
            [
              day,
              item.plantId,
              item.taskType,
              item.schedulingConflict ? 'Review conflict' : '',
            ]
              .filter(Boolean)
              .join(' · ')
          )
      }
    }
    for (const p of plants) {
      const plantInstanceId = p.id
      const name = plantLabelNameLines(p.plantDefinition).join(' ')
      csv.push([p.plantId, name, p.status].map(csvCell).join(','))
      lines.push(
        ...(kind === 'exhibit'
          ? []
          : [kind === 'inventory' ? p.plantId + ' · ' + p.status : p.plantId]),
        'Botanical name · ' + name
      )
      if (kind === 'care') {
        const sections = sectionValuesForInstance(
          p,
          careSheetSectionOptions.map((section) => section.key)
        )
        if (!sections.length) lines.push('No husbandry guidance recorded.')
        for (const section of sections) {
          lines.push(section.title)
          for (const field of section.fields)
            lines.push(
              field.label +
                (field.overridden ? ' (override)' : '') +
                ' · ' +
                field.value
            )
        }
      }
      if (kind === 'dossier')
        lines.push(
          p.instanceType +
            ' · ' +
            p.status +
            ' · acquired ' +
            (p.acquisitionDate?.toISOString().slice(0, 10) ?? 'unknown')
        )
      if (['dossier', 'health', 'care'].includes(kind)) {
        const filter = { collectionId, plantInstanceId }
        lines.push('Recent history · up to 20 entries per category · UTC')
        for (const e of await db.plantCareEvent.findMany({
          where: filter,
          orderBy: [{ performedAt: 'desc' }, { id: 'desc' }],
          take: 20,
        }))
          lines.push(e.performedAt.toISOString() + ' · ' + e.eventType)
        for (const e of await db.plantIssue.findMany({
          where: { plantInstanceId },
          orderBy: { id: 'desc' },
          take: 20,
        }))
          lines.push('Issue · ' + e.category + ' · ' + e.status)
        for (const e of await db.treatmentApplication.findMany({
          where: filter,
          orderBy: [{ appliedAt: 'desc' }, { id: 'desc' }],
          take: 20,
        }))
          lines.push(
            e.appliedAt.toISOString() + ' · ' + e.treatmentNameSnapshot
          )
        if (kind === 'dossier')
          for (const e of await db.bloomEvent.findMany({
            where: filter,
            orderBy: { bloomStartDate: 'desc' },
            take: 20,
          }))
            lines.push('Bloom · ' + e.bloomStartDate.toISOString())
      }
      if (['lineage', 'propagation', 'dossier'].includes(kind)) {
        const g = lineage.parse(
          await graph(db, {
            collectionId,
            plantInstanceId,
            direction: 'both',
            depth: kind === 'lineage' ? 3 : 1,
          })
        )
        const label = (id: string) => g.nodes.find((n) => n.id === id)?.plantId
        lines.push(
          'Recorded relationships' + (g.truncated ? ' · partial graph' : '')
        )
        for (const e of g.edges) {
          const link = [label(e.parentId)!, e.role, e.method, label(e.childId)!]
          if (link.every((v) => v && v.length <= 16) && kind === 'lineage')
            edges.set(lines.length, link)
          lines.push([link[0], e.role, e.method, '→', link[3]].join('  '))
        }
        if (kind !== 'lineage')
          for (const e of await db.propagationEvent.findMany({
            where: {
              collectionId,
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
            take: 20,
          }))
            lines.push(
              e.date.toISOString() + ' · ' + e.method + ' · ' + e.successStatus
            )
      }
      if (q.includePhotos) {
        const images = await db.photo.findMany({
          where: {
            collectionId,
            ...safePhoto,
            entityType: 'PLANT_INSTANCE',
            entityId: p.id,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: kind === 'sitter' ? 1 : 3,
        })
        for (const photo of images.reverse()) {
          const caption =
            'Uploaded ' +
            photo.createdAt.toISOString() +
            ' · image ' +
            (photos.size + 1)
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
      kind === 'labels' ? collection.slug : null,
    ])
    if (op === 'documents.report.preview')
      return { lines, photoIds, previewHash: hash, mimeType }
    if (hash !== previewHash) return fail(409, 'preview_changed')
    return binary(
      kind === 'inventory'
        ? Buffer.from(csv.join('\r\n'))
        : kind === 'labels'
        ? await renderLabels(plants, collection, q.format, q.orientation)
        : await reportPdf(lines, photos, edges),
      mimeType
    )
  } finally {
    release()
  }
}
