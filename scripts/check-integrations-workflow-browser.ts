import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { hashToken } from '../lib/auth'
import { runFixture } from './check-integrations-care-fixture'
runFixture(async ({ user, plant, prisma, def, draft, commit }) => {
  const op = 'lifecycle.propagate'
  const { previewId } = await draft(op, {
    plantInstanceId: plant.id,
    reportedByUser: true,
    occurredAt: new Date().toISOString(),
    method: 'CUTTING',
    childCount: 1,
    childDefinitionId: def.id,
    childInstanceType: 'PROPAGATION',
    successStatus: 'PENDING',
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
    console.log('Browser approval required separate propagation attestation')
  } finally {
    await browser.close()
  }

  const result = await commit(op, previewId)
  assert.equal(result.accessions.length, 1)
  assert.equal(
    await prisma.propagationEvent.count({ where: { id: result.id, collectionId: plant.collectionId } }),
    1
  )
})
