import {
  callDeploymentAgent,
  deploymentAgentConfigured,
  type DeploymentStatus,
} from '../deployment-agent-transport'
import { migrationOutboundHeld } from '../migration-hold'
import { captureLocal, claimEdition, readManualState, revision } from './manual-screenshots'

const actor = 'documentation-release'
export async function prepareEdition() {
  const rev = revision()
  if (!deploymentAgentConfigured() || !/^[a-f0-9]{40}$/.test(rev)) return true
  const state = await readManualState()
  if (state.processed === rev || state.published?.revision === rev) return true
  if (state.job || (await migrationOutboundHeld())) return false
  const status = await callDeploymentAgent<DeploymentStatus>('STATUS', actor)
  const release = status.history.find((j) => j.data.kind === 'PHASE_TWO')
  if (
    status.activeJob ||
    status.revision !== rev ||
    status.health.status !== 'ready' ||
    release?.revision !== rev ||
    release.status !== 'COMPLETED'
  )
    return false
  const id = await claimEdition(rev)
  if (id) await captureLocal(id, actor)
  return true
}

let started = false
export function scheduleEdition() {
  if (started) return
  started = true
  let attempts = 0
  async function tick() {
    try {
      if (await prepareEdition()) return
    } catch {
      console.warn('Documentation draft deferred until the release is ready')
    }
    // A pending human review always wins. No automatic recapture of failed jobs.
    setTimeout(tick, ++attempts < 10 ? 30000 : 900000).unref()
  }
  setTimeout(tick, 15000).unref()
}
