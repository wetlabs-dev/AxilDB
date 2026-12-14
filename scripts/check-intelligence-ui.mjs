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
    data: { name: 'Inspection tests', slug: 'inspection-tests' },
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
  await page.goto(base + '/c/' + collection.slug + '/care/intelligence')
  await page.getByRole('heading', { name: 'Collection intelligence' }).waitFor()
  for (const theme of ['light', 'dark'])
    for (const width of [390, 1280]) {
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
  await page.getByText('Collection watch', { exact: false }).first().click()
  await page.locator('select[name=frequency]').selectOption('WEEKLY')
  await page.getByRole('button', { name: 'Save watch' }).click()
  await page.getByText('Collection watch · WEEKLY').waitFor()
  await page.locator('select[name=metric]').selectOption('profile')
  await page.getByRole('button', { name: 'Show records' }).click()
  await page.getByText('TEST-001', { exact: false }).first().waitFor()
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
  console.log(
    'Browser review, no care writes, mobile and desktop, both themes passed.'
  )
} finally {
  await browser.close()
  await db.$disconnect()
}
