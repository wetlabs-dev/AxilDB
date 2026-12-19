import { reconcileApprovedPhotos } from '../lib/protocols/events'
import { holdRevokedEnrollments, tickProtocols } from '../lib/protocols/worker'
import { syncUpgradeNotifications } from '../lib/server-upgrade-notifications'
import { migrationOutboundHeld } from '../lib/migration-hold'
import { prisma } from '../lib/prisma'
import { eventEngineEnabled } from '../lib/events/emit'
import { processDomainEventBatch } from '../lib/events/process'
import { recordServerWorkerRun } from '../lib/server-incidents'

const startedAt = new Date()

async function main() {
  if (await migrationOutboundHeld()) { console.info('Migration hold: worker paused.'); return }
  const authority = await holdRevokedEnrollments(prisma).catch(() => ({ blocked: 0, failed: 1 }))
  if (authority.failed) console.warn('Workflow authority checks require review', authority.failed)
  const clock = await tickProtocols(prisma).catch(() => ({ advanced: 0, failed: 1 }))
  if (clock.failed) console.warn('Workflow transitions require review', clock.failed)
  if (!eventEngineEnabled()) {
    if (authority.failed || clock.failed) throw Error('Workflow background checks failed.')
    return
  }
  try {
    // Agent absence must not block unrelated events or already ingested alerts.
    try { await syncUpgradeNotifications(prisma) } catch { console.warn('Deployment notification handoff unavailable; retrying on the next worker run.') }
    const result = await processDomainEventBatch(prisma)
    const photos=await reconcileApprovedPhotos(prisma)
    if(photos.failed) console.warn('Workflow photo matches require review',photos.failed)
    const failed=authority.failed+clock.failed+photos.failed
    await recordServerWorkerRun(prisma, {
      workerName: 'domain-events', status: failed?'FAILED':'SUCCEEDED', startedAt,
      ...(failed?{error:'Workflow background checks failed · '+failed}:{}),
      summary: `Processed ${result.processed} of ${result.claimed} claimed events.`, metadata: { ...result, authority, clock, photos },
    })
    console.log(JSON.stringify(result))
  } catch (error) {
    await recordServerWorkerRun(prisma, {
      workerName: 'domain-events', status: 'FAILED', startedAt,
      summary: 'Domain event processing failed.', error: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
}

main().finally(() => prisma.$disconnect())
