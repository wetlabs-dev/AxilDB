import assert from 'node:assert/strict'
import type { Fixture } from './check-integrations-care-fixture'
import { operations } from '../lib/integrations/registry'
import { recordResults } from '../lib/wishlist-watch/listings'
import { template, runWatch } from '../lib/wishlist-watch/worker'
import { adminSchema } from '../lib/wishlist-watch/domain'
export async function checkWatch({
  prisma: db,
  def,
  collectionId,
  call,
  draft,
  approve,
  commit,
  reviewed,
  user,
  auth,
  grants,
  exercised,
}: Fixture) {
  assert(!process.env.OPENAI_API_KEY)
  const watch = 'collection.wishlist.watch',
    account = 'account.preferences.watch',
    read = watch + '.read'
  const ops = operations.filter((op) => op.id.startsWith(watch) || op.id.startsWith(account))
  assert.equal(ops.length, 10)
  assert(ops.every((op) => !op.defaultGrant))
  const config = adminSchema.parse({ enabled: true, manual: true, budget: 10, allowTemporaryStorage: true })
  await db.aiCuratorSettings.upsert({
    where: { id: 'global' },
    create: { enabled: true, wishlistWatch: config },
    update: { enabled: true, wishlistWatch: config },
  })
  await db.collection.update({ where: { id: collectionId }, data: { aiCuratorEnabled: true } })
  const plant = await db.plantDefinition.update({
    where: { id: def.id },
    data: {
      acquisitionStatus: 'WISHLIST',
      maximumPurchasePrice: 20,
      watchPolicy: { excluded: ['Other'], form: 'ESTABLISHED' },
    },
  })
  const id = plant.id,
    stamp = { id, expectedUpdatedAt: plant.updatedAt.toISOString() }
  await call(read, { id, collectionId: 'unauthorized' }, true)
  await call(account + '.read', { userId: 'another' }, true)
  const digest = await call(account + '.read', {})
  assert.equal(digest.preference.frequency, 'OFF')
  await reviewed(account + '.edit', {
    expectedUpdatedAt: digest.updatedAt,
    preference: { ...digest.preference, frequency: 'WEEKLY' },
  })
  assert.equal((await call(account + '.read', {})).preference.frequency, 'WEEKLY')
  const entry = {
    kind: 'OBSERVATION',
    vendor: 'Synthetic',
    observedPrice: '12',
    currency: 'USD',
    observed: true,
    listingUrl: 'https://garden.example.org/a',
  }
  const params = {
    ...stamp,
    date: '2026-05-05',
    entry: { ...entry, listingUrl: entry.listingUrl + '?mc_eid=tracking' },
  }
  await draft(
    'collection.wishlist.research',
    { ...params, entry: { ...entry, listingUrl: 'http://127.0.0.1/' } },
    true
  )
  await reviewed('collection.wishlist.research', params)
  const result = await call('collection.wishlist.read', { id })
  assert.equal(result.observations[0].listingUrl, entry.listingUrl)
  assert.equal((await call(read, { id })).listings.length, 1)
  const monitor = watch + '.monitor'
  const prev = await draft(monitor, { ...stamp, policy: { mode: 'PAUSED' } })
  await commit(monitor, prev.previewId, true)
  await reviewed(monitor, { ...stamp, policy: { mode: 'ACTIVE', days: 5 } })
  const status = await call(read, { id })
  assert.equal(status.policy.days, 5)
  assert.equal(status.policy.form, 'ESTABLISHED')
  assert.deepEqual(status.policy.excluded, ['Other'])
  const current = { id, expectedUpdatedAt: status.updatedAt }
  await draft(watch + '.request', { ...current, consentToResearch: true }, true)
  process.env.OPENAI_API_KEY = 'offline-test-no-network'
  try {
    await db.aiCuratorSettings.update({ where: { id: 'global' }, data: { wishlistWatch: { ...config, minimumRating: 5 } } })
    const excluded = await call(read, { id })
    assert.equal(excluded.enabled, false)
    assert.equal(excluded.manual, true)
    assert.equal(excluded.nextCheck, null)
    assert.equal(excluded.listings.length, 1)
    const stale = await draft(watch + '.request', { ...current, consentToResearch: true })
    await approve(stale.previewId)
    await db.aiCuratorSettings.update({
      where: { id: 'global' },
      data: { wishlistWatch: { ...config, window: 'soonest' } },
    })
    await commit(watch + '.request', stale.previewId, true)
    assert.equal(await db.watchJob.count({ where: { collectionId } }), 0)
    await db.aiCuratorSettings.update({ where: { id: 'global' }, data: { wishlistWatch: config } })
    const receipt = await reviewed(watch + '.request', { ...current, consentToResearch: true })
    const job = (await call(read, { id, jobId: receipt.id })).job
    assert.equal(job.state, 'QUEUED')
    await db.integrationAuthorization.update({ where: { id: auth.id }, data: { revokedAt: new Date() } })
    let posted = false
    const { openAI } = await import('../lib/wishlist-watch/provider')
    await runWatch(
      db,
      {
        ...openAI,
        submit: async () => {
          posted = true
          throw Error('must never submit')
        },
      },
      () => new Date(),
      'submit'
    )
    assert(!posted)
    assert.equal((await db.watchJob.findUniqueOrThrow({ where: { id: job.id } })).reason, 'APPROVAL_CHANGED')
    await db.integrationAuthorization.update({ where: { id: auth.id }, data: { revokedAt: null } })
    const offer = {
      url: entry.listingUrl,
      variant: '',
      title: 'Hoya carnosa',
      retailer: 'Synthetic',
      price: '12',
      currency: 'USD',
      shipping: 'UNKNOWN',
      shippingCost: null,
      shippingCurrency: null,
      shippingTerms: null,
      match: 'EXACT',
      condition: 'ESTABLISHED',
      size: null,
      sizeMatches: null,
      stock: 'IN_STOCK',
      purchasable: true,
      excerpt: 'Hoya carnosa $12 available',
      evidence: 'PRODUCT',
      uncertainty: null,
    }
    await db.$transaction((tx) =>
      recordResults(
        tx,
        plant,
        config,
        job.id,
        template(config),
        {
          id: 'resp_fixture',
          state: 'completed',
          opened: [offer.url],
          sources: [],
          data: { target: '', broadPerformed: true, complete: true, listings: [offer] },
        },
        new Date()
      )
    )
    const item = (await call(read, { id })).listings[0]
    assert.equal(item.unread, true)
    assert(item.direct && item.fresh)
    const history = await call('collection.wishlist.read', { id })
    assert(
      history.observations.some((o: { stock: string; direct: boolean }) => o.direct && o.stock === 'IN_STOCK')
    )
    await reviewed(watch + '.review', { ...current, eventId: item.eventId, dismiss: true })
    assert.equal((await call(read, { id })).listings[0].unread, false)
  } finally {
    delete process.env.OPENAI_API_KEY
  }
  await db.plantObservation.createMany({
    data: Array.from({ length: 510 }, () => ({ collectionId, plantDefinitionId: id, vendor: 'Fixture' })),
  })
  assert.equal((await call('collection.wishlist.read', { id })).historyHasMore, true)
  assert.equal((await call('collection.wishlist.read', { id, historyOffset: 500 })).observations.length, 12)
  await reviewed(monitor, { ...current, policy: { mode: 'PAUSED' } })
  await db.userTwoFactor.update({ where: { userId: user.id }, data: { enabledAt: null } })
  await call(read, { id }, true)
  await db.userTwoFactor.update({ where: { userId: user.id }, data: { enabledAt: new Date() } })
  const client = await db.integrationClient.findUniqueOrThrow({ where: { id: auth.clientId } })
  await db.integrationClient.update({
    where: { id: auth.clientId },
    data: {
      maxPermissions: JSON.stringify(
        (JSON.parse(client.maxPermissions) as string[]).filter((op) => op !== 'collection.wishlist.read')
      ),
    },
  })
  await call(read, { id }, true)
  await db.integrationClient.update({
    where: { id: auth.clientId },
    data: { maxPermissions: client.maxPermissions },
  })
  const restricted = { ...grants }
  delete restricted[read]
  await db.integrationAuthorization.update({
    where: { id: auth.id },
    data: { grantsJson: JSON.stringify(restricted) },
  })
  await call(read, { id }, true)
  await db.integrationAuthorization.update({
    where: { id: auth.id },
    data: { grantsJson: JSON.stringify(grants) },
  })
  await db.collectionMembership.update({
    where: { collectionId_userId: { collectionId, userId: user.id } },
    data: { status: 'REVOKED' },
  })
  await call(read, { id }, true)
  console.log('Z · Wishlist Watch grant, scope, approval, URL, personal and job checks passed')
  for (const op of ops) assert(exercised.has(op.id), op.id)
}
