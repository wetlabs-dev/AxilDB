import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { hashToken } from '../lib/auth'
import { runFixture } from './check-integrations-care-fixture'

runFixture(
  async ({
    user,
    auth,
    grants,
    collectionId,
    coll,
    def,
    plant,
    call,
    draft,
    approve,
    commit,
    reviewed,
    prisma: db,
  }) => {
    const read = 'botany.purchases.pot.read'
    const edit = 'botany.purchases.pot.edit'
    const readPot = (plantInstanceId: string, denied = false) => call(read, { plantInstanceId }, denied)
    assert.deepEqual(await readPot(plant.id), { status: 'UNRECORDED', line: null })
    const standalone = await db.plantAcquisitionRecord.create({
      data: {
        collectionId,
        plantDefinitionId: def.id,
        price: '0',
        plantInstances: { create: { plantInstanceId: plant.id } },
      },
    })
    const single = (await readPot(plant.id)).line
    assert.equal(single.hasReceiptLine, false)
    assert.equal(single.potSize, null)
    await reviewed(edit, {
      id: single.id,
      plantInstanceId: plant.id,
      expectedVersion: single.version,
      potSize: '2 in',
    })
    const fixed = await db.plantAcquisitionRecord.findUniqueOrThrow({ where: { id: standalone.id } })
    assert.equal(fixed.potSize, '2 in')
    assert.equal(fixed.price?.toString(), '0')
    assert.equal(fixed.acquisitionBatchId, null)
    await db.plantAcquisitionRecord.create({
      data: {
        collectionId,
        plantDefinitionId: def.id,
        plantInstances: { create: { plantInstanceId: plant.id } },
      },
    })
    assert.deepEqual(await readPot(plant.id), { status: 'BLOCKED', line: null })
    const line = {
      definitionId: def.id,
      locationId: null,
      quantity: 2,
      instanceType: 'MOTHER',
      unitPrice: '0',
      potSize: '4″ nursery pot',
      specimenSize: 'rooted',
      substrate: { mode: 'UNKNOWN' },
      sources: [],
    }
    const result = await reviewed('botany.purchases.register', {
      currency: 'USD',
      acquisitionConfirmed: true,
      acquiredDate: '2024-01-20',
      lines: [line, { ...line, quantity: 1, potSize: null, unitPrice: null }],
    })
    const [first, second, other] = result.accessions
    const id = first.id
    const original = (await readPot(id)).line
    assert.equal(original.potSize, line.potSize)
    assert.equal(original.receiptPotSize, line.potSize)
    assert.equal(original.plants.length, 2)
    assert.equal((await readPot(other.id)).line.potSize, null)
    const target = (row: typeof original, potSize: string | null) => ({
      id: row.id,
      expectedVersion: row.version,
      plantInstanceId: id,
      potSize,
    })
    const correction = target(original, '10 cm')
    for (const bad of [
      { ...correction, potSize: ' ' },
      { ...correction, potSize: '10\ncm' },
      { ...correction, potSize: 'x'.repeat(201) },
      { ...correction, unitPrice: '9' },
      { ...correction, plantInstanceId: other.id },
      { ...correction, reconcile: true },
      { ...correction, potSize: line.potSize },
    ])
      await draft(edit, bad, true)
    const purchases = () => call('botany.purchases.read', { batchId: result.id })
    const prior = await purchases()
    const before = await db.plantInstance.findMany({ where: { collectionId }, orderBy: { id: 'asc' } })
    const narrow = Object.fromEntries(
      ['plants.instances.read', read, edit + '.preview', edit + '.commit'].map((k) => [k, grants[k]])
    )
    const access = async (value: object) =>
      db.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(value) },
      })
    await access(narrow)
    const limited = (await readPot(id)).line
    assert.deepEqual(limited, original)
    assert.doesNotMatch(
      JSON.stringify(limited),
      /vendor|unitPrice|seller|currency|sourceId|specimenSize|acquiredDate/i
    )
    await call('botany.purchases.read', { batchId: result.id }, true)
    const proposed = await draft(edit, correction)
    await commit(edit, proposed.previewId, true)
    assert(proposed.summary.some((s: string) => s.includes(first.plantId) && s.includes(second.plantId)))
    await approve(proposed.previewId)
    const competing = await draft(edit, target(original, null))
    await approve(competing.previewId)
    await access({ ...narrow, 'plants.instances.read': [{ type: 'collection', ids: [randomUUID()] }] })
    await readPot(id, true)
    await commit(edit, proposed.previewId, true)
    await access(narrow)
    await commit(edit, proposed.previewId)
    await commit(edit, competing.previewId, true)
    await draft(edit, correction, true)
    const edited = (await readPot(second.id)).line
    assert.equal(edited.potSize, '10 cm')
    assert.equal(edited.receiptPotSize, '10 cm')
    assert.equal(edited.id, original.id)
    const audit = await db.auditLog.findMany({
      where: {
        collectionId,
        entityId: original.id,
        entityType: 'PLANT_ACQUISITION_RECORD',
        summary: 'Corrected pot size at acquisition',
      },
    })
    assert.equal(audit.length, 1)
    assert.equal(audit[0].userId, user.id)
    const metadata = JSON.parse(audit[0].metadata!)
    assert.equal(metadata.prior, line.potSize)
    assert.equal(metadata.potSize, '10 cm')
    assert(metadata.reason)
    await reviewed(edit, target((await readPot(id)).line, null))
    const cleared = (await readPot(id)).line
    assert.equal(cleared.potSize, null)
    assert.equal(cleared.receiptPotSize, null)
    const stale = await draft(edit, target(cleared, '5 cm'))
    await approve(stale.previewId)
    await db.acquisitionBatchItem.update({
      where: { createdAcquisitionRecordId: original.id },
      data: { potSize: 'legacy value' },
    })
    await commit(edit, stale.previewId, true)
    const conflict = (await readPot(id)).line
    assert(conflict.conflict)
    await draft(edit, target(conflict, '6 cm'), true)
    await reviewed(edit, { ...target(conflict, '6 cm'), reconcile: true })
    assert.equal((await readPot(id)).line.conflict, false)
    assert.deepEqual(
      await db.plantInstance.findMany({ where: { collectionId }, orderBy: { id: 'asc' } }),
      before
    )
    assert.equal(await db.plantCareEvent.count({ where: { collectionId } }), 0)
    await access(grants)
    const after = await purchases()
    for (const item of prior.items) {
      const changed = after.items.find((r: { id: string }) => r.id === item.id)
      assert.deepEqual(
        changed,
        item.id === original.id ? { ...item, potSize: '6 cm', updatedAt: changed.updatedAt } : item
      )
    }
    const role = async (role: string) =>
      db.collectionMembership.updateMany({ where: { collectionId, userId: user.id }, data: { role } })
    await role('GARDENER')
    await readPot(id, true)
    await role('MANAGER')
    const current = (await readPot(id)).line
    const stalePlant = await draft(edit, target(current, '8 cm'))
    await approve(stalePlant.previewId)
    await db.plantInstance.update({ where: { id: second.id }, data: { acquisitionLabel: 'Revised' } })
    await commit(edit, stalePlant.previewId, true)
    if (process.env.VIB_BROWSER === '1') {
      const { chromium } = await import('@playwright/test')
      const secret = randomUUID(),
        origin = 'http://localhost:3105'
      await db.session.create({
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
        await context.addCookies([{ name: 'axildb_session', value: secret, url: origin }])
        const page = await context.newPage()
        const request = await draft(edit, target((await readPot(id)).line, '7 cm'))
        await page.goto(origin + '/account/integrations/review/' + request.previewId)
        assert((await page.locator('body').innerText()).includes(second.plantId))
        await page.check('[name=completed]')
        await page.check('[name=warnings]')
        await page.getByRole('button', { name: 'Approve changes' }).click()
        await page.waitForURL(/approved=1/)
        await commit(edit, request.previewId)
        await page.goto(origin + '/c/' + coll.slug + '/instances/' + id + '/acquisition')
        await page.getByText('Correct acquired pot size', { exact: true }).click()
        assert.equal(await page.inputValue('[name=potSize]'), '7 cm')
        await page.fill('[name=potSize]', '8 cm')
        await page.fill('[name=reason]', 'Confirmed from original receipt')
        await page.check('[name=shared]')
        await page.getByRole('button', { name: 'Save acquired pot size' }).click()
        await page.waitForURL(/pot=updated/)
        const web = (await readPot(second.id)).line
        assert.equal(web.potSize, '8 cm')
        assert.equal(web.receiptPotSize, '8 cm')
        console.log(
          'Approved narrow correction in browser and read native correction through both transports'
        )
      } finally {
        await browser.close()
      }
    }
    const foreign = await db.collection.create({ data: { name: 'Elsewhere', slug: randomUUID() } })
    await db.plantInstance.update({ where: { id: second.id }, data: { collectionId: foreign.id } })
    assert.deepEqual(await readPot(id), { status: 'BLOCKED', line: null })
    await readPot(second.id, true)
    await draft(edit, target(current, '9 cm'), true)
  }
)
