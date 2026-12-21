import Link from 'next/link'
import { Button, Card } from './ui'
import { resumeAiWork, retryCreditJobs } from '@/app/ai-curator-actions'

export function CreditControls({ incident, count, result }: {
  incident: { id: string } | null
  count: number
  result?: string
}) {
  return <Card>
    <div className="space-y-3">
      <h3 className="font-serif text-xl font-semibold">AI credit protection</h3>
      {incident ? <div role="alert" className="rounded-lg border ax-status-warning ax-text-warning p-4">
        <p className="font-bold">AI work paused · Provider credits exhausted</p>
        <p className="mt-1 text-sm">New requests are on hold across the server. AxilDB still checks requests already submitted. Replenishing credits won’t restart work automatically.</p>
        <form action={resumeAiWork} className="mt-3 space-y-3">
          <input type="hidden" name="incident" value={incident.id} />
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="verified" required className="mt-1 size-4 shrink-0" />
            I verified available API credits and spending limits for this server.
          </label>
          <Button>Resume AI work</Button>
        </form>
      </div> : <p className="text-sm">An exhausted credit balance pauses new requests until a server administrator verifies billing.</p>}
      <p className="text-sm">Verified server administrators can choose email, push or both under <Link className="underline" href="/account#server-health-alerts">Account → Server health alerts</Link>.</p>
      {count > 0 && <div className="space-y-2 border-t pt-3">
        <p className="text-sm">{count} {count === 1 ? 'job has' : 'jobs have'} a previous credit error. Recovery checks up to 500 jobs at a time. Other human reviews stay unchanged.</p>
        {!incident && <form action={retryCreditJobs} className="space-y-3">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="verified" required className="mt-1 size-4 shrink-0" />
            I verified available credits. Requeue eligible jobs under normal budgets.
          </label>
          <Button>Recover credit-blocked jobs</Button>
        </form>}
      </div>}
      {result === 'resumed' && !incident && <p role="status">Credit pause cleared. Enabled services can process queued work.</p>}
      {result === 'stale' && <p role="alert">The pause changed. Review the current status before continuing.</p>}
      {result && /^\d+,\d+,\d+$/.test(result) && <p role="status">{result.split(',')[0]} requeued · {result.split(',')[1]} existing results recovered · {result.split(',')[2]} unchanged</p>}
    </div>
  </Card>
}
