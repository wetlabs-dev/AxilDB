import { after } from 'next/server'
import { deploymentAgentConfigured } from '@/lib/deployment-agent-transport'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireServerAdmin } from '@/lib/auth'
import { Button, Card } from '@/components/ui'
import { manualScreenshotTargets } from '@/lib/user-manual'
import {
  captureLocal,
  expired,
  manageManual,
  names,
  readManualState,
  revision,
} from '@/lib/admin/manual-screenshots'
import { migrationOutboundHeld } from '@/lib/migration-hold'
import { scenes } from '@/lib/manual-scenes'
import { ManualProgress } from './progress'

const page = '/server/manual-screenshots'
async function update(form: FormData) {
  'use server'
  const admin = await requireServerAdmin()
  const action = String(form.get('action'))
  try {
    if (action === 'publish' && form.get('reviewed') !== 'on') throw Error()
    const id = await manageManual(
      action,
      String(form.get('value')),
      admin.id,
      form.getAll('image').map(String),
      String(form.get('baseline') ?? '')
    )
    if (id) after(() => captureLocal(id, admin.id))
  } catch {
    redirect(page + '?result=stale')
  }
  redirect(page)
}

export default async function ManualScreenshots({
  searchParams,
}: {
  searchParams: Promise<{ result?: string }>
}) {
  await requireServerAdmin()
  const s = await readManualState()
  const held = await migrationOutboundHeld()
  const job = s.job
  const compatibleSet =
    s.published && (s.published.revision === revision() || s.compatible === revision() + s.published.id)
  const active = job && !expired(job) && ['queued', 'capturing'].includes(job.status)
  const native = deploymentAgentConfigured()
  const online = s.seen && Date.now() - s.seen < 120000
  const compatible = native ? /^[a-f0-9]{40}$/.test(revision()) : online && s.workerRevision === revision()
  const status = held
    ? 'Maintenance hold'
    : native
    ? 'Built in'
    : !s.fingerprint
    ? 'Not paired'
    : !online
    ? 'Waiting for worker'
    : !compatible
    ? 'Revision mismatch'
    : 'Connected'
  const secondary = 'min-h-10 font-semibold underline underline-offset-4'
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <Link href="/server" className={secondary}>
        Server Management
      </Link>
      <h1 className="font-serif text-3xl font-semibold">Documentation Illustrations</h1>
      <p>
        Explore Help images from Fernbank Conservatory, a fictional collection. Review changes before
        publishing. Readers will see the current screenshots until you publish the complete set.
      </p>
      {(await searchParams).result === 'stale' && (
        <Card>
          <p role="alert">
            The request could not be applied. Check the worker, revision and current job before trying again.
          </p>
        </Card>
      )}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-serif text-xl font-semibold">Screenshot worker</h2>
          <span className="rounded-full bg-[var(--ax-primary-wash)] px-3 py-1 text-sm font-semibold">
            {status}
          </span>
        </div>
        <p className="mt-2 text-sm">
          Server {revision().slice(0, 12)} ·{' '}
          {!native && <>Worker {s.workerRevision?.slice(0, 12) ?? '—'} ·</>} {names.length} screenshots
        </p>
        {native && (
          <p className="mt-3">
            After an upgrade, the built-in worker prepares a draft offline on this server. You can also
            rebuild it here. An existing draft stays in place until you discard or publish it.
          </p>
        )}
        {!native && !s.fingerprint ? (
          <form action={update} className="mt-4 space-y-3">
            <p>
              Run the documentation worker on a trusted test machine. Copy its public fingerprint here. Never
              paste a password or worker key.
            </p>
            <label className="block">
              Worker fingerprint
              <input
                className="mt-1 block w-full rounded border bg-transparent p-2 font-mono text-sm"
                required
                name="value"
                pattern="[a-f0-9]{64}"
                maxLength={64}
              />
            </label>
            <Button name="action" value="pair" disabled={held}>
              Pair worker
            </Button>
          </form>
        ) : (
          !job && (
            <div className="mt-4 flex flex-wrap items-center gap-4">
              <form action={update}>
                <input type="hidden" name="value" value={revision()} />
                <Button name="action" value="queue" disabled={!compatible || held}>
                  Rebuild screenshots
                </Button>
              </form>
              {native &&
                s.published?.showcase &&
                compatibleSet &&
                names.every((n) => s.published?.files?.includes(n)) && (
                  <details className="w-full">
                    <summary className="cursor-pointer font-semibold">Replace selected illustrations</summary>
                    <form action={update} className="my-3 space-y-3">
                      <p>
                        The worker renders every topic. Only selected images change in the draft. All others
                        carry over from the published set.
                      </p>
                      <input type="hidden" name="value" value={revision()} />
                      <input type="hidden" name="baseline" value={s.published.id} />
                      <div className="grid gap-2 sm:grid-cols-2">
                        {manualScreenshotTargets.map((t) => (
                          <label key={t.id}>
                            <input type="checkbox" name="image" value={t.screenshot} /> {t.title}
                          </label>
                        ))}
                      </div>
                      <Button name="action" value="select" disabled={!compatible || held}>
                        Prepare selected replacements
                      </Button>
                    </form>
                  </details>
                )}
              {!native && (
                <form action={update}>
                  <input type="hidden" name="value" value={s.fingerprint} />
                  <button className={secondary} name="action" value="disconnect" disabled={held}>
                    Disconnect worker
                  </button>
                </form>
              )}
            </div>
          )
        )}
        {!native && s.fingerprint && !compatible && (
          <p className="mt-3">
            Start the worker from a checkout matching the server revision. This page checks for it
            automatically.
          </p>
        )}
      </Card>
      {job && (
        <Card>
          <div role="status" className="space-y-2">
            <h2 className="font-serif text-xl font-semibold">
              {expired(job)
                ? 'Worker timed out'
                : {
                    queued: 'Queued',
                    capturing: 'Capturing pages',
                    review: 'Review screenshots',
                    failed: 'Capture failed',
                  }[job.status]}
            </h2>
            <progress
              className="w-full accent-[var(--ax-primary)]"
              max={names.length}
              value={active && job.native && !job.count ? undefined : job.count}
            />
            <p>
              {active && job.native && !job.count
                ? 'Preparing the collection and rendering illustrations'
                : job.count + ' of ' + names.length + ' verified'}{' '}
              · {job.revision.slice(0, 12)}
            </p>
            {active && <p>You can leave this page while the worker runs.</p>}
            {!active && job.status !== 'review' && (
              <p>Check the worker log, then discard this attempt and rebuild.</p>
            )}
          </div>
          {job.revision !== revision() && (
            <p role="alert">
              This draft belongs to a different release. Discard it to prepare the installed version.
            </p>
          )}
          {job.status === 'review' && job.revision === revision() && (
            <>
              <p className="my-3">
                Check each new or changed illustration. Identical images keep their approval.{' '}
                {job.approved?.length ?? 0} of {names.length} approved. Published images will be visible
                across collections to signed-in readers.
              </p>
              <div className="grid gap-5">
                {[...manualScreenshotTargets]
                  .sort(
                    (a, b) =>
                      Number(job.unchanged?.includes(a.screenshot) ?? false) -
                      Number(job.unchanged?.includes(b.screenshot) ?? false)
                  )
                  .map((t) => {
                    const url = '/help/screenshots/' + job.id + '/' + t.screenshot
                    return (
                      <article key={t.id} className="space-y-2 rounded-lg border bg-white p-3 text-stone-900">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="font-serif text-xl font-bold">{t.title}</h3>
                          <span className="rounded-full bg-stone-100 px-3 py-1 text-sm font-semibold">
                            {job.unchanged?.includes(t.screenshot)
                              ? 'Unchanged'
                              : s.published?.files?.includes(t.screenshot)
                              ? 'Changed'
                              : 'New'}
                          </span>
                        </div>
                        <p>{scenes[t.id].caption}</p>
                        <div className="grid gap-4 sm:grid-cols-2">
                          {s.published?.files?.includes(t.screenshot) && (
                            <a
                              href={'/help/screenshots/' + s.published.id + '/' + t.screenshot}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <span className="text-sm font-semibold">Published</span>
                              <img
                                className="w-full rounded border"
                                loading="lazy"
                                alt={'Published ' + t.title}
                                src={'/help/screenshots/' + s.published.id + '/' + t.screenshot}
                              />
                            </a>
                          )}
                          <a href={url} target="_blank" rel="noopener noreferrer">
                            <span className="text-sm font-semibold">Draft · Open full size</span>
                            <img
                              className="w-full rounded border"
                              loading="lazy"
                              alt={scenes[t.id].alt}
                              src={url}
                            />
                          </a>
                        </div>
                        <p className="text-sm text-stone-600">Image description · {scenes[t.id].alt}</p>
                        <form action={update} className="flex flex-wrap items-center gap-2 text-sm">
                          <input type="hidden" name="value" value={job.id} />
                          <input type="hidden" name="image" value={t.screenshot} />
                          <button
                            className="rounded border p-2 text-emerald-900"
                            name="action"
                            value="approve"
                          >
                            {job.approved?.includes(t.screenshot) ? '✓ Approved' : 'Approve'}
                          </button>
                          <button className="rounded border p-2 text-red-900" name="action" value="reject">
                            {job.rejected?.includes(t.screenshot) ? 'Flagged for revision' : 'Flag issue'}
                          </button>
                        </form>
                      </article>
                    )
                  })}
              </div>
              {!!job.rejected?.length && (
                <p role="alert">
                  Publication is blocked. Review flagged illustrations or discard this draft and rebuild.
                </p>
              )}
              <form action={update} className="mt-4 space-y-3">
                <input type="hidden" name="value" value={job.id} />
                <label className="block">
                  <input required type="checkbox" name="reviewed" /> I reviewed all images and confirmed they
                  contain only sample data.
                </label>
                <Button
                  name="action"
                  value="publish"
                  disabled={
                    held ||
                    job.approved?.length !== names.length ||
                    !!job.rejected?.length ||
                    !job.showcase ||
                    job.revision !== revision()
                  }
                >
                  Publish to Help
                </Button>
              </form>
            </>
          )}
          <form action={update}>
            <input type="hidden" name="value" value={job.id} />
            <button disabled={held} name="action" value="discard" className={secondary}>
              {active ? 'Cancel rebuild' : 'Discard draft'}
            </button>
          </form>
        </Card>
      )}
      <Card>
        <h2 className="font-serif text-xl font-semibold">Published in Help</h2>
        <p className="my-2">
          {s.published
            ? 'Screenshot set from ' + s.published.revision.slice(0, 12)
            : 'Using the original manual images where available.'}
        </p>
        <Link href="/help" className={secondary}>
          Open Help
        </Link>
        {s.published && (!s.published.showcase || !compatibleSet) && (
          <p>These images come from an earlier build. Rebuild to refresh every topic.</p>
        )}
        {(s.published || s.previous) && !job && (
          <form action={update}>
            <input type="hidden" name="value" value={s.published?.id ?? s.previous?.id} />
            <button disabled={held} className={secondary} name="action" value="restore">
              {s.previous ? 'Restore previous set' : 'Use bundled screenshots'}
            </button>
          </form>
        )}
      </Card>
      {((!native && s.fingerprint && !compatible && !job) || active) && <ManualProgress />}
    </div>
  )
}
