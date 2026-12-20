import { ArrowLeft } from 'lucide-react'
import { SectionLinks } from '../inspections/sections'
import { Finding, MetricList } from './metrics'
import { IntegrationError } from '@/lib/integrations/contracts'
import { formatMeasurement } from '@/lib/typography'
import { hasAuthority } from '@/lib/protocols/store'
import { workflowInsights } from '@/lib/protocols/insights'
import { configureWatch, savedWatch } from '@/lib/collection-watch'
import { drill, missingSources } from '@/lib/collection-audit'
import { drill as querySchema } from '@/lib/integrations/audit-contracts'
import '../inspections/inspection.css'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { requireCollectionGardener, collectionPath } from '@/lib/collections'
import { BotanicalName } from '@/components/BotanicalName'
import {
  simulation,
  patterns,
  summary,
  attention,
  history,
  environment,
  acquisitions,
  workload,
  curator,
  inbox,
  decide,
} from '@/lib/collection-intelligence'

async function schedule(form: FormData) {
  'use server'
  const { collection, user } = await requireCollectionGardener()
  if (form.get('collectionId') !== collection.id)
    throw Error('Collection changed')
  await prisma.$transaction((db) =>
    configureWatch(db, collection.id, user.id, String(form.get('frequency')))
  )
  revalidatePath(collectionPath(collection.slug, '/care/intelligence'))
}
async function review(form: FormData) {
  'use server'
  const { collection, user } = await requireCollectionGardener()
  if (collection.id !== form.get('collectionId'))
    throw Error('Collection changed.')
  const ids = form.getAll('item').map(String)
  if (!ids.length || ids.length > 25)
    throw Error('Select up to 25 recommendations.')
  await prisma.$transaction(async (db) => {
    for (const id of ids)
      await decide(
        db,
        collection.id,
        user.id,
        id,
        String(form.get('version-' + id)),
        String(form.get('decision'))
      )
  })
  revalidatePath(collectionPath(collection.slug, '/care/intelligence'))
}

// A bounded report may be unavailable while the remaining reports are valid.
async function bounded<T>(report: Promise<T>) {
  try {
    return await report
  } catch (error) {
    if (
      error instanceof IntegrationError &&
      ['scope_too_large', 'audit_scope_too_large', 'scope_changed'].includes(
        error.code
      )
    )
      return null
    throw error
  }
}
const unavailable =
  'This report is unavailable. Check the collection size and linked records before trying again.'
const measures: Record<string, string> = {
  humidity: 'Humidity',
  temperature: 'Temperature',
  configuration: 'Care configuration',
  profile: 'Inspection profiles',
  fertilizer: 'Fertilizer',
  issues: 'Open or recurring issues',
  placement: 'Plant locations',
  repotting: 'Repotting queue',
  sports: 'Sport candidates',
}

export default async function Intelligence({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string
    metric?: string
    result?: string
    page?: string
    fingerprint?: string
    profile?: string
    capacity?: string
    offset?: string
  }>
}) {
  const { collection, user } = await requireCollectionGardener()
  const { id, slug } = collection
  const params = Object.fromEntries(
    Object.entries(await searchParams).filter(([, v]) => typeof v === 'string')
  )
  const capacity = Math.min(
    500,
    Math.max(1, Math.floor(Number(params.capacity) || 10))
  )
  const offset = Math.min(
    10000,
    Math.max(0, Math.floor(Number(params.offset) || 0))
  )
  const path = collectionPath(slug, '/care/intelligence')
  const sections = [
    ['overview', 'Overview'],
    ['findings', 'Explore records'],
    ['planning', 'Care planning'],
    ['history', 'Health & history'],
    ['review', 'Suggestions'],
  ]
  const view = params.metric
    ? 'findings'
    : params.profile !== undefined || params.capacity !== undefined
    ? 'planning'
    : params.offset
    ? 'review'
    : sections.some(([k]) => k === params.view) || params.view === 'sources'
    ? params.view
    : 'overview'
  const dashboard = view === 'overview'
  const planning = view === 'planning'
  const reviewing = view === 'review'
  const [
    overview,
    audit,
    records,
    fit,
    wishlist,
    jobs,
    advice,
    workflows,
    load,
    locations,
  ] = await Promise.all([
    dashboard ? summary(prisma, id) : null,
    dashboard ? bounded(attention(prisma, id)) : null,
    view === 'history' ? history(prisma, id, user.id) : null,
    dashboard ? bounded(environment(prisma, id)) : null,
    dashboard ? bounded(acquisitions(prisma, id)) : null,
    reviewing ? curator(prisma, id) : null,
    reviewing ? inbox(prisma, id, offset) : null,
    dashboard
      ? hasAuthority(
          prisma,
          { collectionId: id, userId: user.id },
          'GARDENER'
        ).then((allowed) => (allowed ? workflowInsights(prisma, id) : null))
      : null,
    planning
      ? prisma.plantInstance
          .count({ where: { collectionId: id, status: 'ACTIVE' } })
          .then((n) =>
            n <= 5000 ? workload(prisma, id, user.id, capacity) : null
          )
      : null,
    view === 'history' ? patterns(prisma, id) : null,
  ])
  const definitions = advice
    ? await prisma.plantDefinition.findMany({
        where: {
          collectionId: id,
          id: { in: advice.items.map((a) => a.definitionId) },
        },
        select: {
          id: true,
          genus: true,
          species: true,
          cultivarName: true,
          hybridNotation: true,
          authority: true,
        },
      })
    : []
  const profiles = planning
    ? await prisma.inspectionProfile.findMany({
        where: { collectionId: id, archived: false },
        orderBy: { name: 'asc' },
        take: 100,
        select: { id: true, name: true },
      })
    : []
  const selected = profiles.find((p) => p.id === params.profile)
  const checks = planning
    ? await simulation(prisma, id, user.id, selected?.id)
    : null
  const gaps =
    view === 'sources' ? await bounded(missingSources(prisma, id)) : null
  const sourcePage = Math.min(
    5000,
    Math.max(0, Math.floor(Number(params.page) || 0))
  )
  const sources = gaps?.items.slice(sourcePage, sourcePage + 25) ?? []
  const linkedPlants = sources.length
    ? await prisma.plantInstance.findMany({
        where: {
          collectionId: id,
          id: { in: sources.flatMap((s) => s.plantInstanceIds) },
        },
        select: { id: true, plantId: true },
      })
    : []
  const sourceLink = (page: number) =>
    path + '?view=sources&page=' + page + '&fingerprint=' + gaps?.fingerprint
  const observations =
    view === 'history'
      ? await prisma.note.findMany({
          where: { collectionId: id, entityType: 'AREA_PEST_OBSERVATION' },
          orderBy: { createdAt: 'desc' },
          take: 20,
        })
      : []
  const areas = observations.length
    ? await prisma.location.findMany({
        where: {
          collectionId: id,
          id: { in: observations.map((o) => o.entityId) },
        },
        select: { id: true, name: true },
      })
    : []
  const watch = dashboard ? await savedWatch(prisma, id, user.id) : null
  const query = querySchema.safeParse({
    collectionId: id,
    metric: params.metric,
    result: params.result,
    offset: params.page ?? 0,
    limit: 25,
  })
  const details = query.success
    ? await bounded(drill(prisma, user.id, query.data))
    : null
  const stale =
    !!details &&
    !!params.fingerprint &&
    params.fingerprint !== details.fingerprint
  const placements =
    details && !stale
      ? await prisma.location.findMany({
          where: {
            collectionId: id,
            id: {
              in: details.items.flatMap((item) =>
                item.locationId ? [item.locationId] : []
              ),
            },
          },
          select: { id: true, name: true },
        })
      : []
  const reports = dashboard
    ? ([
        ['Needs attention', audit],
        ['Collection overview', overview],
        ['Wishlist', wishlist],
      ] as const)
    : planning
    ? ([
        ['Care workload', load],
        ['Inspection planning', checks],
      ] as const)
    : view === 'history'
    ? ([
        ['Issues by location', locations],
        ['Health and botanical history', records],
      ] as const)
    : []
  const active = overview?.metrics[0].count ?? 0
  return (
    <main className="inspections">
      <header className="care-heading">
        <a href={collectionPath(slug, '/care')}>
          <ArrowLeft size={16} />
          Today’s Care
        </a>
        <h1>Collection intelligence</h1>
        <p>
          Spot growing conditions worth checking and gaps in your records. Open
          a finding to see which plants need a closer look.
        </p>
      </header>
      <SectionLinks
        links={sections.map(([id, title]) => ({
          id,
          title,
          href: id === 'overview' ? path : path + '?view=' + id,
        }))}
        current={view === 'sources' ? 'overview' : view}
      />
      {dashboard && (
        <>
          <div className="care-links">
            <strong>
              {collection.name} · {active} active{' '}
              {active === 1 ? 'plant' : 'plants'}
            </strong>
            <a href={collectionPath(slug, '/care/inspections')}>
              Inspections &amp; plant issues →
            </a>
          </div>
          <div className="care-grid">
            {fit &&
              fit.metrics
                .filter((m) => m.count > 0)
                .map((m) => (
                  <Finding
                    key={m.key}
                    metric={m}
                    path={path}
                    fingerprint={fit.fingerprint}
                    total={active}
                  />
                ))}
            {wishlist ? (
              <Finding
                source
                metric={wishlist.metrics[1]}
                path={path}
                fingerprint={wishlist.fingerprint}
              />
            ) : (
              <article>
                <h2>Acquisition sources</h2>
                <p>{unavailable}</p>
              </article>
            )}
            {fit ? (
              fit.metrics
                .filter((m) => !m.count)
                .map((m) => (
                  <Finding
                    key={m.key}
                    metric={m}
                    path={path}
                    fingerprint={fit.fingerprint}
                    total={active}
                  />
                ))
            ) : (
              <article>
                <h2>Growing conditions</h2>
                <p>{unavailable}</p>
              </article>
            )}
          </div>
          <p className="care-note">
            Comparisons use recorded location ranges, including inherited
            values. Missing placements and incomplete or invalid ranges are
            excluded for each measure.
          </p>
          {workflows && workflows.open > 0 && (
            <details>
              <summary>Workflow review · {workflows.blocked} blocked</summary>
              <p>
                Counts refer to enrollments. A plant can follow several
                workflows. Categories can overlap.
              </p>
              <ul className="grid gap-2">
                {(
                  [
                    [
                      'Blocked enrollments',
                      workflows.blocked,
                      workflows.open,
                      'status=BLOCKED',
                    ],
                    [
                      'Temporary care conflicts',
                      workflows.conflict,
                      workflows.blocked,
                      'attention=conflict',
                    ],
                    [
                      'Substrate recommendations to review',
                      workflows.substrate,
                      workflows.blocked,
                      'attention=substrate',
                    ],
                    [
                      'Overdue evaluations',
                      workflows.lateEvaluation,
                      workflows.active,
                      'attention=lateEvaluation',
                    ],
                    [
                      'Overdue treatment applications',
                      workflows.lateTreatment,
                      workflows.active,
                      'attention=lateTreatment',
                    ],
                  ] as const
                ).map(([label, count, total, filter]) => (
                  <li key={filter}>
                    <a href={collectionPath(slug, '/workflows') + '?' + filter}>
                      {label} · {count} of {total}
                    </a>
                  </li>
                ))}
              </ul>
              <p>
                Overdue counts include only active enrollments. Check the
                accession history before recording any work.
              </p>
            </details>
          )}
          <details>
            <summary>Collection watch · {watch?.frequency ?? 'OFF'}</summary>
            <p>
              Watch open issues and missing placements. Changes appear here
              after the worker runs.
            </p>
            {watch && (
              <p>
                {watch.message} · {watch.revision} changes · {watch.timezone}
              </p>
            )}
            <form action={schedule}>
              <input type="hidden" name="collectionId" value={id} />
              <label>
                Check frequency
                <select
                  name="frequency"
                  defaultValue={watch?.frequency ?? 'OFF'}
                >
                  <option value="OFF">Off</option>
                  <option value="DAILY">Daily</option>
                  <option value="WEEKLY">Weekly</option>
                  <option value="MONTHLY">Monthly</option>
                  <option value="EVENT">On collection events</option>
                </select>
              </label>
              <button>Save watch</button>
            </form>
          </details>
        </>
      )}
      {view === 'sources' && (
        <section>
          <h2>Acquisitions without a source</h2>
          {!gaps ? (
            <p>{unavailable}</p>
          ) : params.fingerprint && gaps.fingerprint !== params.fingerprint ? (
            <p>
              Records changed. <a href={path}>Refresh the overview</a>
            </p>
          ) : (
            <>
              {!sources.length && <p>No records on this page.</p>}
              {sources.map((g) => (
                <article key={g.id}>
                  <strong>Acquisition · {g.id}</strong>
                  <div className="care-links">
                    {g.plantInstanceIds.map((i) => (
                      <a key={i} href={collectionPath(slug, '/instances/' + i)}>
                        {linkedPlants.find((p) => p.id === i)?.plantId ?? i}
                      </a>
                    ))}
                    <a
                      href={collectionPath(
                        slug,
                        '/acquisitions?definition=' + g.definitionId
                      )}
                    >
                      View acquisitions →
                    </a>
                  </div>
                </article>
              ))}
              <div className="care-links">
                {sourcePage > 0 && (
                  <a href={sourceLink(Math.max(0, sourcePage - 25))}>
                    Previous
                  </a>
                )}
                {sourcePage + 25 < gaps.items.length && (
                  <a href={sourceLink(sourcePage + 25)}>Next</a>
                )}
              </div>
            </>
          )}
        </section>
      )}
      {view === 'history' && (
        <details>
          <summary>Recent area pest observations</summary>
          {!observations.length && <p>No area observations recorded.</p>}
          {observations.map((row) => {
            const area = areas.find((a) => a.id === row.entityId)
            if (!area) return null
            try {
              const entry = JSON.parse(row.note)
              return (
                <p key={row.id}>
                  {area.name} · {String(entry.pest)} ·{' '}
                  {String(entry.observedAt)} · {String(entry.evidence)}
                </p>
              )
            } catch {
              return null
            }
          })}
        </details>
      )}
      {view === 'findings' && (
        <section id="findings">
          <h2>Explore findings</h2>
          <form action={path + '#findings'}>
            <div className="fields">
              <label>
                Measure
                <select
                  name="metric"
                  defaultValue={params.metric ?? 'humidity'}
                >
                  {Object.entries(measures).map(([key, label]) => (
                    <option value={key} key={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Records
                <select
                  name="result"
                  defaultValue={params.result ?? 'affected'}
                >
                  {['affected', 'excluded', 'matched', 'all'].map((k) => (
                    <option key={k} value={k}>
                      {k[0].toUpperCase() + k.slice(1)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button>Show records</button>
          </form>
          {params.metric && !query.success && (
            <p role="alert">Choose a valid measure and record group.</p>
          )}
          {query.success && !details && <p role="alert">{unavailable}</p>}
          {stale ? (
            <p>The assessment changed. Run the search again.</p>
          ) : (
            details &&
            query.success && (
              <>
                <p>
                  {details.total} {details.total === 1 ? 'record' : 'records'} ·{' '}
                  {measures[query.data.metric]} · {query.data.result}
                </p>
                {query.data.offset > 0 && (
                  <a
                    href={
                      path +
                      '?' +
                      new URLSearchParams({
                        metric: query.data.metric,
                        result: query.data.result,
                        page: String(Math.max(0, query.data.offset - 25)),
                        fingerprint: details.fingerprint,
                      }) +
                      '#findings'
                    }
                  >
                    Previous
                  </a>
                )}
                {details.items.map((item) => (
                  <details key={item.id}>
                    <summary>
                      {item.plantId} ·{' '}
                      <BotanicalName
                        value={{
                          genus: item.genus ?? '',
                          species: item.species,
                          cultivarName: item.cultivarName,
                        }}
                      />{' '}
                      ·{' '}
                      {item.reason === query.data.metric
                        ? item.result
                        : item.reason}
                    </summary>
                    <p>
                      Location ·{' '}
                      {placements.find((p) => p.id === item.locationId)?.name ??
                        'Unassigned'}
                    </p>
                    {item.required.length > 0 && (
                      <p>
                        Preferred{' '}
                        {formatMeasurement(
                          item.required
                            .map((n) => n ?? 'unknown')
                            .join(' to ') +
                            (query.data.metric === 'humidity' ? '%' : ' °C')
                        )}{' '}
                        · Location range{' '}
                        {formatMeasurement(
                          item.observed
                            .map((n) => n ?? 'unknown')
                            .join(' to ') +
                            (query.data.metric === 'humidity' ? '%' : ' °C')
                        )}{' '}
                      </p>
                    )}
                    {item.cadences.map((c) => (
                      <p key={c.activity}>
                        {c.activity} · {c.source} · {c.interval} {c.unit}
                      </p>
                    ))}
                    <a href={collectionPath(slug, '/instances/' + item.id)}>
                      View accession
                    </a>
                  </details>
                ))}
                {details.hasMore && (
                  <a
                    href={
                      path +
                      '?metric=' +
                      query.data.metric +
                      '&result=' +
                      query.data.result +
                      '&page=' +
                      (query.data.offset + 25) +
                      '&fingerprint=' +
                      details.fingerprint +
                      '#findings'
                    }
                  >
                    Next records
                  </a>
                )}
              </>
            )
          )}
        </section>
      )}
      {planning && (
        <p className="care-note">
          Estimate the work across all open tasks, including upcoming tasks.
          Comparing intervals does not change schedules.
        </p>
      )}
      {reports.map(([title, r]) => (
        <section key={title}>
          <h2>{title}</h2>
          {title === 'Needs attention' && (
            <p>
              Check the records before changing care. Issue counts here cover
              plants with open or recurring issues. The inspection overview also
              includes issues under monitoring.
            </p>
          )}
          {title === 'Inspection planning' && (
            <form action={path}>
              <input type="hidden" name="view" value="planning" />
              <input type="hidden" name="capacity" value={capacity} />
              <label>
                Compare an instance profile
                <select name="profile" defaultValue={selected?.id ?? ''}>
                  <option value="">Current configuration</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <button>Compare intervals</button>
            </form>
          )}
          {title === 'Care workload' && (
            <form action={path}>
              {selected && (
                <input type="hidden" name="profile" value={selected.id} />
              )}
              <label>
                Tasks per session
                <input
                  name="capacity"
                  type="number"
                  min="1"
                  max="500"
                  defaultValue={capacity}
                />
              </label>
              <button>Simulate workload</button>
            </form>
          )}
          {r ? (
            <>
              <MetricList
                metrics={
                  title === 'Wishlist' ? r.metrics.slice(0, 1) : r.metrics
                }
                path={path}
                fingerprint={r.fingerprint}
              />
              {r.limitations.map((t) => (
                <p key={t}>{t}</p>
              ))}
            </>
          ) : (
            <p>
              {title === 'Care workload'
                ? 'Workload is available for up to 5,000 active accessions.'
                : unavailable}
            </p>
          )}
        </section>
      ))}
      {jobs && advice && (
        <>
          {' '}
          <details>
            <summary>
              AI Curator · {jobs.pendingSuggestions} pending suggestions
            </summary>
            {jobs.jobs.map((j) => (
              <p key={j.id}>
                {j.kind} · {j.status} · {j.attempts} of {j.maxAttempts} attempts{' '}
                {j.reason} {j.retryAt}{' '}
                {j.proposals.map((p) => (
                  <span className="block" key={p.id}>
                    {p.activity} · {p.status} · {p.rationale}
                  </span>
                ))}
              </p>
            ))}
            {!jobs.jobs.length && <p>No recent jobs.</p>}
          </details>
          <section id="review">
            <h2>External suggestions and research requests</h2>
            <p>
              Check the evidence before acting. External content is unverified.
              Accepting advice records your decision only. Use the usual
              workflow to make changes or start research.
            </p>
            {!advice.items.length ? (
              <p>No suggestions on this page.</p>
            ) : (
              <form action={review}>
                <input type="hidden" name="collectionId" value={id} />
                {advice.items.map((a) => {
                  const definition = definitions.find(
                    (d) => d.id === a.definitionId
                  )
                  return (
                    <article key={a.id}>
                      <input
                        type="hidden"
                        name={'version-' + a.id}
                        value={a.updatedAt}
                      />
                      <label>
                        <input type="checkbox" name="item" value={a.id} />{' '}
                        <strong>{a.title}</strong>
                      </label>
                      {definition && <BotanicalName value={definition} />}
                      <p>
                        {a.origin} · {a.topic} · {a.status} {a.outcome}
                      </p>
                      {a.cadence && (
                        <p>
                          {a.cadence.activity} · {a.cadence.interval}{' '}
                          {a.cadence.unit} · Administrator review{' '}
                          {a.implementation ?? 'not requested'}
                        </p>
                      )}
                      <p>{a.reason}</p>
                      <p>Evidence · {a.evidence}</p>
                      {a.corroboration.map((e, i) => (
                        <p key={i}>Additional evidence · {e}</p>
                      ))}
                      {a.source && <p>Source · {a.source}</p>}
                      {a.topic !== 'RESEARCH' && (
                        <p>
                          Reported confidence · {Math.round(a.confidence * 100)}
                          %
                        </p>
                      )}
                    </article>
                  )
                })}
                <label>
                  Decision for selected suggestions
                  <select name="decision" defaultValue="" required>
                    <option value="" disabled>
                      Choose a decision
                    </option>
                    <option value="ACCEPTED">Accept as advice</option>
                    <option value="DISMISSED">Dismiss</option>
                    <option value="SNOOZED">Snooze for seven days</option>
                    <option value="REVIEW">Reassess</option>
                    <option value="PREPARE">
                      Send accepted inspection intervals to administrator review
                      for missing cadences
                    </option>
                    <option value="HELPFUL">Accepted advice was helpful</option>
                    <option value="INEFFECTIVE">
                      Accepted advice was ineffective
                    </option>
                    <option value="UNCERTAIN">Outcome uncertain</option>
                  </select>
                </label>
                <button>Save decision</button>
              </form>
            )}
            <nav className="flex gap-4">
              {offset > 0 && (
                <a
                  href={
                    path + '?offset=' + Math.max(0, offset - 25) + '#review'
                  }
                >
                  Previous
                </a>
              )}
              {advice.hasMore && (
                <a href={path + '?offset=' + (offset + 25) + '#review'}>Next</a>
              )}
            </nav>
          </section>
        </>
      )}
    </main>
  )
}
