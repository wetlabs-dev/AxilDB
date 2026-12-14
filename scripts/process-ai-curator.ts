import {processWatches} from '../lib/collection-watch'
import { migrationOutboundHeld } from '../lib/migration-hold'
import { prisma } from '../lib/prisma'
import { processAiCuratorWake } from '../lib/ai-curator'
import { recordServerWorkerRun } from '../lib/server-incidents'

const startedAt = new Date()

async function main() {
  if (await migrationOutboundHeld()) { console.info('Migration hold: worker paused.'); return }
  await processWatches(prisma).catch(()=>console.error('Collection watch cycle failed. Retry on next wake.'))
  const result = await processAiCuratorWake(prisma)
  await recordServerWorkerRun(prisma, {
    workerName: 'ai-curator',
    status: result.status === 'SUCCEEDED' || result.status === 'WAITING' || result.status === 'STOPPED' ? 'SUCCEEDED' : 'FAILED',
    startedAt,
    summary: result.summary,
    metadata: result,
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
