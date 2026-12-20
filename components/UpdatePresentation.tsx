'use client'
import { useState, type ReactNode } from 'react'
import {
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  Clock3,
  Copy,
  History,
  Info,
  LoaderCircle,
  TriangleAlert,
} from 'lucide-react'
import type { DeploymentJob } from '@/lib/deployment-agent'
import { deploymentStatusLabel, maintenance } from '@/lib/deployment-progress'

export const short = (value?: string | null) => value?.slice(0, 12) || 'Unknown'
export function when(value?: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Not recorded'
  return (
    <time dateTime={value}>
      {new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
    </time>
  )
}
export function elapsed(job: DeploymentJob, now?: number | null) {
  const end = job.finished ? Date.parse(job.finished) : now
  if (!job.started || !end) return '—'
  const seconds = Math.floor((end - Date.parse(job.started)) / 1000)
  if (!Number.isFinite(seconds) || seconds < 0) return '—'
  return seconds < 60 ? seconds + 's' : Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's'
}
const icons = {
  good: CheckCircle2,
  bad: CircleAlert,
  warning: TriangleAlert,
  info: Info,
  busy: LoaderCircle,
  queued: Clock3,
  neutral: CircleDashed,
}
export type Tone = keyof typeof icons
export function Notice({ tone = 'info', children }: { tone?: Tone; children: ReactNode }) {
  const Icon = icons[tone]
  return (
    <div className="up-notice" data-tone={tone} role={tone === 'bad' ? 'alert' : 'status'}>
      <Icon size={18} aria-hidden className={tone === 'busy' ? 'deployment-spinner' : ''} />
      <div>{children}</div>
    </div>
  )
}
export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  const Icon = icons[tone]
  return (
    <span className="up-badge" data-tone={tone}>
      <Icon size={14} aria-hidden />
      {children}
    </span>
  )
}
export function JobBadge({ job }: { job: DeploymentJob }) {
  const tone: Tone = ['COMPLETED', 'CLEANED'].includes(job.status)
    ? 'good'
    : ['FAILED', 'RECOVERY_REQUIRED', 'CLEANUP_FAILED'].includes(job.status)
    ? 'bad'
    : job.status === 'RECOVERED'
    ? 'warning'
    : job.status === 'QUEUED'
    ? 'queued'
    : job.status === 'RUNNING'
    ? 'busy'
    : 'neutral'
  return <Badge tone={tone}>{deploymentStatusLabel(job.status)}</Badge>
}
export function Identifiers({
  items,
  title = 'Technical details',
}: {
  items: [string, string | null | undefined][]
  title?: string
}) {
  const [copied, setCopied] = useState('')
  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(label + ' copied.')
    } catch {
      setCopied('Could not copy. Select the text to copy it manually.')
    }
  }
  return (
    <details className="deployment-details">
      <summary>{title}</summary>
      <dl>
        {items.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="flex items-center gap-2">
              <code className="min-w-0 flex-1 break-all text-xs">{value || 'Not recorded'}</code>
              {value && (
                <button
                  className="deployment-copy"
                  aria-label={'Copy ' + label.toLowerCase()}
                  onClick={() => copy(label, value)}
                >
                  <Copy size={15} aria-hidden />
                </button>
              )}
            </dd>
          </div>
        ))}
      </dl>
      <p role="status">{copied}</p>
    </details>
  )
}

export function DeploymentHistory({
  jobs,
  selected,
  select,
}: {
  jobs: DeploymentJob[]
  selected: string
  select: (id: string) => void
}) {
  const [page, setPage] = useState(0)
  const count = 8
  const pages = Math.ceil(jobs.length / count)
  const current = Math.min(page, Math.max(0, pages - 1))
  return (
    <details className="up-panel up-history">
      <summary>
        <History aria-hidden size={18} />
        Deployment history <span className="up-muted">({jobs.length})</span>
      </summary>
      {!jobs.length ? (
        <p>No jobs recorded.</p>
      ) : (
        <>
          <table>
            <caption className="sr-only">Recent deployment and maintenance jobs</caption>
            <thead>
              <tr>
                {['Requested', 'Operation', 'Administrator', 'Status', 'Elapsed', 'Details'].map(
                  (label) => (
                    <th scope="col" key={label}>
                      {label}
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody>
              {jobs.slice(current * count, (current + 1) * count).map((job) => (
                <tr key={job.id} aria-current={job.id === selected ? 'true' : undefined}>
                  <td data-label="Requested">{when(job.created)}</td>
                  <td data-label="Operation">
                    {maintenance(job) || (
                      <>
                        Upgrade <code>{short(job.revision)}</code>
                      </>
                    )}
                  </td>
                  <td data-label="Administrator">{job.actorLabel || 'Unknown account'}</td>
                  <td data-label="Status">
                    <JobBadge job={job} />
                  </td>
                  <td data-label="Elapsed">{elapsed(job)}</td>
                  <td>
                    <button onClick={() => select(job.id)}>View job</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pages > 1 && (
            <div className="up-row mt-3">
              <button onClick={() => setPage(current - 1)} disabled={!current}>
                Previous
              </button>
              <span role="status">
                Page {current + 1} of {pages}
              </span>
              <button disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>
                Next
              </button>
            </div>
          )}
        </>
      )}
    </details>
  )
}
