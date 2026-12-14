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

export default async function Intelligence({
  searchParams,
}: {
  searchParams: Promise<{
    profile?: string
    capacity?: string
    offset?: string
  }>
}) {
  const { collection, user } = await requireCollectionGardener()
  const { id, slug } = collection
  const params = await searchParams
  const capacity = Math.min(
    500,
    Math.max(1, Math.floor(Number(params.capacity) || 10))
  )
  const offset = Math.min(
    10000,
    Math.max(0, Math.floor(Number(params.offset) || 0))
  )
  const path = collectionPath(slug, '/care/intelligence')
  const [overview, audit, records, fit, wishlist, jobs, advice] =
    await Promise.all([
      summary(prisma, id),
      attention(prisma, id),
      history(prisma, id),
      environment(prisma, id),
      acquisitions(prisma, id),
      curator(prisma, id),
      inbox(prisma, id, offset),
    ])
  const load =
    overview.metrics[0].count <= 5000
      ? await workload(prisma, id, user.id, capacity)
      : null
  const definitions = await prisma.plantDefinition.findMany({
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
  const profiles = await prisma.inspectionProfile.findMany({
    where: { collectionId: id, archived: false },
    orderBy: { name: 'asc' },
    take: 100,
    select: { id: true, name: true },
  })
  const selected = profiles.find((p) => p.id === params.profile)
  const checks = await simulation(prisma, id, user.id, selected?.id)
  const reports = [
    ['Collection overview', overview],
    ['Needs attention', audit],
    ['Care workload', load],
    ['Inspection planning', checks],
    ['Issues by location', await patterns(prisma, id)],
    ['Environmental fit', fit],
    ['Health and botanical history', records],
    ['Wishlist and acquisitions', wishlist],
  ] as const
  return (
    <main className="inspections">
      <nav className="flex flex-wrap gap-4">
        <a href={collectionPath(slug, '/care')}>Care queue</a>
        <a href={collectionPath(slug, '/care/inspections')}>
          Inspections and plant health
        </a>
        <a href="#review">Review suggestions</a>
      </nav>
      <h1 className="text-2xl font-bold">Collection intelligence</h1>
      <p>
        {collection.name} · Each count includes its comparison group. A group of
        zero means there’s no evidence to assess.
      </p>
      {reports.map(([title, r]) => (
        <section key={title}>
          <h2>{title}</h2>
          {title === 'Inspection planning' && (
            <form action={path}>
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
              <div className="fields">
                {r.metrics.map((m) => (
                  <article key={m.measure}>
                    <strong>{m.measure}</strong>
                    <p className="text-xl">
                      {m.count} of {m.sample}
                    </p>
                    <p>{m.interpretation}</p>
                  </article>
                ))}
              </div>
              {r.limitations.map((t) => (
                <p key={t}>{t}</p>
              ))}
            </>
          ) : (
            <p>Workload is available for up to 5,000 active accessions.</p>
          )}
        </section>
      ))}
      <details>
        <summary>
          AI Curator · {jobs.pendingSuggestions} pending suggestions
        </summary>
        {jobs.jobs.map((j) => (
          <p key={j.id}>
            {j.kind} · {j.status}
          </p>
        ))}
        {!jobs.jobs.length && <p>No recent jobs.</p>}
      </details>
      <section id="review">
        <h2>External suggestions and research requests</h2>
        <p>
          Check the evidence before acting. External content is unverified.
          Accepting advice records your decision only. Use the usual workflow to
          make changes or start research.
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
                      Reported confidence · {Math.round(a.confidence * 100)}%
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
                  Send accepted inspection intervals to administrator review for
                  missing cadences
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
            <a href={path + '?offset=' + Math.max(0, offset - 25) + '#review'}>
              Previous
            </a>
          )}
          {advice.hasMore && (
            <a href={path + '?offset=' + (offset + 25) + '#review'}>Next</a>
          )}
        </nav>
      </section>
    </main>
  )
}
