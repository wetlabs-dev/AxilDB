import { prisma } from '@/lib/prisma'
import { Card, Field, Button, Select } from '@/components/ui'
import { WatchForm } from './WatchForm'
import { formatDateTime, timeZoneForPreference } from '@/lib/time'
import { active, adminSchema, allowedCollection, settings } from '@/lib/wishlist-watch/domain'
import { digestSchema } from '@/lib/wishlist-watch/digest'
import { budget, template } from '@/lib/wishlist-watch/worker'
import { limitation, openAI } from '@/lib/wishlist-watch/provider'
import type { EmailPreference } from '@prisma/client'
export function Toggle({ name, label, value }: { name: string; label: string; value: boolean }) {
  return (
    <label className="flex items-center gap-2 py-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={value} />
      {label}
    </label>
  )
}
const dollars = (micros: number) => '$' + (micros / 1e6).toFixed(4)
export async function WatchAdmin() {
  const s = await settings(prisma)
  const [raw, money, jobs, last, uncertain, stats, targets, issues] = await Promise.all([
    prisma.aiCuratorSettings.findUnique({ where: { id: 'global' } }),
    budget(prisma, s),
    prisma.watchJob.groupBy({ by: ['state'], _count: true }),
    prisma.watchJob.findFirst({ where: { state: 'COMPLETED' }, orderBy: { finishedAt: 'desc' } }),
    prisma.watchJob.findMany({ where: { state: 'UNCERTAIN' }, take: 20 }),
    prisma.$queryRaw<
      { duration: number | null }[]
    >`SELECT AVG(EXTRACT(EPOCH FROM ("finishedAt"-"submittedAt")))::float8 AS duration FROM "WatchJob" WHERE "finishedAt" IS NOT NULL`,
    prisma.plantDefinition.count({
      where: { collection: allowedCollection, acquisitionStatus: { in: [...active] }, isValidated: false },
    }),
    prisma.watchListing.count({ where: { issue: { not: null } } }),
  ])
  const c = adminSchema.parse(raw?.wishlistWatch ?? {}),
    cost = openAI.reserve(template(s)),
    problem = limitation(s, openAI)
  const hint =
    problem === 'PRIVACY'
      ? 'Temporary provider storage needs approval.'
      : problem === 'PROVIDER'
      ? 'Provider unavailable. Check the server API key and model.'
      : problem === 'DISABLED'
      ? 'Enable both AI Curator and Wishlist Watch to start.'
      : cost > money.remaining
      ? 'Research deferred until more budget is available.'
      : 'Ready for scheduled research.'
  return (
    <Card id="wishlist-watch" className="space-y-4">
      <div>
        <p className="text-xs font-bold uppercase tracking-widest text-[var(--ax-primary)]">
          Acquisition intelligence
        </p>
        <h3 className="font-serif text-2xl font-semibold">Wishlist Watch</h3>
        <p className="text-sm">{hint} Only collections with AI and Curator enabled are eligible.</p>
      </div>
      <dl className="grid grid-cols-2 gap-3 rounded-lg bg-[var(--ax-primary-wash)] p-3 sm:grid-cols-4">
        {[
          ['Estimated spend', money.spent],
          ['Reserved', money.reserved],
          ['Available', money.remaining],
          ['Next reservation', cost],
        ].map(([label, n]) => (
          <div key={label}>
            <dt className="text-xs">{label}</dt>
            <dd className="font-semibold tabular-nums">{dollars(Number(n))}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm">
        Separate monthly budget in USD · Resets {money.reset.toISOString().slice(0, 10)} at midnight UTC.
        Provider usage is estimated at published rates. Billing is unconfirmed.
      </p>
      <WatchForm action="admin" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Toggle name="enabled" label="Enable Wishlist Watch" value={c.enabled} />
        <Toggle name="manual" label="Allow manager requests" value={s.manual} />
        <Toggle name="privacy" label="Allow temporary provider storage" value={s.allowTemporaryStorage} />
        <p className="col-span-full text-sm text-[var(--ax-muted-strong)]">
          OpenAI receives botanical search terms, region, public retailer names, specimen preferences and
          listing URLs. Background research temporarily stores request data. Managers use the same window and
          budget as scheduled checks.
        </p>
        <Select name="model" label="OpenAI model" defaultValue={s.model}>
          <option value="gpt-6-luna">GPT-6 Luna</option>
          <option value="gpt-6.1-terra">GPT-6.1 Terra</option>
        </Select>
        <Select name="window" label="Completion window" defaultValue={s.window}>
          <option value="8h">8 hours · discounted tokens</option>
          <option value="2h">2 hours · discounted tokens</option>
          <option value="soonest">Soonest · standard price</option>
        </Select>
        <Field
          name="budget"
          label="Monthly limit (USD)"
          type="number"
          min="0"
          max="10000"
          step="0.01"
          required
          defaultValue={s.budget}
        />
        <Field
          name="days"
          label="Revisit every (days)"
          type="number"
          required
          min="1"
          max="90"
          defaultValue={s.days}
        />
        <Field
          name="broadDays"
          label="Broad discovery every (days)"
          type="number"
          required
          min="1"
          max="90"
          defaultValue={s.broadDays}
        />
        <Field
          name="calls"
          label="Search calls per request"
          type="number"
          min="4"
          max="16"
          required
          defaultValue={s.calls}
        />
        <Field
          name="concurrency"
          label="Concurrent requests"
          type="number"
          min="1"
          max="5"
          required
          defaultValue={s.concurrency}
        />
        <Field
          name="retentionDays"
          label="Job detail retention (days)"
          type="number"
          required
          min="30"
          max="730"
          defaultValue={s.retentionDays}
        />
        <Field
          name="region"
          label="Country (two letters)"
          pattern="[A-Za-z]{2}"
          required
          defaultValue={s.region}
        />
        <Field
          name="preferred"
          label="Preferred retailers, comma separated"
          defaultValue={s.preferred.join(', ')}
        />
        <Field
          name="excluded"
          label="Excluded retailers, comma separated"
          defaultValue={s.excluded.join(', ')}
        />
        <Button className="self-end">Save watch settings</Button>
      </WatchForm>
      <details>
        <summary className="cursor-pointer font-semibold">Worker diagnostics</summary>
        <div className="mt-2 space-y-2 text-sm">
          <p>
            {targets} active candidates · {issues} listing verification issues · Last success{' '}
            {last?.finishedAt ? formatDateTime(last.finishedAt) : '—'} · Average{' '}
            {Math.round(stats[0]?.duration ?? 0)} seconds
          </p>
          <p>
            {jobs.map((j) => j.state.toLowerCase() + ' ' + j._count).join(' · ') || 'No research jobs yet'}
          </p>
          <p>
            This month · {money.usage.inputTokens ?? 0} input tokens · {money.usage.outputTokens ?? 0} output
            tokens · {money.usage.webSearchCalls ?? 0} search calls
          </p>
          {uncertain.map((job) => (
            <WatchForm key={job.id} action="resolve" className="grid gap-2 rounded-md border p-3">
              <input type="hidden" name="job" value={job.id} />
              <p className="break-all">
                Unconfirmed · {job.providerId ?? job.id} · {dollars(job.reservedMicros)} held. Closing counts
                the full reservation and pauses this target for 24 hours.
              </p>
              <Toggle name="confirmed" label="I reviewed this submission with the provider" value={false} />
              {job.providerId && (
                <Button name="resolution" value="retry">
                  Retrieve existing response
                </Button>
              )}
              <Button name="resolution" value="close">
                Close and count the reservation
              </Button>
            </WatchForm>
          ))}
        </div>
      </details>
    </Card>
  )
}
export function DigestSettings({ row }: { row?: EmailPreference | null }) {
  const p = digestSchema.parse(row?.watchDigest ?? {})
  return (
    <Card id="wishlist-digest">
      <h3 className="font-serif text-xl font-semibold">Wishlist Watch emails</h3>
      <p className="my-2 text-sm">
        One summary of new, unreviewed sightings across your collections. Sent to your verified email in{' '}
        {timeZoneForPreference(row)}. Quiet hours apply.
      </p>
      <WatchForm action="digest" className="grid gap-3 sm:grid-cols-3">
        <Select label="Delivery" name="frequency" defaultValue={p.frequency}>
          <option value="OFF">Off</option>
          <option value="DAILY">Daily</option>
          <option value="WEEKLY">Weekly on Monday</option>
          <option value="CYCLE">After research · hourly batch</option>
        </Select>
        <Field label="Daily or weekly delivery time" type="time" name="time" defaultValue={p.time} required />
        <Select label="Include" name="threshold" defaultValue={p.threshold}>
          <option value="BUDGET">Target and within budget</option>
          <option value="TARGET">At or below target only</option>
          <option value="ALL">Also availability-only watches</option>
        </Select>
        <Toggle name="discoveries" label="New listings" value={p.discoveries} />
        <Toggle name="restocks" label="Restocks" value={p.restocks} />
        <Toggle name="priceDrops" label="Newly within budget" value={p.priceDrops} />
        <Button className="justify-self-start">Save digest preferences</Button>
        {row?.watchDigestState && (
          <p className="text-sm sm:col-span-2">Last delivery status · {row.watchDigestState.toLowerCase()}</p>
        )}
      </WatchForm>
    </Card>
  )
}
