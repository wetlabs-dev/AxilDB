'use client'

import { useEffect, useState } from 'react'
import type { StorageReview } from '@/lib/deployment-agent'

import { cleanupPreview, policies, storageAmount } from '@/lib/cleanup-amounts'

export function StorageRetention({
  review,
  busy,
  legacyEnabled,
  operate,
  clear,
}: {
  review: StorageReview | null
  busy: boolean
  legacyEnabled: boolean
  operate: (op: string, fields: Record<string, unknown>) => Promise<void>
  clear: () => void
}) {
  const [policy, setPolicy] = useState<keyof typeof policies>('build')
  const [days, setDays] = useState(30)
  const [confirmed, setConfirmed] = useState(false)
  const preview = review && cleanupPreview(review)
  const legacy = policy === 'legacy'
  const legacyImages = new Set(Object.values(review?.legacyIds ?? {})).size
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    setConfirmed(false)
    setExpired(false)
    if (!review?.expires) return
    const timer = setTimeout(
      () => setExpired(true),
      Math.max(0, review.expires * 1000 - Date.now())
    )
    return () => clearTimeout(timer)
  }, [review])
  function reset() {
    clear()
    setConfirmed(false)
  }
  return (
    <section className="space-y-3">
      <h3>Deployment retention</h3>
      <p>
        Review one cleanup at a time. No automatic deletion. Allow active builds and maintenance to
        finish first.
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
            {Object.entries(policies)
              .filter(([key]) => key !== 'legacy' || legacyEnabled)
              .map(([key, label]) => (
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
      <p className="up-muted">
        {policy === 'build'
          ? 'Includes recent unused layers. The next build may take longer.'
          : legacy
          ? 'Review images saved by the original updater. Removing their tags permanently retires those local copies. Check that you have a current, verified recovery copy first.'
          : policy === 'images'
          ? 'Only Phase II deployment tags qualify here. Legacy Docker images are reviewed separately.'
          : 'Remove eligible scanner database copies while keeping scan reports.'}
      </p>
      {!legacyEnabled && (
        <p className="up-muted">
          Legacy images are protected. Reviewing them for cleanup requires the legacy image
          controller upgrade.
        </p>
      )}
      {expired && review && (
        <p role="alert">Review expired. Review storage again before approving removal.</p>
      )}
      {review &&
        preview &&
        !expired &&
        review.policy === policy &&
        review.days === days &&
        (!legacy || legacyEnabled) && (
          <div className="space-y-3">
            <div className="up-notice" data-tone={preview.empty ? 'neutral' : 'info'} role="status">
              <div>
                <h3>{preview.amount}</h3>
                <p>{preview.detail}</p>
                {policy === 'build' && (
                  <p>
                    To check for removable image tags, choose “Retired deployment image tags” and
                    review again.
                  </p>
                )}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-md border p-3">
                <h3 className="font-bold">Deployment filesystem</h3>
                <p>
                  {storageAmount(review.state.available)} available of{' '}
                  {storageAmount(review.state.total)}
                </p>
                <p
                  role="status"
                  className="up-notice"
                  data-tone={review.state.available <= 24 * 2 ** 30 ? 'warning' : 'good'}
                >
                  {review.state.available <= 24 * 2 ** 30
                    ? 'Low space. Web upgrades require more than 24 GiB free.'
                    : 'Above the 24 GiB minimum. Run preflight before upgrading.'}
                </p>
                <p>
                  {review.sameDevice
                    ? 'Docker reports the same filesystem.'
                    : `Docker directory has ${storageAmount(
                        review.docker.available
                      )} available separately.`}
                </p>
              </div>
              <div className="rounded-md border p-3">
                <h3 className="font-bold">Retained deployments</h3>
                <p>
                  {review.completed} successful records across {review.deployments} workspaces
                </p>
                <p>{storageAmount(review.scannerBytes)} in scanner database copies</p>
                <p>
                  {review.legacyImages} distinct legacy images {legacy ? 'found' : 'preserved'}
                </p>
                {legacy && (
                  <p>
                    {legacyImages} selected · {review.legacyImages - legacyImages} kept in this
                    batch
                  </p>
                )}
              </div>
            </div>
            <details>
              <summary>Docker inventory · all categories</summary>
              <p className="text-sm">
                Docker’s reclaimable estimates cover the entire host. They include protected images
                and shared layers. Totals can overlap. Use the selection above to review this
                cleanup.
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <caption className="text-left font-semibold">Docker storage estimates</caption>
                  <thead>
                    <tr>
                      {['Category', 'Active / total', 'Size', 'Docker reclaimable'].map((h) => (
                        <th key={h} className="p-2">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {review.rows.map((row) => (
                      <tr key={row.Type} className="border-t">
                        <th className="p-2">{row.Type}</th>
                        <td data-label="Active / total">
                          {row.Active} / {row.TotalCount}
                        </td>
                        <td data-label="Size">{row.Size}</td>
                        <td data-label="Docker reclaimable">{row.Reclaimable}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
            <div className="space-y-3 rounded-lg border p-3">
              <h3 className="font-bold">{policies[policy]}</h3>
              {policy !== 'build' && (
                <>
                  {legacy ? (
                    <p>
                      Keep at least {review.floor} complete legacy recovery sets, the last {days}{' '}
                      days of deployments, Phase I fallback images and all container references,
                      including stopped containers. Images with unknown tags or insufficient history
                      stay in place.
                    </p>
                  ) : (
                    <p>
                      Keep the latest {review.floor} successful deployments, deployments from the
                      last {days} days, incomplete runs, active and recovery references, and images
                      used by stopped containers.
                    </p>
                  )}
                  <p>
                    {review.targets.length} selected of {review.eligible} eligible
                    {(policy === 'images' || legacy) &&
                      ' · Retired tags may require a rebuild to restore'}
                    . Each review covers up to 60 items.
                  </p>
                  {review.targets.length > 0 && (
                    <details>
                      <summary>Review exact selection</summary>
                      {legacy && (
                        <p className="text-sm">Tags are grouped by their full Docker image ID.</p>
                      )}
                      <ul className="max-h-60 overflow-auto break-all font-mono text-xs">
                        {review.targets.map((item, index) => (
                          <li key={item}>
                            {legacy &&
                              (index === 0 ||
                                review.legacyIds?.[item] !==
                                  review.legacyIds?.[review.targets[index - 1]]) && (
                                <strong className="mt-2 block">{review.legacyIds?.[item]}</strong>
                              )}
                            {item}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              )}
              <p>
                Backups, volumes, containers, scan reports, software inventories and deployment
                manifests stay in place.
              </p>
              {!preview.empty && (
                <>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={confirmed}
                      onChange={(e) => setConfirmed(e.target.checked)}
                    />
                    <span>
                      {legacy &&
                        'I have a verified recovery copy and have reviewed the selected legacy tags. '}
                      I approve permanent removal within this scope and confirm no other builds are
                      running.
                    </span>
                  </label>
                  <button
                    className="up-danger"
                    disabled={!confirmed || busy || expired}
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
                  </button>{' '}
                  <button disabled={busy} onClick={reset}>
                    Cancel
                  </button>
                  <p className="text-sm">
                    Review expires after ten minutes. Rerun preflight after cleanup.
                  </p>
                </>
              )}
            </div>
          </div>
        )}
    </section>
  )
}
