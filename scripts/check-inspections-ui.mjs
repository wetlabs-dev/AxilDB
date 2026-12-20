import assert from 'node:assert/strict'
import { randomBytes, createHash } from 'node:crypto'
import { chromium, expect } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
const base = 'http://127.0.0.1:3105'
const url = new URL(process.env.DATABASE_URL)
assert(
  url.hostname === '127.0.0.1' &&
    url.port === '55445' &&
    url.pathname === '/axildb_integrations'
)
const db = new PrismaClient()
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const collection = await db.collection.create({
    data: { name: 'Inspection tests', slug: 'inspection-tests-' + Date.now() },
  })
  const collectionId = collection.id
  const definition = await db.plantDefinition.create({
    data: { collectionId, genus: 'Test' },
  })
  const plant = await db.plantInstance.create({
    data: {
      collectionId,
      plantDefinitionId: definition.id,
      plantId: 'TEST-001',
      instanceType: 'ACQUIRED',
    },
  })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const user = await db.user.create({
    data: {
      email: `cadence-ui-${Date.now()}@example.test`,
      passwordHash: 'unused-test-fixture',
      emailVerifiedAt: new Date(),
      memberships: {
        create: {
          collectionId: collection.id,
          role: 'MANAGER',
          status: 'ACTIVE',
        },
      },
      twoFactor: {
        create: { enabledAt: new Date(), secretCiphertext: 'test-fixture' },
      },
    },
  })
  const token = randomBytes(32).toString('hex')
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 3600000),
      twoFactorVerifiedAt: new Date(),
    },
  })
  await page
    .context()
    .addCookies([{ name: 'axildb_session', value: token, url: base }])
  page.setDefaultTimeout(8000)
  if (process.env.BOTANICAL_SCREENSHOTS) {
    await page.goto(base + '/c/' + collection.slug + '/propagations')
    await page.getByText('Add propagation event', { exact: true }).click()
    await page.locator('[name=method]').selectOption('SEED')
    await page.locator('[name=unknownPollen]').check()
    await page.locator('[name=childDefinitionId]').selectOption(definition.id)
    await page.locator('[name=childInstanceType]').selectOption('SEED')
    await page.locator('[name=date]').fill('2025-03-01')
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await page.screenshot({
        path:
          process.env.BOTANICAL_SCREENSHOTS + '/propagation-' + width + '.png',
        fullPage: true,
      })
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      )
    }
    await page.getByRole('button', { name: 'Create propagation' }).click()
    await expect
      .poll(() => db.propagationEvent.count({ where: { collectionId } }))
      .toBe(1)
    assert.equal(
      await db.parentageLink.count({
        where: { propagationEvent: { collectionId } },
      }),
      1
    )
    await page.goto(base + '/c/' + collection.slug + '/sports')
    await expect(
      page.getByText('Sport Stability Review', { exact: true })
    ).toBeVisible()
  }
  const path =
    base + '/c/' + collection.slug + '/care/inspections?plant=' + plant.id
  const start = performance.now()
  await page.goto(path)
  console.log('Initial page load (ms)', Math.round(performance.now() - start))
  const main = page.locator('.inspections')
  await expect(main).toBeVisible()
  const home = base + '/c/' + collection.slug + '/care/inspections'
  await main.getByRole('link', { name: 'Profiles', exact: true }).click()
  await main.getByText('Add missing starter profiles').click()
  await expect(
    main.locator('summary').filter({ hasText: 'Resilient' })
  ).toBeVisible()
  await page.goto(path)
  await main.getByText('Assign profile').click()
  await main.getByLabel('Instance profile').selectOption({ label: 'Resilient' })
  await main.getByText('Save assignment').click()
  await expect(
    main.locator('p').filter({ hasText: 'Instance profile · Resilient' })
  ).toHaveCount(2)
  const second = await db.plantInstance.create({
    data: {
      collectionId,
      plantDefinitionId: definition.id,
      plantId: 'TEST-002',
      instanceType: 'ACQUIRED',
      inspectionProfileId: (
        await db.inspectionProfile.findFirstOrThrow({
          where: { collectionId, name: 'Resilient' },
        })
      ).id,
      inspectionAssignedAt: new Date(),
    },
  })
  for (const taskType of ['HEALTH_CHECK', 'PEST_CHECK']) {
    await db.plantCareAdjustment.create({
      data: {
        collectionId,
        plantInstanceId: second.id,
        taskType,
        nextDueAt: new Date(Date.now() - 86400000),
      },
    })
  }
  await page.goto(home)
  await expect(
    main.getByRole('heading', { name: 'Scheduled inspections' })
  ).toBeVisible()
  await expect(
    main.getByText('No active issues.', { exact: false })
  ).toBeVisible()
  for (const theme of ['light', 'dark'])
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await page.evaluate(
        (t) => (document.documentElement.dataset.theme = t),
        theme
      )
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      )
      if (process.env.INSPECTION_SCREENSHOTS)
        await page.screenshot({
          path:
            process.env.INSPECTION_SCREENSHOTS +
            '/overview-' +
            theme +
            '-' +
            width +
            '.png',
          fullPage: true,
        })
    }
  await main.getByText('View inspections').press('Enter')
  const row = main.locator('.care-row').filter({ hasText: 'TEST-002' })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('Health')
  await expect(row).toContainText('Pest')
  await row.click()
  await main.getByLabel('I completed the health check').check()
  await main.getByText('Save selected checks and issues').click()
  await expect(main.getByRole('status')).toBeVisible()
  await main.getByText('Back to Inspections').click()
  await expect(row).toContainText('Pest')
  await expect(row).not.toContainText('Health')
  await page.goto(home)
  await main.getByRole('link', { name: 'Report an issue' }).click()
  await main.locator('#choose select').selectOption(second.id)
  await main.locator('#choose button').click()
  await expect(main.locator('#report')).toHaveJSProperty('open', true)
  await main.getByLabel('Other concern').fill('Leaf damage')
  await main.getByText('Save selected checks and issues').click()
  await expect(main.getByRole('status')).toBeVisible()
  assert.equal(
    await db.plantCareEvent.count({ where: { plantInstanceId: second.id } }),
    1
  )
  await main
    .getByRole('navigation', { name: 'Page sections' })
    .getByText('Plant issues')
    .click()
  await main.getByLabel('Search', { exact: true }).fill('Leaf')
  await main.getByText('Filter issues').click()
  await main.getByText(/TEST-002 · Leaf damage/).click()
  await main.locator('summary').filter({ hasText: 'Leaf damage' }).click()
  await main.getByText('Add observation').click()
  await expect(page).toHaveURL(/q=Leaf/)
  await main.getByText('Back to Plant issues').click()
  await expect(main.locator('#issues [name=q]')).toHaveValue('Leaf')
  await page.goto(path)
  await main.getByLabel('I completed the health check').check()
  await main.getByLabel('I completed the pest check').check()
  await main.getByText('Report new issues with or without a check').click()
  await main.getByLabel('Search symptoms, pests and causes').fill('Thrips')
  await main.getByLabel('Thrips', { exact: true }).check()
  await main.getByText('Save selected checks and issues').click()
  await expect(
    main.locator('summary').filter({ hasText: 'Thrips' })
  ).toBeVisible()
  assert.equal(
    await db.plantCareEvent.count({ where: { plantInstanceId: plant.id } }),
    2
  )
  assert.equal(
    (
      await db.issueObservation.findFirstOrThrow({
        where: { issue: { plantInstanceId: plant.id } },
      })
    ).eventIds.length,
    2
  )
  await main.getByText('Add monitoring').click()
  await main.locator('input[name=reason]').fill('Review the suspected issue')
  await main.locator('select[name=issue]').selectOption({ label: 'Thrips' })
  await main.getByText('Start monitoring').click()
  await expect(main.getByText('End monitoring')).toBeVisible()
  await main.locator('summary').filter({ hasText: 'Thrips' }).click()
  await main.locator('select[name=status]').selectOption('Resolved')
  await main.getByText('Add observation').click()
  await expect(
    main.locator('summary').filter({ hasText: 'Resolved' })
  ).toBeVisible()
  await expect(main.getByText('End monitoring')).toBeVisible()
  assert.equal(
    await db.issueObservation.count({
      where: { issue: { plantInstanceId: plant.id } },
    }),
    2
  )
  for (const theme of ['light', 'dark'])
    for (const width of [390, 1280]) {
      await page.evaluate(
        (t) => (document.documentElement.dataset.theme = t),
        theme
      )
      await page.setViewportSize({ width, height: 844 })
      if (process.env.INSPECTION_SCREENSHOTS)
        await page.screenshot({
          path:
            process.env.INSPECTION_SCREENSHOTS +
            '/inspections-' +
            theme +
            '-' +
            width +
            '.png',
          fullPage: true,
        })
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      )
    }
  await page.goto(home + '?view=monitoring')
  await expect(main.getByText(/Review the suspected issue/)).toBeVisible()
  await main.locator('.care-row').click()
  await main.getByText('End monitoring').click()
  await expect(
    main.locator('p').filter({ hasText: 'Instance profile · Resilient' })
  ).toHaveCount(2)
  console.log(
    'Issue history, monitoring independence, both themes, profile assignment, multi-check issue capture and mobile/desktop widths passed.'
  )
} finally {
  await browser.close()
  await db.$disconnect()
}
