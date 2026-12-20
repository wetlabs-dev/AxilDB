import {
  ArrowLeft,
  ArrowRight,
  ClipboardCheck,
  Leaf,
  Search,
} from 'lucide-react'
import { SectionLinks } from './sections'
import { filterAuthorizedCare } from '@/lib/protocols/authority'
import { visiblePlans } from '@/lib/protocols/plan-scope'
import './inspection.css'
import { randomUUID } from 'node:crypto'
import type { InspectionProfile, IssueObservation } from '@prisma/client'
import { BotanicalName } from '@/components/BotanicalName'
import {
  requireCollectionLogger,
  canEditInCollection,
  collectionPath,
} from '@/lib/collections'
import { prisma } from '@/lib/prisma'
import { getCareQueue } from '@/lib/care-queue'
import { cadenceLabel, cadenceUnits } from '@/lib/care-cadences'
import { dateInputValue, formatDate, timeZoneForPreference } from '@/lib/time'
import {
  inspectionActivities,
  inspectionCadence,
  inspectionInclude,
} from '@/lib/inspections'
import {
  severities,
  certainties,
  statuses,
  trends,
} from '@/lib/issue-contracts'
import { openStatuses, plantPhoto } from '@/lib/plant-issues'
import { profileImpact } from '@/lib/inspection-impact'
import { Catalog, Workload } from './catalog'
import { saveInspection } from './actions'

function options(values: readonly string[]) {
  return values.map((v) => <option key={v}>{v}</option>)
}
function interval(name: string, label: string, value = 7, unit = 'DAY') {
  return (
    <div className="fields">
      <label>
        {label}
        <input
          type="number"
          required
          min={1}
          max={3650}
          name={name}
          defaultValue={value}
        />
      </label>
      <label>
        Unit
        <select
          name={name === 'interval' ? 'unit' : name + 'Unit'}
          defaultValue={unit}
        >
          {cadenceUnits.map((u) => (
            <option key={u} value={u}>
              {u.toLowerCase()}s
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}

export default async function Inspections({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>
}) {
  const raw = await searchParams
  const query = Object.fromEntries(
    Object.entries(raw).filter(([, value]) => typeof value === 'string')
  )
  const context = await requireCollectionLogger()
  const { id: collectionId, slug } = context.collection,
    userId = context.user.id
  const edit = canEditInCollection(context.user, context)
  const path = collectionPath(slug, '/care/inspections')
  const timezone = timeZoneForPreference(
    await prisma.emailPreference.findUnique({ where: { userId } })
  )
  const now = new Date(),
    today = dateInputValue(now, timezone)
  const [plants, profiles, settings, queue, definitions] = await Promise.all([
    prisma.plantInstance.findMany({
      where: { collectionId, status: 'ACTIVE' },
      orderBy: { plantId: 'asc' },
      include: {
        ...inspectionInclude,
        currentLocation: { select: { name: true } },
        issues: {
          orderBy: { updatedAt: 'desc' },
          include: {
            observations: {
              orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
              take: 1,
            },
          },
        },
      },
    }),
    prisma.inspectionProfile.findMany({
      where: { collectionId },
      orderBy: { name: 'asc' },
    }),
    prisma.collection.findUniqueOrThrow({
      where: { id: collectionId },
      select: { inspectionCombined: true },
    }),
    getCareQueue(prisma, {
      collectionId,
      collectionSlug: slug,
      userId,
      timezone,
      now,
    }),
    prisma.plantDefinition.findMany({
      where: { collectionId },
      select: {
        id: true,
        inspectionProfileId: true,
        genus: true,
        species: true,
        cultivarName: true,
      },
    }),
  ])
  await filterAuthorizedCare(prisma, collectionId, plants)
  const plant = plants.find((p) => p.id === query.plant)
  const definition = definitions.find(
    (d) => d.id === (plant?.plantDefinitionId || query.definition)
  )
  const filters = new URLSearchParams()
  for (const key of [
    'location',
    'category',
    'severity',
    'trend',
    'q',
    'history',
  ])
    if (typeof query[key] === 'string' && query[key])
      filters.set(key, query[key])
  const returnView = ['today', 'issues', 'monitoring'].includes(query.view)
    ? query.view
    : filters.size
    ? 'issues'
    : 'overview'
  const view =
    plant || (definition && edit)
      ? 'plant'
      : query.profile || query.view === 'profiles'
      ? 'profiles'
      : returnView
  function destination(id: string) {
    if (id === 'overview') return path
    const params = new URLSearchParams(id === 'issues' ? filters : undefined)
    params.set('view', id)
    return path + '?' + params
  }
  function url(id: string, anchor = 'plant') {
    const params = new URLSearchParams(filters)
    params.set('plant', id)
    params.set('view', returnView)
    if (anchor === 'report') params.set('report', '1')
    return path + '?' + params + '#' + anchor
  }
  const sections = [
    ['overview', 'Overview'],
    ['today', 'Inspections'],
    ['issues', 'Plant issues'],
    ['monitoring', 'Monitoring'],
    ['profiles', 'Profiles'],
  ]
  const filterInputs = Array.from(filters, ([key, value]) => (
    <input type="hidden" key={key} name={'filter-' + key} value={value} />
  ))
  const hidden = (command: string, id = '', version = 0) => (
    <>
      {filterInputs}
      <input type="hidden" name="view" value={returnView} />
      <input type="hidden" name="command" value={command} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="plant" value={plant?.id || ''} />
      <input type="hidden" name="definition" value={definition?.id || ''} />
      <input type="hidden" name="version" value={version} />
      <input type="hidden" name="request" value={randomUUID()} />
      <input type="hidden" name="issued" value={now.getTime()} />
    </>
  )
  const issues = plants.flatMap((p) =>
    p.issues.map((i) => ({ p, i, last: i.observations[0] }))
  )
  const active = issues.filter(({ i }) => openStatuses.includes(i.status))
  const filtered = (query.history ? issues : active)
    .filter(
      ({ p, i, last }) =>
        (!query.location || p.currentLocation?.name === query.location) &&
        (!query.category || i.category === query.category) &&
        (!query.severity || last?.severity === query.severity) &&
        (!query.trend || last?.trend === query.trend) &&
        (!query.q ||
          (p.plantId + ' ' + i.title)
            .toLowerCase()
            .includes(query.q.toLowerCase()))
    )
    .sort(
      (a, b) =>
        severities.findIndex((s) => s === b.last?.severity) -
          severities.findIndex((s) => s === a.last?.severity) ||
        b.i.updatedAt.getTime() - a.i.updatedAt.getTime()
    )
  const review = [...new Set(filtered.map(({ p }) => p.id))]
  const due = queue.filter(
    (i) =>
      !i.quietToday && !i.schedulingConflict && i.key === i.taskType + ':' + i.plantInstanceId &&
      ['HEALTH_CHECK', 'PEST_CHECK'].includes(i.taskType) &&
      dateInputValue(i.dueAt, timezone) <= today
  )
  const plantsById = new Map(plants.map((p) => [p.id, p]))
  const byPlant = new Map<string, typeof due>()
  const sessions = new Set<string>()
  const overdue = due.filter(
    (item) => dateInputValue(item.dueAt, timezone) < today
  ).length
  const watched = plants
    .flatMap((p) =>
      p.inspectionWatches
        .filter((w) => !w.endsAt || w.endsAt > now)
        .map((w) => ({ p, w }))
    )
    .sort(
      (a, b) =>
        (a.w.reviewAt?.getTime() ?? Infinity) -
        (b.w.reviewAt?.getTime() ?? Infinity)
    )
  const reviewsDue = watched.filter(
    ({ w }) => w.startsAt <= now && w.reviewAt && w.reviewAt <= now
  ).length
  due.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
  for (const item of due) {
    const p = plantsById.get(item.plantInstanceId ?? '')
    const coordinate =
      (p?.inspectionProfile || p?.plantDefinition.inspectionProfile)
        ?.coordinate ?? true
    const key =
      settings.inspectionCombined && coordinate
        ? String(item.plantInstanceId)
        : item.key
    sessions.add(key)
    if (p) byPlant.set(p.id, [...(byPlant.get(p.id) ?? []), item])
  }
  const [photos, plans, events, history] = plant
    ? await Promise.all([
        prisma.photo.findMany({
          where: plantPhoto(collectionId, plant.id),
          select: { id: true, caption: true, createdAt: true },
        }),
        prisma.treatmentPlan.findMany({
          where: {
            ...visiblePlans(userId),
            collectionId,
            plantInstanceId: plant.id,
          },
          select: { id: true, title: true },
        }),
        prisma.plantCareEvent.findMany({
          where: { collectionId, plantInstanceId: plant.id },
          orderBy: { performedAt: 'desc' },
          select: { id: true, eventType: true, performedAt: true },
        }),
        prisma.issueObservation.findMany({
          where: { issue: { plantInstanceId: plant.id } },
          orderBy: { recordedAt: 'desc' },
        }),
      ])
    : [[], [], [], []]
  function details(o?: IssueObservation) {
    return (
      <>
        <div className="fields">
          <label>
            Severity
            <select name="severity" defaultValue={o?.severity}>
              {options(severities)}
            </select>
          </label>
          <label>
            Trend
            <select name="trend" defaultValue={o?.trend}>
              {options(trends)}
            </select>
          </label>
          <label>
            Assessment
            <select name="certainty" defaultValue={o?.certainty}>
              {options(certainties)}
            </select>
          </label>
          <label>
            Observed on
            <input
              type="date"
              name="observed"
              max={today}
              defaultValue={today}
            />
          </label>
          <label>
            Extent
            <input
              name="extent"
              maxLength={300}
              defaultValue={o?.extent || ''}
            />
          </label>
          <label>
            Affected structures
            <input
              name="structures"
              maxLength={300}
              defaultValue={o?.structures || ''}
            />
          </label>
        </div>
        <label>
          Evidence
          <input name="evidence" maxLength={1000} />
        </label>
        <label>
          Observation
          <textarea name="notes" maxLength={4000} />
        </label>
        <div className="fields">
          <label>
            Approved photo
            <select name="photo">
              <option value="">None</option>
              {photos.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.caption || formatDate(p.createdAt, timezone)} ·{' '}
                  {p.id.slice(-6)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Treatment plan
            <select name="treatment">
              <option value="">None</option>
              {plans.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Care record
            <select name="event">
              <option value="">None</option>
              {events.map((e) => (
                <option key={e.id} value={e.id}>
                  {formatDate(e.performedAt, timezone)} ·{' '}
                  {e.eventType.toLowerCase().replaceAll('_', ' ')}
                </option>
              ))}
            </select>
          </label>
        </div>
      </>
    )
  }
  function assignment(current: string | null) {
    return (
      <form action={saveInspection}>
        {hidden('assign')}
        <input type="hidden" name="previous" value={current || ''} />
        <label>
          {plant ? 'Instance' : 'Definition'} profile
          <select name="profile" defaultValue={current || ''}>
            <option value="">No profile</option>
            {profiles
              .filter((p) => !p.archived || p.id === current)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.archived ? ' (archived)' : ''}
                </option>
              ))}
          </select>
        </label>
        <p>
          Existing individual overrides take priority. Clearing a profile
          restores the underlying schedule.
        </p>
        <button>Save assignment</button>
      </form>
    )
  }
  const reviewing = edit
    ? profiles.find((p) => p.id === query.profile)
    : undefined
  const impact = reviewing
    ? await profileImpact(prisma, collectionId, reviewing.id)
    : undefined
  function profileForm(p?: InspectionProfile, duplicate = false) {
    const updating = p && !duplicate
    const affected = plants.filter(
      (i) =>
        (i.inspectionProfileId || i.plantDefinition.inspectionProfileId) ===
        p?.id
    )
    const linked = definitions.filter((d) => d.inspectionProfileId === p?.id)
    return (
      <form action={saveInspection}>
        {hidden('profile', updating ? p.id : '', p?.version)}
        <label>
          Name
          <input
            required
            name="name"
            maxLength={100}
            defaultValue={duplicate ? p?.name + ' copy' : p?.name}
          />
        </label>
        <label>
          Description
          <input
            name="description"
            maxLength={500}
            defaultValue={p?.description || ''}
          />
        </label>
        {updating && impact ? (
          <>
            <input type="hidden" name="impact" value={impact.hash} />
            <Workload
              {...{
                health: p.health,
                healthUnit: p.healthUnit,
                pest: p.pest,
                pestUnit: p.pestUnit,
              }}
              counts={inspectionActivities.map(
                (a) =>
                  impact.targets.filter((t) => t.activities.includes(a)).length
              )}
            />
          </>
        ) : (
          <>
            {interval(
              'health',
              'Health interval',
              p?.health ?? 28,
              p?.healthUnit
            )}
            {interval('pest', 'Pest interval', p?.pest ?? 28, p?.pestUnit)}
          </>
        )}
        <label>
          <input
            type="checkbox"
            name="coordinate"
            defaultChecked={p?.coordinate ?? true}
          />{' '}
          Group checks when both are due
        </label>
        {updating && (
          <>
            <label>
              <input
                type="checkbox"
                name="archived"
                defaultChecked={p.archived}
              />{' '}
              Archive for new assignments only
            </label>
            <p>
              {linked.length} definitions · {affected.length} active plants
              using this profile before overrides
            </p>
            {affected.map((i) => (
              <p key={i.id}>
                {i.plantId} ·{' '}
                {inspectionActivities
                  .map((a) => inspectionCadence(a, i, now, timezone).source)
                  .join(' / ')}
              </p>
            ))}
            <label>
              <input type="checkbox" name="reviewed" required /> I reviewed the
              shared schedule change.
            </label>
          </>
        )}
        <button>{updating ? 'Update profile' : 'Create profile'}</button>
      </form>
    )
  }
  return (
    <main className="inspections">
      <header className="care-heading">
        <a href={collectionPath(slug, '/care')}>
          <ArrowLeft size={16} />
          Today’s Care
        </a>
        <h1>Inspections &amp; plant issues</h1>
        <p>
          Check plants for pests and signs of stress. Record what you see and
          follow up on concerns until they’re resolved.
        </p>
      </header>
      <SectionLinks
        links={sections.map(([id, title]) => ({
          id,
          title,
          href: destination(id),
        }))}
        current={view}
      />

      {query.error === 'details' ? (
        <p role="alert">
          Nothing was saved. Care notes require a completed check. Select or
          name an issue to save observation details or links.
        </p>
      ) : (
        query.error && (
          <p role="alert">
            Nothing was saved. Check dates, duplicate names, active issues and
            permissions. Refresh before retrying.
          </p>
        )
      )}
      {query.saved && (
        <p role="status">Saved. Checks already logged today were skipped.</p>
      )}
      {view === 'overview' && (
        <div className="care-grid">
          <article className="care-highlight">
            <h2>
              <ClipboardCheck />
              Scheduled inspections
            </h2>
            <strong className="care-count">
              {byPlant.size}{' '}
              <small>
                {byPlant.size === 1 ? 'plant' : 'plants'} · {due.length}{' '}
                {due.length === 1 ? 'check' : 'checks'}
              </small>
            </strong>
            <div className="care-tags">
              <span className={overdue ? 'late' : ''}>{overdue} overdue</span>
              <span>{due.length - overdue} due today</span>
            </div>
            <p>
              {due.length
                ? 'Start with the oldest checks. Record health and pest checks separately as you complete them.'
                : 'You’re caught up. You can still inspect a plant below.'}
            </p>
            <a className="ax-care-action" href={destination('today')}>
              View inspections <ArrowRight size={16} />
            </a>
          </article>
          <article className="care-highlight">
            <h2>
              <Leaf />
              Plant issues
            </h2>
            <strong className="care-count">
              {active.length}{' '}
              <small>
                {active.length === 1 ? 'active issue' : 'active issues'}
              </small>
            </strong>
            {active.length > 0 && (
              <div className="care-tags">
                {openStatuses.map((status) => (
                  <span key={status}>
                    {status} ·{' '}
                    {active.filter(({ i }) => i.status === status).length}
                  </span>
                ))}
              </div>
            )}
            <p>
              {active.length
                ? 'Review the most severe issues first, add observations or update their status.'
                : 'No active issues. Report a concern at any time, even when no inspection is due.'}
            </p>
            <div className="care-links">
              <a className="ax-care-action" href={destination('issues')}>
                Review issues <ArrowRight size={16} />
              </a>
              <a href={path + '?report=1#choose'}>Report an issue</a>
            </div>
          </article>
        </div>
      )}
      {view === 'overview' && reviewsDue > 0 && (
        <a className="care-note" href={destination('monitoring')}>
          Monitoring reviews due · {reviewsDue}
        </a>
      )}
      {view !== 'profiles' && (
        <form
          id="choose"
          className="care-picker"
          action={path + '#' + (query.report ? 'report' : 'plant')}
        >
          <input type="hidden" name="view" value={returnView} />
          {Array.from(filters, ([key, value]) => (
            <input key={key} type="hidden" name={key} value={value} />
          ))}
          {query.report && <input type="hidden" name="report" value="1" />}
          <label>
            {query.report
              ? 'Choose a plant to report an issue'
              : 'Find a plant by accession or location'}
            <select name="plant" required defaultValue={plant?.id || ''}>
              <option value="">Choose a plant</option>
              {plants.map((p) => (
                <option key={p.id} value={p.id}>
                  {[p.plantId, p.currentLocation?.name]
                    .filter(Boolean)
                    .join(' · ')}
                </option>
              ))}
            </select>
          </label>
          <button>
            <Search size={16} />
            {query.report ? 'Report an issue' : 'Review plant'}
          </button>
        </form>
      )}
      {plant && (
        <section id="plant">
          <a href={destination(returnView)}>
            ← Back to {sections.find(([id]) => id === returnView)?.[1]}
          </a>
          <h2>
            <span>
              {plant.plantId} · <BotanicalName value={plant.plantDefinition} />
            </span>
          </h2>
          <p>{plant.currentLocation?.name || 'No location'}</p>
          <div className="flex flex-wrap gap-4">
            <a
              href={collectionPath(
                slug,
                '/instances/' + plant.id + '#care-cadences'
              )}
            >
              Individual settings
            </a>
            {edit && (
              <a href={path + '?definition=' + plant.plantDefinitionId}>
                Definition settings
              </a>
            )}
            <a href="#history">Issue history</a>
            <a href="#watch">Monitoring</a>
            {returnView === 'issues' && review.length > 1 && (
              <a
                href={url(
                  review[(review.indexOf(plant.id) + 1) % review.length]
                )}
              >
                Next affected plant
              </a>
            )}
          </div>
          {inspectionActivities.map((a, j) => {
            const r = inspectionCadence(a, plant, now, timezone)
            return (
              <p key={a}>
                {j ? 'Pest' : 'Health'} · {cadenceLabel(r.cadence)} · {r.source}
              </p>
            )
          })}
          {edit && (
            <details>
              <summary>Assign profile</summary>
              {assignment(plant.inspectionProfileId)}
            </details>
          )}
          <form action={saveInspection}>
            {hidden('record')}
            <fieldset>
              <legend>Record today’s inspection</legend>
              <label>
                <input type="checkbox" name="HEALTH_CHECK" /> I completed the
                health check
              </label>
              <label>
                <input type="checkbox" name="PEST_CHECK" /> I completed the pest
                check
              </label>
              <label>
                Care notes
                <input name="careNotes" maxLength={2000} />
              </label>
            </fieldset>
            <details id="report" open={!!query.report}>
              <summary>Report new issues with or without a check</summary>
              <Catalog
                existing={plant.issues
                  .filter((i) => openStatuses.includes(i.status))
                  .map((i) => i.title)}
              />
              <p>
                Select or name an issue to save these details. They apply to all
                selected issues. Submit separately if the observations differ.
              </p>
              {details()}
            </details>
            <button>Save selected checks and issues</button>
          </form>
          <h2 id="history">Issue history</h2>
          {!plant.issues.length && <p>No issues recorded for this plant.</p>}
          {plant.issues.map((i) => (
            <details key={i.id}>
              <summary>
                {i.title} · {i.status} · {i.observations[0]?.severity}
              </summary>
              {history
                .filter((o) => o.issueId === i.id)
                .map((o) => (
                  <article key={o.id}>
                    <strong>
                      {formatDate(o.observedAt, timezone)} · {o.status}
                    </strong>
                    <p>
                      {[
                        o.severity,
                        o.certainty,
                        o.trend,
                        o.extent,
                        o.structures,
                        o.evidence,
                        o.notes,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    <small>
                      {[
                        photos.find((p) => p.id === o.photoId),
                        plans.find((t) => t.id === o.treatmentId)?.title,
                        ...events
                          .filter((e) => o.eventIds.includes(e.id))
                          .map((e) =>
                            e.eventType.toLowerCase().replaceAll('_', ' ')
                          ),
                      ]
                        .map((v) =>
                          typeof v === 'object' && v
                            ? 'Photo ' + v.id.slice(-6)
                            : v
                        )
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </article>
                ))}
              <form action={saveInspection}>
                {hidden('record', i.id, i.version)}
                <input type="hidden" name="title" value={i.title} />
                <label>
                  Status
                  <select name="status" defaultValue={i.status}>
                    {options(statuses)}
                  </select>
                </label>
                {details(i.observations[0])}
                <button>Add observation</button>
              </form>
            </details>
          ))}
          <h2 id="watch">Temporary monitoring</h2>
          <p>
            The shortest active interval wins. Ending monitoring leaves issues
            open. Closing an issue leaves its monitoring in place.
          </p>
          {plant.inspectionWatches.map((w) => (
            <article key={w.id}>
              {w.reason} ·{' '}
              {w.activity === 'BOTH'
                ? 'Both'
                : w.activity === 'PEST_INSPECTION'
                ? 'Pest'
                : 'Health'}{' '}
              · {cadenceLabel(w)} · {formatDate(w.startsAt, timezone)} –{' '}
              {w.endsAt ? formatDate(w.endsAt, timezone) : 'until ended'}{' '}
              {plant.issues.find((i) => i.id === w.issueId)?.title}
              {w.reviewAt && <p>Review {formatDate(w.reviewAt, timezone)}</p>}
              {edit && (!w.endsAt || w.endsAt > now) && (
                <form action={saveInspection}>
                  {hidden('end', w.id)}
                  <button>End monitoring</button>
                </form>
              )}
            </article>
          ))}
          {edit && (
            <details>
              <summary>Add monitoring</summary>
              <form action={saveInspection}>
                {hidden('watch')}
                <label>
                  Reason
                  <input required name="reason" maxLength={500} />
                </label>
                <label>
                  Issue
                  <select name="issue">
                    <option value="">Independent</option>
                    {plant.issues.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Checks
                  <select name="activity">
                    <option value="BOTH">Both</option>
                    <option value="GENERAL_INSPECTION">Health</option>
                    <option value="PEST_INSPECTION">Pest</option>
                  </select>
                </label>
                {interval('interval', 'Interval')}
                <div className="fields">
                  <label>
                    Start
                    <input type="date" name="start" defaultValue={today} />
                  </label>
                  <label>
                    Review
                    <input type="date" name="review" />
                  </label>
                  <label>
                    Stop before
                    <input type="date" name="end" />
                  </label>
                </div>
                <button>Start monitoring</button>
              </form>
            </details>
          )}
        </section>
      )}
      {!plant && definition && edit && (
        <section>
          <h2>
            <BotanicalName value={definition} />
          </h2>
          <p>
            {
              plants.filter(
                (p) =>
                  p.plantDefinitionId === definition.id &&
                  !p.inspectionProfileId
              ).length
            }{' '}
            active plants without an instance profile. Explicit definition
            intervals take priority over the definition profile.
          </p>
          {assignment(definition.inspectionProfileId)}
        </section>
      )}
      {view === 'today' && (
        <section id="today">
          <h2>Due today or overdue</h2>
          <p>
            {sessions.size} sessions · {due.length} checks · Oldest first
          </p>
          {!byPlant.size && <p>No routine checks are due.</p>}
          {Array.from(byPlant, ([id, items]) => {
            const p = plantsById.get(id)!
            return (
              <a key={id} className="care-row" href={url(id)}>
                <span>
                  <b>{p.plantId}</b> ·{' '}
                  <BotanicalName value={p.plantDefinition} />
                  <small>
                    {items[0].locationPath ||
                      p.currentLocation?.name ||
                      'No location'}
                    {items.length > 1 &&
                      sessions.has(id) &&
                      ' · Routine Inspection'}
                  </small>
                </span>
                <span className="care-tags">
                  {items.map((item) => {
                    const late = dateInputValue(item.dueAt, timezone) < today
                    return (
                      <span className={late ? 'late' : ''} key={item.key}>
                        {item.taskType === 'HEALTH_CHECK' ? 'Health' : 'Pest'} ·{' '}
                        {formatDate(item.dueAt, timezone)}
                        {late ? ' · overdue' : ''}
                      </span>
                    )
                  })}
                </span>
                <b>Inspect →</b>
              </a>
            )
          })}
        </section>
      )}
      {view === 'monitoring' && (
        <section id="monitoring">
          <h2>Temporary monitoring</h2>
          <p>
            Extra checks stay in place until they end, even if the related issue
            is resolved.
          </p>
          {!watched.length && (
            <p>
              No current or upcoming monitoring periods.
              {edit ? ' Choose a plant above to start monitoring.' : ''}
            </p>
          )}
          {watched.map(({ w, p }) => (
            <a className="care-row" href={url(p.id, 'watch')} key={w.id}>
              <span>
                {p.plantId} · {w.reason}
                <small>
                  {cadenceLabel(w)} ·{' '}
                  {w.startsAt > now
                    ? 'Starts ' + formatDate(w.startsAt, timezone)
                    : 'Active'}
                </small>
              </span>
              {w.reviewAt && (
                <span>Review {formatDate(w.reviewAt, timezone)}</span>
              )}
              <b>View →</b>
            </a>
          ))}
        </section>
      )}
      {view === 'issues' && (
        <section id="issues">
          <h2>Plant issues</h2>
          <p>
            {review.length} plants · {filtered.length} issues · highest severity
            first
          </p>
          <div className="care-links">
            <a
              className="ax-care-action"
              href={path + '?view=issues&report=1&' + filters + '#choose'}
            >
              Report an issue
            </a>
            {filters.size > 0 && (
              <a href={path + '?view=issues'}>Clear filters</a>
            )}
          </div>
          <form action={path + '#issues'}>
            <input type="hidden" name="view" value="issues" />
            <div className="fields">
              <label>
                Search
                <input name="q" defaultValue={query.q} />
              </label>
              <label>
                Location
                <select name="location" defaultValue={query.location}>
                  <option value="">All</option>
                  {options([
                    ...new Set(
                      plants
                        .map((p) => p.currentLocation?.name || '')
                        .filter(Boolean)
                    ),
                  ])}
                </select>
              </label>
              <label>
                Category
                <select name="category" defaultValue={query.category}>
                  <option value="">All</option>
                  {options([...new Set(issues.map((r) => r.i.category))])}
                </select>
              </label>
              <label>
                Severity
                <select name="severity" defaultValue={query.severity}>
                  <option value="">All</option>
                  {options(severities)}
                </select>
              </label>
              <label>
                Trend
                <select name="trend" defaultValue={query.trend}>
                  <option value="">All</option>
                  {options(trends)}
                </select>
              </label>
            </div>
            <label>
              <input
                name="history"
                type="checkbox"
                defaultChecked={!!query.history}
              />{' '}
              Include resolved and dismissed
            </label>
            <button>Filter issues</button>
          </form>
          {!filtered.length && (
            <p>
              {filters.size
                ? 'No issues match these filters.'
                : 'No active issues. Include resolved and dismissed issues to see past records.'}
            </p>
          )}
          {filtered.map(({ p, i, last }) => (
            <article key={i.id}>
              <a href={url(p.id, 'history')}>
                {p.plantId} · {i.title}
              </a>
              <p>
                {[
                  p.currentLocation?.name,
                  i.status,
                  last?.severity,
                  last?.certainty,
                  last?.trend,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </article>
          ))}
        </section>
      )}
      {view === 'profiles' && (
        <section id="profiles">
          <h2>Inspection profiles</h2>
          <p>
            Profiles set repeat intervals for health and pest checks. You can
            still set individual schedules.
          </p>
          {edit && (
            <>
              <form action={saveInspection}>
                {hidden('combine')}
                <label>
                  <input
                    name="combined"
                    type="checkbox"
                    defaultChecked={settings.inspectionCombined}
                  />{' '}
                  Show a Routine Inspection when both checks are due
                </label>
                <button>Save grouping</button>
              </form>
              <form action={saveInspection}>
                {hidden('starters')}
                <button>Add missing starter profiles</button>
              </form>
              <details>
                <summary>New profile</summary>
                {profileForm()}
              </details>
            </>
          )}
          {profiles.map((p) => (
            <details key={p.id} open={p.id === reviewing?.id}>
              <summary>
                {p.name} {p.archived ? '· archived' : ''} · Health{' '}
                {cadenceLabel({ interval: p.health, unit: p.healthUnit })} ·
                Pest {cadenceLabel({ interval: p.pest, unit: p.pestUnit })}
              </summary>
              <p>{p.description}</p>
              {edit && (
                <>
                  <details>
                    <summary>Duplicate</summary>
                    {profileForm(p, true)}
                  </details>
                  {p.id === reviewing?.id ? (
                    profileForm(p)
                  ) : (
                    <a href={path + '?profile=' + p.id + '#profiles'}>
                      Edit and review impact
                    </a>
                  )}
                </>
              )}
            </details>
          ))}
        </section>
      )}
    </main>
  )
}
