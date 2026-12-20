'use client'
import { StorageRetention } from '@/components/StorageRetention'
import { DeploymentProgress } from '@/components/DeploymentProgress'
import { requiresMigrationConsent, terminalDeployment } from '@/lib/deployment-progress'
import { Terminal } from 'lucide-react'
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
const short = (value?: string | null) =>
  value ? value.slice(0, 12) : 'Unknown'
async function responseJson(response: Response) {
  const data = await response.json()
  if (!response.ok)
    throw new Error(data.error || 'Deployment connection interrupted.')
  return data
}
export function ApplicationUpdates({ configured, initialJobId = '' }: { configured: boolean; initialJobId?: string }) {
  const [status, setStatus] = useState<DeploymentStatus | null>(null)
  const [storage, setStorage] = useState<StorageReview | null>(null)
  const [update, setUpdate] = useState<UpdateCheck | null>(null)
  const [migrationConsent, setMigrationConsent] = useState(false)
  const [typedRevision, setTypedRevision] = useState('')
  const [preflight, setPreflight] = useState<Preflight | null>(null)
  const needsMigrationConsent = requiresMigrationConsent(preflight, status?.capabilities)
  const [jobId, setJobId] = useState(initialJobId)
  const [events, setEvents] = useState<DeploymentEvent[]>([])
  const cursor = useRef(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [reconnecting, setReconnecting] = useState(false)
  const [connectionLost, setConnectionLost] = useState(false)
  const disconnectedAt = useRef<number | null>(null)
  const [recovery, setRecovery] = useState<RecoveryOptions | null>(null)
  const [autoScroll, setAutoScroll] = useState(true)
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
    const next: DeploymentStatus = await responseJson(
      await fetch(endpoint, { cache: 'no-store', signal })
    )
    if (signal?.aborted) return next
    if (initialJobId && !next.history.some(item => item.id === initialJobId)) {
      const requested: DeploymentJob = await responseJson(await fetch(`${endpoint}?mode=job&jobId=${initialJobId}`, { cache: 'no-store', signal }))
      next.history = [...next.history, requested]
    }
    setStatus(next)
    setReconnecting(false)
    setConnectionLost(false)
    disconnectedAt.current = null
    if (next.checked) setUpdate(next.checked)
    setJobId((old) => {
      const remembered = old || localStorage.getItem('axildb-deployment-job')
      if (old && next.history.some((j) => j.id === old)) return old
      return (
        next.activeJob?.id ||
        (remembered && next.history.some((j) => j.id === remembered)
          ? remembered
          : next.history[0]?.id) ||
        ''
      )
    })
    return next
  }, [initialJobId])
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
        if (!next.activeJob && next.history.length && next.history.every(item => terminalDeployment(item.status))) return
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
  }, [configured, refresh, jobId, job?.status, status?.activeJob?.id])
  useEffect(() => {
    const onFocus = () => { if (configured && terminalDeployment(job?.status) && !status?.activeJob) void refresh().catch(() => setReconnecting(true)) }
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
    if (!jobId) return
    localStorage.setItem('axildb-deployment-job', jobId)
    cursor.current = 0
    setEvents([])
    setRecovery(null)
    let stopped = false
    let stream: EventSource | undefined
    let timer: ReturnType<typeof setTimeout>
    const controller = new AbortController()
    let delay = 1500
    function receive(batch: DeploymentEvent[]) {
      const fresh = batch.filter((e) => e.id > cursor.current)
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
            await fetch(
              `${endpoint}?mode=events&jobId=${jobId}&after=${cursor.current}`,
              { cache: 'no-store', signal: controller.signal }
            )
          )
          if (!stopped) receive(result.events)
        } catch {
          if (!stopped) setReconnecting(true)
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
            const result = await responseJson(await fetch(`${endpoint}?mode=events&jobId=${jobId}&after=${cursor.current}`, { cache: 'no-store', signal: controller.signal }))
            if (stopped) break
            const before = cursor.current
            receive(result.events)
            if (result.events.length < 500 || cursor.current === before) break
          }
        } catch { if (!stopped) setMessage('Retained logs are temporarily unavailable. Download them after connectivity returns.') }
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
    if (autoScroll && logs.current)
      logs.current.scrollTop = logs.current.scrollHeight
  }, [events, autoScroll])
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
  async function operate(
    operation: string,
    fields: Record<string, unknown> = {}
  ) {
    setBusy(true)
    setStorage(null)
    setMessage('')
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
        setMessage(
          result.eligible ? 'Update ready for review.' : 'AxilDB is up to date.'
        )
      }
      if (operation === 'PREFLIGHT') {
        setPreflight(result)
        setMigrationConsent(false)
        setTypedRevision('')
      }
      if (operation === 'STORAGE_REVIEW') setStorage(result)
      if (operation === 'STORAGE_APPLY' || operation === 'CLEAN_BUILD_CACHE') {
        setJobId(result.id)
        localStorage.setItem('axildb-deployment-job', result.id)
        if (operation === 'CLEAN_BUILD_CACHE') localStorage.removeItem('axildb-cache-cleanup-request')
        setPreflight(null)
        setMessage('Cleanup queued. The host agent continues independently. Rerun preflight after completion.')
      }
      if (operation === 'START_UPGRADE') {
        setJobId(result.id)
        localStorage.setItem('axildb-deployment-job', result.id)
        setMessage(
          'Upgrade queued. The host agent continues independently of this browser.'
        )
        localStorage.removeItem('axildb-deployment-request')
      }
      if (operation === 'ROLLBACK' || operation === 'RECONCILE')
        setMessage(
          'Recovery request recorded. Watch the job for the verified result.'
        )
      await refresh()
    } catch (error) {
      if (
        operation === 'START_UPGRADE' &&
        error instanceof Error &&
        /unavailable|interrupted|restarting|timed out|fetch/i.test(
          error.message
        )
      )
        setReconnecting(true)
      setMessage(
        error instanceof Error
          ? error.message
          : 'Could not confirm this request. Reconnect and check the active job before retrying.'
      )
    } finally {
      setBusy(false)
    }
  }
  async function confirm() {
    if (!confirmation) return
    const current = confirmation
    setConfirmation(null)
    if (current.operation === 'CLEAN_BUILD_CACHE') {
      const requestId = localStorage.getItem('axildb-cache-cleanup-request') || crypto.randomUUID()
      localStorage.setItem('axildb-cache-cleanup-request', requestId)
      await operate('CLEAN_BUILD_CACHE', { requestId, confirmed: true })
    } else if (current.operation === 'START_UPGRADE') {
      let requestId = crypto.randomUUID()
      try {
        const saved = JSON.parse(
          localStorage.getItem('axildb-deployment-request') || 'null'
        )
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
    entries
      .map((e) => `${e.timestamp} [${e.stage}] ${e.level} ${e.message}`)
      .join('\n')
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
      result.push(...page.events)
      after = result[result.length - 1].id
      if (page.events.length < 500) break
    }
    return logText(result)
  }
  if (!configured)
    return (
      <div className="rounded-lg border p-5">
        <h2 className="text-xl font-bold">
          Host deployment agent not configured
        </h2>
        <p>
          The first installation requires local host administration. Follow
          docs/APPLICATION_UPDATES.md to install the independent service,
          private socket and backend authentication key. The web application
          cannot install its own host privileges.
        </p>
      </div>
    )
  return (
    <div className="space-y-5 [&_button]:rounded-md [&_button]:border [&_button]:border-stone-300 [&_button]:px-3 [&_button]:py-2 [&_button]:font-semibold [&_button:disabled]:opacity-50">
      {status?.capabilities?.includes('storage-retention-v1') ? (
        <StorageRetention busy={busy || !!status.activeJob} review={storage?.revision === status.revision ? storage : null} clear={() => setStorage(null)} operate={operate} />
      ) : status && <p id="storage">Detailed storage review requires the storage retention controller. Existing update controls remain available.</p>}
      <section className="space-y-2 rounded-lg border p-4">
        <h2 className="text-xl font-bold">Limited build-cache cleanup</h2>
        <p>Remove unused dangling build cache older than 48 hours. Running containers, tagged application and rollback images, volumes and backups are preserved. Future builds may take longer. Do not run a separate manual build during cleanup.</p>
        <button disabled={busy || !status?.capabilities?.includes('build-cache-cleanup-v1') || Boolean(status?.activeJob)} onClick={() => setConfirmation({ operation: 'CLEAN_BUILD_CACHE' })}>Review build-cache cleanup</button>
        {status && !status.capabilities?.includes('build-cache-cleanup-v1') && <p>A one-time host-agent update is required to enable cleanup. See docs/APPLICATION_UPDATES.md. Web deployment alone does not update the agent.</p>}
      </section>
      {status && !status.capabilities?.includes('migration-sql-review-v1') && (
        <p role="status" className="rounded border p-3">
          The host agent needs a one-time update to support migration SQL review
          in this interface. Existing deployment operations remain available.
          See docs/APPLICATION_UPDATES.md.
        </p>
      )}
      {reconnecting && !job && (
        <p role="status" className="deployment-connection rounded-lg p-3">
          AxilDB may be restarting with the updated application. Connection will
          resume automatically. A lost connection does not mean the deployment
          failed.
        </p>
      )}
      <p role="status">{busy ? 'Contacting the deployment agent…' : message}</p>
      <section className="space-y-3 rounded-lg border p-4">
        <h2 className="text-xl font-bold">Current installation</h2>
        <dl className="grid gap-2 sm:grid-cols-2">
          <div>
            <dt>Current revision</dt>
            <dd className="break-all font-mono">
              {status?.revision ? short(status.revision) : 'Waiting for agent'}
            </dd>
          </div>
          <div>
            <dt>Release channel</dt>
            <dd>{status?.branch || 'Unknown'}</dd>
          </div>
          <div>
            <dt>Health</dt>
            <dd>
              {status?.health.status || 'Checking'}
              {status?.health.message && <p>{status.health.message}</p>}
            </dd>
          </div>
          <div>
            <dt>Deployed</dt>
            <dd>
              {status?.deployedAt
                ? new Date(status.deployedAt).toLocaleString()
                : 'Not recorded'}
            </dd>
          </div>
          <div>
            <dt>Last successful upgrade</dt>
            <dd>
              {status?.lastSuccessfulUpgrade
                ? `${short(status.lastSuccessfulUpgrade.revision)} · ${new Date(status.lastSuccessfulUpgrade.finished!).toLocaleString()}`
                : 'None recorded'}
            </dd>
          </div>
          <div>
            <dt>Active job</dt>
            <dd>
              {status?.activeJob
                ? `${status.activeJob.stage} · ${status.activeJob.status}`
                : 'None'}
            </dd>
          </div>
        </dl>
        <button
          disabled={busy || Boolean(status?.activeJob)}
          onClick={() => operate('CHECK_UPDATES')}
        >
          Check for Updates
        </button>
      </section>
      {update && (
        <section className="space-y-3 rounded-lg border p-4">
          <h2 className="text-xl font-bold">
            {update.eligible && status?.revision !== update.revision
              ? 'Available update'
              : 'AxilDB is up to date'}
          </h2>
          <p>
            Current: {short(status?.revision || update.current)} · Target:{' '}
            <span className="break-all font-mono">{update.revision}</span> ·{' '}
            {update.ahead} commits ·{' '}
            {update.fastForward ? 'Fast-forward' : 'Diverged'} ·{' '}
            {update.clean ? 'Clean working tree' : 'Working tree modified'}
          </p>
          <ul className="list-disc pl-5">
            {update.commits.map((commit) => (
              <li key={commit.revision}>
                {short(commit.revision)} · {commit.subject}
              </li>
            ))}
          </ul>
          {update.eligible && status?.revision !== update.revision && (
            <button
              disabled={busy || Boolean(status?.activeJob)}
              onClick={() =>
                operate('PREFLIGHT', { revision: update.revision })
              }
            >
              Run Preflight
            </button>
          )}
        </section>
      )}
      {preflight && (
        <section className="space-y-3 rounded-lg border p-4">
          <h2 className="text-xl font-bold">Preflight checks</h2>
          {preflight.reviewable && !preflight.ready && <p role="status">Infrastructure checks passed. Review the migration SQL and approve its database risks before starting.</p>}
          <div className="overflow-hidden rounded-lg border">
            <table className="preflight-results w-full table-fixed text-left text-sm">
              <caption className="sr-only">Deployment preflight check results</caption>
              <thead className="bg-stone-100/60">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">Check</th>
                  <th scope="col" className="w-24 px-3 py-3 text-center font-semibold">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {preflight.checks.map((check) => (
                  <tr key={check.name}>
                    <th scope="row" className="break-words px-4 py-3 align-top font-medium">
                      {check.name}
                      {check.message && (
                        <p className={`mt-1 whitespace-pre-wrap break-words text-sm font-normal ${check.ok ? 'text-stone-600' : 'preflight-failure-detail'}`}>
                          {check.message}
                        </p>
                      )}
                    </th>
                    <td className="px-3 py-3 text-center align-top">
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold ${check.ok ? 'preflight-pass' : 'preflight-fail'}`}>
                        <span aria-hidden="true">{check.ok ? '✓' : '✕'}</span>
                        {check.ok ? 'Pass' : 'Fail'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            {preflight.migrations.length
              ? `${preflight.migrations.length} new migrations require deployment. Schema compatibility with the previous application is unproven; automatic database rollback is unavailable.`
              : 'No new migration files.'}
          </p>
          <ul>
            {preflight.migrations.map((file) => (
              <li key={file} className="break-all font-mono text-sm">
                {file}
              </li>
            ))}
          </ul>
          {preflight.migrationReview?.files.map((file) => (
            <details key={file.path} className="rounded border p-3">
              <summary className="cursor-pointer break-all">
                {file.path}
                {file.requiresApproval
                  ? ' · Database risk review required'
                  : ''}
              </summary>
              <p className="text-xs break-all">Git blob: {file.blob}</p>
              <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs">
                {file.sql}
              </pre>
            </details>
          ))}
          <button
            disabled={
              busy ||
              !(preflight.ready || preflight.reviewable) ||
              preflight.revision !== update?.revision ||
              Boolean(status?.activeJob)
            }
            onClick={() =>
              setConfirmation({
                operation: 'START_UPGRADE',
                revision: preflight.revision,
              })
            }
          >
            Review Upgrade
          </button>
        </section>
      )}
      {job && (
        <section className="space-y-3 rounded-lg border p-4">
          {(job.data.kind === 'BUILD_CACHE_CLEANUP' || job.data.kind === 'STORAGE_RETENTION') ? <div className="space-y-2" role="status">
            <h2 className="text-xl font-bold">{job.data.kind === 'STORAGE_RETENTION' ? 'Storage cleanup' : 'Build-cache cleanup'} · {job.status.replaceAll('_', ' ')}</h2>
            <p>{job.status === 'QUEUED' ? 'Waiting for the independent host worker.' : job.status === 'RUNNING' ? 'Applying the reviewed cleanup…' : job.data.error || 'Cleanup finished. Rerun preflight before upgrading.'}</p>
            {job.data.cacheCleanup && <p>{job.data.kind === 'STORAGE_RETENTION' ? `${job.data.cacheCleanup.policy} · ${job.data.cacheCleanup.policy === 'build' ? 'All unused build cache' : `${job.data.cacheCleanup.removed} removed · ${job.data.cacheCleanup.days} days retained`} · Available space` : 'Docker filesystem available:'} {(job.data.cacheCleanup.beforeAvailableBytes / 1024 ** 3).toFixed(2)} GiB before → {(job.data.cacheCleanup.afterAvailableBytes / 1024 ** 3).toFixed(2)} GiB after. Observed change: {(job.data.cacheCleanup.availableDeltaBytes / 1024 ** 3).toFixed(2)} GiB. Concurrent writes can affect this measurement.</p>}
          </div> : <DeploymentProgress key={job.id} job={job} events={events} reconnecting={reconnecting} connectionLost={connectionLost} />}
          {job.data.recoveryResult && <p>{job.data.recoveryResult}</p>}
          {job.status === 'RECOVERY_REQUIRED' && (
            <div className="space-y-2 rounded bg-amber-50 p-3">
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
                disabled={busy || !recovery?.applicationRollback}
                onClick={() =>
                  setConfirmation({ operation: 'ROLLBACK', jobId: job.id })
                }
              >
                Review Application-only Recovery
              </button>
              <button
                disabled={
                  busy ||
                  job.data.migrationStatus === 'MAY_HAVE_PARTIALLY_COMMITTED'
                }
                onClick={() =>
                  setConfirmation({ operation: 'RECONCILE', jobId: job.id })
                }
              >
                Verify and Reconcile Running Target
              </button>
              <p>
                Database restore is a separate explicitly authorized host
                operation. See{' '}
                <a className="underline" href="/server/migrations">
                  Migration and restore management
                </a>
                .
              </p>
            </div>
          )}
          <details id="deployment-logs" open={Boolean(job.data.error)} className="deployment-log-section">
            <summary className="cursor-pointer font-semibold"><Terminal className="mr-2 inline-block" size={16} aria-hidden="true" />Detailed deployment logs</summary>
            <p className="mt-1 text-xs text-stone-600">Full output remains available for troubleshooting.</p>
            <div className="my-2 flex flex-wrap gap-3">
              <label>
                <input
                  type="checkbox"
                  checked={autoScroll}
                  onChange={(event) => setAutoScroll(event.target.checked)}
                />{' '}
                Auto-scroll
              </label>
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(await allLogs())
                    setMessage('Sanitized logs copied.')
                  } catch {
                    setMessage('Could not copy logs. Use download instead.')
                  }
                }}
              >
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
                    setMessage('Logs unavailable. Reconnect and try again.')
                  }
                }}
              >
                Download sanitized logs
              </button>
            </div>
            <p className="text-xs">
              Latest {events.length} entries shown. Download includes all
              retained entries.
            </p>
            <pre
              ref={logs}
              className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded !bg-stone-900 p-3 text-xs !text-stone-100"
            >
              {logText(events) || 'Waiting for retained events…'}
            </pre>
          </details>
        </section>
      )}
      <section className="space-y-3 rounded-lg border p-4">
        <h2 className="text-xl font-bold">Deployment history</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                {['Date', 'Target', 'Administrator', 'Status', 'Details'].map(
                  (name) => (
                    <th key={name} className="p-2">
                      {name}
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody>
              {status?.history.map((item) => (
                <tr key={item.id}>
                  <td className="p-2">
                    {new Date(item.created).toLocaleString()}
                  </td>
                  <td className="p-2 font-mono">{item.data.kind === 'STORAGE_RETENTION' ? 'Storage cleanup' : item.data.kind === 'BUILD_CACHE_CLEANUP' ? 'Build-cache cleanup' : short(item.revision)}</td>
                  <td className="p-2">{item.actor}</td>
                  <td className="p-2">{item.status.replaceAll('_', ' ')}</td>
                  <td className="p-2">
                    <button onClick={() => setJobId(item.id)}>View job</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {confirmation && (
        <dialog
          ref={dialog}
          onCancel={() => setConfirmation(null)}
          className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 backdrop:bg-black/40"
        >
          <h2 className="text-xl font-bold">
            {confirmation.operation === 'START_UPGRADE'
              ? 'Upgrade AxilDB'
              : confirmation.operation === 'CLEAN_BUILD_CACHE' ? 'Confirm build-cache cleanup' : 'Confirm recovery request'}
          </h2>
          {confirmation.operation !== 'CLEAN_BUILD_CACHE' && <p>
            Current revision: {short(status?.revision)} · Target:{' '}
            {short(confirmation.revision || job?.previous)}
          </p>}
          <p>
            {confirmation.operation === 'START_UPGRADE'
              ? 'The host agent will revalidate preflight, create and verify a backup checkpoint, build the exact approved revision, apply required migrations, restart affected application services and verify readiness. AxilDB may be temporarily unavailable.'
              : confirmation.operation === 'CLEAN_BUILD_CACHE' ? 'Permanently remove unused dangling Docker build cache older than 48 hours. This does not remove tagged application/rollback images, containers, volumes or backups. It does not bypass preflight or start an upgrade. Future builds may be slower; available-space gains are measured after cleanup.'
              : confirmation.operation === 'ROLLBACK'
                ? 'Restore only the captured previous application images after rechecking unchanged schema history. This does not restore or reverse the database.'
                : 'Verify the target revision, database and proxy readiness before recording an interrupted deployment as completed. No deployment or migration operation is replayed.'}
          </p>
          {confirmation.operation === 'START_UPGRADE' &&
            needsMigrationConsent && (
              <fieldset className="space-y-3 rounded border p-3">
                <p>
                  These migrations contain SQL that may remove data, replace
                  constraints or change schema behavior. Keyword screening
                  cannot prove safety. A backup is mandatory, but it will not be
                  restored automatically. Previous application compatibility is
                  unproven.
                </p>
                <label className="flex gap-2">
                  <input
                    type="checkbox"
                    checked={migrationConsent}
                    onChange={(event) =>
                      setMigrationConsent(event.target.checked)
                    }
                  />
                  I reviewed the migration SQL and authorize these database
                  changes.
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
          <div className="flex gap-3">
            <button autoFocus onClick={() => setConfirmation(null)}>
              Cancel
            </button>
            <button
              disabled={
                busy ||
                (confirmation.operation === 'START_UPGRADE' &&
                  needsMigrationConsent &&
                  (!migrationConsent ||
                    typedRevision !== short(confirmation.revision)))
              }
              onClick={confirm}
            >
              {confirmation.operation === 'START_UPGRADE'
                ? 'Start Upgrade'
                : confirmation.operation === 'CLEAN_BUILD_CACHE' ? 'Clean older build cache' : 'Confirm Recovery'}
            </button>
          </div>
        </dialog>
      )}
    </div>
  )
}
