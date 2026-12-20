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
    data: {
      name: 'Inspection tests',
      slug: 'intelligence-tests-' + Date.now(),
    },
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

  const advice = await db.aiCuratorSuggestion.create({
    data: {
      collectionId,
      plantDefinitionId: definition.id,
      phase: 'COLLECTION_INTELLIGENCE',
      suggestionType: 'ADVICE',
      title: 'Compare the light range',
      reasoning: 'Review the placement',
      status: 'REVIEW',
      suggestedValue: {
        topic: 'ENVIRONMENT',
        title: 'Compare the light range',
        reason: 'Review the placement',
        definitionId: definition.id,
        confidence: 0.6,
        evidence: 'Light readings vary',
      },
      supportingReferences: [
        {
          authorizationId: 'fixture',
          evidence: 'Light readings vary',
          source: null,
        },
      ],
    },
  })
  const type = await db.locationType.create({
    data: { collectionId, name: 'Shelf', abbreviation: 'SH' },
  })
  const shelf = await db.location.create({
    data: {
      collectionId,
      locationTypeId: type.id,
      name: 'Dry shelf',
      code: 'SH1',
    },
  })
  await db.locationEnvironmentProfile.create({
    data: {
      locationId: shelf.id,
      collectionId,
      humidityMinPercent: 20,
      humidityMaxPercent: 35,
    },
  })
  await db.plantHusbandryOverride.create({
    data: {
      plantInstanceId: plant.id,
      collectionId,
      environmentHumidityMinPercent: 55,
      environmentHumidityMaxPercent: 70,
    },
  })
  await db.plantInstance.update({
    where: { id: plant.id },
    data: { currentLocationId: shelf.id },
  })
  await db.plantInstance.create({
    data: {
      collectionId,
      plantDefinitionId: definition.id,
      plantId: 'TEST-002',
      instanceType: 'ACQUIRED',
    },
  })
  await db.plantAcquisitionRecord.create({
    data: { collectionId, plantDefinitionId: definition.id },
  })
  const care = base + '/c/' + collection.slug + '/care'
  const intel = care + '/intelligence'
  await page.goto(care)
  const nav = page.getByRole('navigation', { name: 'Care actions' })
  await expect(nav.locator('.care-shortcut')).toHaveCount(2)
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    assert(
      await nav.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          [...el.querySelectorAll('.care-shortcut')].every(
            (a) => a.offsetHeight >= 44
          )
      )
    )
    if (process.env.INTEL_SCREENSHOTS)
      await page.screenshot({
        path: process.env.INTEL_SCREENSHOTS + '/queue-' + width + '.png',
      })
  }
  const shortcut = nav.getByText('Collection intelligence')
  await shortcut.focus()
  await expect(shortcut).toBeFocused()
  await shortcut.press('Enter')
  await page.getByRole('heading', { name: 'Collection intelligence' }).waitFor()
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
      if (process.env.INTEL_SCREENSHOTS)
        await page.screenshot({
          path:
            process.env.INTEL_SCREENSHOTS +
            '/intelligence-' +
            theme +
            '-' +
            width +
            '.png',
          fullPage: true,
        })
    }
  const main = page.locator('.inspections')
  const humidity = main
    .locator('article')
    .filter({ hasText: 'Humidity ranges' })
  await expect(humidity).toContainText('1 of 1')
  await humidity.getByText('Review 1 plant').click()
  await main.getByText(/TEST-001/).click()
  await expect(main.getByText('Location · Dry shelf')).toBeVisible()
  await page.goBack()
  await humidity.getByText(/excluded/).click()
  await expect(main.getByText(/TEST-002/)).toBeVisible()
  await page.goto(
    intel + '?metric=humidity&result=affected&fingerprint=outdated'
  )
  await expect(main.getByText(/assessment changed/)).toBeVisible()
  await page.goto(intel)
  await main.getByText('Review 1 record').click()
  await expect(
    main.getByText('View acquisitions', { exact: false })
  ).toBeVisible()
  await main.getByText('Care planning').click()
  await main.getByLabel('Tasks per session').fill('7')
  await main.getByText('Simulate workload').click()
  await expect(main.getByText(/At 7 tasks/)).toBeVisible()
  await main.getByText('Compare intervals').click()
  await expect(main.getByLabel('Tasks per session')).toHaveValue('7')
  await main.getByText('Health & history').click()
  await expect(main.getByText('Issues by location')).toBeVisible()
  await page.goto(intel)
  await page.getByText('Collection watch', { exact: false }).first().click()
  await page.locator('select[name=frequency]').selectOption('WEEKLY')
  await page.getByRole('button', { name: 'Save watch' }).click()
  await page.getByText('Collection watch · WEEKLY').waitFor()
  await main.getByText('Explore records').click()
  await page.locator('select[name=metric]').selectOption('profile')
  await page.getByRole('button', { name: 'Show records' }).click()
  await page.getByText('TEST-001', { exact: false }).first().waitFor()
  await main.getByText('Suggestions', { exact: true }).click()
  await page.getByLabel('Compare the light range').check()
  await page.locator('select[name=decision]').selectOption('ACCEPTED')
  await page.getByRole('button', { name: 'Save decision' }).click()
  await expect
    .poll(
      async () =>
        (
          await db.aiCuratorSuggestion.findUniqueOrThrow({
            where: { id: advice.id },
          })
        ).status
    )
    .toBe('ACCEPTED')
  assert.equal(
    await db.plantCareEvent.count({ where: { plantInstanceId: plant.id } }),
    0
  )
  await db.collectionMembership.updateMany({
    where: { collectionId, userId: user.id },
    data: { role: 'LOGGER' },
  })
  await page.goto(care)
  await expect(nav.locator('.care-shortcut')).toHaveCount(1)
  await expect(nav.getByText('Inspections & plant issues')).toBeVisible()
  await page.goto(intel)
  await expect(main.getByText('Humidity ranges')).toHaveCount(0)
  console.log(
    'Browser review, no care writes, mobile and desktop, both themes passed.'
  )
} finally {
  await browser.close()
  await db.$disconnect()
}
