import Link from 'next/link'
import { Binoculars, ArrowUpRight, Check } from 'lucide-react'
import type { PlantDefinition, PlantObservation, WatchListing } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { collectionPath } from '@/lib/collections'
import { formatDateTime } from '@/lib/time'
import { formatTypography } from '@/lib/typography'
import { plantDisplayName } from '@/lib/utils'
import { displayedTerms } from '@/lib/wishlist-watch/worker'
import { addCalendarDays } from '@/lib/time'
import { access, opportunities, reviewSnapshot } from '@/lib/wishlist-watch/listings'
import {
  active,
  eligible,
  scheduledTarget,
  forms,
  nextCheck,
  policy,
  proof,
  safeUrl,
  settings,
} from '@/lib/wishlist-watch/domain'
import { gradeLabel, shippingLabel, human, amountLabel } from '@/lib/wishlist-watch/digest'
import { limitation, openAI } from '@/lib/wishlist-watch/provider'
import { WatchForm } from './WatchForm'
import { Card, Field, Button, Select } from './ui'
import { BotanicalName } from './BotanicalName'
import { Toggle } from './WatchSettings'
const muted = 'text-sm text-[var(--ax-muted-strong)]'
const textLink = 'inline-flex min-h-10 items-center gap-1 text-sm font-semibold underline underline-offset-4'
const stamp = (date?: Date | null, zone?: string) => (date ? formatDateTime(date, zone) : '—')
const labels: Record<string, string> = {
  DISABLED: 'Monitoring off',
  PROVIDER: 'Research provider unavailable',
  PRIVACY: 'Waiting for provider privacy approval',
  QUEUED: 'Check queued',
  POLLING: 'Verifying listings',
  SUBMITTING: 'Submitting research',
  PENDING: 'Research in progress',
  UNCERTAIN: 'Provider result needs administrator review',
  BUDGET: 'Waiting for research budget',
  COMPLETED: 'Check complete',
  PARTIAL: 'Some listings need another check',
  FAILED: 'Could not verify listings',
  CANCELLED: 'Check cancelled',
  RESTOCK: 'Restocked',
  PRICE: 'Price drop',
  NEW: 'New listing',
}
export async function NewSightings({
  collection,
  userId,
  admin,
  pageNumber,
  query,
}: {
  pageNumber: number
  query: string
  collection: { id: string; slug: string; aiCuratorEnabled: boolean; aiFeaturesEnabled: boolean }
  userId: string
  admin: boolean
}) {
  const { id, slug } = collection
  if (!(await access(prisma, id, userId))) return null
  const [s, offers, manager, plants, jobs, pref] = await Promise.all([
    settings(prisma),
    opportunities(prisma, userId, id),
    access(prisma, id, userId, true),
    prisma.plantDefinition.findMany({
      where: { collectionId: id, isValidated: false, acquisitionStatus: { in: [...active] } },
      orderBy: [{ acquisitionPriority: 'desc' }, { id: 'asc' }],
    }),
    prisma.watchJob.findMany({
      where: { collectionId: id, activeKey: { not: null } },
      select: { state: true, plantDefinitionId: true },
    }),
    prisma.emailPreference.findUnique({ where: { userId }, select: { timezone: true } }),
  ])
  const zone = pref?.timezone
  const problem =
    !collection.aiCuratorEnabled || !collection.aiFeaturesEnabled ? 'DISABLED' : limitation(s, openAI)
  const manualTargets = plants.filter(eligible)
  const monitored = manualTargets.filter(p => scheduledTarget(p, s))
  const last = monitored
    .map((p) => p.watchLastSuccess)
    .filter((x): x is Date => !!x)
    .sort((a, b) => +b - +a)[0]
  const next = monitored
    .map((p) => p.watchRetryAt ?? nextCheck(p, s) ?? new Date(0))
    .sort((a, b) => +a - +b)[0]
  const pages = Math.ceil(offers.length / 20)
  const n = Number.isSafeInteger(pageNumber) ? Math.max(1, Math.min(pages, pageNumber)) : 1
  const link = (num: number) => {
    const q = new URLSearchParams(query)
    q.set('sightings', String(num))
    return collectionPath(slug, '/wishlist?' + q + '#new-sightings')
  }
  const page = offers.slice((n - 1) * 20, n * 20)
  const status = problem
    ? labels[problem]
    : jobs.some((j) => j.state === 'BUDGET')
    ? labels.BUDGET
    : jobs.length
    ? jobs.length + ' pending'
    : 'Active'
  return (
    <Card id="new-sightings" className="!p-0 scroll-mt-20 [overflow-wrap:anywhere]">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 bg-[var(--ax-primary-wash)] px-4 py-3">
        <div className="flex items-center gap-3">
          <Binoculars aria-hidden size={21} className="shrink-0 text-[var(--ax-primary)]" />
          <div>
            <h2 className="font-serif text-xl font-semibold">
              {offers.length ? 'New Sightings · ' + offers.length : 'Wishlist Watch'}
            </h2>
            <p className={muted}>
              {status}
              {s.enabled && problem !== 'DISABLED' ? ' · ' + monitored.length + ' monitored' : ''}
              {!offers.length ? ' · No new sightings' : ''}
            </p>
            <p className={muted}>
              Automatic monitoring · Last check {stamp(last, zone)}
              {!problem && next ? ' · Next ' + (next <= new Date() ? 'due now' : stamp(next, zone)) : ''}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4">
          {offers.length > page.length && (
            <WatchForm action="review" slug={slug}>
              <input type="hidden" name="snapshot" value={reviewSnapshot(userId, id, offers)} />
              <button className={textLink}>Mark all {offers.length} sightings reviewed</button>
            </WatchForm>
          )}
          {offers.length > 1 && (
            <WatchForm action="review" slug={slug}>
              {page.map((o) => (
                <input key={o.eventId} type="hidden" name="event" value={o.eventId} />
              ))}
              <button className={textLink}>
                <Check size={16} aria-hidden />
                {page.length === offers.length ? 'Mark all reviewed' : 'Review these ' + page.length}
              </button>
            </WatchForm>
          )}
          <Link href="/account#wishlist-digest" className={textLink}>
            Digest settings
          </Link>
          {admin && (
            <Link href="/server/ai-curator#wishlist-watch" className={textLink}>
              Watch settings
            </Link>
          )}
        </div>
      </header>
      {page.map(({ eventId, eventType, offer: o, plant, url, grade, verifiedAt }) => {
        const name = plantDisplayName(plant)
        return (
          <article
            key={eventId}
            className="grid min-w-0 gap-3 border-t border-[var(--ax-border)] px-4 py-4 md:grid-cols-[1.2fr_1fr_auto] md:items-start"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ax-primary)]">
                {labels[eventType ?? 'NEW']} · In stock
              </p>
              <h3 className="my-1 font-serif text-xl font-semibold">
                <BotanicalName value={plant} />
              </h3>
              <span className="text-sm">{formatTypography(o.retailer)}</span>
              <p className={muted}>
                {formatTypography(o.size || 'Size unknown', { mode: 'measurement' })} · {human(o.condition)}{' '}
                {o.variant && ' · ' + o.variant}
              </p>
            </div>
            <div>
              <strong className="font-serif text-2xl tabular-nums">{amountLabel(o.price, o.currency)}</strong>
              <p className={grade === 'TARGET' ? 'font-bold text-[var(--ax-primary-strong)]' : 'font-medium'}>
                {gradeLabel(grade)}
              </p>
              <p className={muted}>{shippingLabel(o)}</p>
              <details className="mt-1 text-sm">
                <summary className="cursor-pointer py-1">Verified {stamp(verifiedAt, zone)}</summary>
                <p className="my-2">
                  {o.title} · {human(o.match)} match
                </p>
                <blockquote className="border-l-2 pl-3">{o.excerpt}</blockquote>
                <p>
                  {o.shippingTerms} {o.uncertainty}
                </p>
                <p>Confirm stock and shipping with the seller.</p>
                <Link
                  className={textLink}
                  href={collectionPath(slug, '/acquisitions?definition=' + plant.id + '#sightings')}
                >
                  Acquisition details
                </Link>
              </details>
            </div>
            <div>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="ax-action inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-4 text-sm font-semibold text-white"
                aria-label={'View listing for ' + name + ' at ' + o.retailer}
              >
                View listing <ArrowUpRight size={16} aria-hidden />
              </a>
              <WatchForm action="review" slug={slug} className="flex flex-wrap items-center gap-x-3">
                <input name="event" type="hidden" value={eventId} />
                <button
                  className={textLink}
                  name="intent"
                  value="review"
                  aria-label={'Mark ' + name + ' at ' + o.retailer + ' reviewed'}
                >
                  Reviewed
                </button>
                <button
                  className={textLink + ' font-normal'}
                  name="intent"
                  value="dismiss"
                  aria-label={'Dismiss ' + name + ' at ' + o.retailer}
                >
                  Dismiss
                </button>
              </WatchForm>
            </div>
          </article>
        )
      })}
      {pages > 1 && (
        <nav aria-label="New Sightings pages" className="flex items-center justify-center gap-4 py-2 text-sm">
          {n > 1 && (
            <Link className={textLink} href={link(n - 1)}>
              Previous
            </Link>
          )}
          Page {n} of {pages}
          {n < pages && (
            <Link className={textLink} href={link(n + 1)}>
              Next
            </Link>
          )}
        </nav>
      )}
      {manager && s.manual && !problem && manualTargets.length > 0 && (
        <details className="border-t border-[var(--ax-border)] px-4 text-sm">
          <summary className="cursor-pointer py-3 font-semibold">Manual Research</summary>
          <div className="space-y-3 pb-4">
            <p className={muted}>
              Queue a one-time check using your Watch budget. Automatic monitoring continues without a selection.
            </p>
            <WatchForm action="check" slug={slug} className="space-y-2">
              <p>
                Select up to 20 plants for metered research · {s.model} ·{' '}
                {s.window === 'soonest' ? 'Standard pricing' : s.window + ' discounted window'}
              </p>
              <div className="grid max-h-52 overflow-auto sm:grid-cols-2">
                {manualTargets.map((p) => (
                  <label className="flex items-center gap-2 py-2" key={p.id}>
                    <input type="hidden" name={'terms-' + p.id} value={displayedTerms(p, s)} />
                    <input type="checkbox" name="plant" value={p.id} />
                    <BotanicalName value={p} />
                  </label>
                ))}
              </div>
              <Button>Queue selected plants</Button>
            </WatchForm>
            {manualTargets.length <= 20 && (
              <WatchForm action="check" slug={slug}>
                {manualTargets.map((p) => (
                  <span key={p.id}>
                    <input type="hidden" name="plant" value={p.id} />
                    <input type="hidden" name={'terms-' + p.id} value={displayedTerms(p, s)} />
                  </span>
                ))}
                <button className={textLink}>Queue all {manualTargets.length} eligible plants</button>
              </WatchForm>
            )}
          </div>
        </details>
      )}
    </Card>
  )
}
export async function WatchPanel({
  plant,
  slug,
  userId,
}: {
  plant: PlantDefinition
  slug: string
  userId: string
}) {
  const collectionId = plant.collectionId!,
    plantDefinitionId = plant.id
  if (!(await access(prisma, collectionId, userId))) return null
  const [s, manager, latest, total, live, collection] = await Promise.all([
    settings(prisma),
    access(prisma, collectionId, userId, true),
    prisma.watchJob.findFirst({ where: { collectionId, plantDefinitionId }, orderBy: { createdAt: 'desc' } }),
    prisma.watchListing.count({ where: { collectionId, plantDefinitionId } }),
    opportunities(prisma, userId, collectionId, { plantId: plant.id, includeReviewed: true }),
    prisma.collection.findUniqueOrThrow({
      where: { id: collectionId },
      select: { aiCuratorEnabled: true, aiFeaturesEnabled: true },
    }),
  ])
  const a = policy(plant),
    problem = limitation(s, openAI),
    on = s.enabled && collection.aiFeaturesEnabled && collection.aiCuratorEnabled && eligible(plant)
  const scheduled = on && scheduledTarget(plant, s)
  const state = !on
    ? 'Paused or inactive'
    : !scheduled
    ? 'Below the minimum Wishlist rating'
    : problem
    ? labels[problem]
    : latest
    ? labels[latest.state]
    : 'Awaiting first check'
  return (
    <details id="monitoring" className="scroll-mt-20 mb-4 rounded-lg bg-[var(--ax-primary-wash)] p-3 text-sm">
      <summary className="cursor-pointer font-semibold">
        Wishlist Watch · {state} · {total} known · {live.length} qualifying
      </summary>
      <p className="my-3">
        Attempted {stamp(plant.watchLastAttempt)} · Completed {stamp(plant.watchLastSuccess)} · Broad
        discovery {stamp(plant.watchLastBroad)} · Next{' '}
        {scheduled ? stamp(plant.watchRetryAt ?? nextCheck(plant, s)) : '—'}
      </p>
      {manager && (
        <>
          <WatchForm action="monitor" slug={slug} plant={plant.id} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="version" value={plant.updatedAt.toISOString()} />
            <Select name="mode" label="Monitoring" defaultValue={a.mode}>
              <option value="ACTIVE">Include when active</option>
              <option value="PAUSED">Pause</option>
              <option value="EXCLUDED">Exclude</option>
            </Select>
            <Field
              label="Revisit interval (days)"
              type="number"
              min="1"
              max="90"
              name="days"
              placeholder={'Default · ' + s.days}
              defaultValue={a.days ?? ''}
            />
            <Select label="Required specimen form" name="form" defaultValue={a.form}>
              {['ANY', ...forms.filter((f) => f !== 'UNKNOWN')].map((f) => (
                <option key={f} value={f}>
                  {human(f)}
                </option>
              ))}
            </Select>
            <Field
              name="region"
              label="Country (two letters)"
              placeholder={s.region}
              defaultValue={a.region ?? ''}
              pattern="[A-Za-z]{2}"
            />
            <Field
              label="Excluded retailers, comma separated"
              name="excluded"
              defaultValue={a.excluded.join(', ')}
            />
            <Toggle
              name="shipping"
              label="Include confirmed shipping in USD limits"
              value={a.includeShipping}
            />
            <Toggle
              name="available"
              label="Alert on availability if no price limit is set"
              value={a.availabilityOnly}
            />
            <Button>Save monitoring</Button>
          </WatchForm>
          {on && s.manual && !problem && !latest?.activeKey && (
            <WatchForm action="check" slug={slug} plant={plant.id}>
              <input type="hidden" name={'terms-' + plant.id} value={displayedTerms(plant, s)} />
              <button className={textLink}>
                Request metered check · {s.model} ·{' '}
                {s.window === 'soonest' ? 'standard pricing' : s.window + ' window'}
              </button>
            </WatchForm>
          )}
        </>
      )}
    </details>
  )
}
export function SightingEvidence({
  item,
  slug,
  manage,
  days,
}: {
  item: PlantObservation & { listing: WatchListing | null }
  slug: string
  manage: boolean
  days: number
}) {
  const l = item.listing,
    url = item.listingUrl && safeUrl(item.listingUrl)
  const x = proof.safeParse(item.evidence).data
  if (!url) return null
  const current = l?.currentId === item.id,
    stale = !l?.verifiedAt || Date.now() >= +addCalendarDays(l.verifiedAt, days) + 43200000
  return (
    <div className="space-y-1 [overflow-wrap:anywhere]">
      <p className={muted}>
        {item.watchJobId ? 'Wishlist Watch' : 'Manual sighting'} ·{' '}
        {current
          ? l.issue
            ? human(l.issue)
            : stale
            ? 'Verification expired'
            : 'Last verified ' + stamp(l.verifiedAt)
          : l && !l.currentId
          ? l.excluded
            ? 'Excluded from checks'
            : 'Awaiting verification'
          : 'Historical observation'}
      </p>
      <a className={textLink} href={url} target="_blank" rel="noopener noreferrer nofollow">
        {new URL(url).hostname} ↗
      </a>
      {x && (
        <>
          <p>
            {x.direct ? shippingLabel(x) : 'Verify price and shipping with the seller'} · {human(x.match)}{' '}
            match {x.variant && ' · ' + x.variant}
          </p>
          <details>
            <summary className="cursor-pointer py-1">Source evidence</summary>
            <p>
              {x.title} · {human(x.evidence)}
            </p>
            <blockquote>{x.excerpt}</blockquote>
            <p>
              {x.shippingTerms} {x.uncertainty}
            </p>
          </details>
        </>
      )}
      {l && manage && (current || !l.currentId) && (
        <WatchForm action="exclude" slug={slug} plant={item.plantDefinitionId}>
          <input name="listing" type="hidden" value={l.id} />
          <button className={textLink} name="exclude" value={String(!l.excluded)}>
            {l.excluded ? 'Resume listing checks' : 'Exclude listing from checks'}
          </button>
        </WatchForm>
      )}
    </div>
  )
}
