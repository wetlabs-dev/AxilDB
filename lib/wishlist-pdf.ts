import path from 'node:path'
import PDFDocument from 'pdfkit'
import { botanicalTextSegments } from './botanical-typography'
import { formatTypography } from './typography'
import { formatDate } from './time'
import { wishlistStatusLabels } from './wishlist'
import { jpeg } from './photo-jpeg'

type Photo = { filename: string; path: string; moderationStatus: string; source: string | null }
export type ShoppingItem = {
  name: string
  alias?: string
  status: string
  priority?: number | null
  desiredSize?: string
  publicSummary?: string
  catSafety?: string
  difficulty?: string
  environment?: string
  preferredSellers?: string
  preferredStorefronts?: string
  tags?: string
  observedRange?: string
  maximumPrice?: string
  idealPrice?: string
  photo?: Photo | null
}

export const wishlistPdfLimit = 200
const ink = '#1c3329',
  green = '#23553f',
  muted = '#53625b',
  rule = '#cdd9ce'
const clean = (v: string) => v.replace(/\s+/gu, ' ').trim()
function dollars(v?: string) {
  return v == null || v === ''
    ? '—'
    : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(v))
}

// Wrap complete botanical runs before painting so long names never overlap a price column.
// A cultivar, rank or hybrid sign keeps its upright style even across a line break.
function nameLines(doc: PDFKit.PDFDocument, name: string, size: number, width: number) {
  const lines: Array<Array<{ text: string; italic: boolean; advance: number }>> = [[]]
  let x = 0
  doc.font('serif').fontSize(size)
  for (const segment of botanicalTextSegments(clean(name))) {
    const measure = (s: string) => doc.widthOfString(s, { oblique: segment.italic })
    const add = (text: string) => {
      const advance = measure(text)
      if (x + advance > width) {
        lines.push([])
        x = 0
      }
      if (!x && !text.trim()) return
      lines[lines.length - 1].push({ text, italic: segment.italic, advance })
      x += advance
    }
    for (const token of segment.text.split(/(\s+)/).filter(Boolean)) {
      if (measure(token) > width) Array.from(token).forEach(add)
      else add(token)
    }
  }
  return lines
}

export async function wishlistPdf(
  collection: string,
  scope: string,
  rows: ShoppingItem[],
  checklist = false
) {
  if (rows.length > wishlistPdfLimit) throw new RangeError('Reduce wishlist selection.')
  const doc = new PDFDocument({
    size: 'LETTER',
    margin: 0,
    bufferPages: true,
    info: { Title: 'Plant Wishlist', Author: 'AxilDB' },
  })
  const output: Buffer[] = []
  doc.on('data', (chunk) => output.push(chunk))
  const fonts = path.join(process.cwd(), 'public', 'fonts')
  doc.registerFont('regular', path.join(fonts, 'Inter-400.ttf'))
  doc.registerFont('bold', path.join(fonts, 'Inter-700.ttf'))
  doc.registerFont('serif', path.join(fonts, 'Fraunces-600.ttf'))
  function label(
    s: string,
    x: number,
    y: number,
    width: number,
    font = 'regular',
    size = 10,
    color = ink,
    right = false
  ) {
    doc.font(font).fontSize(size).fillColor(color)
    const clipped = clean(s)
    let n = Math.min(clipped.length, 700)
    const get = () => (n === clipped.length ? clipped : clipped.slice(0, n).trimEnd() + '…')
    if (doc.widthOfString(get()) > width) {
      let min = 0,
        max = n
      while (min < max) {
        n = Math.ceil((min + max) / 2)
        if (doc.widthOfString(get()) > width) max = n - 1
        else min = n
      }
      n = min
    }
    const text = get()
    doc.text(text, right ? x + width - doc.widthOfString(text) : x, y, { lineBreak: false })
  }
  function line(y: number, x = 36, to = 576) {
    doc.moveTo(x, y).lineTo(to, y).lineWidth(0.7).strokeColor(rule).stroke()
  }
  const date = formatDate(new Date())
  function header() {
    doc.rect(0, 0, 612, 7).fill(green)
    label('AxilDB', 36, 26, 94, 'serif', 16, green)
    label(collection, 128, 31, 310, 'bold', 10, green)
    label(date, 433, 31, 143, 'regular', 10, muted, true)
    label('Plant Wishlist', 36, 51, 330, 'serif', 27)
    label(checklist ? 'SHOPPING CHECKLIST' : 'BOTANICAL CATALOG', 360, 65, 216, 'bold', 10, green, true)
    label(
      scope + '   ·   ' + rows.length + (rows.length === 1 ? ' entry' : ' entries'),
      36,
      92,
      536,
      'regular',
      10,
      muted
    )
    line(118)
  }
  let y = 119
  header()
  if (!rows.length) label('No entries match this selection.', 36, 149, 500)
  for (const [index, row] of rows.entries()) {
    // Omit the image when its full credit would not fit on the sheet.
    const credit = row.photo?.source ? 'Image · ' + row.photo.source : ''
    const image =
      row.photo?.moderationStatus === 'APPROVED' &&
      doc.font('regular').fontSize(9).widthOfString(clean(credit)) <= 280
        ? await jpeg(row.photo, checklist ? 192 : 420).catch(() => null)
        : null
    const side = checklist ? 60 : 108
    const left = image ? 36 + side + 15 : 36
    const width = 576 - left
    const budget = row.maximumPrice !== undefined
    const col = width - (budget ? 130 : 0)
    const size = checklist ? 13 : 16
    const lines = nameLines(doc, row.name, size, col)
    const seller = [row.preferredSellers, row.preferredStorefronts].filter(Boolean).join(' · ')
    const facts = [
      !checklist && row.alias,
      row.desiredSize && 'Size · ' + formatTypography(row.desiredSize, { mode: 'measurement' }),
      seller && 'Preferred · ' + seller,
      !checklist && row.environment && formatTypography(row.environment),
      !checklist && row.difficulty && 'Difficulty · ' + formatTypography(row.difficulty),
      !checklist && row.tags,
      !checklist && row.publicSummary && formatTypography(row.publicSummary),
      !checklist && row.observedRange && 'Observed · ' + row.observedRange,
    ].filter((s): s is string => !!s)
    const safety = !checklist && row.catSafety ? 'Pet guidance · ' + formatTypography(row.catSafety) : ''
    // Never shorten a caution into a potentially misleading safety claim.
    if (safety)
      facts.push(
        doc.font('regular').fontSize(10).widthOfString(clean(safety)) <= col
          ? safety
          : 'Pet guidance · Review the full plant record'
      )
    const nameHeight = lines.length * (size + 4)
    const body = Math.max(
      budget ? (checklist ? 60 : 90) : 0,
      18 + nameHeight + facts.length * 14,
      image ? side : 0
    )
    const height = body + (checklist ? 42 : 30) + (image && credit ? 14 : 0)
    if (height > 626) throw new RangeError('A plant name is too long for this layout. Use CSV.')
    if (y + height > 745) {
      doc.addPage()
      header()
      y = 119
    }
    const top = y + 13
    if (image) {
      doc.roundedRect(36, top, side, side, 5).fill('#f0f4ee')
      doc.image(image, 36, top, { fit: [side, side], align: 'center', valign: 'center' })
      if (credit) label(credit, left, top + body, col, 'regular', 9, muted)
    }
    const priority = row.priority ? '   /   Priority ' + row.priority + ' of 5' : ''
    label(
      String(index + 1).padStart(2, '0') +
        '   /   ' +
        (wishlistStatusLabels[row.status] || 'Wishlist') +
        priority,
      left,
      top,
      col,
      'bold',
      9,
      green
    )
    lines.forEach((parts, i) => {
      let x = left
      for (const part of parts) {
        doc
          .fillColor(ink)
          .font('serif')
          .fontSize(size)
          .text(part.text, x, top + 14 + i * (size + 4), { oblique: part.italic, lineBreak: false })
        x += part.advance
      }
    })
    facts.forEach((fact, i) => label(fact, left, top + 18 + nameHeight + i * 14, col, 'regular', 10, muted))
    if (budget) {
      doc.roundedRect(456, top, 120, checklist ? 58 : 83, 6).fill('#edf3e9')
      label('MAXIMUM · USD', 463, top + 7, 106, 'bold', 9, green, true)
      const max = dollars(row.maximumPrice)
      label(max, 463, top + 19, 106, 'bold', max.length > 11 ? 11 : 15, green, true)
      if (checklist) label('Target ' + dollars(row.idealPrice), 459, top + 40, 114, 'regular', 9, ink, true)
      else {
        label('TARGET · USD', 463, top + 46, 106, 'bold', 9, muted, true)
        label(dollars(row.idealPrice), 463, top + 58, 106, 'regular', 12, ink, true)
      }
    }
    if (checklist) {
      doc
        .roundedRect(left, y + height - 26, 11, 11, 2)
        .strokeColor(green)
        .stroke()
      label('Notes', left + 20, y + height - 27, 42, 'regular', 9, muted)
      line(y + height - 15, left + 56, 576)
    }
    y += height
    line(y)
  }
  const { count } = doc.bufferedPageRange()
  for (let i = 0; i < count; i++) {
    doc.switchToPage(i)
    label('AxilDB   /   Plant Wishlist', 36, 757, 300, 'bold', 9, green)
    label('Page ' + (i + 1) + ' of ' + count, 383, 757, 193, 'regular', 9, muted, true)
  }
  await new Promise<void>((resolve, reject) => {
    doc.on('end', resolve)
    doc.on('error', reject)
    doc.end()
  })
  return Buffer.concat(output)
}
