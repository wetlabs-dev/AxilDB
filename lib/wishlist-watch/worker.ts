import type { Cohort, Sample } from './forecast'
import { CreditPaused, currentCreditPause } from '../ai-credits'
import { randomUUID } from 'node:crypto'
import { Prisma, type PlantDefinition, type PrismaClient, type WatchJob } from '@prisma/client'
import { plantName } from '../utils'
import { addCalendarDays } from '../time'
import { migrationOutboundHeld } from '../migration-hold'
import { access, recordResults } from './listings'
import {
  allowedCollection,
  botanicalKey,
  blockedSeller,
  day,
  eligible,
  scheduledTarget,
  hash,
  nextCheck,
  policy,
  proof,
  publicTerm,
  productLead,
  settings,
  type DB,
  type Settings,
} from './domain'
import {
  limitation,
  openAI,
  planSchema,
  ProviderError,
  type Plan,
  type ResearchProvider,
  type Result,
  type Search,
} from './provider'

const minute = 60000
export async function lockWatch(db: DB) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(186104, 3)`
}
const running = ['SUBMITTING', 'PENDING', 'POLLING', 'UNCERTAIN']
export async function budget(db: DB, s: Settings, now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
  const [usage, holds] = await Promise.all([
    db.aiUsageEvent.aggregate({
      where: { feature: 'WISHLIST_WATCH', createdAt: { gte: start, lt: reset } },
      _sum: { estimatedCostDollars: true, inputTokens: true, outputTokens: true, webSearchCalls: true },
    }),
    db.watchJob.aggregate({
      where: { reservedMicros: { gt: 0 } },
      _sum: { reservedMicros: true },
      _count: true,
    }),
  ])
  const spent = Math.round(Number(usage._sum.estimatedCostDollars) * 1e6),
    reserved = holds._sum.reservedMicros ?? 0
  return {
    spent,
    reserved,
    remaining: Math.max(0, Math.round(s.budget * 1e6) - spent - reserved),
    reset,
    usage: usage._sum,
    active: holds._count,
  }
}
export function template(s: Settings): Plan {
  return {
    target: '',
    region: s.region,
    model: s.model,
    calls: s.calls,
    window: s.window,
    revision: '2026-12-23',
    leads: [],
    broad: true,
  }
}
export function displayedTerms(p: PlantDefinition, s: Settings) {
  return hash([p.collectionId, p.id, p.updatedAt, p.watchLastSuccess, p.watchLastAttempt, s])
}
async function authorization(db: DB, id: string, userId: string, now: Date) {
  if (process.env.AXILDB_EXTERNAL_API_ENABLED === 'false') return null
  // Deliberately exclude bearer hashes, OAuth artifacts and client credentials.
  const row = await db.integrationAuthorization.findFirst({
    where: {
      id,
      userId,
      needsReauthorization: false,
      revokedAt: null,
      expiresAt: { gt: now },
      client: { enabled: true },
    },
    select: {
      id: true,
      version: true,
      issuedAfter: true,
      expiresAt: true,
      grantsJson: true,
      clientId: true,
      client: { select: { maxPermissions: true } },
    },
  })
  const policy = await db.integrationPolicy.findUnique({
    where: { id: 'default' },
    select: { enabled: true, disabledOperations: true },
  })
  return row && policy?.enabled ? hash([row, policy]) : null
}
export async function approval(
  db: DB,
  p: PlantDefinition,
  s: Settings,
  now: Date,
  userId: string,
  authorizationId?: string
) {
  const grant = authorizationId ? await authorization(db, authorizationId, userId, now) : 'native'
  if (!grant) return null
  const { plan, context } = await prepare(db, p, s, now, { collectionId: p.collectionId!, id: 'approval' })
  return {
    authorizationId: authorizationId ?? null,
    grant,
    key: hash([displayedTerms(p, s), userId, plan, context, grant]),
  }
}
async function enqueue(
  db: DB,
  p: PlantDefinition,
  now: Date,
  requestedBy?: string,
  plan?: Prisma.InputJsonValue
) {
  return db.watchJob.upsert({
    where: { activeKey: p.id },
    create: {
      plantDefinitionId: p.id,
      collectionId: p.collectionId!,
      activeKey: p.id,
      createdAt: now,
      dueAt: now,
      requestedBy,
      plan,
    },
    update: {},
  })
}
export async function requestChecks(
  db: DB,
  collectionId: string,
  userId: string,
  ids: string[],
  now = new Date(),
  provider: ResearchProvider = openAI,
  consent?: { authorizationId?: string; key?: string; terms?: (id: string) => string }
) {
  if (
    !ids.length ||
    ids.length > 20 ||
    new Set(ids).size !== ids.length ||
    !(await access(db, collectionId, userId, true))
  )
    throw Error('Check up to 20 distinct authorized targets.')
  await lockWatch(db)
  const s = await settings(db)
  if (!s.manual || limitation(s, provider) || (await migrationOutboundHeld()))
    throw Error('Manual research is unavailable. Check service settings.')
  const plants = await db.plantDefinition.findMany({
    where: { collectionId, collection: allowedCollection, id: { in: ids } },
  })
  if (plants.length !== ids.length || plants.some((p) => !eligible(p)))
    throw Error('Only active monitored targets can be checked.')
  const count = await db.watchJob.count({
    where: { requestedBy: userId, createdAt: { gte: new Date(+now - 3600000) } },
  })
  if (count + ids.length > 20) throw Error('Hourly manual research limit reached.')
  if ((await budget(db, s, now)).remaining < provider.reserve(template(s)))
    throw Error('Insufficient Wishlist Watch budget.')
  const jobs = []
  for (const p of plants) {
    const signed = await approval(db, p, s, now, userId, consent?.authorizationId)
    if (
      !signed ||
      (consent?.key && signed.key !== consent.key) ||
      (consent?.terms && consent.terms(p.id) !== displayedTerms(p, s))
    )
      throw Error('Manual research settings changed. Refresh and try again.')
    const job = await enqueue(db, p, now, userId, signed)
    if (job.requestedBy !== userId || (job.plan as { key?: string } | null)?.key !== signed.key)
      throw Error('Manual research is already scheduled for this plant.')
    jobs.push(job)
  }
  return jobs
}
const candidateSource = Prisma.sql`FROM "PlantDefinition" p JOIN "Collection" c ON c.id=p."collectionId"
 WHERE c.status='ACTIVE' AND c."aiFeaturesEnabled" AND c."aiCuratorEnabled" AND NOT p."isValidated"
 AND p."acquisitionStatus" IN ('WISHLIST','RESEARCHING','ACTIVELY_SEEKING')
 AND COALESCE(p."watchPolicy"->>'mode','ACTIVE')='ACTIVE'
`
export async function schedulePreview(db: DB, now = new Date()) {
  const [rows, samples] = await Promise.all([
    db.$queryRaw<Cohort[]>`SELECT COALESCE(p."acquisitionPriority",0) AS rating,
      (p."watchPolicy"->>'days')::int AS days, COUNT(*)::int AS count
      ${candidateSource} GROUP BY 1,2`,
    db.$queryRaw<Sample[]>`SELECT plan->>'model' AS model, plan->>'window' AS "window",
      AVG("costMicros")::float8 AS mean, COUNT(*)::int AS count FROM "WatchJob"
      WHERE state='COMPLETED' AND "requestedBy" IS NULL AND "reservedMicros"=0
      AND "finishedAt" BETWEEN ${new Date(+now - 90 * day)} AND ${now}
      AND "costMicros">0 AND usage->>'inputTokens' IS NOT NULL AND usage->>'outputTokens' IS NOT NULL
      GROUP BY 1,2`,
  ])
  return { rows, samples }
}
function isDue(p: PlantDefinition, s: Settings, now: Date) {
  const next = nextCheck(p, s)
  return scheduledTarget(p, s) && (!p.watchRetryAt || p.watchRetryAt <= now) && (!next || next <= now)
}
async function schedule(db: DB, s: Settings, now: Date) {
  // Sort oldest attempts first. Priority breaks ties, including initial backlog.
  const rows = await db.$queryRaw<
    { id: string }[]
  >`SELECT p.id ${candidateSource}
 AND (${s.minimumRating}::int = 0 OR p."acquisitionPriority" >= ${s.minimumRating}::int)
 AND (p."watchRetryAt" IS NULL OR p."watchRetryAt"<=${now})
 AND (p."watchLastSuccess" IS NULL OR p."watchLastSuccess" + (COALESCE((p."watchPolicy"->>'days')::int,${s.days}) * interval '1 day') <= ${now} + interval '2 hours')
 AND NOT EXISTS(SELECT 1 FROM "WatchJob" j WHERE j."activeKey"=p.id)
 ORDER BY p."watchLastAttempt" ASC NULLS FIRST,p."acquisitionPriority" DESC NULLS LAST,p.id LIMIT 32`
  const plants = await db.plantDefinition.findMany({ where: { id: { in: rows.map((r) => r.id) } } })
  for (const row of rows) {
    const p = plants.find((p) => p.id === row.id)
    if (p && isDue(p, s, now)) return enqueue(db, p, now)
  }
}
async function prepare(
  db: DB,
  p: PlantDefinition,
  s: Settings,
  now: Date,
  job: Pick<WatchJob, 'id' | 'collectionId'>
) {
  const a = policy(p),
    key = { collectionId: job.collectionId, plantDefinitionId: p.id }
  const [aliases, preferred, history] = await Promise.all([
    db.plantAlias.findMany({ where: key, select: { name: true }, take: 10, orderBy: { id: 'asc' } }),
    db.plantDefinitionPreferredSeller.findMany({
      where: { ...key, seller: { collectionId: key.collectionId, active: true } },
      select: { seller: { select: { name: true } } },
      orderBy: { sortOrder: 'asc' },
      take: 8,
    }),
    db.plantObservation.findMany({
      where: { ...key, listingId: null, vendor: { not: null } },
      orderBy: { observedAt: 'desc' },
      select: { vendor: true },
      take: 20,
    }),
  ])
  const known: Search['known'] = []
  const plan = template(s)
  plan.target = hash([job.id, p.id]).slice(0, 24)
  plan.region = a.region ?? s.region
  // Keep the cycle boundary fixed across successful chunks, even if a pass
  // takes longer than the revisit interval. Only a failed retry may reopen
  // already checked leads so that a blocked seller cannot starve the others.
  const boundary = p.watchLastSuccess ?? new Date(0)
  const cutoff = p.watchFailures
    ? new Date(Math.max(+boundary, +addCalendarDays(now, -(a.days ?? s.days))))
    : boundary
  const limit = Math.floor((s.calls - 2) / 2)
  let cursor: string | undefined
  // Each completed chunk advances checkedAt, even when the offer is unchanged.
  // Only the final successful chunk advances the target's revisit clock.
  do {
    const leads = await db.watchListing.findMany({
      where: {
        ...key,
        excluded: false,
        OR: [
          { checkedAt: null },
          { checkedAt: { lte: cutoff } },
          { issue: { in: ['BLOCKED', 'UNVERIFIED', 'RESTORED'] } },
        ],
      },
      include: {
        current: { select: { evidence: true } },
        history: {
          where: key,
          orderBy: { observedAt: 'desc' },
          take: 1,
          select: { vendor: true, availability: true, condition: true },
        },
      },
      orderBy: [
        { checkedAt: { sort: 'asc', nulls: 'first' } },
        { eventAt: { sort: 'asc', nulls: 'last' } },
        { id: 'asc' },
      ],
      take: 50,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    })
    cursor = leads.length === 50 ? leads[49].id : undefined
    for (const l of leads) {
      const x = proof.safeParse(l.current?.evidence).data,
        last = l.history[0],
        retailer = x?.retailer ?? last?.vendor ?? null
      if (
        !productLead(l.url) ||
        (l.variant && !publicTerm(l.variant)) ||
        blockedSeller(s, p, { url: l.url, retailer: retailer ?? '' })
      )
        continue
      if (known.length === limit) {
        plan.more = true
        break
      }
      known.push({
        url: l.url,
        variant: l.variant,
        retailer: publicTerm(retailer),
        stock: x?.stock ?? last?.availability ?? 'UNKNOWN',
        form: x?.condition ?? null,
      })
      plan.leads.push(l.id)
    }
  } while (cursor && !plan.more)
  const terms = (items: (string | null)[]) => [
    ...new Set(items.map(publicTerm).filter((x): x is string => !!x)),
  ]
  const retailers = terms([
    ...preferred.map((x) => x.seller.name),
    ...s.preferred,
    ...history.map((x) => x.vendor),
  ])
    .filter((x) => ![...a.excluded, ...s.excluded].some((n) => n.toLowerCase() === x.toLowerCase()))
    .slice(0, 20)
  plan.broad =
    (!known.length && !retailers.length) ||
    !p.watchLastBroad ||
    addCalendarDays(p.watchLastBroad, s.broadDays) <= now
  const context: Search = {
    name: publicTerm(plantName(p)) ?? '',
    aliases: terms(aliases.map((x) => x.name)),
    size: publicTerm(p.desiredSpecimenSize),
    form: a.form,
    preferred: retailers,
    known,
    previousIncomplete: p.watchFailures > 0,
  }
  return { plan, context }
}
async function permitted(db: DB, j: WatchJob, s: Settings) {
  const signed = (j.plan as { approval?: { authorizationId?: string; grant?: string } } | null)?.approval
  if (
    signed?.authorizationId &&
    (!j.requestedBy ||
      (await authorization(db, signed.authorizationId, j.requestedBy, new Date())) !== signed.grant)
  )
    return null
  const plant = await db.plantDefinition.findFirst({
    where: { id: j.plantDefinitionId, collectionId: j.collectionId, collection: allowedCollection },
  })
  if (
    !s.enabled ||
    !s.allowTemporaryStorage ||
    !plant ||
    !eligible(plant) ||
    (j.requestedBy && (!s.manual || !(await access(db, j.collectionId, j.requestedBy, true))))
  )
    return null
  return plant
}
async function claim(db: DB, provider: ResearchProvider, now: Date, lane: 'poll' | 'submit' | 'any') {
  await lockWatch(db)
  const s = await settings(db)
  if (lane !== 'poll') {
    const expired = await db.watchJob.findMany({
      where: {
        finishedAt: { lt: new Date(+now - s.retentionDays * day) },
        reservedMicros: 0,
        activeKey: null,
        OR: [{ providerId: { not: null } }, { requestedBy: { not: null } }, { plan: { not: Prisma.DbNull } }],
      },
      take: 100,
      select: { id: true },
    })
    if (expired.length)
      await db.watchJob.updateMany({
        where: { id: { in: expired.map((r) => r.id) } },
        data: {
          plan: Prisma.DbNull,
          usage: Prisma.DbNull,
          requestedBy: null,
          providerId: null,
          contextHash: null,
        },
      })
  }
  // A lost POST acknowledgement cannot safely be reconstructed. Never release this hold on a timer.
  await db.watchJob.updateMany({
    where: { state: 'SUBMITTING', dueAt: { lte: now } },
    data: { state: 'UNCERTAIN', reason: 'SUBMISSION_UNKNOWN' },
  })
  const pending =
    lane === 'submit'
      ? null
      : await db.watchJob.findFirst({
          where: { state: { in: ['PENDING', 'POLLING'] }, dueAt: { lte: now } },
          orderBy: { dueAt: 'asc' },
        })
  const lease = randomUUID(),
    dueAt = new Date(+now + 2 * minute)
  if (pending) {
    const p = await permitted(db, pending, s)
    const plan = planSchema.parse(pending.plan)
    const job = await db.watchJob.update({
      where: { id: pending.id },
      data: { state: 'POLLING', lease, dueAt },
    })
    return {
      job,
      plan,
      cancel: !p || pending.contextHash !== botanicalKey(p) || plan.region !== (policy(p).region ?? s.region),
      context: undefined,
    }
  }
  if (lane === 'poll' || await currentCreditPause(db)) return
  const problem = limitation(s, provider)
  if (problem) return
  const money = await budget(db, s, now)
  if (money.active >= s.concurrency) return
  const waiting = await db.watchJob.findFirst({
    where: { state: { in: ['QUEUED', 'BUDGET'] }, dueAt: { lte: now } },
    orderBy: { createdAt: 'asc' },
  })
  if (
    !waiting &&
    money.remaining < provider.reserve(template(s)) &&
    (await db.watchJob.count({ where: { state: 'BUDGET' } }))
  )
    return
  const j = waiting ?? (await schedule(db, s, now))
  if (!j) return
  const p = await permitted(db, j, s)
  if (!p || (!j.requestedBy && !scheduledTarget(p, s))) {
    await db.watchJob.update({
      where: { id: j.id },
      data: { state: 'CANCELLED', finishedAt: now, activeKey: null },
    })
    return
  }
  const { plan, context } = await prepare(db, p, s, now, j)
  if (j.requestedBy) {
    const saved = j.plan as { authorizationId?: string; key?: string } | null
    const current = await approval(db, p, s, now, j.requestedBy, saved?.authorizationId)
    if (!current || current.key !== saved?.key) {
      await db.watchJob.update({
        where: { id: j.id },
        data: { state: 'CANCELLED', reason: 'APPROVAL_CHANGED', finishedAt: now, activeKey: null },
      })
      return
    }
    plan.approval = current
  }
  if (!context.name) {
    await db.watchJob.update({
      where: { id: j.id },
      data: { state: 'CANCELLED', reason: 'PRIVATE_INPUT', finishedAt: now, activeKey: null },
    })
    await db.plantDefinition.update({
      where: { id: p.id },
      data: { watchRetryAt: new Date(+now + day) },
      select: { id: true },
    })
    return
  }
  const reservedMicros = provider.reserve(plan)
  if (reservedMicros > money.remaining) {
    await db.watchJob.update({
      where: { id: j.id },
      data: {
        state: 'BUDGET',
        reason: 'BUDGET',
        dueAt: new Date(Math.min(+money.reset, +now + 15 * minute)),
      },
    })
    return
  }
  const job = await db.watchJob.update({
    where: { id: j.id },
    data: {
      state: 'SUBMITTING',
      submittedAt: now,
      reason: null,
      lease,
      dueAt,
      reservedMicros,
      contextHash: botanicalKey(p),
      plan,
    },
  })
  await db.plantDefinition.update({
    where: { id: p.id, updatedAt: p.updatedAt },
    data: { watchLastAttempt: now, updatedAt: p.updatedAt },
    select: { id: true },
  })
  return { job, plan, context, cancel: false }
}
type Work = NonNullable<Awaited<ReturnType<typeof claim>>>
async function finish(db: DB, w: Work, now: Date, r?: Result, error?: ProviderError['kind']) {
  await lockWatch(db)
  const j = await db.watchJob.findFirst({
    where: { id: w.job.id, lease: w.job.lease, state: { in: running } },
  })
  if (!j) return
  const where = { id: j.id }
  if (!r && error !== 'REJECTED' && !(error === 'BUSY' && !j.providerId)) {
    const stale = +now - +j.submittedAt! > day
    const retry = j.providerId && error !== 'EXPIRED' && !stale
    return db.watchJob.update({
      where,
      data: {
        state: retry ? 'PENDING' : 'UNCERTAIN',
        lease: null,
        dueAt: new Date(+now + 3 * minute),
        reason: error ?? 'UNCERTAIN',
      },
    })
  }
  if (r?.state === 'pending' && +now - +j.submittedAt! > day)
    return db.watchJob.update({ where, data: { state: 'UNCERTAIN', lease: null, reason: 'EXPIRED' } })
  if (r?.state === 'pending') {
    return db.watchJob.update({
      where,
      data: { providerId: r.id, state: 'PENDING', lease: null, dueAt: new Date(+now + 2 * minute) },
    })
  }
  const s = await settings(db),
    p = await permitted(db, j, s)
  const obsolete =
    !p || w.cancel || j.contextHash !== botanicalKey(p) || w.plan.region !== (policy(p).region ?? s.region)
  let state = obsolete || r?.state === 'cancelled' ? 'CANCELLED' : 'FAILED'
  let reason: string | null = error ?? 'PROVIDER'
  if (
    p &&
    !obsolete &&
    r?.data?.target === w.plan.target &&
    (r.state === 'completed' || r.state === 'incomplete')
  ) {
    const outcome = await recordResults(db, p, s, j.id, w.plan, r, now, j.submittedAt ?? now)
    state = outcome.partial || w.plan.more ? 'PARTIAL' : 'COMPLETED'
    reason = outcome.partial ? 'INCOMPLETE' : w.plan.more ? 'MORE_LEADS' : null
  }
  if (p && !obsolete) {
    const ok = state === 'COMPLETED',
      more = reason === 'MORE_LEADS'
    await db.plantDefinition.update({
      where: { id: p.id, updatedAt: p.updatedAt },
      select: { id: true },
      data: {
        updatedAt: p.updatedAt,
        watchLastSuccess: ok ? now : undefined,
        watchLastBroad: (ok || more) && w.plan.broad ? now : undefined,
        watchFailures: ok || more ? 0 : { increment: 1 },
        watchRetryAt: more
          ? now
          : ok
          ? null
          : new Date(+now + Math.min(day, 30 * minute * 2 ** Math.min(6, p.watchFailures))),
      },
    })
  }
  const cost = r ? r.cost ?? j.reservedMicros : 0
  if (r) {
    await db.aiUsageEvent.create({
      data: {
        collectionId: j.collectionId,
        feature: 'WISHLIST_WATCH',
        model: w.plan.model,
        createdAt: now,
        ...r.usage,
        estimatedCostDollars: (cost / 1e6).toFixed(6),
        success: state === 'COMPLETED',
        error: r.cost == null ? 'Usage unavailable. Full reservation counted.' : reason,
      },
    })
  }
  return db.watchJob.update({
    where,
    data: {
      state,
      reason,
      providerId: r?.id,
      finishedAt: now,
      lease: null,
      activeKey: null,
      reservedMicros: 0,
      costMicros: cost,
      usage: r?.usage,
    },
  })
}
export async function runWatch(
  db: PrismaClient,
  provider: ResearchProvider = openAI,
  clock = () => new Date(),
  lane: 'poll' | 'submit' | 'any' = 'any'
) {
  if (await migrationOutboundHeld()) return 'HOLD'
  const work = await db.$transaction((tx) => claim(tx, provider, clock(), lane), { timeout: 15000 })
  if (!work) return 'IDLE'
  let result: Result | undefined, problem: ProviderError['kind'] | undefined
  try {
    result = work.context
      ? await provider.submit(work.plan, work.context)
      : await provider.poll(work.job.providerId!, work.plan, work.cancel)
  } catch (e) {
    if (e instanceof CreditPaused && work.context) {
      await db.watchJob.updateMany({
        where: { id: work.job.id, lease: work.job.lease, state: 'SUBMITTING' },
        data: { state: 'QUEUED', lease: null, submittedAt: null, reservedMicros: 0, reason: 'CREDIT_PAUSE', dueAt: clock() },
      })
      return 'HOLD'
    }
    problem = e instanceof ProviderError ? e.kind : 'UNCERTAIN'
  }
  // Persist the remote handle before any mapping or history writes that could roll back.
  if (result && work.context) {
    const saved = await db.watchJob.updateMany({
      where: { id: work.job.id, lease: work.job.lease, state: { in: ['SUBMITTING', 'UNCERTAIN'] } },
      data: { providerId: result.id, state: 'POLLING' },
    })
    if (!saved.count) return 'SUPERSEDED'
  }
  const completed = await db.$transaction((tx) => finish(tx, work, clock(), result, problem), {
    timeout: 20000,
  })
  return completed?.state ?? 'SUPERSEDED'
}
