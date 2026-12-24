import { scheduleEdition } from '@/lib/admin/edition-startup'
import { scheduleDocuments } from '@/lib/integrations/document-scheduler'
import { seedExhibitRevocations } from '@/lib/exhibit-revocations'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { checkOAuthReadiness } from '@/lib/oauth/health'
import { applicationRevision } from '@/lib/application-revision'
export const dynamic = 'force-dynamic'
export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`
    await seedExhibitRevocations(prisma)
    if (process.env.AXILDB_EXTERNAL_API_ENABLED !== 'false') {
      const policy = await prisma.integrationPolicy.findUnique({ where: { id: 'default' } })
      if (policy?.enabled) {
        await checkOAuthReadiness()
        scheduleDocuments()
      }
    }
    if (
      process.env.NODE_ENV === 'production' &&
      process.env.AXILDB_DEPLOY_AGENT_SOCKET &&
      process.env.AXILDB_DEPLOY_AGENT_KEY_FILE
    )
      scheduleEdition()
    return NextResponse.json(
      { status: 'ready', revision: await applicationRevision() },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch {
    return NextResponse.json(
      { status: 'unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    )
  }
}
