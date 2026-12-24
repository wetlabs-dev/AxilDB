import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { hashToken } from '../lib/auth'
import { runFixture } from './check-integrations-care-fixture'

// The fixture requires a loopback database. The same database must back the
// isolated web app on port 3105. Never use a real session or physical records.
assert.equal(process.env.VIB_BROWSER, '1', 'Start the disposable test server and enable VIB_BROWSER=1')
runFixture(async ({ prisma, user, plant, collectionId, draft, commit, target }) => {
  const { chromium } = await import('@playwright/test')
  const secret = randomUUID()
  const session = await prisma.session.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(secret),
      expiresAt: new Date(Date.now() + 3600000),
      twoFactorVerifiedAt: new Date(),
    },
  })
  const op = 'operations.plan'
  const origin = 'http://localhost:3105'
  const reason = 'Check the <em>reported</em> findings'
  const note = 'New bench inspection'
  const plan = async () => {
    const current = await prisma.plantInstance.findUniqueOrThrow({ where: { collectionId, id: plant.id } })
    const { previewId } = await draft(op, {
      reason,
      steps: [
        {
          operation: 'collection.notes.add.preview',
          input: { ...target(current), note, reason: 'Fixture note' },
        },
        {
          operation: 'health.quarantine.preview',
          input: {
            reason: 'Reported isolation',
            plantInstanceId: plant.id,
            record: {
              action: 'START',
              startOn: '2024-01-01',
              riskLevel: 'HIGH',
              quarantineReason: 'Pest review',
              targetReleaseOn: '2024-01-15',
              reported: true,
              completed: ['Inspect leaves'],
            },
          },
        },
      ],
    })
    return String(previewId)
  }
  const preview = (id: string) => prisma.integrationMutationPreview.findUniqueOrThrow({ where: { id } })
  const notes = () =>
    prisma.note.count({ where: { collectionId, entityType: 'PLANT_INSTANCE', entityId: plant.id, note } })
  const quarantines = () =>
    prisma.plantQuarantine.count({ where: { collectionId, plantInstanceId: plant.id } })
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    await context.addCookies([{ name: 'axildb_session', value: secret, url: origin }])
    const page = await context.newPage()
    page.setDefaultTimeout(20000)
    const open = async (id: string) => {
      await page.goto(origin + '/account/integrations/review/' + id)
      await page.getByRole('heading', { name: 'Review coordinated changes' }).waitFor()
      assert((await page.locator('blockquote').innerText()).includes(reason))
      assert.equal(await page.locator('blockquote em').count(), 0)
      const evidence = await page.locator('form:has([name=completed])').innerText()
      assert(evidence.includes(note) && evidence.includes('Pest review') && evidence.includes(plant.id))
      assert.equal(await page.locator('[name^=attested-]').count(), 1)
      const details = page.getByText('Exact submitted fields', {exact:true})
      assert.equal(await details.count(), 2)
      await details.last().click()
      assert.equal(JSON.parse(await page.locator('details[open] pre').last().innerText()).input.plantInstanceId,plant.id)
      assert(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)))
    }
    const acknowledge = async () => {
      await page.check('[name=completed]')
      await page.check('[name=warnings]')
    }
    const approve = page.getByRole('button', { name: 'Approve all changes' })
    const attestation = page.locator('[name=attested-1]')

    const denied = await plan()
    await open(denied)
    await page.getByRole('button', { name: 'Deny plan' }).click()
    await page.waitForURL(/denied=1/)
    assert((await preview(denied)).deniedAt)
    await commit(op, denied, true)

    const stale = await plan()
    await open(stale)
    await acknowledge()
    await attestation.check()
    // A signed form for one preview cannot approve another on the same connection.
    const other = await preview(await plan())
    await page.locator('[name=previewId]').evaluate((el, id) => {
      ;(el as HTMLInputElement).value = id
    }, other.id)
    await page.locator('[name=reviewHash]').evaluate((el, hash) => {
      ;(el as HTMLInputElement).value = hash
    }, other.stateHash)
    await approve.click()
    await page.waitForURL(/review=again/)
    assert(!(await preview(other.id)).approvedAt)
    assert(!(await preview(stale)).approvedAt)
    await open(stale)
    await acknowledge()
    await attestation.check()
    await prisma.plantInstance.update({ where: { id: plant.id }, data: { plantId: randomUUID() } })
    await approve.click()
    await page.waitForURL(/review=again/)
    assert(!(await preview(stale)).approvedAt)
    await page.getByText(/This plan is unavailable/).waitFor()
    assert.equal(await approve.count(), 0)
    await commit(op, stale, true)

    const id = await plan()
    await open(id)
    await acknowledge()
    await approve.click()
    assert(await attestation.evaluate((el) => el.matches(':invalid')))
    assert(!(await preview(id)).approvedAt)

    // Bypassing client-side required fields must not bypass server checks.
    await attestation.evaluate((el) => el.removeAttribute('required'))
    await approve.click()
    await page.waitForURL(/review=again/)
    assert(!(await preview(id)).approvedAt)
    await open(id)
    await acknowledge()
    await attestation.check()
    await approve.click()
    await page.waitForURL(/approved=1/)
    const approved = await preview(id)
    assert(approved.approvedAt && !approved.consumedAt)
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: {
        userId: user.id,
        collectionId,
        entityId: id,
        action: 'APPROVE',
        entityType: 'INTEGRATION_PREVIEW',
      },
    })
    const metadata = JSON.parse(audit.metadata!)
    assert.equal(metadata.stateHash, approved.stateHash)
    assert.equal(metadata.steps.length, 2)
    assert.equal(metadata.steps[0].attestation, null)
    assert(metadata.steps[1].attestation.includes('quarantine'))
    assert.equal(await notes(), 0)
    assert.equal(await quarantines(), 0)
    await commit(op, id)
    assert.equal(await notes(), 1)
    assert.equal(await quarantines(), 1)
    await page.reload()
    await page.getByText('This plan has been committed.').waitFor()
    assert.equal(await approve.count(), 0)
    assert(!(await page.locator('body').innerText()).includes(note))
    console.log(
      'Plan review passed on mobile width with denial, stale targets, explicit physical confirmation, audit and one commit.'
    )
  } finally {
    await browser.close()
    await prisma.session.deleteMany({ where: { id: session.id } })
  }
})
