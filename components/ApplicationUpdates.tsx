'use client'
import { cleanupResult } from '@/lib/cleanup-amounts'
import { StorageRetention } from '@/components/StorageRetention'
import { DeploymentProgress } from '@/components/DeploymentProgress'
import {
  requiresMigrationConsent,
  terminalDeployment,
  maintenance,
} from '@/lib/deployment-progress'
import { DeploymentHistory, Identifiers, Notice, Badge, when, short } from './UpdatePresentation'
import { formatTypography } from '@/lib/typography'
import {
  Terminal,
  RefreshCw,
  Server,
  ArrowRight,
  HardDrive,
  ListChecks,
  GitBranch,
  Download,
  Copy,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  DeploymentEvent,
  DeploymentJob,
  DeploymentStatus,
  StorageReview,
  Preflight,
  RecoveryOptions,
  UpdateCheck,
} from '@/lib/deployment-agent'

const endpoint = '/api/server/application-updates'
async function responseJson(response: Response) {
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Deployment connection interrupted.')
  return data
}
export function ApplicationUpdates({
  configured,
  initialJobId = '',
  version,
  imageRevision,
}: {
  version: string
  imageRevision: string
  configured: boolean
  initialJobId?: string
}) {
  const [status, setStatus] = useState<DeploymentStatus | null>(null)
  const [storage, setStorage] = useState<StorageReview | null>(null)
  const [update, setUpdate] = useState<UpdateCheck | null>(null)
  const [migrationConsent, setMigrationConsent] = useState(false)
  const [typedRevision, setTypedRevision] = useState('')
  const [preflight, setPreflight] = useState<Preflight | null>(null)
  const needsMigrationConsent = requiresMigrationConsent(preflight, status?.capabilities)
  const [jobId, setJobId] = useState(initialJobId)
  const pinned = useRef(initialJobId)
  const sequence = useRef(0)
  const [missingJob, setMissingJob] = useState(false)
  const [logNotice, setLogNotice] = useState('')
  const [logOffline, setLogOffline] = useState(false)
  const [action, setAction] = useState('')
  const [error, setError] = useState('')
  const [reviewContext, setReviewContext] = useState('')
  const lastStreamJob = useRef('')
  const [eventList, setEvents] = useState<DeploymentEvent[]>([])
  const events = eventList.filter((e) => e.job_id === jobId)
  const cursor = useRef(0)
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState('')
  const [reconnecting, setReconnecting] = useState(false)
  const [connectionLost, setConnectionLost] = useState(false)
  const disconnectedAt = useRef<number | null>(null)
  const [recovery, setRecovery] = useState<RecoveryOptions | null>(null)
  const [autoScroll, setAutoScroll] = useState(true)
  // Native details toggle can arrive after a manual scroll, before React commits.
  const following = useRef(true)
  function followLogs(enabled: boolean) {
    following.current = enabled
    setAutoScroll(enabled)
  }
  const [confirmation, setConfirmation] = useState<{
    operation: 'START_UPGRADE' | 'ROLLBACK' | 'RECONCILE' | 'CLEAN_BUILD_CACHE'
    revision?: string
    jobId?: string
  } | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const logs = useRef<HTMLPreElement>(null)
  const job =
    status?.history.find((j) => j.id === jobId) ||
    (status?.activeJob?.id === jobId ? status.activeJob : null)
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const request = ++sequence.current
    const next: DeploymentStatus = await responseJson(
      await fetch(endpoint, { cache: 'no-store', signal })
    )
    if (signal?.aborted || request !== sequence.current) return next
    const requestedId = pinned.current
    let missing = false
    if (
      requestedId &&
      requestedId !== next.activeJob?.id &&
      !next.history.some((item) => item.id === requestedId)
    ) {
      try {
        const requested: DeploymentJob = await responseJson(
          await fetch(endpoint + '?mode=job&jobId=' + requestedId, { cache: 'no-store', signal })
        )
        if (requested?.id === requestedId) next.history = [...next.history, requested]
        else missing = true
      } catch {
        missing = true
      }
    }
    if (signal?.aborted || request !== sequence.current) return next
    setMissingJob(missing)
    setStatus(next)
    setReconnecting(false)
    setConnectionLost(false)
    disconnectedAt.current = null
    setUpdate(next.checked)
    setJobId(pinned.current || next.activeJob?.id || next.history[0]?.id || '')
    return next
  }, [])
  function select(id: string, follow = false) {
    setSubmitted('')
    pinned.current = follow ? '' : id
    setMissingJob(false)
    const url = new URL(window.location.href)
    if (follow) url.searchParams.delete('jobId')
    else url.searchParams.set('jobId', id)
    window.history.replaceState(window.history.state, '', url)
    setJobId(id)
    requestAnimationFrame(() => document.getElementById('monitor')?.focus())
  }
  useEffect(() => {
    if (!configured) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const controller = new AbortController()
    let delay = 3000
    async function poll() {
      try {
        const next = await refresh(controller.signal)
        delay = 3000
        if (!next.activeJob && next.history.every((item) => terminalDeployment(item.status))) return
      } catch {
        if (!stopped) {
          setReconnecting(true)
          disconnectedAt.current ??= Date.now()
          setConnectionLost(Date.now() - disconnectedAt.current >= 300000)
        }
        delay = Math.min(30_000, delay * 2)
      }
      if (!stopped) timer = setTimeout(poll, delay)
    }
    void poll()
    return () => {
      stopped = true
      controller.abort()
      clearTimeout(timer)
    }
  }, [configured, refresh, jobId, job?.status, status?.activeJob?.id, reconnecting])
  useEffect(() => {
    const onFocus = () => {
      if (configured && (!job?.status || terminalDeployment(job.status)) && !status?.activeJob?.id)
        void refresh().catch(() => setReconnecting(true))
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [configured, job?.status, status?.activeJob?.id, refresh])
  useEffect(() => {
    if (confirmation) {
      setMigrationConsent(false)
      setTypedRevision('')
      dialog.current?.showModal()
    } else dialog.current?.close()
  }, [confirmation])
  useEffect(() => {
    if (!jobId || !job?.status) return
    if (lastStreamJob.current !== jobId) {
      lastStreamJob.current = jobId
      setLogNotice('')
      setLogOffline(false)
      cursor.current = 0
      setEvents([])
    }
    setRecovery(null)
    let stopped = false
    let stream: EventSource | undefined
    let timer: ReturnType<typeof setTimeout>
    const controller = new AbortController()
    let delay = 1500
    function receive(batch: DeploymentEvent[]) {
      setLogOffline(false)
      const fresh = batch.filter((e) => e.job_id === jobId && e.id > cursor.current)
      if (!fresh.length) return
      cursor.current = fresh[fresh.length - 1].id
      setEvents((old) => [...old, ...fresh].slice(-2000))
    }
    function connect() {
      if (stopped) return
      stream = new EventSource(
        `${endpoint}?mode=events&stream=1&jobId=${jobId}&after=${cursor.current}`
      )
      stream.onmessage = (event) => {
        if (stopped) return
        try {
          receive([JSON.parse(event.data)])
          delay = 1500
        } catch {}
      }
      stream.onerror = async () => {
        stream?.close()
        // Polling is also a fallback for proxies that buffer or do not support SSE.
        try {
          const result = await responseJson(
            await fetch(`${endpoint}?mode=events&jobId=${jobId}&after=${cursor.current}`, {
              cache: 'no-store',
              signal: controller.signal,
            })
          )
          if (!stopped) receive(result.events)
        } catch {
          if (!stopped) setLogOffline(true)
        }
        if (!stopped) {
          timer = setTimeout(connect, delay)
          delay = Math.min(30_000, delay * 2)
        }
      }
    }
    if (terminalDeployment(job?.status)) {
      void (async () => {
        try {
          while (!stopped) {
            const result = await responseJson(
              await fetch(`${endpoint}?mode=events&jobId=${jobId}&after=${cursor.current}`, {
                cache: 'no-store',
                signal: controller.signal,
              })
            )
            if (stopped) break
            const before = cursor.current
            receive(result.events)
            if (result.events.length < 500 || cursor.current === before) break
          }
        } catch {
          if (!stopped) setLogOffline(true)
        }
      })()
    } else connect()
    return () => {
      stopped = true
      stream?.close()
      controller.abort()
      clearTimeout(timer)
    }
  }, [jobId, job?.status])
  useEffect(() => {
    if (autoScroll && following.current && logs.current)
      logs.current.scrollTop = logs.current.scrollHeight
  }, [eventList, autoScroll])
  useEffect(() => {
    if (job?.status !== 'RECOVERY_REQUIRED') return
    const controller = new AbortController()
    let alive = true
    fetch(`${endpoint}?mode=recovery&jobId=${job.id}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(responseJson)
      .then((value) => {
        if (alive) setRecovery(value)
      })
      .catch(() => {})
    return () => {
      alive = false
      controller.abort()
    }
  }, [job?.id, job?.status])
  async function operate(operation: string, fields: Record<string, unknown> = {}) {
    ++sequence.current
    setAction(operation)
    setError('')
    if (['CHECK_UPDATES', 'PREFLIGHT', 'START_UPGRADE'].includes(operation)) setPreflight(null)
    if (operation === 'CHECK_UPDATES') setUpdate(null)
    setBusy(true)
    setStorage(null)
    setSubmitted('')
    try {
      const result = await responseJson(
        await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ operation, ...fields }),
        })
      )
      if (operation === 'CHECK_UPDATES') {
        setUpdate(result)
        setPreflight(null)
      }
      if (operation === 'PREFLIGHT') {
        setPreflight(result)
        setReviewContext(contextKey)
        setMigrationConsent(false)
        setTypedRevision('')
      }
      if (operation === 'STORAGE_REVIEW') setStorage(result)
      if (operation === 'ROLLBACK' || operation === 'RECONCILE') setSubmitted(result.id)
      if (['START_UPGRADE', 'STORAGE_APPLY', 'CLEAN_BUILD_CACHE'].includes(operation)) {
        if (operation === 'CLEAN_BUILD_CACHE')
          localStorage.removeItem('axildb-cache-cleanup-request')
        if (operation === 'START_UPGRADE') localStorage.removeItem('axildb-deployment-request')
        setPreflight(null)
        select(result.id, true)
        setSubmitted(result.id)
      }
      await refresh().catch(() => setReconnecting(true))
    } catch (error) {
      if (
        operation === 'START_UPGRADE' &&
        error instanceof Error &&
        /unavailable|interrupted|restarting|timed out|fetch/i.test(error.message)
      )
        setReconnecting(true)
      setError(
        error instanceof Error
          ? error.message
          : 'Could not confirm this request. Reconnect and check the active job before retrying.'
      )
    } finally {
      setBusy(false)
    }
  }
  const lastCleanup = status?.history.find((item) => maintenance(item) && item.status === 'CLEANED')
  const lastMeasurement = lastCleanup?.data.cacheCleanup
  const lastResult = lastMeasurement && cleanupResult(lastMeasurement)
  const latest = status?.activeJob || status?.history[0]
  const historical = !!job && job.id !== latest?.id
  const locked = busy || !!status?.activeJob || !status || reconnecting
  const contextKey = JSON.stringify([
    status?.revision,
    status?.branch,
    status?.history[0]?.id,
    update?.revision,
    update?.current,
    update?.eligible,
  ])
  const current = update && status?.revision === update.revision
  const available =
    !!update?.eligible &&
    !current &&
    update.current === status?.revision &&
    update.branch === status?.branch &&
    update.clean &&
    update.fastForward
  const stale =
    !!preflight &&
    (!available ||
      reviewContext !== contextKey ||
      preflight.revision !== update?.revision ||
      preflight.previous !== status?.revision)
  const canReview = !!preflight && !stale && !locked && !!(preflight.ready || preflight.reviewable)
  const invalidConfirmation =
    confirmation?.operation === 'START_UPGRADE'
      ? !canReview || confirmation.revision !== preflight?.revision
      : confirmation?.operation === 'CLEAN_BUILD_CACHE'
      ? locked || !status?.capabilities?.includes('build-cache-cleanup-v1')
      : !!confirmation &&
        (job?.id !== confirmation.jobId || job?.status !== 'RECOVERY_REQUIRED' || reconnecting)
  const storageAction = ['STORAGE_REVIEW', 'STORAGE_APPLY', 'CLEAN_BUILD_CACHE'].includes(action)
  const feedback = error ? (
    <Notice tone="bad">
      {formatTypography(error)}
      {/disk|space|storage/i.test(error) && (
        <>
          {' '}
          <a className="underline" href="#storage">
            Review storage
          </a>
        </>
      )}
    </Notice>
  ) : busy ? (
    <Notice tone="busy">
      {action === 'CHECK_UPDATES'
        ? 'Checking for updates…'
        : action === 'PREFLIGHT'
        ? 'Running preflight checks…'
        : action === 'STORAGE_REVIEW'
        ? 'Reviewing storage…'
        : 'Sending request…'}
    </Notice>
  ) : null
  const recoveryAction = ['ROLLBACK', 'RECONCILE'].includes(action)
  const queued =
    submitted &&
    !status?.history.some((item) => item.id === submitted) &&
    status?.activeJob?.id !== submitted
  const health = reconnecting ? 'Unknown' : status?.health.status || 'Checking'
  const passed = preflight?.checks.filter((check) => check.ok).length
  const showDiscovery = !status?.activeJob && !queued
  useEffect(() => {
    if (stale) setReviewContext('')
  }, [stale])
  async function confirm() {
    if (!confirmation || invalidConfirmation) return
    const current = confirmation
    setConfirmation(null)
    if (current.operation === 'CLEAN_BUILD_CACHE') {
      const requestId = localStorage.getItem('axildb-cache-cleanup-request') || crypto.randomUUID()
      localStorage.setItem('axildb-cache-cleanup-request', requestId)
      await operate('CLEAN_BUILD_CACHE', { requestId, confirmed: true })
    } else if (current.operation === 'START_UPGRADE') {
      let requestId = crypto.randomUUID()
      try {
        const saved = JSON.parse(localStorage.getItem('axildb-deployment-request') || 'null')
        if (saved?.revision === current.revision) requestId = saved.id
      } catch {}
      localStorage.setItem(
        'axildb-deployment-request',
        JSON.stringify({ id: requestId, revision: current.revision })
      )
      await operate('START_UPGRADE', {
        revision: current.revision,
        ...(preflight?.migrationReview?.requiresApproval
          ? { migrationApproval: preflight.migrationReview.digest }
          : {}),
        confirmed: true,
        requestId,
      })
    } else
      await operate(current.operation, {
        jobId: current.jobId,
        confirmed: true,
      })
  }
  const logText = (entries: DeploymentEvent[]) =>
    entries.map((e) => `${e.timestamp} [${e.stage}] ${e.level} ${e.message}`).join('\n')
  async function allLogs() {
    const result: DeploymentEvent[] = []
    let after = 0
    while (jobId) {
      const page = await responseJson(
        await fetch(`${endpoint}?mode=events&jobId=${jobId}&after=${after}`, {
          cache: 'no-store',
        })
      )
      if (!page.events.length) break
      if (
        page.events.some((e: DeploymentEvent) => e.job_id !== jobId) ||
        page.events[page.events.length - 1].id <= after
      )
        throw new Error('Unexpected log page')
      result.push(...page.events)
      after = result[result.length - 1].id
      if (page.events.length < 500) break
    }
    return logText(result)
  }
  if (!configured)
    return (
      <div className="up-panel">
        <h2>Current installation</h2>
        <p>
          Package {version} · Image <code>{short(imageRevision)}</code> · Health unknown
        </p>
        <h2 className="text-xl font-bold">Host deployment agent not configured</h2>
        <p>
          The first installation requires local host administration. Follow
          docs/APPLICATION_UPDATES.md to install the independent service, private socket and backend
          authentication key. The web application cannot install its own host privileges.
        </p>
      </div>
    )
  return (
    <div className="up-flow">
      <section className="up-panel up-install">
        <div className="up-row">
          <h2>
            <Server size={19} aria-hidden />
            Current installation
          </h2>
          <Badge tone={health === 'ready' ? 'good' : health === 'unavailable' ? 'bad' : 'neutral'}>
            Health · {health}
          </Badge>
        </div>
        <dl className="up-grid">
          <div>
            <dt>Package</dt>
            <dd>{version}</dd>
          </div>
          <div>
            <dt>Current revision</dt>
            <dd>
              <code>{short(status?.revision)}</code>
            </dd>
          </div>
          <div>
            <dt>Release channel</dt>
            <dd>{status?.branch || 'Unknown'}</dd>
          </div>
          <div>
            <dt>Last successful upgrade</dt>
            <dd>
              {status?.lastSuccessfulUpgrade
                ? when(status.lastSuccessfulUpgrade.finished)
                : status
                ? 'None recorded'
                : 'Checking…'}
            </dd>
          </div>
          <div>
            <dt>Active job</dt>
            <dd>
              {status?.activeJob ? (
                <button className="up-link" onClick={() => select(status.activeJob!.id, true)}>
                  {status.activeJob.status.replaceAll('_', ' ')}
                  {maintenance(status.activeJob) ||
                  status.activeJob.stage !== status.activeJob.status
                    ? ' · ' + (maintenance(status.activeJob) || status.activeJob.stage)
                    : ''}
                </button>
              ) : !status || reconnecting ? (
                'Unknown'
              ) : (
                'None'
              )}
            </dd>
          </div>
        </dl>
        {status?.health.message && (
          <Notice tone="warning">{formatTypography(status.health.message)}</Notice>
        )}
        {reconnecting && (
          <Notice tone="warning">
            {connectionLost
              ? 'Connection lost. Last known status shown. Check the host before retrying.'
              : 'Reconnecting to AxilDB… Last known status shown. Connection will resume automatically.'}
          </Notice>
        )}
        <div className="up-row">
          <button className="up-primary" disabled={locked} onClick={() => operate('CHECK_UPDATES')}>
            <RefreshCw aria-hidden size={16} />
            Check for Updates
          </button>
          <Identifiers
            key={status?.revision}
            title="Installation details"
            items={[
              ['Running image revision at page load', imageRevision],
              ['Current revision', status?.revision],
              ['Deployed', status?.deployedAt],
              ['Last successful upgrade', status?.lastSuccessfulUpgrade?.revision],
            ]}
          />
        </div>
        {action === 'CHECK_UPDATES' && feedback}
        {showDiscovery &&
          update &&
          !reconnecting &&
          !available &&
          !(error && action === 'CHECK_UPDATES') &&
          (current && update.clean && update.fastForward ? (
            <Notice tone="good">AxilDB is up to date.</Notice>
          ) : (
            <Notice tone="warning">
              {!update.clean
                ? 'Working tree modified. Update blocked.'
                : !update.fastForward
                ? 'Release history has diverged. Update blocked.'
                : 'The previous check is no longer eligible. Check for updates again.'}
            </Notice>
          ))}
        {status && !status.capabilities?.includes('migration-sql-review-v1') && (
          <Notice tone="warning">
            Migration SQL review requires a one-time agent update. Existing deployment operations
            remain available. See docs/APPLICATION_UPDATES.md.
          </Notice>
        )}
      </section>
      {showDiscovery && available && update && (
        <section className="up-panel up-release">
          <div className="up-row">
            <h2>
              <GitBranch size={19} aria-hidden />
              Available update
            </h2>
            <Badge tone="good">
              {update.ahead} {update.ahead === 1 ? 'commit' : 'commits'} ahead
            </Badge>
          </div>
          <div className="up-transition">
            <div>
              Current <code>{short(update.current)}</code>
            </div>
            <ArrowRight aria-label="to" size={17} />
            <div>
              Target <code>{short(update.revision)}</code>
            </div>
          </div>
          <p className="up-muted">{update.branch} · Fast-forward · Clean working tree</p>
          <ul className="up-commits">
            {update.commits.map((commit) => (
              <li key={commit.revision}>
                <code>{short(commit.revision)}</code> {formatTypography(commit.subject)}
              </li>
            ))}
          </ul>
          <div className="up-row">
            <button
              className={!preflight || stale ? 'up-primary' : ''}
              disabled={locked}
              onClick={() => operate('PREFLIGHT', { revision: update.revision })}
            >
              <ListChecks aria-hidden size={17} />
              Run Preflight
            </button>
            <Identifiers
              key={update.revision}
              title="Release details"
              items={[
                ['Current revision', update.current],
                ['Target revision', update.revision],
              ]}
            />
          </div>
        </section>
      )}
      {action === 'PREFLIGHT' && feedback && (
        <section className="up-panel">
          <h2>Preflight checks</h2>
          {feedback}
        </section>
      )}
      {showDiscovery &&
        preflight &&
        (stale ? (
          <Notice tone="warning">
            Preflight for <code>{short(preflight.revision)}</code> is out of date. Check for updates
            and run preflight again.
          </Notice>
        ) : (
          <section className="up-panel">
            <div className="up-row">
              <h2>Preflight checks</h2>
              <Badge tone={preflight.ready ? 'good' : preflight.reviewable ? 'warning' : 'bad'}>
                {passed} of {preflight.checks.length} passed
              </Badge>
            </div>
            <Notice
              tone={
                !canReview
                  ? locked
                    ? 'warning'
                    : 'bad'
                  : needsMigrationConsent
                  ? 'warning'
                  : 'good'
              }
            >
              <strong>
                {locked
                  ? 'Review paused'
                  : !canReview
                  ? 'Upgrade blocked'
                  : needsMigrationConsent
                  ? 'Database approval required'
                  : 'Ready for review'}
              </strong>{' '}
              · Target <code>{short(preflight.revision)}</code>
              {preflight.reviewable && !preflight.ready && (
                <p>
                  Infrastructure checks passed. Review the migration SQL and approve its database
                  risks before starting.
                </p>
              )}
            </Notice>
            <ul className="up-checks">
              {preflight.checks.map((check) => (
                <li key={check.name}>
                  <Badge tone={check.ok ? 'good' : preflight.reviewable ? 'warning' : 'bad'}>
                    {check.ok ? 'Pass' : preflight.reviewable ? 'Review' : 'Fail'}
                  </Badge>
                  <div>
                    {check.message ? (
                      <details open>
                        <summary>{check.name}</summary>
                        <p>{formatTypography(check.message)}</p>
                      </details>
                    ) : (
                      <strong>{check.name}</strong>
                    )}
                    {!check.ok && /space|storage|disk/i.test(check.name + ' ' + check.message) && (
                      <a href="#storage" className="underline">
                        Review storage
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {preflight.migrations.length ? (
              <Notice tone="warning">
                {preflight.migrations.length} new migration files. Previous version compatibility is
                unproven. Automatic database rollback is unavailable.
                <ul>
                  {preflight.migrations.map((file) => (
                    <li key={file}>
                      <code>{file}</code>
                    </li>
                  ))}
                </ul>
              </Notice>
            ) : (
              <p className="up-muted">No new migration files reported.</p>
            )}
            {preflight.migrationReview?.files.map((file) => (
              <details key={file.path} className="rounded border p-3">
                <summary className="cursor-pointer break-all">
                  {file.path}
                  {file.requiresApproval ? ' · Database risk review required' : ''}
                </summary>
                <p className="text-xs break-all">Git blob: {file.blob}</p>
                <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs">
                  {file.sql}
                </pre>
              </details>
            ))}
            <div className="up-row">
              <p>Verify your recovery copy and allow for downtime.</p>
              <button
                className="up-primary"
                disabled={!canReview}
                onClick={() =>
                  setConfirmation({ operation: 'START_UPGRADE', revision: preflight.revision })
                }
              >
                Review Upgrade
              </button>
            </div>
          </section>
        ))}
      {action === 'START_UPGRADE' && feedback}
      {queued && action === 'START_UPGRADE' && (
        <Notice tone="queued">Upgrade request recorded. Checking job status…</Notice>
      )}
      <div id="monitor" tabIndex={-1} className="up-flow">
        {missingJob && (
          <Notice tone="warning">
            The requested job is unavailable.{' '}
            <button onClick={() => select(latest?.id || '', true)}>Return to latest</button>
          </Notice>
        )}
        {historical && (
          <div className="up-row up-history-note">
            <strong>Viewing a historical job</strong>
            <button onClick={() => select(latest!.id, true)}>
              {status?.activeJob ? 'Return to active job' : 'Return to latest'}
            </button>
          </div>
        )}
        {job && (
          <section key={job.id} className="up-panel">
            <DeploymentProgress
              job={job}
              events={events}
              reconnecting={reconnecting}
              connectionLost={connectionLost}
            />
            {recoveryAction &&
              (feedback ||
                (submitted === job.id && (
                  <Notice>
                    Recovery request recorded. Check the verified job result before taking further
                    action.
                  </Notice>
                )))}
            {job.data.recoveryResult && <p>{job.data.recoveryResult}</p>}
            {job.status === 'RECOVERY_REQUIRED' && (
              <div className="space-y-2 rounded p-3 up-recovery">
                <h3 className="font-bold">Recovery Required</h3>
                <p>
                  {recovery?.manualRecovery ||
                    'Inspect the host agent and actual service state before recovery.'}
                </p>
                <ul>
                  {recovery?.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
                <button
                  disabled={busy || reconnecting || !recovery?.applicationRollback}
                  onClick={() => setConfirmation({ operation: 'ROLLBACK', jobId: job.id })}
                >
                  Review Application-only Recovery
                </button>
                <button
                  disabled={
                    busy ||
                    reconnecting ||
                    job.data.migrationStatus === 'MAY_HAVE_PARTIALLY_COMMITTED'
                  }
                  onClick={() => setConfirmation({ operation: 'RECONCILE', jobId: job.id })}
                >
                  Verify and Reconcile Running Target
                </button>
                <p>
                  Database restore is a separate explicitly authorized host operation. See{' '}
                  <a className="underline" href="/server/migrations">
                    Migration and restore management
                  </a>
                  .
                </p>
              </div>
            )}
            {logOffline && (
              <Notice tone="warning">
                Log connection interrupted. Retained entries may be incomplete.
              </Notice>
            )}
            <details
              id="deployment-logs"
              open={
                Boolean(job.data.error) ||
                job.status === 'FAILED' ||
                job.status === 'RECOVERY_REQUIRED'
              }
              onToggle={(e) => {
                if (
                  e.currentTarget.open &&
                  following.current &&
                  logs.current &&
                  logs.current.scrollTop === 0
                )
                  logs.current.scrollTop = logs.current.scrollHeight
              }}
              className="deployment-log-section"
            >
              <summary className="cursor-pointer font-semibold">
                <Terminal className="mr-2 inline-block" size={16} aria-hidden="true" />
                Detailed deployment logs
              </summary>
              <p className="mt-1 text-xs text-stone-600">
                Copy or download all retained entries for this job.
              </p>
              <div className="my-2 flex flex-wrap gap-3">
                <label>
                  <input
                    type="checkbox"
                    checked={autoScroll}
                    onChange={(event) => followLogs(event.target.checked)}
                  />{' '}
                  Auto-scroll
                </label>
                <button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(await allLogs())
                      setLogNotice('Sanitized logs copied.')
                    } catch {
                      setLogNotice('Could not copy logs. Use download instead.')
                    }
                  }}
                >
                  <Copy aria-hidden size={15} />
                  Copy sanitized logs
                </button>
                <button
                  onClick={async () => {
                    try {
                      const url = URL.createObjectURL(
                        new Blob([await allLogs()], { type: 'text/plain' })
                      )
                      const link = document.createElement('a')
                      link.href = url
                      link.download = `axildb-deployment-${jobId}.log`
                      link.click()
                      URL.revokeObjectURL(url)
                    } catch {
                      setLogNotice('Logs unavailable. Reconnect and try again.')
                    }
                  }}
                >
                  <Download aria-hidden size={15} />
                  Download sanitized logs
                </button>
              </div>
              <p className="text-xs">Latest {events.length} entries shown (up to 2,000).</p>
              <p role="status">{logNotice}</p>
              <pre
                tabIndex={0}
                aria-label="Sanitized deployment logs"
                onScroll={(e) => {
                  const node = e.currentTarget
                  if (
                    autoScroll &&
                    node.clientHeight &&
                    node.scrollHeight - node.scrollTop - node.clientHeight > 12
                  )
                    followLogs(false)
                }}
                ref={logs}
                className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded !bg-stone-900 p-3 text-xs !text-stone-100"
              >
                {logText(events) || 'Waiting for retained events…'}
              </pre>
            </details>
          </section>
        )}
      </div>
      {status && (
        <DeploymentHistory jobs={status.history} selected={jobId} select={(id) => select(id)} />
      )}
      <section id="storage" className="up-panel up-storage">
        <h2>
          <HardDrive size={19} aria-hidden />
          Storage and maintenance
        </h2>
        {lastCleanup && lastResult && (
          <div className="up-row up-last-cleanup">
            <div>
              <p className="up-muted">
                Last completed cleanup · {when(lastCleanup.finished)} · {lastResult.label}
              </p>
              <strong>{lastResult.change}</strong> on the{' '}
              {lastResult.filesystem === 'Docker' ? 'Docker' : 'deployment'} filesystem
            </div>
            <button onClick={() => select(lastCleanup.id)}>View cleanup result</button>
          </div>
        )}
        {storageAction && feedback}
        {storageAction && submitted && submitted !== lastCleanup?.id && (
          <Notice tone={queued ? 'queued' : 'info'}>
            {queued ? 'Cleanup request recorded. Checking status…' : 'Cleanup request recorded.'}{' '}
            <a className="underline" href="#monitor">
              View progress
            </a>
          </Notice>
        )}
        {status?.capabilities?.includes('storage-retention-v1') ? (
          <StorageRetention
            key={status.capabilities.join(',')}
            gcEnabled={status.capabilities.includes('garbage-collection-v1')}
            retirementEnabled={status.capabilities.includes('phase1-retirement-v1')}
            legacyEnabled={status.capabilities.includes('storage-legacy-v1')}
            busy={locked}
            review={storage?.revision === status.revision ? storage : null}
            clear={() => {
              setStorage(null)
              if (storageAction) {
                setError('')
                setSubmitted('')
              }
            }}
            operate={operate}
          />
        ) : (
          status && (
            <p>
              Detailed storage review requires the storage retention controller. Existing update
              controls remain available.
            </p>
          )
        )}
        <section className="space-y-2 up-limited">
          <h3>Limited build-cache cleanup</h3>
          <p>
            Remove unused dangling build cache older than 48 hours. Docker provides no separate
            estimate for this subset. Running containers, tagged application and rollback images,
            volumes and backups are preserved. Future builds may take longer. Do not run a separate
            manual build during cleanup.
          </p>
          <button
            disabled={
              locked ||
              !status?.capabilities?.includes('build-cache-cleanup-v1') ||
              Boolean(status?.activeJob)
            }
            onClick={() => setConfirmation({ operation: 'CLEAN_BUILD_CACHE' })}
          >
            Review build-cache cleanup
          </button>
          {status && !status.capabilities?.includes('build-cache-cleanup-v1') && (
            <p>
              A one-time host-agent update is required to enable cleanup. See
              docs/APPLICATION_UPDATES.md. Web deployment alone does not update the agent.
            </p>
          )}
        </section>
      </section>
      {confirmation && (
        <dialog
          ref={dialog}
          aria-labelledby="up-confirm"
          onCancel={() => setConfirmation(null)}
          className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 backdrop:bg-black/40"
        >
          <h2 id="up-confirm" className="text-xl font-bold">
            {confirmation.operation === 'START_UPGRADE'
              ? 'Upgrade AxilDB'
              : confirmation.operation === 'CLEAN_BUILD_CACHE'
              ? 'Confirm build-cache cleanup'
              : 'Confirm recovery request'}
          </h2>
          {confirmation.operation !== 'CLEAN_BUILD_CACHE' && (
            <p>
              Current revision: {short(status?.revision)} · Target:{' '}
              {short(
                confirmation.revision ||
                  (confirmation.operation === 'RECONCILE' ? job?.revision : job?.previous)
              )}
            </p>
          )}
          <p>
            {confirmation.operation === 'START_UPGRADE'
              ? 'The host agent will revalidate preflight, build the exact approved revision, create and verify a backup checkpoint, apply required migrations, restart affected application services and verify readiness. AxilDB may be temporarily unavailable.'
              : confirmation.operation === 'CLEAN_BUILD_CACHE'
              ? 'Permanently remove unused dangling Docker build cache older than 48 hours. This does not remove tagged application/rollback images, containers, volumes or backups. It does not bypass preflight or start an upgrade. Future builds may be slower; available-space gains are measured after cleanup.'
              : confirmation.operation === 'ROLLBACK'
              ? 'Restore only the captured previous application images after rechecking unchanged schema history. This does not restore or reverse the database.'
              : 'Verify the target revision, database and proxy readiness before recording an interrupted deployment as completed. No deployment or migration operation is replayed.'}
          </p>
          {confirmation.operation === 'START_UPGRADE' && needsMigrationConsent && (
            <fieldset className="space-y-3 rounded border p-3">
              <p>
                These migrations contain SQL that may remove data, replace constraints or change
                schema behavior. Keyword screening cannot prove safety. A backup is mandatory, but
                it will not be restored automatically. Previous application compatibility is
                unproven.
              </p>
              <label className="flex gap-2">
                <input
                  type="checkbox"
                  checked={migrationConsent}
                  onChange={(event) => setMigrationConsent(event.target.checked)}
                />
                I reviewed the migration SQL and authorize these database changes.
              </label>
              <label className="block">
                Type target revision {short(confirmation.revision)} to approve
                <input
                  className="mt-1 block w-full rounded border p-2"
                  value={typedRevision}
                  onChange={(event) => setTypedRevision(event.target.value)}
                  autoComplete="off"
                />
              </label>
            </fieldset>
          )}
          {invalidConfirmation && (
            <Notice tone="warning">
              The review is no longer current. Cancel and check the installation again.
            </Notice>
          )}
          <div className="flex flex-wrap gap-3">
            <button autoFocus onClick={() => setConfirmation(null)}>
              Cancel
            </button>
            <button
              className={
                confirmation.operation === 'CLEAN_BUILD_CACHE' ? 'up-danger' : 'up-primary'
              }
              disabled={
                busy ||
                invalidConfirmation ||
                (confirmation.operation === 'START_UPGRADE' &&
                  needsMigrationConsent &&
                  (!migrationConsent || typedRevision !== short(confirmation.revision)))
              }
              onClick={confirm}
            >
              {confirmation.operation === 'START_UPGRADE'
                ? 'Start Upgrade'
                : confirmation.operation === 'CLEAN_BUILD_CACHE'
                ? 'Clean older build cache'
                : 'Confirm Recovery'}
            </button>
          </div>
        </dialog>
      )}
    </div>
  )
}
