import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'
import { prisma } from '../lib/prisma'
import { hashToken } from '../lib/auth'
import { operations } from '../lib/integrations/registry'
import { permissionGroups } from '../lib/integrations/permission-groups'
const db = new URL(process.env.DATABASE_URL || '')
assert(
  db.hostname === '127.0.0.1' &&
    db.port === '55445' &&
    db.pathname === '/axildb_integrations'
)
const base = 'http://localhost:3105',
  output = process.env.PERMISSION_SCREENSHOTS || '/tmp/axil-permission-ui'
async function run() {
  await mkdir(output, { recursive: true })
  const suffix = randomUUID(),
    token = randomUUID()
  const user = await prisma.user.create({
    data: {
      email: 'review-' + suffix + '@example.test',
      passwordHash: 'fixture',
      role: 'SERVER_ADMIN',
      twoFactor: {
        create: { enabledAt: new Date(), secretCiphertext: 'fixture' },
      },
    },
  })
  const coll = await prisma.collection.create({
    data: { name: 'Orchid house', slug: suffix, isDefault: true },
  })
  const client = await prisma.integrationClient.create({
    data: {
      name: 'Garden notebook',
      type: 'PERSONAL',
      maxPermissions: JSON.stringify(
        operations
          .map((o) => o.id)
          .filter((id) => id !== 'botany.sports.report')
      ),
    },
  })
  const initial = Object.fromEntries(
    operations
      .filter((o) => o.accessType === 'read' && o.id !== 'care.tasks.read')
      .map((o) => [
        o.id,
        [{ type: o.supportedScopes.includes('site') ? 'site' : 'self' }],
      ])
  )
  const auth = await prisma.integrationAuthorization.create({
    data: {
      userId: user.id,
      clientId: client.id,
      expiresAt: new Date(Date.now() + 86400000 * 25),
      grantsJson: JSON.stringify(initial),
    },
  })
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    await prisma.integrationPolicy.upsert({
      where: { id: 'default' },
      create: { enabled: true },
      update: { enabled: true, disabledOperations: '[]' },
    })
    await prisma.session.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(token),
        twoFactorVerifiedAt: new Date(),
        expiresAt: new Date(Date.now() + 3600000),
      },
    })
    const context = await browser.newContext({
      viewport: { width: 1400, height: 1050 },
      reducedMotion: 'reduce',
      colorScheme: 'light',
    })
    await context.addCookies([
      { name: 'axildb_session', value: token, url: base },
    ])
    const p = await context.newPage(),
      errors: string[] = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.setDefaultTimeout(10000)
    const button = (name: string) =>
        p.getByRole('button', { name, exact: true }),
      click = async (name: string) => button(name).click()
    const level = (g: string) =>
      p.getByLabel(g + ' permission level', { exact: true })
    const shots = async (name: string, fullPage = false) => {
      await p.evaluate(() => document.fonts.ready)
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth
        ),
        name + ' overflow'
      )
      const top = await p.evaluate(() => window.scrollY)
      if (fullPage)
        await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
      await p.screenshot({
        path: output + '/' + name + '.png',
        fullPage,
        animations: 'disabled',
        style: 'nextjs-portal{display:none!important}',
      })
      if (fullPage) await p.evaluate((y) => window.scrollTo(0, y), top)
    }
    await p.addInitScript(() =>
      document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style')
        style.textContent = 'nextjs-portal{display:none!important}'
        document.head.appendChild(style)
      })
    )
    await p.goto(base + '/account/integrations')
    const manage = p
      .locator('.ax-card')
      .filter({ hasText: 'Garden notebook' })
      .getByRole('button', { name: 'Manage access' })
    await manage.waitFor()
    await shots('overview')
    await click('Administration')
    await shots('admin')
    await click('Edit site policy')
    assert.equal(await p.getByText('Resource access · All groups').count(), 0)
    await level('Health & Treatments').selectOption('none')
    await p.getByLabel('Search permissions').fill('treatments.history.read')
    await p
      .locator('section')
      .filter({ hasText: 'Health & Treatments' })
      .locator('input[type=checkbox]')
      .last()
      .check()
    await p.getByLabel('Search permissions').clear()
    await expect(level('Health & Treatments')).toHaveValue('custom')
    await click('Review changes')
    await expect(button('Save site policy')).toBeVisible()
    await p.reload()
    await manage.click()
    await expect(level('Care & Husbandry')).toHaveValue('custom')
    await expect(level('Collection Management')).toHaveValue('read')
    await expect(p.getByText(/Client limit/).first()).toBeVisible()
    await shots('collapsed', true)
    assert.equal(await p.locator('code:visible').count(), 0)
    assert.equal(await p.getByRole('checkbox').count(), 0)
    await button('Core Access').focus()
    await p.keyboard.press('Enter')
    await expect(button('Core Access')).toHaveAttribute('aria-expanded', 'true')
    await button('Core Access').scrollIntoViewIfNeeded()
    await shots('expanded')
    await p
      .locator('summary')
      .filter({ hasText: 'Details · This account' })
      .first()
      .click()
    await p
      .getByText('site.info.read', { exact: true })
      .scrollIntoViewIfNeeded()
    await shots('operation')
    await click('Core Access')
    await click('Advanced selection')
    await shots('advanced')
    await p.getByLabel('Search permissions').fill('care.history.read')
    await click('Select filtered (1)')
    await p.getByLabel('Search permissions').fill('treatments.history.read')
    await expect(p.getByText(/1 selected · 1 hidden/)).toBeVisible()
    await click('Revoke matching')
    await p.getByLabel('Search permissions').clear()
    await click('Discard changes')
    await click('Advanced selection')
    await click('Allow all')
    await click('Review final authorization')
    await expect(button('Confirm authorization')).toBeDisabled()
    await p.getByLabel(/explicitly include exhibit sharing/).check()
    await expect(button('Confirm authorization')).toBeEnabled()
    await click('Edit selection')
    await click('Read only')
    await expect(level('Media & Documentation')).toHaveValue('read')
    await click('Deny all')
    await level('Care & Husbandry').selectOption('full')
    await level('Health & Treatments').selectOption('full')
    await level('Collection Management').selectOption('read')
    await level('Botanical Lifecycle').selectOption('read')
    await expect(level('Media & Documentation')).toHaveValue('none')
    await p.getByText('Resource access · All groups', { exact: true }).click()
    await p.getByLabel('Search eligible resources').fill('Orchid house')
    await p.getByRole('checkbox', { name: 'Orchid house', exact: true }).check()
    await shots('resources')
    await click('Apply to granted')
    await p.getByText('Resource access · All groups', { exact: true }).click()
    await p.setViewportSize({ width: 390, height: 844 })
    await p.evaluate(() => window.scrollTo(0, 0))
    await shots('mobile')
    await level('Health & Treatments').scrollIntoViewIfNeeded()
    await shots('mobile-groups')
    await p.getByLabel('Search permissions').fill('care.history.read')
    await p
      .locator('select[aria-label$=" resource access"]')
      .first()
      .selectOption('site')
    await expect(p.getByText(/Mixed resource access/).first()).toBeVisible()
    await p
      .locator('select[aria-label$=" resource access"]')
      .first()
      .evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await shots('exception')
    await p.getByLabel('Search permissions').clear()
    await click('Review final authorization')
    await p.evaluate(() => window.scrollTo(0, 0))
    await shots('review')
    await click('Confirm authorization')
    await expect(p.getByText('Changes saved.')).toBeVisible()
    const saved = await prisma.integrationAuthorization.findUniqueOrThrow({
      where: { id: auth.id },
    })
    assert.equal(saved.expiresAt.getTime(), auth.expiresAt.getTime())
    const grants = JSON.parse(saved.grantsJson)
    assert.equal(grants['care.history.read'][0].type, 'site')
    assert.deepEqual(grants['treatments.history.read'], [
      { type: 'collection', ids: [coll.id] },
    ])
    assert(!grants['documents.share.commit'])
    assert.equal(
      await prisma.auditLog.count({
        where: { collectionId: null, entityId: auth.id, action: 'PERMISSIONS' },
      }),
      1
    )
    await p.setViewportSize({ width: 820, height: 1100 })
    await p.emulateMedia({ colorScheme: 'dark' })
    await p.evaluate(() => localStorage.setItem('axildb-theme', 'system'))
    await p.reload()
    await manage.click()
    await shots('tablet', true)
    await p.evaluate(() => localStorage.setItem('axildb-theme', 'dark'))
    await p.reload()
    await p.setViewportSize({ width: 1400, height: 1050 })
    await manage.click()
    await shots('dark', true)
    await click('Allow all')
    await prisma.integrationClient.update({
      where: { id: client.id },
      data: { maxPermissions: '[]' },
    })
    await click('Review final authorization')
    await p.getByLabel(/explicitly include exhibit sharing/).check()
    await click('Confirm authorization')
    await expect(
      p.getByRole('alert').filter({ hasText: 'Access changed' })
    ).toBeVisible()
    assert.equal(
      (
        await prisma.integrationAuthorization.findUniqueOrThrow({
          where: { id: auth.id },
        })
      ).grantsJson,
      saved.grantsJson
    )
    assert.deepEqual(errors, [])
    console.log(
      'Permission UI passed',
      permissionGroups.length,
      'groups. Screenshots in',
      output
    )
  } finally {
    await browser.close()
    await prisma.integrationClient.delete({ where: { id: client.id } })
    await prisma.collection.delete({ where: { id: coll.id } })
    await prisma.user.delete({ where: { id: user.id } })
  }
}
run()
  .finally(() => prisma.$disconnect())
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
