'use client'

import { useEffect, useState } from 'react'
import type { StorageReview } from '@/lib/deployment-agent'

import { cleanupPreview, policies, storageAmount } from '@/lib/cleanup-amounts'

export function StorageRetention({
  review,
  busy,
  gcEnabled,
  legacyEnabled,
  retirementEnabled,
  operate,
  clear,
}: {
  review: StorageReview | null
  busy: boolean
  gcEnabled: boolean
  legacyEnabled: boolean
  retirementEnabled: boolean
  operate: (op: string, fields: Record<string, unknown>) => Promise<void>
  clear: () => void
}) {
  const [policy, setPolicy] = useState<keyof typeof policies>(gcEnabled ? 'gc' : 'build')
  const [days, setDays] = useState(30)
  const [confirmed, setConfirmed] = useState(false)
  const preview = review && cleanupPreview(review)
  const collecting = policy === 'gc'
  const legacy = policy === 'legacy'
  const containers = policy === 'containers'
  const phrase = collecting
    ? 'COLLECT GARBAGE'
    : containers
    ? 'RETIRE PHASE I CONTAINERS'
    : policy === 'phase1'
    ? 'RETIRE PHASE I IMAGES'
    : ''
  const [typed, setTyped] = useState('')
  const [verified, setVerified] = useState(false)
  const legacyImages = new Set(Object.values(review?.legacyIds ?? {})).size
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    setConfirmed(false)
    setVerified(false)
    setTyped('')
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
    setVerified(false)
    setTyped('')
  }
  return (
    <section className="space-y-3">
      <h3>{gcEnabled ? 'Garbage collection' : 'Deployment retention'}</h3>
      <p>
        {gcEnabled
          ? 'Review storage across the server. Collect retired deployment images, scanner files and build archives in one job, or choose a narrower scope.'
          : 'Combined garbage collection requires the updated host controller. Individual reviews are still available.'}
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
              .filter(([key]) =>
                key === 'gc' ? gcEnabled : key === 'legacy'
                  ? legacyEnabled
                  : !['phase1', 'containers'].includes(key) || retirementEnabled
              )
              .map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
          </select>
        </label>
        {policy !== 'build' && !phrase && (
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
            void operate('STORAGE_REVIEW', { policy, days: collecting ? 0 : days })
          }}
        >
          {collecting ? 'Review garbage collection' : 'Review storage'}
        </button>
      </fieldset>
      <p className="up-muted">
        {collecting
          ? 'Keep the latest three complete deployment sets or the higher configured minimum, plus active and rollback references. No age cutoff. Wait for other builds to finish.'
          : policy === 'build'
          ? 'Includes recent unused layers. The next build may take longer.'
          : containers
          ? 'Retire only stopped Phase I application and worker containers. Review images separately afterward. Phase II remains the supported recovery target.'
          : policy === 'phase1'
          ? 'Review Phase I application and worker tags and the original rollback aliases. For images still in use, review stopped Phase I containers first.'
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
        review.days === (collecting ? 0 : days) &&
        (!legacy || legacyEnabled) &&
        (collecting ? gcEnabled : !phrase || retirementEnabled) && (
          <div className="space-y-3">
            <div className="up-notice" data-tone={preview.empty ? 'neutral' : 'info'} role="status">
              <div>
                <h3>{preview.amount}</h3>
                <p>{preview.detail}</p>
                {policy === 'build' && (
                  <p>Review each image generation separately to see which tags can be removed.</p>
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
                  {review.phase1Images == null ? (
                    <>{review.legacyImages} legacy images preserved</>
                  ) : (
                    <>
                      Legacy · {review.legacyImages} images
                      <br />
                      Phase I · {review.phase1Images} images
                      <br />
                      Phase II · {review.phase2Images} images
                    </>
                  )}
                </p>
                {(legacy || policy === 'phase1') && (
                  <p>
                    {legacyImages} selected ·{' '}
                    {(legacy ? review.legacyImages : review.phase1Images ?? 0) - legacyImages} kept
                    in this batch
                  </p>
                )}
              </div>
            </div>
            {collecting && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-md border p-3">
                  <h3>Selected for removal</h3>
                  <p>{review.selectedSets} complete deployment sets · {review.legacyTags} legacy tags</p>
                  <p>{review.fileCount} temporary files · {storageAmount(review.selectedBytes ?? 0)}</p>
                  <p>Keeping {review.retainedSets} of {review.completeSets} complete sets. Minimum {review.floor}.</p>
                </div>
                <div className="rounded-md border p-3">
                  <h3>Separate approvals</h3>
                  <p><a className="underline" href="/server#backup-storage">Backup storage</a> · {review.application?.backups
                    ? storageAmount(review.application.backups.bytes) + ' · ' + review.application.backups.pending + ' pending cleanup'
                    : 'Inventory unavailable'}</p>
                  <p><a className="underline" href="/server/orphaned-images">Orphaned uploads</a> · {review.application?.uploads
                    ? review.application.uploads.count + ' for review · ' + storageAmount(review.application.uploads.bytes)
                    : 'Inventory unavailable'}</p>
                  <p>Shared build cache and Phase I retirement require their own scope. No data files are selected here.</p>
                </div>
              </div>
            )}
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
                        <td data-label="Docker reclaimable">{row.Reclaimable.startsWith('-') ? 'Unavailable' : row.Reclaimable}</td>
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
                  {collecting ? (
                    <p>Only confirmed, superseded releases qualify. Unfinished work, unknown aliases and images used by any container stay protected. The original updater keeps its own recovery sets.</p>
                  ) : phrase ? (
                    <p>
                      Only records verified against the original cutover qualify. Keep the active
                      Phase II deployment, its rollback images and at least {review.floor} complete
                      Phase II release sets. Database and infrastructure resources stay protected.
                    </p>
                  ) : legacy ? (
                    <p>
                      Keep at least {review.floor} complete legacy recovery sets, the last {days}{' '}
                      days of deployments and all container references, including stopped
                      containers. Images with unknown tags or insufficient history stay in place.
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
                    {(policy === 'images' || legacy || policy === 'phase1') &&
                      ' · Retired tags may require a rebuild to restore'}
                    .{collecting ? ' Whole groups only. Review again if more items remain.' : ' Each review covers up to 60 items.'}
                  </p>
                  {review.protections && Object.keys(review.protections).length > 0 && (
                    <details open={!!phrase && !collecting}>
                      <summary>Protected resources</summary>
                      {Object.entries(review.protections).map(([reason, group]) => (
                        <div key={reason} className="my-2">
                          <p>
                            {reason} · {group.count}
                          </p>
                          <ul className="break-all font-mono text-xs">
                            {group.examples.map((name) => (
                              <li key={name}>{name}</li>
                            ))}
                          </ul>
                          {group.count > group.examples.length && (
                            <p>
                              Showing {group.examples.length} of {group.count}
                            </p>
                          )}
                        </div>
                      ))}
                    </details>
                  )}
                  {review.targets.length > 0 && (
                    <details open={!!phrase && !collecting}>
                      <summary>Review exact selection</summary>
                      {containers && <p>Each name appears below its immutable container ID.</p>}
                      {(collecting || legacy || policy === 'phase1') && (
                        <p className="text-sm">Image tags include their full Docker image ID.</p>
                      )}
                      <ul className="max-h-60 overflow-auto break-all font-mono text-xs">
                        {review.targets.map((item, index) => (
                          <li key={item}>
                            {(legacy || phrase) && review.legacyIds?.[item] &&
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
                Backups, volumes, media, credentials, scan reports and deployment manifests stay in
                place.
                {!containers && ' Containers are preserved.'}
              </p>
              {!preview.empty && (
                <>
                  {phrase && (
                    <div className="space-y-2">
                      <label className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={verified}
                          disabled={busy}
                          onChange={(e) => setVerified(e.target.checked)}
                        />
                        I verified a current recovery copy covering the Phase II database, media,
                        volumes, credentials and host configuration.
                      </label>
                      <label className="block">
                        Type <code>{phrase}</code> to authorize removal.
                        <input
                          className="mt-1 block w-full"
                          autoComplete="off"
                          disabled={busy}
                          value={typed}
                          onChange={(e) => setTyped(e.target.value)}
                        />
                      </label>
                    </div>
                  )}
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
                    disabled={
                      !confirmed || busy || expired || (!!phrase && (!verified || typed !== phrase))
                    }
                    onClick={() => {
                      reset()
                      void operate('STORAGE_APPLY', {
                        approval: review.approval,
                        requestId: crypto.randomUUID(),
                        confirmed: true,
                        ...(phrase ? { retirement: typed, recoveryVerified: verified } : {}),
                      })
                    }}
                  >
                    {collecting
                      ? 'Run garbage collection'
                      : containers
                      ? 'Retire reviewed containers'
                      : phrase
                      ? 'Retire reviewed images'
                      : 'Run reviewed cleanup'}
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
