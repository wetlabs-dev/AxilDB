import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { hashToken } from '../lib/auth'
import { runFixture } from './check-integrations-care-fixture'

// Run against the local production build and the disposable integration database.
runFixture(async ({ user, plant, prisma, draft, call, commit }) => {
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
    async function review(op: string, input: object, observation = false) {
      const { previewId } = await draft(op, input)
      await commit(op, previewId, true)
      await page.goto(origin + '/account/integrations/review/' + previewId)
      await page.check('[name=completed]')
      await page.check('[name=warnings]')
      const button = page.getByRole('button', { name: 'Approve changes' })
      if (observation) {
        await button.click()
        assert(await page.locator('[name=reported]').evaluate((el) => el.matches(':invalid')))
        await page.check('[name=reported]')
      } else if (op === 'account.preferences.edit') {
        assert(await page.getByText('Review personal settings').isVisible())
        assert(await page.getByText(/Proposed day/).isVisible())
      }
      await button.click()
      await page.waitForURL(/approved=1/)
      return commit(op, previewId)
    }
    await review('account.preferences.edit', { expectedUpdatedAt: null, changes: { timezone: 'Asia/Tokyo' } })
    assert.equal((await call('account.preferences.read', {})).timezone, 'Asia/Tokyo')
    const target = { plantInstanceId: plant.id, visibility: 'COLLECTION_MEMBER' }
    const event = await review('activity.observations.add', {
      ...target, title: 'Historical leaf', description: 'One leaf', observed: { date: '2025-03-09' },
    }, true)
    const correction = await review('activity.observations.correct', {
      ...target, eventId: event.id, correctedSummary: 'Two leaves',
    })
    const history = await call('activity.events.read', { eventId: correction.id })
    assert.equal(history.items[0].observation.description, 'Two leaves')
    assert.equal(history.items[0].localDate, '2025-03-09')
    console.log('Personal settings, observation attestation and correction passed browser approval')
  } finally {
    await browser.close()
  }
})
