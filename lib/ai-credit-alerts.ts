import { catalogIncident } from './ai-curator-job-recovery'
import type { PrismaClient } from '@prisma/client'
import { creditMessage } from './ai-credits'
import { appUrl, sendEmail } from './email'
import { renderBrandedEmail } from './email-templates'
import { isInQuietHours, sendPushNotification } from './push'
import { assertMigrationOutboundReleased } from './migration-hold'

export async function sendCreditAlerts(db: PrismaClient,
  providers: { email?: typeof sendEmail; push?: typeof sendPushNotification } = {}) {
  for (const type of ['OPENAI_CREDIT_EXHAUSTED',catalogIncident]) await sendAlert(db,providers,type)
}

async function sendAlert(db: PrismaClient,providers: { email?: typeof sendEmail; push?: typeof sendPushNotification },type:string) {
  const catalog = type === catalogIncident
  const incident = await db.serverIncident.findFirst({where:{type,status:'OPEN'}})
  if (!incident) return
  const admins = await db.user.findMany({
    where: { role: 'SERVER_ADMIN', disabledAt: null, emailVerifiedAt: { not: null } },
    select: { id: true },
  })
  const title = catalog ? "AxilDB Curator database access blocked" : 'AxilDB AI work paused'
  const body = catalog ? "Install the reviewed database repair and use Retry database-blocked jobs in AI Curator." : creditMessage + ' Verify credit availability, then select “Resume AI work” in AI Curator.'
  const url = '/server/ai-curator'
  for (const { id: userId } of admins) for (const channel of ['EMAIL', 'PUSH']) {
    // Claim before sending. Never repeat an uncertain delivery after a crash.
    const claim = await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(186104, 91)`
      if ((await tx.serverIncident.findFirst({where:{type,status:"OPEN"}}))?.id !== incident.id) return
      const where = { incidentId: incident.id, userId, channel }
      if (await tx.serverIncidentNotification.findFirst({ where })) return
      const admin = await tx.user.findUnique({ where: { id: userId },
        select: { email: true, disabledAt: true, role: true, emailVerifiedAt: true, emailPreference: true } })
      if (admin?.role !== 'SERVER_ADMIN' || admin.disabledAt || !admin.emailVerifiedAt || isInQuietHours(admin.emailPreference)) return
      const prefs = admin.emailPreference
      if (!(channel === 'EMAIL' ? prefs?.serverHealthEmailEnabled ?? true : prefs?.serverHealthPushEnabled)) return
      const receipt = await tx.serverIncidentNotification.create({ data: { ...where, status: 'SENDING' } })
      return { id: receipt.id, email: admin.email }
    })
    if (!claim) continue
    let status = 'FAILED'
    try {
      await assertMigrationOutboundReleased()
      if (channel === 'EMAIL') {
        const template = renderBrandedEmail({ title, preview: body, body: [body],
          actionLabel: 'Open AI Curator', actionUrl: appUrl(url) })
        await (providers.email ?? sendEmail)({ to: claim.email, subject: title, html: template.html, text: template.text })
        status = 'SENT'
      } else {
        const result = await (providers.push ?? sendPushNotification)(userId,
          { title, body, url, tag: 'credit-' + incident.id, preferenceKey: 'serverHealthPushEnabled' }, db)
        status = result.sent ? 'SENT' : result.skipped ? 'SKIPPED' : 'FAILED'
      }
    } catch { console.warn('AI credit alert delivery failed. Check the incident history.') }
    await db.serverIncidentNotification.update({ where: { id: claim.id }, data: { status } })
  }
}
