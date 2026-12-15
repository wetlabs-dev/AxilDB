import { reportPdf } from '@/lib/integrations/reports'
import { prisma } from '@/lib/prisma'
import { enforceRate, privateHeaders } from '@/lib/integrations/security'
import { checkExhibit } from '@/lib/integrations/exhibit'
import { createHash } from 'node:crypto'
import { ResourceSlots } from '@/lib/image-processing'
const downloads = new ResourceSlots(2)
export async function POST(req: Request) {
  const unavailable = () =>
    new Response(null, { status: 404, headers: privateHeaders })
  const match = /^Bearer ([a-z0-9]{10,50})\.([a-f0-9]{64})$/.exec(
    req.headers.get('authorization') || ''
  )
  if (!match) return unavailable()
  const release = downloads.acquire()
  if (!release)
    return new Response(null, { status: 429, headers: privateHeaders })
  try {
    await enforceRate('recipient-exhibit', 90)
    const hash = createHash('sha256').update(match[2]).digest('hex')
    const lines = await prisma.$transaction(async (db) => {
      const record = await db.integrationMutationPreview.findFirst({
        where: {
          id: match[1],
          operation: 'documents.share.commit',
          deniedAt: null,
          approvedAt: { not: null },
          consumedAt: { not: null },
          expiresAt: { gt: new Date() },
          parameters: { path: ['tokenHash'], equals: hash },
        },
      })
      if (!record) return null
      const { q, lines: approvedLines } = await checkExhibit(db, record.id)
      await db.auditLog.create({
        data: {
          userId: record.userId,
          collectionId: record.collectionId,
          entityId: record.id,
          entityType: 'EXHIBIT_SHARE',
          action: 'DOWNLOAD',
          summary: 'Temporary exhibit requested by a link holder',
        },
      })
      return q.file ? Buffer.from(q.file, 'base64') : reportPdf(approvedLines, new Map())
    })
    if (!lines) return unavailable()
    return new Response(new Uint8Array(lines), {
      headers: {
        ...privateHeaders,
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="exhibit.pdf"',
      },
    })
  } catch {
    return unavailable()
  } finally {
    release()
  }
}
