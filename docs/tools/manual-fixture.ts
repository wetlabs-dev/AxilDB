import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { chromium } from 'playwright-core'
import { manualScreenshotTargets } from '../../lib/user-manual'
const secret = () => randomBytes(32).toString('hex')
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const local = 'http://127.0.0.1:3197'
async function seed(url: string) {
  const db = new PrismaClient({ datasourceUrl: url })
  const token = secret()
  try {
    const user = await db.user.create({
      data: {
        email: 'curator@example.test',
        passwordHash: 'disabled',
        role: 'SERVER_ADMIN',
        emailVerifiedAt: new Date(),
        twoFactor: { create: { enabledAt: new Date(), secretCiphertext: 'sample' } },
      },
    })
    await db.session.create({
      data: {
        userId: user.id,
        tokenHash: hash(token),
        expiresAt: new Date(Date.now() + 900000),
        twoFactorVerifiedAt: new Date(),
      },
    })
    const collection = await db.collection.create({
      data: {
        slug: 'sample',
        name: 'Glasshouse Garden',
        isDefault: true,
        aiFeaturesEnabled: false,
        memberships: { create: { userId: user.id, role: 'MANAGER', status: 'ACTIVE' } },
      },
    })
    const collectionId = collection.id
    const type = await db.locationType.create({ data: { collectionId, name: 'Room', abbreviation: 'RM' } })
    const location = await db.location.create({
      data: { collectionId, locationTypeId: type.id, name: 'Sunroom', code: 'SUN' },
    })
    for (const [i, n] of [
      'Hoya carnosa',
      'Monstera deliciosa',
      'Peperomia caperata',
      'Anthurium crystallinum',
    ].entries()) {
      const [genus, species] = n.split(' ')
      const plant = await db.plantDefinition.create({
        data: {
          collectionId,
          genus,
          species,
          ...(i === 3
            ? { acquisitionStatus: 'WISHLIST', acquisitionPriority: 5, idealPurchasePrice: 25 }
            : {}),
        },
      })
      if (i !== 3)
        await db.plantInstance.create({
          data: {
            collectionId,
            plantDefinitionId: plant.id,
            plantId: 'GARDEN-00' + (i + 1),
            instanceType: 'MOTHER',
            currentLocationId: location.id,
          },
        })
    }
    return token
  } finally {
    await db.$disconnect()
  }
}

export async function renderManual(
  url: string,
  env: NodeJS.ProcessEnv,
  send: (name: string, png: Buffer) => Promise<void>,
  native = false
) {
  const session = await seed(url)
  const app = spawn(
    process.execPath,
    native ? ['server.js'] : ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '3197'],
    { env, stdio: ['ignore', 'pipe', 'ignore'] }
  )
  try {
    let ready = false
    app.stdout.on('data', (data) => {
      if (String(data).includes('Ready in')) ready = true
    })
    for (let i = 0; !ready; i++) {
      if (app.exitCode !== null || i > 120) throw Error('Fixture application unavailable')
      await delay(250)
    }
    const browser = await chromium.launch(
      native
        ? { executablePath: '/usr/bin/chromium', args: ['--disable-dev-shm-usage', '--disable-gpu'] }
        : {}
    )
    try {
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
        serviceWorkers: 'block',
        reducedMotion: 'reduce',
      })
      await ctx.route('**/*', (route) =>
        new URL(route.request().url()).origin === local ? route.continue() : route.abort()
      )
      await ctx.addCookies([{ name: 'axildb_session', value: session, url: local }])
      const page = await ctx.newPage()
      for (const t of manualScreenshotTargets) {
        const route = ['/account', '/collections', '/server'].includes(t.route)
          ? t.route
          : '/c/sample' + (t.route === '/' ? '' : t.route)
        console.error('Capturing', t.screenshot)
        const response = await page.goto(local + route, { waitUntil: 'load', timeout: 45000 })
        await page.locator('main').first().waitFor({ timeout: 15000 })
        await page.evaluate(() => document.fonts.ready)
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {})
        if (
          !response?.ok() ||
          new URL(page.url()).pathname !== route ||
          app.exitCode !== null ||
          (await page
            .getByText(/Application error:|Internal Server Error|This page could not be found/)
            .count())
        )
          throw Error('Unexpected capture page')
        const height = ['/account', '/server'].includes(route)
          ? 1000
          : await page.evaluate(() => Math.min(4000, document.documentElement.scrollHeight))
        const png = await page.screenshot({
          animations: 'disabled',
          clip: { x: 0, y: 0, width: 1440, height },
          fullPage: true,
          mask: [page.locator('input[type=password]')],
        })
        await send(t.screenshot, png)
      }
    } finally {
      await browser.close()
    }
  } finally {
    app.kill()
  }
}
