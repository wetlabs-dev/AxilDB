import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { runFixture } from './check-integrations-care-fixture'
import { watchCycle, triggerEventWatches, configureWatch } from '../lib/collection-watch'
import { hashToken } from '../lib/auth'

runFixture(async ({ prisma, user, collectionId, call, draft, approve, commit, reviewed, grants, auth }) => {
  const read = 'intelligence.schedule.read',
    history = 'intelligence.schedule.history',
    configure = 'intelligence.schedule.configure'
  const get = () => call(read, {})
  await prisma.emailPreference.create({ data: { userId: user.id, timezone: 'America/New_York' } })
  const initial = await get()
  assert.equal(initial.status, 'UNCONFIGURED')
  assert.equal(initial.lastCheck, null)
  await call(read, { userId: user.id }, true)
  const other = await prisma.user.create({
    data: { email: randomUUID() + '@example.test', passwordHash: 'disabled' },
  })
  await prisma.$transaction((db) => configureWatch(db, collectionId, other.id, 'OFF'))
  assert.deepEqual(await get(), initial)
  assert.equal((await call(history, {})).items.length, 0)
  const foreign = await prisma.auditLog.findFirstOrThrow({
    where: { collectionId, userId: other.id, action: 'WATCH_SCHEDULE' },
  })
  await call(history, { beforeId: foreign.id }, true)
  const input = { frequency: 'MONTHLY', expectedVersion: initial.version }
  const { previewId } = await draft(configure, input)
  await commit(configure, previewId, true)
  if (process.env.VIB_BROWSER === '1') {
    const { chromium } = await import('@playwright/test')
    const secret = randomUUID()
    await prisma.session.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(secret),
        expiresAt: new Date(Date.now() + 3600000),
        twoFactorVerifiedAt: new Date(),
      },
    })
    const browser = await chromium.launch({ channel: 'chrome', headless: true })
    try {
      const context = await browser.newContext()
      const origin = 'http://localhost:3105'
      await context.addCookies([{ name: 'axildb_session', value: secret, url: origin }])
      const page = await context.newPage()
      await page.goto(origin + '/account/integrations/review/' + previewId)
      assert((await page.locator('body').innerText()).includes('MONTHLY'))
      assert.equal(await page.locator('[name=reported],[name=attested]').count(), 0)
      await page.check('[name=completed]')
      await page.check('[name=warnings]')
      await page.getByRole('button', { name: 'Approve changes' }).click()
      await page.waitForURL(/approved=1/)
      console.log('Signed-in browser approved the exact watch change without a care attestation')
    } finally {
      await browser.close()
    }
  } else await approve(previewId)
  const reduced = { ...grants }
  delete reduced['locations.read']
  const changeGrants = (value: typeof grants) =>
    prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(value) },
    })
  await changeGrants(reduced)
  await call(read, {}, true)
  await commit(configure, previewId, true)
  await changeGrants(grants)
  const requestKey = randomUUID()
  const payload = { previewId, idempotencyKey: requestKey }
  const receipt = await call(configure + '.commit', payload)
  assert.deepEqual(await call(configure + '.commit', payload), receipt)
  await call(configure + '.commit', { ...payload, previewId: randomUUID() }, true)
  await draft(configure, input, true)
  const workerUrl = new URL(process.env.DATABASE_URL!)
  workerUrl.username = 'axil_worker'
  const worker = new PrismaClient({ datasourceUrl: workerUrl.href })
  const run = (at: string) => worker.$transaction((tx) => watchCycle(tx, new Date(at)))
  const set = async (frequency: string) =>
    reviewed(configure, { frequency, expectedVersion: (await get()).version })
  try {
    const old = await draft(configure, { frequency: 'OFF', expectedVersion: (await get()).version })
    await approve(old.previewId)
    assert(await run('2024-01-31T14:00:00Z'))
    const leap = await get()
    assert.equal(leap.nextCheck, '2024-02-29T14:00:00.000Z')
    assert.equal(leap.revision, 1)
    assert.equal(leap.count, 1)
    await commit(configure, old.previewId, true)
    await set('DAILY')
    await run('2024-03-09T14:00:00Z')
    assert.equal((await get()).nextCheck, '2024-03-10T13:00:00.000Z')
    await set('WEEKLY')
    await run('2024-03-09T14:00:00Z')
    assert.equal((await get()).nextCheck, '2024-03-16T13:00:00.000Z')
    await set('EVENT')
    await run('2024-04-04T10:00:00Z')
    assert.equal((await triggerEventWatches(worker, [collectionId])).count, 1)
    assert.equal((await triggerEventWatches(worker, [collectionId])).count, 0)
    assert.equal((await get()).status, 'TRIGGERED')
    await worker.$disconnect()
    assert(await run('2024-04-04T10:10:00Z'))
    const result = await get()
    assert.equal(result.nextCheck, '2024-04-04T11:10:00.000Z')
    assert.equal(result.digest, leap.digest)
    assert.equal(result.revision, 1)
    assert.equal(result.configurationRevision, 4)
    const membership = await prisma.collectionMembership.findFirstOrThrow({
      where: { userId: user.id, collectionId },
    })
    await prisma.collectionMembership.update({ where: { id: membership.id }, data: { status: 'REMOVED' } })
    await call(read, {}, true)
    await run('2024-04-05T13:00:00Z')
    await prisma.collectionMembership.update({ where: { id: membership.id }, data: { status: 'ACTIVE' } })
    assert.equal((await get()).pausedBecause, 'ACCESS')
    await set('OFF')
    const off = await get()
    assert.equal(off.nextCheck, null)
    assert.equal(off.pausedBecause, 'OFF')
    assert.equal(off.revision, 1)
    const onDemand = () => call('intelligence.monitor.read', {})
    assert.equal((await onDemand()).state, null)
    const configured = await call('intelligence.monitor.configure', {
      enabled: true,
      threshold: 1,
      idempotencyKey: randomUUID(),
    })
    assert.deepEqual((await onDemand()).state, configured)
    assert.deepEqual(await get(), off)
    const page = await call(history, { limit: 2 })
    const rest = await call(history, { beforeId: page.nextBeforeId })
    assert.equal(page.items[0].frequency, 'OFF')
    assert.equal(page.items[1].action, 'WATCH_PAUSE')
    assert.equal(rest.items.length, 5)
    assert.equal(
      await prisma.auditLog.count({ where: { userId: user.id, collectionId, action: 'WATCH_CHANGE' } }),
      1
    )
    assert.equal(await prisma.plantCareEvent.count({ where: { collectionId } }), 0)
  } finally {
    await worker.$disconnect()
  }
})
