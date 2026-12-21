import {verifiedSession,historicalStock} from '@/lib/wishlist-watch/listings'
import { NewSightings } from '@/components/WishlistWatch'
import { BotanicalName } from '@/components/BotanicalName'
import { formatTypography } from '@/lib/typography'
import { plantDisplayName } from '@/lib/utils'
import Link from 'next/link'
import { PlantImage } from '@/components/PlantImage'
import { collectionPath, getCollectionContext, canCreateInCollection } from '@/lib/collections'
import { formatDate } from '@/lib/time'
import { WishlistQuickAdd } from '@/components/WishlistQuickAdd'
import { SlidersHorizontal, ShoppingBag, LayoutGrid, Leaf } from 'lucide-react'
import {
  canBrowseWishlist,
  isPublicWishlistVisitor,
  loadWishlistEntries,
  normalizeWishlistPublicSettings,
  wishlistEnvironmentSummary,
  wishlistPriceRange,
  wishlistFilters,
  filterWishlist,
  wishlistStatusLabels as statusLabels,
} from '@/lib/wishlist'
import { prisma } from '@/lib/prisma'
import { WishlistSelectionControls } from '@/components/WishlistSelectionControls'
import { PlantTagRow } from '@/components/PlantTagChip'

const control = 'min-w-0 max-w-full rounded-lg border bg-[var(--ax-field)] px-3 py-2 text-sm min-h-11'
const action = 'ax-action inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold'
const section = 'rounded-xl border border-[var(--ax-border)] bg-[var(--ax-surface)]'
function money(value: number, currency: string) {
  if (!/^[A-Z]{3}$/.test(currency)) return String(value)
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(value)
}

export default async function WishlistPage({
  searchParams,
}: {
  searchParams: Promise<{
    sightings?: string
    q?: string
    status?: string
    priority?: string
    genus?: string
    owned?: string
    sort?: string
    compact?: string
    catSafety?: string
    difficulty?: string
    size?: string
    locationType?: string
    recent?: string
    tag?: string
  }>
}) {
  const context = await getCollectionContext()
  const { collection } = context
  const publicVisitor = isPublicWishlistVisitor({
    userRole: context.user?.role,
    membershipStatus: context.membership?.status,
  })
  const allowed = canBrowseWishlist({
    acquisitionVisibility: collection.acquisitionVisibility,
    membershipRole: context.membership?.role,
    collectionVisibility: collection.visibility,
    userRole: context.user?.role,
    membershipStatus: context.membership?.status,
  })
  if (!allowed || collection.status === 'ARCHIVED') {
    return (
      <main className="ax-public-light min-h-screen bg-[#f8f3e6] px-4 py-12 text-stone-900">
        <section className="mx-auto max-w-2xl rounded-lg border border-stone-200 bg-white/80 p-6">
          <h1 className="font-serif text-3xl font-semibold">Wishlist unavailable</h1>
          <p className="mt-2 text-stone-600">
            This collection has not made its acquisition wishlist visible to you.
          </p>
          {!context.user && (
            <Link
              href={`/login?next=${encodeURIComponent(collectionPath(collection.slug, '/wishlist'))}`}
              className="mt-4 inline-block font-semibold text-[#2f6b45] underline"
            >
              Sign in
            </Link>
          )}
        </section>
      </main>
    )
  }

  const settings = normalizeWishlistPublicSettings(collection.wishlistPublicSettingsJson)
  const params = await searchParams
  const visibility = publicVisitor ? settings : undefined
  const sp = wishlistFilters(params, visibility)
  const allEntries = await loadWishlistEntries(prisma, collection.id, {
    includeFulfilled: publicVisitor ? settings.showFulfilled : true,
    publicOnly: publicVisitor,
  })
  const entries = filterWishlist(allEntries, sp, visibility)
  const compact = params.compact === '1'
  const base = collectionPath(collection.slug, '/wishlist')
  const query = new URLSearchParams(sp)
  if (compact) query.set('compact', '1')
  const exportQuery = new URLSearchParams(sp)
  exportQuery.set('collection', collection.slug)
  if (publicVisitor) exportQuery.set('public', '1')
  function link(key: string, value: string) {
    const next = new URLSearchParams(query)
    if (value) next.set(key, value)
    else next.delete(key)
    return base + '?' + next.toString()
  }
  const fulfilledCount = allEntries.filter((item) => item.acquisitionStatus === 'FULFILLED').length
  const activeCount = allEntries.length - fulfilledCount
  const advanced = [
    sp.genus,
    sp.catSafety,
    sp.difficulty,
    sp.size,
    sp.locationType,
    sp.tag,
    sp.owned,
    sp.recent,
  ].filter(Boolean).length
  const genera = Array.from(new Set(allEntries.map((entry) => entry.genus))).sort()
  const catSafetyOptions = Array.from(
    new Set(allEntries.map((entry) => entry.husbandryGuide?.toxicityPets).filter(Boolean) as string[])
  ).sort()
  const difficultyOptions = Array.from(
    new Set(allEntries.map((entry) => entry.husbandryGuide?.propagationDifficulty).filter(Boolean) as string[])
  ).sort()
  const sizeOptions = Array.from(
    new Set(allEntries.map((entry) => entry.desiredSpecimenSize).filter(Boolean) as string[])
  ).sort()
  const locationTypeOptions = Array.from(
    new Set(allEntries.map((entry) => entry.desiredLocation?.locationType.name).filter(Boolean) as string[])
  ).sort()
  const availableTags = Array.from(
    new Map(
      allEntries.flatMap((entry) => entry.tags.map((item) => [item.plantTag.id, item.plantTag] as const))
    ).values()
  ).sort((a, b) => a.name.localeCompare(b.name))
  const canAcquire = !publicVisitor && canCreateInCollection(context.user, context)

  const canSeeFulfilled = !publicVisitor || settings.showFulfilled
  const tabs = [
    ['ACTIVE', 'Wishlist', activeCount],
    ...(canSeeFulfilled
      ? [
          ['FULFILLED', 'Fulfilled', fulfilledCount],
          ['', 'All', allEntries.length],
        ]
      : []),
  ] as const
  const content = (
    <div className="mx-auto grid min-w-0 max-w-7xl gap-2 md:gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="mb-1 text-xs font-bold uppercase tracking-[.16em] text-[var(--ax-primary)]">
            {collection.name}
          </p>
          <h1 className="font-serif text-4xl font-bold">Plant Wishlist</h1>
          <p className="mt-1 text-sm text-[var(--ax-muted)]">
            {activeCount} active {canSeeFulfilled && <> · {fulfilledCount} fulfilled</>}
          </p>
          {collection.wishlistIntro && <p className="mt-1 max-w-3xl">{collection.wishlistIntro}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            className={control + ' inline-flex items-center gap-2 font-semibold'}
            href={link('compact', compact ? '' : '1')}
          >
            {compact ? <LayoutGrid size={17} aria-hidden /> : <ShoppingBag size={17} aria-hidden />}
            {compact ? 'Card view' : 'Shopping view'}
          </Link>
          {canAcquire && <WishlistQuickAdd key={collection.id} collectionSlug={collection.slug} />}
        </div>
      </header>
      {!publicVisitor && context.user && verifiedSession(context) && <NewSightings query={query.toString()} pageNumber={Number(params.sightings)} collection={collection} userId={context.user.id} admin={context.user.role==='SERVER_ADMIN'}/>}
      <form key={query.toString()} className={section + ' flex flex-wrap items-center gap-2 p-2 md:p-3'}>
        {compact && <input type="hidden" name="compact" value="1" />}
        <input
          type="search"
          aria-label="Search plants"
          className={control + ' flex-[2_1_9rem] lg:flex-[2_1_14rem]'}
          name="q"
          defaultValue={sp.q}
          placeholder="Search plants"
        />
        <button className={action + ' sm:hidden'}>Apply</button>
        <input
          type="checkbox"
          className="peer sr-only sm:hidden"
          id="wishlist-filters"
          aria-controls="wishlist-options"
          defaultChecked={advanced > 0 || Boolean(sp.priority)}
        />
        <label
          htmlFor="wishlist-filters"
          className="cursor-pointer rounded-lg border p-3 peer-checked:bg-[var(--ax-primary-soft)] peer-focus-visible:ring-2 sm:hidden"
        >
          <SlidersHorizontal size={17} aria-hidden />
          <span className="sr-only">Show filters and sorting</span>
        </label>
        <div id="wishlist-options" className="hidden w-full flex-wrap gap-2 peer-checked:flex sm:contents">
          <select
            aria-label="Acquisition status"
            className={control + ' flex-[1_1_8rem]'}
            name="status"
            defaultValue={sp.status || ''}
          >
            <option value="">All statuses</option>
            <option value="ACTIVE">Active targets</option>
            {Object.entries(statusLabels)
              .filter(([value]) => value !== 'FULFILLED' || canSeeFulfilled)
              .map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
          </select>
          {(!publicVisitor || settings.showPriority) && (
            <select
              aria-label="Priority"
              className={control + ' flex-[1_1_8rem]'}
              name="priority"
              defaultValue={sp.priority || ''}
            >
              <option value="">All priorities</option>
              {[5, 4, 3, 2, 1].map((value) => (
                <option key={value} value={value}>
                  Priority {value}
                </option>
              ))}
            </select>
          )}
          <select
            aria-label="Sort wishlist"
            className={control + ' flex-[1_1_9rem]'}
            name="sort"
            defaultValue={sp.sort || 'priority'}
          >
            {(!publicVisitor || settings.showPriority) && <option value="priority">Highest priority</option>}
            <option value="newest">Newest added</option>
            <option value="name">Botanical name</option>
            {(!publicVisitor || settings.showLatestPublicObservation) && (
              <option value="observed">Recently observed</option>
            )}
            {(!publicVisitor || settings.showObservedPriceRange) && (
              <option value="price">Lowest price by currency</option>
            )}
            <option value="status">Status</option>
          </select>
          <button className={action + ' hidden sm:inline-flex'}>Apply filters</button>
          <details className="basis-full" open={advanced > 0}>
            <summary className="w-fit cursor-pointer py-1 text-sm font-semibold">
              <SlidersHorizontal className="mx-1 inline-block" size={15} aria-hidden /> More filters{' '}
              {advanced > 0 && `(${advanced})`}
            </summary>
            <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2">
              <select aria-label="Genus" className={control} name="genus" defaultValue={sp.genus || ''}>
                <option value="">All genera</option>
                {genera.map((genus) => (
                  <option key={genus}>{genus}</option>
                ))}
              </select>
              {(!publicVisitor || settings.showOwnedCount) && (
                <select aria-label="Ownership" className={control} name="owned" defaultValue={sp.owned || ''}>
                  <option value="">Owned or unowned</option>
                  <option value="yes">Already owned</option>
                  <option value="no">Not owned</option>
                </select>
              )}
              {(
                [
                  ['catSafety', 'All pet safety guidance', settings.showCatSafety, catSafetyOptions],
                  ['difficulty', 'All difficulty levels', settings.showDifficulty, difficultyOptions],
                  ['size', 'All desired sizes', settings.showDesiredSize, sizeOptions],
                  [
                    'locationType',
                    'All planned settings',
                    settings.showPlannedLocationCategory,
                    locationTypeOptions,
                  ],
                ] as const
              ).map(
                ([key, label, visible, options]) =>
                  (!publicVisitor || visible) &&
                  options.length > 0 && (
                    <select
                      key={key}
                      aria-label={label}
                      className={control}
                      name={key}
                      defaultValue={sp[key] || ''}
                    >
                      <option value="">{label}</option>
                      {options.map((value) => (
                        <option key={value} value={value}>
                          {formatTypography(value, { mode: 'measurement' })}
                        </option>
                      ))}
                    </select>
                  )
              )}
              {(!publicVisitor || settings.showTags) && availableTags.length > 0 && (
                <select aria-label="Plant tag" className={control} name="tag" defaultValue={sp.tag || ''}>
                  <option value="">All plant tags</option>
                  {availableTags.map((tag) => (
                    <option key={tag.id} value={tag.id}>
                      {tag.name}
                    </option>
                  ))}
                </select>
              )}
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="recent" value="1" defaultChecked={sp.recent === '1'} /> Added in last
                90 days
              </label>
            </div>
          </details>
          <button className={action + ' sm:hidden'}>Apply filters</button>
        </div>
      </form>
      <nav
        aria-label="Wishlist views"
        className="flex flex-wrap items-center gap-1 text-[13px] sm:gap-2 sm:text-sm"
      >
        {tabs.map(([status, label, count]) => (
          <Link
            key={status}
            aria-current={(sp.status || '') === status || !canSeeFulfilled ? 'page' : undefined}
            className="rounded-full border px-2 py-2 sm:px-4 font-semibold aria-[current=page]:bg-[var(--ax-primary-soft)] aria-[current=page]:border-[var(--ax-primary)]"
            href={link('status', String(status))}
          >
            {label} · {count}
          </Link>
        ))}
        {entries.length !== allEntries.length && (
          <span className="ml-auto text-[var(--ax-muted)]">{entries.length} shown</span>
        )}
        {(advanced > 0 || sp.q || sp.status || sp.priority) && (
          <Link href={base + (compact ? '?compact=1' : '')} className="p-2 font-medium underline">
            Clear filters
          </Link>
        )}
      </nav>
      <form
        key={query.toString() + entries.map((e) => e.id).join(',')}
        action={collectionPath(collection.slug, '/acquisitions/bulk')}
        method="get"
      >
        {entries.length > 0 && (
          <WishlistSelectionControls exportQuery={exportQuery.toString()} canAcquire={canAcquire} />
        )}
        <div
          className={
            compact ? 'grid gap-2' : 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-4'
          }
        >
          {entries.map((entry) => {
            const name = plantDisplayName(entry)
            const latest = entry.plantObservations[0]
            const range = wishlistPriceRange(entry.plantObservations)
            const fulfilled = entry.acquisitionStatus === 'FULFILLED'
            const pipeline = collectionPath(
              collection.slug,
              '/acquisitions?definition=' +
                entry.id +
                (query.size ? '&returnQuery=' + encodeURIComponent(query.toString()) : '')
            )
            const photo = entry.coverPhoto
            const preferred = publicVisitor
              ? []
              : [
                  ...entry.preferredSellers.map((item) =>
                    item.sellerStorefront
                      ? item.seller.name + ' via ' + item.sellerStorefront.handleOrName
                      : item.seller.name
                  ),
                  ...entry.preferredDistributors.map((item) => item.distributor.name),
                ]
            const facts = [
              (!publicVisitor || settings.showPublicResearchSummary) && entry.acquisitionResearchSummary,
              wishlistEnvironmentSummary(entry.husbandryGuide),
              (!publicVisitor || settings.showCatSafety) &&
                entry.husbandryGuide?.toxicityPets &&
                'Pet safety · ' + entry.husbandryGuide.toxicityPets,
              (!publicVisitor || settings.showDifficulty) &&
                entry.husbandryGuide?.propagationDifficulty &&
                'Difficulty · ' + entry.husbandryGuide.propagationDifficulty,
              (!publicVisitor || settings.showPlannedLocationCategory) &&
                entry.desiredLocation &&
                'Growing setting · ' + entry.desiredLocation.locationType.name,
              preferred.length > 0 && 'Preferred · ' + preferred.join(', '),
              (!publicVisitor || settings.showObservedPriceRange) &&
                range &&
                'Observed range · ' +
                  money(range.low, range.currency) +
                  (range.high !== range.low ? '–' + money(range.high, range.currency) : '') +
                  ' ' +
                  range.currency,
              (!publicVisitor || settings.showLatestPublicObservation) &&
                latest &&
                'Last seen · ' +
                  formatDate(latest.observedAt) +
                  ' · ' +
                  (historicalStock(latest.evidence)??latest.availability.toLowerCase().replaceAll('_', ' ')) +
                  (!publicVisitor && latest.observedPrice != null
                    ? ' · ' + money(Number(latest.observedPrice), latest.currency) + ' ' + latest.currency
                    : ''),
            ].filter((value): value is string => !!value)
            const showTags = (!publicVisitor || settings.showTags) && entry.tags.length > 0
            return (
              <article
                key={entry.id}
                id={'wish-' + entry.id}
                className={
                  section +
                  ' flex min-w-0 scroll-mt-24 overflow-hidden shadow-sm target:ring-2 target:ring-[var(--ax-primary)] has-[:checked]:border-[var(--ax-primary)] ' +
                  (compact ? 'items-start' : 'flex-col')
                }
              >
                <div className="flex min-w-0 flex-1 flex-col gap-3 p-3 md:p-4 [overflow-wrap:anywhere]">
                  <div className="flex items-start gap-3">
                    {photo && (
                      <a
                        className={
                          compact
                            ? 'block h-16 w-16 shrink-0 overflow-hidden rounded-md'
                            : 'block h-24 w-24 shrink-0 overflow-hidden rounded-lg bg-[var(--ax-surface-muted)] sm:h-28 sm:w-28'
                        }
                        href={photo.path}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={'Enlarge reference image of ' + name}
                      >
                        <PlantImage src={photo} alt={name} />
                      </a>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <p className="flex flex-wrap items-center gap-1 text-xs font-bold uppercase tracking-wider text-[var(--ax-primary)]">
                          {!photo && <Leaf size={16} aria-hidden />}
                          {statusLabels[entry.acquisitionStatus || '']}
                        </p>
                        <label className="flex min-h-8 min-w-8 cursor-pointer items-center justify-end">
                          <input
                            aria-label={'Select ' + name}
                            type="checkbox"
                            name="definition"
                            value={entry.id}
                            className="h-5 w-5"
                          />
                        </label>
                      </div>
                      <div>
                        <h2 className="font-serif text-xl font-semibold leading-tight xl:text-2xl">
                          <BotanicalName value={entry} />
                        </h2>
                        {entry.aliases.length > 0 && (
                          <p className="mt-1 line-clamp-1 text-sm text-[var(--ax-muted)]">
                            {entry.aliases.map((alias) => alias.name).join(', ')}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[var(--ax-muted-strong)]">
                    {(!publicVisitor || settings.showPriority) && (
                      <span className="font-semibold text-[var(--ax-primary)]">
                        {entry.acquisitionPriority ? (
                          <>
                            <span aria-hidden>★ </span>Priority {entry.acquisitionPriority}/5
                          </>
                        ) : (
                          'Unranked'
                        )}
                      </span>
                    )}
                    {(!publicVisitor || settings.showOwnedCount) && (
                      <span>{entry.instances.length ? entry.instances.length + ' owned' : 'Not owned'}</span>
                    )}
                    {(!publicVisitor || settings.showDesiredSize) && entry.desiredSpecimenSize && (
                      <span>Size: {formatTypography(entry.desiredSpecimenSize, { mode: 'measurement' })}</span>
                    )}
                  </div>
                  {!publicVisitor && (
                    <dl className="flex flex-wrap gap-x-6 gap-y-2 rounded-lg bg-[var(--ax-primary-wash)] px-3 py-2 text-sm tabular-nums">
                      <div>
                        <dt className="text-xs font-medium text-[var(--ax-muted-strong)]">Maximum · USD</dt>
                        <dd className="text-xl font-bold text-[var(--ax-primary-strong)]">
                          {entry.maximumPurchasePrice != null
                            ? money(Number(entry.maximumPurchasePrice), 'USD')
                            : '—'}
                        </dd>
                      </div>
                      {entry.idealPurchasePrice != null && (
                        <div>
                          <dt className="text-xs font-medium text-[var(--ax-muted-strong)]">Target · USD</dt>
                          <dd className="text-xl">{money(Number(entry.idealPurchasePrice), 'USD')}</dd>
                        </div>
                      )}
                    </dl>
                  )}
                  {(facts.length > 0 || showTags) && (
                    <details className="text-sm">
                      <summary className="cursor-pointer py-1 font-semibold">Plant notes</summary>
                      <div className="mt-2 space-y-2 text-[var(--ax-muted-strong)]">
                        {facts.map((fact, i) => (
                          <p key={i}>{formatTypography(fact)}</p>
                        ))}
                        {showTags && <PlantTagRow tags={entry.tags.map((item) => item.plantTag)} />}
                      </div>
                    </details>
                  )}
                  {!publicVisitor && (
                    <div className="mt-auto flex flex-wrap items-center gap-3 border-t pt-3">
                      {canAcquire && !fulfilled && <Link className="py-2 text-sm font-semibold underline" prefetch={false} href={pipeline+'#monitoring'}>Monitor</Link>}
                      {canAcquire && (
                        <Link prefetch={false} className={action} href={pipeline + '&action=acquire#acquire'}>
                          {fulfilled ? 'Record another' : 'I got one!'}
                        </Link>
                      )}
                      <Link
                        prefetch={false}
                        className="py-2 text-sm font-semibold underline underline-offset-4"
                        href={pipeline + (fulfilled ? '#records' : '')}
                      >
                        Acquisition details
                      </Link>
                    </div>
                  )}
                </div>
              </article>
            )
          })}
          {!entries.length && (
            <p className={section + ' col-span-full p-5'}>
              {allEntries.length ? 'No plants match these filters.' : 'Your wishlist is empty.'}
            </p>
          )}
        </div>
      </form>
    </div>
  )
  return publicVisitor ? (
    <main className="ax-public-light min-h-screen bg-[#f8f3e6] px-4 py-8 text-stone-900">{content}</main>
  ) : (
    content
  )
}
