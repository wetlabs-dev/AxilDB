// Standalone process on a trusted test machine. Never import into the production app.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { chromium } from '@playwright/test'
import { manualScreenshotTargets } from '../../lib/user-manual'

const secret = () => randomBytes(32).toString('hex')
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const docker = (...args: string[]) =>
  execFileSync('docker', args, { encoding: 'utf8', timeout: 30000 }).trim()
const databaseImage =
  'postgres:16.16-alpine3.25@sha256:38fc304aa5b136f221507ef048367b45c83eb46f171b72bb944de128966a79d6'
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

async function capture(send: (name: string, png: Buffer) => Promise<void>, test: boolean) {
  const scratch = await mkdtemp(join(tmpdir(), 'axildb-docs-'))
  const password = secret()
  const id = docker(
    'run',
    '--rm',
    '--pull=never',
    '-d',
    '--label',
    'axildb.manual.fixture=true',
    '-e',
    'POSTGRES_PASSWORD=' + password,
    '-e',
    'POSTGRES_DB=manual_fixture',
    '-p',
    '127.0.0.1::5432',
    test ? 'postgres:16-alpine' : databaseImage
  )
  try {
    const addr = docker('port', id, '5432/tcp')
    if (!/^127\.0\.0\.1:\d+$/.test(addr)) throw Error('Unexpected database binding')
    const url = 'postgresql://postgres:' + password + '@' + addr + '/manual_fixture'
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      PATH: process.env.PATH,
      HOME: scratch,
      TMPDIR: scratch,
      AXILDB_BACKUP_ROOT: join(scratch, 'backups'),
      NEXT_PUBLIC_APP_URL: local,
      NEXT_TELEMETRY_DISABLED: '1',
      EMAIL_DELIVERY_MODE: 'log',
      TOTP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      DATABASE_URL: url,
    }
    for (let i = 0; ; i++) {
      try {
        docker('exec', id, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres')
        break
      } catch {
        if (i >= 45) throw Error('Fixture database unavailable')
        await delay(1000)
      }
    }
    execFileSync('node_modules/.bin/prisma', ['migrate', 'deploy'], { env, stdio: 'ignore', timeout: 120000 })
    const session = await seed(url)
    const app = spawn(
      process.execPath,
      ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '3197'],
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
      const browser = await chromium.launch()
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
          console.log('Capturing', t.screenshot)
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
  } finally {
    try {
      docker('stop', '-t', '2', id)
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  }
}

async function main() {
  const [origin, keyFile, mode] = process.argv.slice(2)
  const test = mode === '--local-once'
  if (
    !keyFile ||
    (test ? origin !== 'http://localhost:3105' : origin !== 'https://app.axildb.com') ||
    (mode && !test)
  )
    throw Error('Use the configured server and a private key file')
  if (
    process.env.DATABASE_URL ||
    process.env.OPENAI_API_KEY ||
    (await readdir('.')).some((n) => n.startsWith('.env') && n !== '.env.example')
  )
    throw Error('Use a clean standalone checkout without credentials')
  const keyPath = resolve(keyFile)
  if (keyPath.startsWith(process.cwd() + '/')) throw Error('Store the worker key outside the checkout')
  try {
    await writeFile(keyPath, secret(), { flag: 'wx', mode: 0o600 })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  if ((await stat(keyPath)).mode & 0o077) throw Error('Worker key must be private')
  const token = (await readFile(keyPath, 'utf8')).trim()
  if (!/^[a-f0-9]{64}$/.test(token)) throw Error('Invalid key')
  const revision = test ? 'local' : execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  async function verifyBuild() {
    if (test) return
    if (
      (await readFile('.next/manual-revision', 'utf8')).trim() !== revision ||
      execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== revision ||
      execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()
    )
      throw Error('Use a clean checkout at the deployed revision')
  }
  await verifyBuild()
  console.log('Worker fingerprint', hash(token))
  const endpoint = origin + '/server/manual-screenshots/worker'
  const headers = { authorization: 'Bearer ' + token, 'x-revision': revision }
  do {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) throw Error('Waiting for pairing or maintenance release')
      const { id } = await response.json()
      if (id) {
        const send = async (name: string, png?: Buffer) => {
          const result = await fetch(endpoint, {
            method: 'PUT',
            headers: { ...headers, 'x-batch': id, 'x-image': name, 'content-type': 'image/png' },
            body: png ? new Uint8Array(png) : undefined,
            redirect: 'error',
            signal: AbortSignal.timeout(30000),
          })
          if (!result.ok) throw Error('Upload declined')
        }
        try {
          await verifyBuild()
          await capture(send, test)
          console.log('Ready for administrator review')
        } catch (e) {
          await send('fail').catch(() => {})
          throw e
        }
      }
    } catch (e) {
      if (test) throw e
      console.error(
        'Worker could not complete this cycle. Check pairing, local build, browser and database image.'
      )
    }
    if (!test) await delay(20000)
  } while (!test)
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
