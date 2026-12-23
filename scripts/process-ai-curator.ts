import { sendCreditAlerts } from '../lib/ai-credit-alerts'
import { processBriefings } from '../lib/briefing/generate'
import { runWatch } from '../lib/wishlist-watch/worker'
import { processWatches } from '../lib/collection-watch'
import { migrationOutboundHeld } from '../lib/migration-hold'
import { prisma } from '../lib/prisma'
import { processAiCuratorWake } from '../lib/ai-curator'
import { recordServerWorkerRun } from '../lib/server-incidents'

const startedAt = new Date()

async function pollWatch() {
  // Drain the bounded outstanding set on each wake. A newly polled response
  // cannot be reclaimed in this pass because the poll clock is fixed.
  const now = new Date()
  const results: string[] = []
  for (let i = 0; i < 5; i++) {
    const state = await runWatch(prisma, undefined, () => now, 'poll')
    if (state === 'IDLE' || state === 'HOLD') break
    results.push(state)
  }
  return results.join(',') || 'IDLE'
}

async function main() {
  if (await migrationOutboundHeld()) {
    console.info('Migration hold: worker paused.')
    return
  }
  await processWatches(prisma).catch(() =>
    console.error('Collection watch cycle failed. Retry on next wake.')
  )
  // One bounded Watch step per wake. Never hold the Curator session lock over a deferred job.
  const [curator, watchResult, briefings] = await Promise.allSettled([
    processAiCuratorWake(prisma),
    Promise.allSettled([pollWatch(), runWatch(prisma, undefined, undefined, 'submit')]),
    processBriefings(prisma),
  ])
  await sendCreditAlerts(prisma).catch(() => console.error('Check AI credit alert delivery.'))
  if (briefings.status === 'rejected') console.error('Daily briefing cycle failed. Check worker diagnostics.')
  if (curator.status === 'rejected') throw curator.reason
  const result = curator.value
  const watch =
    watchResult.status === 'fulfilled'
      ? watchResult.value.map((item) => (item.status === 'fulfilled' ? item.value : 'ERROR'))
      : ['ERROR']
  if (watch.includes('ERROR')) console.error('Wishlist Watch cycle failed. Check service diagnostics.')
  await recordServerWorkerRun(prisma, {
    workerName: 'ai-curator',
    status:
      result.status === 'SUCCEEDED' || result.status === 'WAITING' || result.status === 'STOPPED'
        ? 'SUCCEEDED'
        : 'FAILED',
    startedAt,
    summary: result.summary,
    metadata: { ...result, wishlistWatch: watch },
  })
  console.info(`AI Curator wake: ${result.summary}`)
}

main()
  .catch(async (error) => {
    console.error(error)
    await recordServerWorkerRun(prisma, {
      workerName: 'ai-curator',
      status: 'FAILED',
      startedAt,
      error: error instanceof Error ? error.message : String(error),
    }).catch((recordError) => {
      console.error('Failed to record AI Curator worker failure', recordError)
    })
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
