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
import { ManualProgress } from './progress'

const page = '/server/manual-screenshots'
async function update(form: FormData) {
  'use server'
  const admin = await requireServerAdmin()
  const action = String(form.get('action'))
  try {
    if (action === 'publish' && form.get('reviewed') !== 'on') throw Error()
    const id = await manageManual(action, String(form.get('value')), admin.id)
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
      <h1 className="font-serif text-3xl font-semibold">Manual Screenshots</h1>
      <p>
        Refresh the illustrations in Help using a separate browser and sample collection. The current images
        stay visible until you publish a complete set.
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
            The browser runs offline on this server and updates with AxilDB. Each rebuild uses a temporary
            sample collection.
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
            <progress className="w-full accent-[var(--ax-primary)]" max={names.length} value={job.count} />
            <p>
              {job.count} of {names.length} captured · {job.revision.slice(0, 12)}
            </p>
            {active && <p>You can leave this page while the worker runs.</p>}
            {!active && job.status !== 'review' && (
              <p>Check the worker log, then discard this attempt and rebuild.</p>
            )}
          </div>
          {job.status === 'review' && (
            <>
              <p className="my-3">
                Open each preview to check the text and layout. Published images will be visible across
                collections to signed-in readers.
              </p>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {manualScreenshotTargets.map((t) => {
                  const url = '/help/screenshots/' + job.id + '/' + t.screenshot
                  return (
                    <a
                      key={t.id}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg border p-2"
                    >
                      <img
                        src={url}
                        loading="lazy"
                        alt={t.title}
                        className="aspect-video w-full rounded object-cover object-top"
                      />
                      <span className="mt-2 block text-sm font-semibold">{t.title}</span>
                    </a>
                  )
                })}
              </div>
              <form action={update} className="mt-4 space-y-3">
                <input type="hidden" name="value" value={job.id} />
                <label className="block">
                  <input required type="checkbox" name="reviewed" /> I reviewed all images and confirmed they
                  contain only sample data.
                </label>
                <Button name="action" value="publish" disabled={held || job.revision !== revision()}>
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
