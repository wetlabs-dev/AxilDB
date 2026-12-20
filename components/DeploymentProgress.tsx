'use client'
import {
  Identifiers,
  JobBadge,
  Notice,
  elapsed as totalTime,
  short,
  when,
} from './UpdatePresentation'
import { maintenance } from '@/lib/deployment-progress'
import { cleanupResult, storageAmount } from '@/lib/cleanup-amounts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Circle, LoaderCircle, Minus, TriangleAlert } from 'lucide-react'
import type { DeploymentEvent, DeploymentJob } from '@/lib/deployment-agent'
import {
  deploymentProgress,
  deploymentStatusLabel,
  terminalDeployment,
} from '@/lib/deployment-progress'

function duration(seconds: number) {
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}
export function DeploymentProgress({
  job,
  events,
  reconnecting,
  connectionLost,
}: {
  job: DeploymentJob
  events: DeploymentEvent[]
  reconnecting: boolean
  connectionLost?: boolean
}) {
  const progress = useMemo(() => deploymentProgress(job), [job])
  const cleanup = maintenance(job)
  const [clock, setClock] = useState<number | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const previous = useRef(`${job.id}:${job.stage}:${job.status}`)
  const previousRows = useRef(new Map(progress.rows.map((row) => [row.id, row.status])))
  const [justCompleted, setJustCompleted] = useState<string[]>([])
  useEffect(() => {
    const next = `${job.id}:${job.stage}:${job.status}`
    if (next !== previous.current)
      setAnnouncement(
        `${deploymentStatusLabel(job.status)}. ${
          progress.active?.label ||
          (progress.success ? 'Release verified.' : job.data.failedStage || job.stage)
        }`
      )
    previous.current = next
    const newlyCompleted = progress.rows
      .filter((row) => row.status === 'completed' && previousRows.current.get(row.id) === 'active')
      .map((row) => row.id)
    previousRows.current = new Map(progress.rows.map((row) => [row.id, row.status]))
    setJustCompleted(newlyCompleted)
    const timer = setTimeout(() => setJustCompleted([]), 250)
    return () => clearTimeout(timer)
  }, [job.id, job.stage, job.status, job.data.failedStage, progress])
  useEffect(() => {
    if (job.status !== 'RUNNING') {
      setClock(null)
      return
    }
    setClock(Date.now())
    const timer = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [job.id, job.status])
  const stageStart = events.find(
    (event) =>
      event.stage === progress.active?.id &&
      (event.message === progress.active?.label ||
        (job.data.kind === 'PHASE_TWO' && event.level === 'INFO'))
  )?.timestamp
  const elapsed =
    !reconnecting &&
    stageStart &&
    Number.isFinite(Date.parse(stageStart)) &&
    clock !== null &&
    clock >= Date.parse(stageStart)
      ? Math.max(0, Math.floor((clock - Date.parse(stageStart)) / 1000))
      : null
  const failed = progress.rows.find((row) => row.status === 'failed')
  const result = job.data.cacheCleanup
  const measured = result && cleanupResult(result)
  return (
    <div
      className="deployment-progress up-monitor"
      data-completed={progress.success}
      data-deployment-progress
    >
      <div className="up-track">
        {connectionLost && <p className="up-muted">Last confirmed progress</p>}
        <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>
        <header className="deployment-progress-header">
          <div>
            <h2>
              {cleanup ? cleanup + ' · ' + job.status.replaceAll('_', ' ') : 'Deployment progress'}
            </h2>
            {!cleanup && (
              <p className="up-muted">
                Target <code>{short(job.revision)}</code>
                {job.status === 'RUNNING' && !reconnecting && job.started && clock && (
                  <> · {totalTime(job, clock)} elapsed</>
                )}
              </p>
            )}
          </div>
          {!cleanup && <JobBadge job={job} />}
        </header>
        {progress.success && (
          <Notice tone="good">
            Upgrade completed successfully. Release <code>{short(job.revision)}</code> passed
            verification.
          </Notice>
        )}
        {job.status === 'QUEUED' && (
          <Notice tone="queued">
            <strong>{cleanup ? 'Cleanup' : 'Upgrade'} queued.</strong> Waiting for the host worker.
            You can leave this page.
          </Notice>
        )}
        {cleanup ? (
          <>
            {job.status === 'RUNNING' && (
              <Notice tone="busy">Applying the reviewed cleanup…</Notice>
            )}
            {job.status === 'CLEANED' && (
              <Notice tone="good">Cleanup finished. Rerun preflight before upgrading.</Notice>
            )}
            {job.status === 'CLEANED' &&
              (result && measured ? (
                <div className="mt-3 space-y-2">
                  <p className="up-muted">{measured.label}</p>
                  <h3>{measured.change}</h3>
                  <p>
                    {measured.filesystem} filesystem available:{' '}
                    {storageAmount(result.beforeAvailableBytes)} →{' '}
                    {storageAmount(result.afterAvailableBytes)}
                  </p>
                  {(result.policy === 'phase1' ||
                    result.policy === 'containers' ||
                    result.policy === 'images' ||
                    result.policy === 'legacy' ||
                    result.policy === 'scanner') &&
                    result.removed != null && (
                      <p>
                        {result.policy === 'containers'
                          ? 'Containers'
                          : result.policy === 'scanner'
                          ? 'Scanner copies'
                          : 'Image tags'}{' '}
                        removed · {result.removed}
                        {result.days != null && ' · ' + result.days + ' days retained'}
                      </p>
                    )}
                  <p className="up-muted">
                    This measures the net change during cleanup. Concurrent writes and storage on
                    other filesystems can affect the result.
                  </p>
                  <details>
                    <summary>Exact measurements</summary>
                    <p>Before · {result.beforeAvailableBytes} B</p>
                    <p>After · {result.afterAvailableBytes} B</p>
                    <p>Net change · {result.availableDeltaBytes} B</p>
                  </details>
                </div>
              ) : (
                <p>No free space measurement was recorded.</p>
              ))}
          </>
        ) : (
          <>
            <div
              className={`deployment-meter ${
                !progress.determinate ? 'deployment-meter-indeterminate' : ''
              }`}
              role="progressbar"
              aria-label="Deployment stages processed"
              title="Counts stages. Duration varies by stage."
              aria-valuemin={progress.determinate ? 0 : undefined}
              aria-valuemax={progress.determinate ? progress.total : undefined}
              aria-valuenow={progress.determinate ? progress.settled : undefined}
              aria-valuetext={
                progress.determinate
                  ? `${progress.completed} completed, ${progress.skipped} skipped, of ${progress.total} stages`
                  : 'Waiting for authoritative stage information'
              }
            >
              <div
                style={{
                  width: progress.determinate
                    ? `${(progress.settled / progress.total) * 100}%`
                    : '30%',
                }}
              />
            </div>
            <p className="deployment-caption">
              {progress.determinate
                ? `${progress.settled} of ${progress.total} stages processed · ${
                    progress.completed
                  } completed${progress.skipped ? ` · ${progress.skipped} skipped` : ''}`
                : 'Waiting for stage information…'}
            </p>
            {progress.active && (
              <p className="up-active">
                <strong>{progress.active.label}</strong> · {progress.active.description}
              </p>
            )}
            {job.status === 'RUNNING' && !progress.active && (
              <p className="deployment-caption">
                {job.stage === 'COMPLETED'
                  ? 'Finalizing the deployment result…'
                  : 'Waiting for the next confirmed operation…'}
              </p>
            )}
            <ol className="deployment-timeline" aria-label="Application upgrade stages">
              {progress.rows.map((stage, index) => {
                const Icon =
                  stage.status === 'completed'
                    ? Check
                    : stage.status === 'active'
                    ? LoaderCircle
                    : stage.status === 'failed'
                    ? TriangleAlert
                    : stage.status === 'skipped'
                    ? Minus
                    : Circle
                const label =
                  stage.status === 'active'
                    ? 'In progress'
                    : stage.status === 'completed'
                    ? 'Completed'
                    : stage.status === 'failed'
                    ? 'Failed'
                    : stage.status === 'skipped'
                    ? 'Skipped'
                    : 'Pending'
                return (
                  <li
                    key={stage.id}
                    className={`deployment-stage deployment-stage-${stage.status}`}
                    data-stage={stage.id}
                    data-stage-status={stage.status}
                    aria-current={stage.status === 'active' ? 'step' : undefined}
                  >
                    {index < progress.rows.length - 1 && (
                      <span
                        className={`deployment-connector ${
                          ['completed', 'skipped'].includes(stage.status)
                            ? 'deployment-connector-done'
                            : ''
                        }`}
                        aria-hidden="true"
                      />
                    )}
                    <span className="deployment-stage-indicator" aria-hidden="true">
                      <Icon
                        className={`${stage.status === 'active' ? 'deployment-spinner' : ''} ${
                          justCompleted.includes(stage.id) ? 'deployment-check-enter' : ''
                        }`}
                        size={15}
                        strokeWidth={2}
                      />
                    </span>
                    <div className="deployment-stage-content">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                        <span className="font-semibold">{stage.label}</span>
                        <span className="deployment-stage-label">
                          {label}
                          {stage.status === 'active' && elapsed !== null
                            ? ` · ${duration(elapsed)}`
                            : ''}
                        </span>
                      </div>
                      {stage.status !== 'pending' && stage.status !== 'active' && (
                        <p className="deployment-caption">
                          {stage.status === 'completed'
                            ? stage.done
                            : stage.status === 'skipped'
                            ? 'No database migrations required'
                            : 'This operation did not finish. Inspect the error and detailed logs below.'}
                        </p>
                      )}
                    </div>
                  </li>
                )
              })}
            </ol>
          </>
        )}
        {job.status === 'RECOVERED' && (
          <Notice tone="warning">Recovery recorded. The requested upgrade did not complete.</Notice>
        )}
        {(job.data.error ||
          ['FAILED', 'RECOVERY_REQUIRED', 'CLEANUP_FAILED'].includes(job.status)) && (
          <div role="alert" className="deployment-failure">
            <p className="font-semibold">{cleanup || failed?.label || 'Deployment'} failed</p>
            <p tabIndex={0} className="mt-1 max-h-36 overflow-auto">
              {job.data.error || 'No error detail reported.'}
            </p>
            <a className="mt-2 inline-block underline" href="#deployment-logs" onClick={showLogs}>
              Inspect detailed deployment logs
            </a>
          </div>
        )}
      </div>
      <div className="up-side">
        <h3>Deployment details</h3>
        <dl className="up-facts">
          <div>
            <dt>Requested by</dt>
            <dd>{job.actorLabel || 'Unknown account'}</dd>
          </div>
          <div>
            <dt>Requested</dt>
            <dd>{when(job.created)}</dd>
          </div>
          <div>
            <dt>Started</dt>
            <dd>{job.status === 'QUEUED' ? 'Pending' : when(job.started)}</dd>
          </div>
          {job.finished && (
            <div>
              <dt>Finished</dt>
              <dd>{when(job.finished)}</dd>
            </div>
          )}
          <div>
            <dt>Elapsed</dt>
            <dd>{totalTime(job, reconnecting ? null : clock)}</dd>
          </div>
          <div>
            <dt>Stage</dt>
            <dd>{job.stage.replaceAll('_', ' ')}</dd>
          </div>
          {!cleanup && (
            <>
              <div>
                <dt>Previous</dt>
                <dd>
                  <code>{short(job.previous)}</code>
                </dd>
              </div>
              <div>
                <dt>Target</dt>
                <dd>
                  <code>{short(job.revision)}</code>
                </dd>
              </div>
              <div>
                <dt>Checkpoint</dt>
                <dd>{job.data.backup ? 'Recorded' : 'ID unavailable'}</dd>
              </div>
              {job.data.migrationStatus && (
                <div>
                  <dt>Migration</dt>
                  <dd>{job.data.migrationStatus.replaceAll('_', ' ')}</dd>
                </div>
              )}
            </>
          )}
        </dl>
        <Identifiers
          items={
            cleanup
              ? [
                  ['Job identifier', job.id],
                  ['Account identifier', job.actor],
                ]
              : [
                  ['Previous revision', job.previous],
                  ['Target revision', job.revision],
                  ['Job identifier', job.id],
                  ['Account identifier', job.actor],
                  ['Backup checkpoint', job.data.backup],
                ]
          }
        />
        <div className="up-row">
          <h3>Recent logs</h3>
          <a className="underline" href="#deployment-logs" onClick={showLogs}>
            View logs
          </a>
        </div>
        {!events.length && (
          <p className="up-muted">
            {terminalDeployment(job.status) ? 'No entries loaded.' : 'Waiting for events…'}
          </p>
        )}
        <ol className="up-recent">
          {events.slice(-3).map((event) => (
            <li key={event.id}>
              <span data-level={event.level}>
                {event.level} · {event.stage} · {new Date(event.timestamp).toLocaleTimeString()}
              </span>
              <p>{event.message}</p>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

function showLogs() {
  const section = document.querySelector<HTMLDetailsElement>('#deployment-logs')
  if (section) {
    section.open = true
    section.querySelector('summary')?.focus()
  }
}
