'use client'

import { useState } from 'react'
import type { StorageReview } from '@/lib/deployment-agent'

const policies = {
  build: 'All unused Docker build cache',
  scanner: 'Old scanner database copies',
  images: 'Retired deployment image tags',
}
const gib = (bytes: number) => `${(bytes / 2 ** 30).toFixed(2)} GiB`

export function StorageRetention({
  review,
  busy,
  operate,
  clear,
}: {
  review: StorageReview | null
  busy: boolean
  operate: (op: string, fields: Record<string, unknown>) => Promise<void>
  clear: () => void
}) {
  const [policy, setPolicy] = useState<keyof typeof policies>('build')
  const [days, setDays] = useState(30)
  const [confirmed, setConfirmed] = useState(false)
  function reset() {
    clear()
    setConfirmed(false)
  }
  return (
    <section id="storage" className="space-y-4 rounded-lg border p-4">
      <h2 className="text-xl font-bold">
        Server storage and deployment retention
      </h2>
      <p>
        Review one cleanup at a time. No automatic deletion. Allow active builds
        and maintenance to finish first.
      </p>
      <fieldset disabled={busy} className="flex flex-wrap items-end gap-3">
        <label>
          Cleanup scope
          <select
            className="mt-1 block max-w-full"
            value={policy}
            onChange={(e) => {
              reset()
              setPolicy(e.target.value as keyof typeof policies)
            }}
          >
            {Object.entries(policies).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {policy !== 'build' && (
          <label>
            Keep at least
            <select
              className="mt-1 block"
              value={days}
              onChange={(e) => {
                reset()
                setDays(Number(e.target.value))
              }}
            >
              {[7, 30, 90].map((d) => (
                <option key={d} value={d}>
                  {d} days
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          onClick={() => {
            reset()
            void operate('STORAGE_REVIEW', { policy, days })
          }}
        >
          Review storage
        </button>
      </fieldset>
      {review && review.policy === policy && review.days === days && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-md border p-3">
              <h3 className="font-bold">Deployment filesystem</h3>
              <p>
                {gib(review.state.available)} available of{' '}
                {gib(review.state.total)}
              </p>
              <p role="status">
                {review.state.available <= 24 * 2 ** 30
                  ? 'Low space. Web upgrades require more than 24 GiB free.'
                  : 'Above the 24 GiB minimum. Run preflight before upgrading.'}
              </p>
              <p>
                {review.sameDevice
                  ? 'Docker reports the same filesystem.'
                  : `Docker directory has ${gib(
                      review.docker.available
                    )} available separately.`}
              </p>
            </div>
            <div className="rounded-md border p-3">
              <h3 className="font-bold">Deployment history</h3>
              <p>
                {review.completed} successful records across{' '}
                {review.deployments} workspaces
              </p>
              <p>{gib(review.scannerBytes)} in scanner database copies</p>
              <p>{review.legacyImages} distinct legacy images preserved</p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="text-left font-semibold">
                Docker storage estimates
              </caption>
              <thead>
                <tr>
                  {['Category', 'Active / total', 'Size', 'Reclaimable'].map(
                    (h) => (
                      <th key={h} className="p-2">
                        {h}
                      </th>
                    )
                  )}
                </tr>
              </thead>
              <tbody>
                {review.rows.map((row) => (
                  <tr key={row.Type} className="border-t">
                    <th className="p-2">{row.Type}</th>
                    <td>
                      {row.Active} / {row.TotalCount}
                    </td>
                    <td>{row.Size}</td>
                    <td>{row.Reclaimable}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-sm">
            Docker counts shared layers. Totals can overlap, and reclaimable
            space includes protected images. Actual free space is measured after
            cleanup.
          </p>
          <div className="space-y-3 rounded-lg border p-3">
            <h3 className="font-bold">{policies[policy]}</h3>
            {policy === 'build' ? (
              <p>
                Docker will remove all build cache unused at execution time,
                including recent entries. Future builds may take longer.
              </p>
            ) : (
              <>
                <p>
                  Keep the latest {review.floor} successful deployments,
                  deployments from the last {days} days, incomplete runs, active
                  and recovery references, and images used by stopped
                  containers.
                </p>
                <p>
                  {review.targets.length} selected of {review.eligible} eligible
                  {review.selectedBytes !== null
                    ? ` · ${gib(review.selectedBytes)} allocated`
                    : ' · Retired tags may require a rebuild to restore'}
                  . Each review covers up to 60 items.
                </p>
                {review.targets.length > 0 && (
                  <details>
                    <summary>Review exact selection</summary>
                    <ul className="max-h-60 overflow-auto break-all font-mono text-xs">
                      {review.targets.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </>
            )}
            <p>
              Backups, volumes, containers, scan reports, software inventories
              and deployment manifests stay in place.
            </p>
            {(policy === 'build' || review.targets.length > 0) && (
              <>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  I approve permanent removal within this scope and confirm no
                  other builds are running.
                </label>
                <button
                  disabled={!confirmed || busy}
                  onClick={() => {
                    reset()
                    void operate('STORAGE_APPLY', {
                      approval: review.approval,
                      requestId: crypto.randomUUID(),
                      confirmed: true,
                    })
                  }}
                >
                  Run reviewed cleanup
                </button>
                <button disabled={busy} onClick={reset}>
                  Cancel
                </button>
                <p className="text-sm">
                  Review expires after ten minutes. Rerun preflight after
                  cleanup.
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
