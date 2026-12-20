import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { hashToken } from '../lib/auth'
import { runFixture } from './check-integrations-care-fixture'
runFixture(async ({ user, plant, prisma, target, draft, commit }) => {
  const op = 'care.repot.report'
  const { previewId } = await draft(op, {
    plants: [target(plant)],
    performedDate: '2024-01-15',
    mode: 'UNKNOWN',
  })
  await commit(op, previewId, true)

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
    await page.check('[name=completed]')
    await page.check('[name=warnings]')
    const button = page.getByRole('button', { name: 'Approve changes' })
    await button.click()
    assert(await page.locator('[name=reported]').evaluate((el) => el.matches(':invalid')))
    assert.equal(
      (await prisma.integrationMutationPreview.findUniqueOrThrow({ where: { id: previewId } })).approvedAt,
      null
    )
    await page.check('[name=reported]')
    await button.click()
    await page.waitForURL(/approved=1/)
    console.log('Browser approval required separate repotting attestation')
  } finally {
    await browser.close()
  }

  await commit(op, previewId)
  assert.equal(
    await prisma.plantCareEvent.count({ where: { plantInstanceId: plant.id, eventType: 'REPOTTED' } }),
    1
  )
})
