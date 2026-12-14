import { prisma } from '@/lib/prisma'
import { privateHeaders } from '@/lib/integrations/security'
import { checkExhibit } from '@/lib/integrations/exhibit'
import { reportPdf } from '@/lib/integrations/reports'
import { createHash } from 'node:crypto'
export async function POST(req: Request) {
  const unavailable = () =>
    new Response(null, { status: 404, headers: privateHeaders })
  const match = /^Bearer ([a-z0-9]{10,50})\.([a-f0-9]{64})$/.exec(
    req.headers.get('authorization') || ''
  )
  if (!match) return unavailable()
  try {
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
      const { lines } = await checkExhibit(db, record.id)
      return lines
    })
    if (!lines) return unavailable()
    return new Response(new Uint8Array(await reportPdf(lines, new Map())), {
      headers: {
        ...privateHeaders,
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="exhibit.pdf"',
      },
    })
  } catch {
    return unavailable()
  }
}
