import { scenes } from '../../lib/manual-scenes'
import { exampleTime, fernbank } from './fernbank'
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
    if ((await db.user.count()) || (await db.collection.count()))
      throw Error('Expected empty manual database')
    const user = await db.user.create({
      data: {
        email: 'curator@example.test',
        passwordHash: 'disabled',
        role: 'SERVER_ADMIN',
        emailVerifiedAt: new Date(exampleTime),
        twoFactor: { create: { enabledAt: new Date(exampleTime), secretCiphertext: 'sample' } },
      },
    })
    await db.session.create({
      data: {
        userId: user.id,
        tokenHash: hash(token),
        expiresAt: new Date(exampleTime + 900000),
        twoFactorVerifiedAt: new Date(exampleTime),
      },
    })
    const collection = await db.collection.create({
      data: {
        slug: 'sample',
        name: 'Fernbank Conservatory',
        description: 'Tropical foliage and flowering orchids.',
        isDefault: true,
        aiFeaturesEnabled: false,
        memberships: { create: { userId: user.id, role: 'MANAGER', status: 'ACTIVE' } },
      },
    })
    const collectionId = collection.id
    return { token, images: await fernbank(db, user.id, collectionId) }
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
  const database = new URL(url)
  if (
    !['127.0.0.1', 'localhost'].includes(database.hostname) ||
    !['postgres:', 'postgresql:'].includes(database.protocol)
  )
    throw Error('Expected disposable local database')
  const { token: session, images } = await seed(url)
  // Shift wall time only inside the isolated sample app. Timers still advance.
  const clock = `const Real = Date, delta = ${exampleTime} - Real.now()
    globalThis.Date = new Proxy(Real, {
      get(target,key) { return key === 'now' ? () => Real.now()+delta : Reflect.get(target,key) },
      apply() { return new Real(Real.now()+delta).toString() },
      construct(target,args) { return Reflect.construct(target,args.length ? args : [Real.now()+delta]) }
    })`
  const entry = native
    ? ['server.js']
    : ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '3197']
  const app = spawn(
    process.execPath,
    ['--import', 'data:text/javascript;base64,' + Buffer.from(clock).toString('base64'), ...entry],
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
        viewport: { width: 980, height: 960 },
        deviceScaleFactor: 1.5,
        locale: 'en-US',
        timezoneId: 'UTC',
        serviceWorkers: 'block',
        reducedMotion: 'reduce',
      })
      await ctx.route('**/*', (route) =>
        new URL(route.request().url()).origin !== local
          ? route.abort()
          : images.has(new URL(route.request().url()).pathname)
          ? route.fulfill({
              contentType: 'image/svg+xml',
              body: images.get(new URL(route.request().url()).pathname)!,
            })
          : route.continue()
      )
      await ctx.addCookies([{ name: 'axildb_session', value: session, url: local }])
      const page = await ctx.newPage()
      await page.clock.setFixedTime(new Date(exampleTime))
      for (const t of manualScreenshotTargets) {
        const scene = scenes[t.id]
        if (!scene) throw Error('Missing illustration specification ' + t.id)
        await page.setViewportSize({ width: scene.compact ? 440 : 980, height: 960 })
        const route = ['/account', '/collections', '/server'].includes(t.route)
          ? t.route
          : '/c/sample' + (scene.route ?? (t.route === '/' ? '' : t.route))
        console.error('Capturing', t.screenshot)
        const response = await page.goto(local + route, { waitUntil: 'load', timeout: 45000 })
        await page.locator('main').first().waitFor({ timeout: 15000 })
        await page.evaluate(() => document.fonts.ready)
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {})
        if (
          !response?.ok() ||
          new URL(page.url()).pathname !== route.split('?')[0] ||
          app.exitCode !== null ||
          (await page
            .getByText(/Application error:|Internal Server Error|This page could not be found/)
            .count())
        )
          throw Error('Unexpected capture page')
        const main = page.locator('main').first()
        const target = main.getByText(scene.focus, { exact: false }).filter({ visible: true }).first()
        await target.waitFor({ timeout: 4500 })
        if (scene.expand) {
          const summary = target.locator('xpath=ancestor-or-self::summary[1]')
          if (!(await summary.evaluate((el) => el.parentElement?.hasAttribute('open'))))
            await summary.click({ timeout: 3000 })
        }
        if (
          await page
            .locator('input[type=password]')
            .evaluateAll((nodes) => nodes.some((n) => (n as HTMLInputElement).value.length > 0))
        )
          throw Error('Unexpected password')
        await target.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
        const clip = await target.evaluate(
          (element, { height, above }) => {
            const box = element.getBoundingClientRect()
            const main = element.closest('main')!.getBoundingClientRect()
            const x = Math.max(0, Math.floor(main.left))
            const y = Math.max(
              0,
              Math.min(Math.round(scrollY + box.top) - above, document.documentElement.scrollHeight - height)
            )
            return { x, y, width: Math.floor(Math.min(innerWidth, main.right)) - x, height }
          },
          { height: scene.height, above: scene.above ?? 52 }
        )
        await page.evaluate(async (area) => {
          const images = Array.from(document.images).filter((img) => {
            const r = img.getBoundingClientRect()
            return r.width > 0 && r.bottom + scrollY > area.y && r.top + scrollY < area.y + area.height
          })
          await Promise.all(
            images.map((img) => {
              img.loading = 'eager'
              return img.decode()
            })
          )
          await document.fonts.ready
          await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
        }, clip)
        const bounds = await target.boundingBox()
        if (
          !bounds ||
          !(await target.evaluate((el, area) => {
            const rect = el.getBoundingClientRect()
            return (
              rect.top + scrollY >= area.y &&
              rect.bottom + scrollY <= area.y + area.height &&
              rect.left >= area.x &&
              rect.right <= area.x + area.width
            )
          }, clip))
        )
          throw Error('Focus outside frame: ' + t.id)
        const png = await page.screenshot({
          animations: 'disabled',
          clip,
          fullPage: true,
          mask: [page.locator('input[type=password]')],
          maskColor: '#e7e6dd',
          caret: 'hide',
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
