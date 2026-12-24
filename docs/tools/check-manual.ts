import { prepareEdition } from '../../lib/admin/edition-startup'
import { createServer } from 'node:http'
import { once } from 'node:events'
import sharp from 'sharp'
import { captureLocal, captureImage, names } from '../../lib/admin/manual-screenshots'
import { scenes } from '../../lib/manual-scenes'
import { latest } from '../../lib/change-log'
import assert from 'node:assert/strict'
import { randomBytes, createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { manualScreenshotTargets } from '../../lib/user-manual'
import { readManualState, manageManual, submitCapture, expired } from '../../lib/admin/manual-screenshots'
import { listBackupFolders } from '../../lib/admin/restore-management'

const url = new URL(process.env.DATABASE_URL!)
assert.equal(url.host, '127.0.0.1:55445')
assert.equal(url.pathname, '/axildb_integrations')
assert(
  process.env.AXILDB_BACKUP_ROOT?.startsWith('/private/tmp/ax-doc-test.') ||
    process.env.AXILDB_BACKUP_ROOT?.startsWith('/tmp/ax-doc-test.')
)
assert(!process.env.OPENAI_API_KEY)
const base = 'http://localhost:3105'
const path = base + '/server/manual-screenshots'
const endpoint = path + '/worker'
const key = randomBytes(32).toString('hex')
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const poll = (token: string, rev = 'local') =>
  fetch(endpoint, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'x-revision': rev } })
async function main() {
  assert.deepEqual(Object.keys(scenes).sort(), manualScreenshotTargets.map((t) => t.id).sort())
  assert.equal(new Set(names).size, 25)
  const db = new PrismaClient()
  const folder = await mkdtemp(join(tmpdir(), 'docs-key-'))
  const browser = await chromium.launch()
  try {
    const user = await db.user.create({
      data: {
        email: 'owner@example.test',
        role: 'SERVER_ADMIN',
        passwordHash: 'disabled',
        twoFactor: { create: { enabledAt: new Date(), secretCiphertext: 'fixture' } },
      },
    })
    await db.collection.create({
      data: {
        slug: 'demo',
        name: 'Demo',
        isDefault: true,
        memberships: { create: { userId: user.id, role: 'MANAGER', status: 'ACTIVE' } },
      },
    })
    const viewer = await db.user.create({ data: { email: 'viewer@example.test', passwordHash: 'disabled' } })
    async function session(userId: string, mfa: boolean) {
      const token = randomBytes(32).toString('hex')
      await db.session.create({
        data: {
          userId,
          tokenHash: hash(token),
          expiresAt: new Date(Date.now() + 3600000),
          twoFactorVerifiedAt: mfa ? new Date() : null,
        },
      })
      const ctx = await browser.newContext()
      await ctx.addCookies([{ name: 'axildb_session', value: token, url: base }])
      return ctx
    }
    const ctx = await session(user.id, true)
    const other = await session(viewer.id, false)
    const pending = await session(user.id, false)
    const page = await ctx.newPage()
    page.setDefaultTimeout(9000)
    const shot = async (name: string) => {
      await mkdir('security-artifacts/manual', { recursive: true })
      await page.screenshot({ path: 'security-artifacts/manual/' + name + '.png' })
    }
    const home = base + '/c/demo'
    const dismiss = page.getByRole('button', { name: 'Dismiss this update' })
    await db.userSortPreference.create({
      data: { userId: user.id, section: 'change-log:previous', sortKey: 'dismissed' },
    })
    await page.goto(home, { waitUntil: 'networkidle' })
    await dismiss.waitFor()
    const banner = page.getByRole('complementary', { name: 'What’s new' })
    for (const note of latest.notes) {
      await banner.getByText(note.title, { exact: true }).waitFor()
      await banner.getByText(note.description, { exact: true }).waitFor()
    }
    assert.equal(await banner.locator('li').count(), latest.notes.length)
    await shot('dashboard')
    await page.setViewportSize({ width: 390, height: 844 })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await shot('banner-mobile')
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.getByText('Read the change log').click()
    await page.getByRole('heading', { name: latest.title }).waitFor()
    await shot('changes')
    const filter = page.getByLabel('Change category')
    await filter.selectOption('Bug fix')
    await page.locator('article li').first().waitFor()
    assert.equal(
      await page.locator('article li').count(),
      await page.locator('article').getByText('Bug fix', { exact: true }).count()
    )
    await filter.selectOption('')
    await page.getByRole('button', { name: /Review related changes together/ }).click()
    await page.getByRole('heading', { name: 'Review related changes together' }).waitFor()
    await shot('changes-linked')
    const search = page.getByRole('searchbox', { name: 'Search updates' })
    await search.fill('a32d43a')
    await page.getByRole('button', { name: /AxilDB takes root/ }).click()
    await page.waitForURL(/release=2026-05-14/)
    await page.getByRole('heading', { name: 'AxilDB takes root' }).waitFor()
    assert.equal(
      await page.locator('article a').first().getAttribute('href'),
      'https://github.com/wetlabs-dev/AxilDB/commit/a32d43a0a64d1c800ce6a9f0e58e25ae348989c9'
    )
    await page.reload({ waitUntil: 'networkidle' })
    await page.getByRole('heading', { name: 'AxilDB takes root' }).waitFor()
    await page.getByRole('button', { name: 'Newer' }).click()
    await page.getByRole('heading', { name: 'Follow a plant' }).waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await search.fill('Wishlist Watch')
    await page.getByRole('button', { name: /Wishlist Watch/ }).click()
    await page.getByRole('heading', { name: 'Wishlist Watch', level: 2 }).waitFor()
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await shot('changes-mobile')
    await search.fill('never-matches-123')
    await page.getByText('Clear search').click()
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto(home, { waitUntil: 'networkidle' })
    await dismiss.click()
    await dismiss.waitFor({ state: 'hidden' })
    await page.reload({ waitUntil: 'networkidle' })
    assert.equal(await dismiss.count(), 0)
    const second = await session(user.id, true)
    const same = await second.newPage()
    await same.goto(home, { waitUntil: 'networkidle' })
    await same.getByRole('heading', { name: 'Recent activity', exact: true }).waitFor()
    assert.equal(await same.getByText('Read the change log').count(), 0)
    await second.close()
    assert.equal(await db.userSortPreference.count({ where: { userId: viewer.id } }), 0)
    await page.goto(base + '/help', { waitUntil: 'networkidle' })
    await page.getByRole('link', { name: 'Change log', exact: true }).click()
    await page.getByRole('heading', { name: 'Change log' }).waitFor()
    console.log('Change log search, navigation, mobile layout and cross-session dismissal passed')
    for (const c of [other, pending]) {
      const p = await c.newPage()
      await p.goto(path, { waitUntil: 'networkidle' })
      assert.equal(await p.getByText('Pair worker').count(), 0)
    }
    assert.equal((await poll(key)).status, 403)
    await page.goto(path, { waitUntil: 'networkidle' })
    await page.getByLabel('Worker fingerprint').fill(hash(key))
    await page.getByText('Pair worker').click()
    await page.getByText('Waiting for worker', { exact: true }).waitFor()
    assert.equal((await poll(hash(key))).status, 403)
    assert.equal((await poll(key)).status, 200)
    await page.reload({ waitUntil: 'networkidle' })
    await shot('connected')
    await page.getByText('Rebuild screenshots').click()
    await page.getByText('Queued', { exact: true }).waitFor()
    assert.equal((await (await poll(key, 'a'.repeat(40))).json()).id, null)
    const file = join(folder, 'key')
    await writeFile(file, key, { mode: 0o600 })
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'docs/tools/manual-worker.ts', base, file, '--local-once'],
      {
        env: {
          NODE_ENV: 'production',
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          TMPDIR: process.env.TMPDIR,
        },
        stdio: 'inherit',
        timeout: 420000,
      }
    )
    await page.reload({ waitUntil: 'networkidle' })
    await page.getByText('Review screenshots').waitFor()
    const j = (await readManualState()).job!
    assert.equal(j.count, manualScreenshotTargets.length)
    assert.equal(j.status, 'review')
    assert.equal((await listBackupFolders(db)).length, 0)
    const link = base + '/help/screenshots/' + j.id + '/dashboard.png'
    assert.equal((await other.request.get(link)).status(), 404)
    assert.equal((await fetch(link)).status, 404)
    assert.equal((await ctx.request.get(link)).status(), 200)
    await assert.rejects(manageManual('reject', j.id, user.id, ['../x']))
    await manageManual('reject', j.id, user.id, ['dashboard.png'])
    await assert.rejects(manageManual('publish', j.id, user.id))
    await manageManual('approve', j.id, user.id, ['dashboard.png'])
    await assert.rejects(manageManual('publish', j.id, user.id))
    for (const t of manualScreenshotTargets.slice(1))
      await manageManual('approve', j.id, user.id, [t.screenshot])
    await page.reload({ waitUntil: 'networkidle' })
    await shot('review')
    await page.goto(home, { waitUntil: 'networkidle' })
    const later = page.getByRole('button', { name: 'Remind me tomorrow' })
    await later.waitFor()
    await shot('review-notice')
    await later.click()
    await later.waitFor({ state: 'hidden' })
    await page.reload({ waitUntil: 'networkidle' })
    assert.equal(await later.count(), 0)
    await page.goto(path, { waitUntil: 'networkidle' })
    await page.setViewportSize({ width: 390, height: 844 })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await shot('mobile')
    await page.getByLabel(/reviewed all images/).check()
    await page.getByText('Publish to Help').click()
    await page.getByText(/Screenshot set from/).waitFor()
    assert.equal((await other.request.get(link)).status(), 200)
    assert.equal((await fetch(link)).status, 404)
    await page.goto(base + '/help', { waitUntil: 'networkidle' })
    assert.equal(await page.locator('img[src*="' + j.id + '"]').count(), manualScreenshotTargets.length)
    await shot('help')
    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({ width, height: 850 })
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await page
        .getByRole('button', { name: /Enlarge Photos/ })
        .first()
        .scrollIntoViewIfNeeded()
      const photo = page
        .getByRole('button', { name: /Enlarge Photos/ })
        .first()
        .locator('img')
      await photo.evaluate(async (image) => {
        await (image as HTMLImageElement).decode()
        image.scrollIntoView({ block: 'center' })
      })
      await page.waitForLoadState('networkidle')
      await shot('help-' + width)
    }
    await page.setViewportSize({ width: 390, height: 844 })
    const expand = page.getByRole('button', { name: 'Enlarge Getting Started' })
    await expand.click()
    await page.getByRole('button', { name: 'Actual size' }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    assert(await expand.evaluate((el) => el === document.activeElement))
    await assert.rejects(manageManual('publish', j.id, user.id))
    await manageManual('queue', 'local', user.id)
    const claims = await Promise.all([poll(key), poll(key)])
    const ids = await Promise.all(claims.map((r) => r.json()))
    assert.equal(ids.filter((i) => i.id).length, 1)
    const job = (await readManualState()).job!
    const bad = await fetch(endpoint, {
      method: 'PUT',
      headers: {
        authorization: 'Bearer ' + key,
        'x-batch': job.id,
        'x-image': 'dashboard.png',
        'content-type': 'image/png',
      },
      body: 'bad image',
    })
    assert.equal(bad.status, 403)
    assert(expired({ ...job, updated: Date.now() - 16 * 60000 }))
    await submitCapture(key, job.id, 'fail')
    assert.equal((await readManualState()).job?.status, 'failed')
    await manageManual('discard', job.id, user.id)
    await assert.rejects(submitCapture(key, job.id, 'fail'))
    await manageManual('restore', j.id, user.id)
    assert.equal((await other.request.get(link)).status(), 404)
    await manageManual('queue', 'local', user.id)
    const next = (await (await poll(key)).json()).id
    await manageManual('discard', next, user.id)
    assert.equal((await readManualState()).previous?.id, j.id)
    assert.equal((await readManualState()).published, undefined)
    await manageManual('restore', j.id, user.id)
    assert.equal((await other.request.get(link)).status(), 200)
    await manageManual('disconnect', hash(key), user.id)
    // Exercise the managed transport without a host, service credentials or live data.
    const fixture = await Promise.all(
      names.map(async (name) => ({ name, png: (await captureImage(j.id, name, false))! }))
    )
    let rev = 'f'.repeat(40)
    let healthy = false
    let captures = 0
    const server = createServer(async (req, res) => {
      let body = ''
      for await (const chunk of req) body += chunk
      const input = JSON.parse(body)
      if (input.operation === 'STATUS') {
        res.end(
          JSON.stringify({
            protocol: input.protocol,
            data: {
              revision: rev,
              health: { status: healthy ? 'ready' : 'unavailable' },
              history: [{ revision: rev, status: 'COMPLETED', data: { kind: 'PHASE_TWO' } }],
            },
          })
        )
        return
      }
      captures++
      if (input.operation !== 'MANUAL_CAPTURE' || input.revision !== rev) {
        res.writeHead(400).end()
        return
      }
      const images = await Promise.all(
        fixture.map(async ({ name, png }) => ({
          name,
          png: (await sharp(png).negate().png().toBuffer()).toString('base64'),
        }))
      )
      res.end(JSON.stringify({ protocol: input.protocol, data: { revision: rev, images } }))
    })
    const socket = join(process.env.AXILDB_BACKUP_ROOT!, 'test.sock')
    server.listen(socket)
    await once(server, 'listening')
    const old = { ...process.env }
    try {
      process.env.AXILDB_DEPLOY_AGENT_SOCKET = socket
      process.env.AXILDB_DEPLOY_AGENT_KEY_FILE = file
      process.env.SOURCE_COMMIT = rev
      await assert.rejects(manageManual('select', rev, user.id, [names[0]], j.id))
      const full = (await manageManual('queue', rev, user.id))!
      await captureLocal(full, user.id)
      assert.equal((await readManualState()).job?.status, 'review')
      for (const name of names) await manageManual('approve', full, user.id, [name])
      await manageManual('publish', full, user.id)
      await assert.rejects(manageManual('select', rev, user.id, ['../bad'], full))
      await assert.rejects(manageManual('select', rev, user.id, [names[0]], j.id))
      const before = await captureImage(full, names[1], false)
      fixture[0].png = (await captureImage(full, names[0], false))!
      fixture[1].png = before!
      const partial = (await manageManual('select', rev, user.id, [names[0]], full))!
      await captureLocal(partial, user.id)
      assert.deepEqual(await captureImage(partial, names[1], true), before)
      assert.notDeepEqual(await captureImage(partial, names[0], true), fixture[0].png)
      assert.equal(await captureImage(partial, names[0], false), null)
      await manageManual('discard', partial, user.id)
      rev = 'e'.repeat(40)
      process.env.SOURCE_COMMIT = rev
      assert.equal(await prepareEdition(), false)
      const initial = captures
      healthy = true
      await Promise.all([prepareEdition(), prepareEdition()])
      assert.equal(captures, initial + 1)
      const draft = (await readManualState()).job!
      assert.equal(draft.automatic, true)
      assert.equal(draft.status, 'review')
      assert.equal(draft.unchanged?.length, names.length - 2)
      assert.equal((await readManualState()).published?.id, full)
      await assert.rejects(manageManual('publish', draft.id, user.id))
      await manageManual('discard', draft.id, user.id)
      await prepareEdition()
      assert.equal(captures, initial + 1)
      for (const item of fixture.slice(0, 2)) item.png = await sharp(item.png).negate().png().toBuffer()
      rev = 'd'.repeat(40)
      process.env.SOURCE_COMMIT = rev
      await prepareEdition()
      assert.equal((await readManualState()).job, undefined)
      assert.equal((await readManualState()).compatible, rev + full)
      await manageManual('restore', full, user.id)
      console.log('Managed selection, same-build carryover and stale baseline checks passed')
    } finally {
      server.close()
      process.env = old
    }
    assert.equal((await poll(key)).status, 403)
    console.log(
      'Capture, review, publication, access checks, concurrency, cancellation and revocation passed'
    )
  } finally {
    await browser.close()
    await db.$disconnect()
    await rm(folder, { recursive: true, force: true })
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
