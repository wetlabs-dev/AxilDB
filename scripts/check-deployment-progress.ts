import assert from 'node:assert/strict'
import { deploymentProgress, requiresMigrationConsent, terminalDeployment } from '../lib/deployment-progress'
import type { DeploymentJob, Preflight } from '../lib/deployment-agent'

const phaseTwo = ['migration-sql-review-v1', 'phase-two-web-v1']
const review = { digest: 'd'.repeat(64), requiresApproval: true, files: [] }
const applicationOnly: Preflight = {
  revision: 'a'.repeat(40), previous: 'b'.repeat(40), ready: true,
  checks: [], migrations: [], migrationReview: review,
}
const file = { path: 'migration.sql', blob: 'c'.repeat(40), sql: 'ALTER TABLE example DROP CONSTRAINT old_rule;', requiresApproval: true }
const withSQL = { ...review, files: [file] }
assert.equal(requiresMigrationConsent(applicationOnly, phaseTwo), false)
assert.equal(requiresMigrationConsent({ ...applicationOnly, migrations: [file.path], migrationReview: withSQL }, phaseTwo), true)
assert.equal(requiresMigrationConsent({ ...applicationOnly, migrations: [file.path] }, phaseTwo), true)
assert.equal(requiresMigrationConsent({ ...applicationOnly, migrationReview: withSQL }, phaseTwo), true)
assert.equal(requiresMigrationConsent({ ...applicationOnly, ready: false }, phaseTwo), true)
assert.equal(requiresMigrationConsent(applicationOnly), true)
assert.equal(requiresMigrationConsent({ ...applicationOnly, migrationReview: { ...review, requiresApproval: false } }), false)

const job = (stage: string, status = 'RUNNING', data: DeploymentJob['data'] = {}): DeploymentJob => ({ id: 'fixture', revision: 'a'.repeat(40), previous: 'b'.repeat(40), actor: 'admin', stage, status, data, created: '2026-10-19T12:00:00Z', started: '2026-10-19T12:00:00Z', finished: null })
let result = deploymentProgress(job('QUEUED', 'QUEUED'))
assert.equal(result.settled, 0); assert.ok(result.rows.every(row => row.status === 'pending'))
result = deploymentProgress(job('PREFLIGHT'))
assert.equal(result.active?.id, 'PREFLIGHT'); assert.equal(result.completed, 0)
result = deploymentProgress(job('BUILDING'))
assert.equal(result.completed, 4); assert.equal(result.active?.id, 'BUILDING')
result = deploymentProgress(job('BUILDING', 'FAILED', { failedStage: 'BUILDING', error: 'Build timed out' }))
assert.equal(result.rows[4].status, 'failed'); assert.equal(result.active, undefined); assert.equal(result.rows[5].status, 'pending'); assert.equal(result.completed, 4)
result = deploymentProgress(job('DEPLOYING', 'RUNNING', { hasMigrations: false, migrationStatus: 'NOT_REQUIRED' }))
assert.equal(result.rows[5].status, 'skipped'); assert.equal(result.completed, 5); assert.equal(result.settled, 6)
result = deploymentProgress(job('COMPLETED', 'COMPLETED', { hasMigrations: false, migrationStatus: 'NOT_REQUIRED' }))
assert.equal(result.completed, 7); assert.equal(result.skipped, 1); assert.equal(result.total, 8); assert.equal(result.settled, 8); assert.equal(result.success, true)
result = deploymentProgress(job('COMPLETED', 'COMPLETED', { migrationStatus: 'COMPLETED' }))
assert.equal(result.completed, 8); assert.equal(result.active, undefined)
result = deploymentProgress(job('COMPLETED'))
assert.equal(result.completed, 8); assert.equal(result.success, false, 'Terminal success must wait for confirmed job status.')
result = deploymentProgress(job('UNRECOGNIZED'))
assert.equal(result.determinate, false); assert.equal(result.active, undefined); assert.equal(result.completed, 0)
result = deploymentProgress(job('DEPLOYING', 'RECOVERED', { failedStage: 'DEPLOYING', recoveryResult: 'Previous images restored' }))
assert.equal(result.success, false); assert.equal(result.rows[6].status, 'failed')
assert.ok(terminalDeployment('FAILED')); assert.ok(terminalDeployment('RECOVERED')); assert.equal(terminalDeployment('RUNNING'), false)
console.log('Deployment presentation mapping passed: queued, active, sequential progress, failure, explicit migration skip, finalizing, unknown stage, recovered and terminal success.')

const hardened = {kind: 'PHASE_TWO'} as const
result = deploymentProgress(job('BUILDING', 'RUNNING', hardened))
assert.equal(result.rows.find(r=>r.id==='BACKUP')?.status, 'pending')
assert.equal(result.completed,1)
assert.equal(result.total,7)
assert.equal(deploymentProgress(job('MIGRATING','RUNNING',{...hardened,hasMigrations:false})).active?.id,'MIGRATING')
assert.equal(deploymentProgress(job('VERIFYING','QUEUED')).settled,0)
assert.equal(deploymentProgress(job('VERIFYING','UNKNOWN')).determinate,false)
