import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { expect } from '@playwright/test'

// Additional browser-only states. No commands from this fixture reach a controller.
export async function checkDashboard(context, base, state) {
  const directory = '/tmp/ax-dashboard-evidence'
  await mkdir(directory, { recursive: true })

  const touch = await context
    .browser()
    .newContext({ hasTouch: true, storageState: await context.storageState() })
  const page = await touch.newPage()
  // Do not overwrite or read the operator's system clipboard.
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value) => {
          window.copiedText = value
        },
      },
    })
  )
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const resize = async (width) => {
    await page.setViewportSize({ width, height: 900 })
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      'Document overflow at ' + width
    )
  }
  const capture = async (name, selector = '.updates') => {
    await page.locator(selector).screenshot({
      style: 'nextjs-portal{display:none}',
      path: directory + '/' + name + '.png',
      animations: 'disabled',
    })
  }
  const button = (name) => page.getByRole('button', { name, exact: true })
  const current = 'b02554454cda8a2d6361f1ecf2232cc2e247dd66',
    target = '45d7024cbf91' + 'b'.repeat(28)
  const check = {
    current,
    revision: target,
    branch: 'main',
    eligible: true,
    clean: true,
    fastForward: true,
    ahead: 2,
    commits: [{ revision: target, subject: 'Show update progress and deployment history' }],
  }
  const job = {
    ...state.history[0],
    revision: current,
    actorLabel: 'admin@example.test',
    data: { kind: 'PHASE_TWO' },
  }
  const history = Array.from({ length: 19 }, (_, i) => ({
    ...job,
    id: i.toString(16).padStart(32, 'a'),
    actorLabel: i === 10 ? undefined : job.actorLabel,
  }))
  const snapshot = {
    ...state,
    revision: current,
    branch: 'main',
    capabilities: [
      'migration-sql-review-v1',
      'phase-two-web-v1',
      'storage-retention-v1',
      'build-cache-cleanup-v1',
    ],
    history,
    activeJob: null,
    lastSuccessfulUpgrade: job,
    checked: null,
  }
  let hasCache = false
  let tagEligible = false
  let eligible = false,
    blocked = true,
    starts = 0
  const logs = Array.from({ length: 40 }, (_, i) => ({
    id: i + 1,
    stage: 'BUILDING',
    level: 'INFO',
    timestamp: new Date().toISOString(),
    message: i === 0 ? 'x'.repeat(800) : 'Checking release images · ' + (i + 1),
  }))
  await page.route('**/api/server/application-updates*', (route) => {
    const req = route.request(),
      url = new URL(req.url())
    const send = (json) => route.fulfill({ json })
    if (req.method() === 'GET') {
      const id = url.searchParams.get('jobId')
      switch (url.searchParams.get('mode')) {
        case 'events': {
          const events = logs
            .filter((e) => e.id > Number(url.searchParams.get('after')))
            .map((e) => ({ ...e, job_id: id }))
          if (url.searchParams.has('stream'))
            return route.fulfill({
              contentType: 'text/event-stream',
              body: events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join(''),
            })
          return send({ events })
        }
        case 'recovery':
          return send({
            applicationRollback: false,
            reasons: ['Database compatibility is unverified.'],
            manualRecovery: 'Review the recovery procedure.',
          })
        case 'job':
          return send(history.find((j) => j.id === id) || null)
        default:
          return send(snapshot)
      }
    }
    const data = req.postDataJSON()
    switch (data.operation) {
      case 'CHECK_UPDATES':
        snapshot.checked = eligible
          ? check
          : { ...check, revision: current, eligible: false, ahead: 0, commits: [] }
        return send(snapshot.checked)
      case 'PREFLIGHT':
        assert.equal(data.revision, target)
        return send({
          previous: current,
          revision: target,
          ready: !blocked,
          reviewable: !blocked,
          migrationReview: { digest: 'f'.repeat(64), requiresApproval: true, files: [] },
          migrations: [],
          checks: [
            { name: 'Runtime and schema', ok: true, message: 'Image identity verified.' },
            {
              name: blocked ? 'Storage' : 'Owner recovery and downtime approval',
              ok: !blocked,
              message: blocked
                ? 'Insufficient disk space.'
                : 'Both images use the reviewed build inputs. Proceed only with a fresh verified off-host VM recovery point. Approve downtime, both image rebuilds and the displayed database changes. Image recovery retains schema changes.',
            },
          ],
        })
      case 'START_UPGRADE':
        assert.equal(data.revision, target)
        assert.equal(data.migrationApproval, 'f'.repeat(64))
        assert.equal(data.confirmed, true)
        starts++
        snapshot.activeJob = {
          ...job,
          id: '9'.repeat(32),
          revision: target,
          previous: current,
          status: 'QUEUED',
          stage: 'QUEUED',
          started: null,
          finished: null,
        }
        history.unshift(snapshot.activeJob)
        return send(snapshot.activeJob)
      case 'STORAGE_REVIEW':
        return send({
          revision: current,
          policy: data.policy,
          days: data.days,
          state: { available: 86 * 2 ** 30, total: 300 * 2 ** 30 },
          sameDevice: true,
          rows: [
            {
              Type: 'Images',
              Active: '10',
              TotalCount: '186',
              Size: '140GB',
              Reclaimable: '123.5GB (88%)',
            },
            {
              Type: 'Build Cache',
              Active: '0',
              TotalCount: hasCache ? '15' : '0',
              Size: hasCache ? '12GB' : '0B',
              Reclaimable: hasCache ? '7.2GB' : '0B',
            },
          ],
          legacyImages: 6,
          phase1Images: 4,
          phase2Images: 23,
          protections: {
            'Infrastructure and recovery': { count: 1, examples: ['axildb-caddy-1'] },
          },
          ...(data.policy === 'legacy' && {
            legacyIds: {
              ['axildb-known-good:' + 'b'.repeat(32) + '-app']: 'sha256:' + 'c'.repeat(64),
            },
          }),
          floor: 3,
          completed: 12,
          deployments: 16,
          scannerBytes: 2 ** 30,
          targets:
            data.policy === 'legacy'
              ? ['axildb-known-good:' + 'b'.repeat(32) + '-app']
              : data.policy === 'images' && tagEligible
              ? ['axildb-phase2-worker:incoming-web-' + 'a'.repeat(32)]
              : [],
          selectedBytes: null,
          eligible: data.policy === 'legacy' || (data.policy === 'images' && tagEligible) ? 1 : 0,
          ...(data.policy === 'containers' && {
            eligible: 1,
            targets: ['axildb-app-1'],
            legacyIds: { 'axildb-app-1': 'e'.repeat(64) },
          }),
          ...(data.policy === 'phase1' && {
            eligible: 1,
            targets: ['axildb-phase1-rollback:app'],
            legacyIds: { 'axildb-phase1-rollback:app': 'sha256:' + 'd'.repeat(64) },
          }),
        })
      default:
        throw new Error('Unexpected operation ' + data.operation)
    }
  })
  await resize(1440)
  await page.goto(base + '/server/application-updates')
  await button('Check for Updates').click()
  await expect(page.getByText('AxilDB is up to date.')).toBeVisible()
  await expect(button('Run Preflight')).toHaveCount(0)
  await expect(page.locator('.up-history')).not.toHaveAttribute('open', '')
  await capture('current')
  await capture('completed', '#monitor')
  eligible = true
  await button('Check for Updates').click()
  await expect(button('Run Preflight')).toBeVisible()
  await capture('available')
  await button('Run Preflight').click()
  await expect(button('Review Upgrade')).toBeDisabled()
  await expect(page.getByText('Upgrade blocked')).toBeVisible()
  await capture('blocked')
  blocked = false
  await button('Run Preflight').click()
  await expect(button('Review Upgrade')).toBeEnabled()
  // Long check descriptions must wrap without squeezing the status label.
  const badges = page.locator('.up-checks .up-badge')
  await expect(badges).toHaveText(['Pass', 'Pass'])
  for (const width of [1440, 820, 360]) {
    await resize(width)
    for (const badge of await badges.all()) {
      const singleLine = await badge.evaluate((element) => {
        const style = getComputedStyle(element)
        const height =
          element.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
        return (
          height <= parseFloat(style.lineHeight) + 1 && element.scrollWidth <= element.clientWidth
        )
      })
      assert.ok(singleLine, 'Preflight badge wrapped or overflowed at ' + width)
    }
  }
  await resize(1440)
  await capture('preflight')
  await button('Review Upgrade').click()
  snapshot.checked = { ...check, revision: 'e'.repeat(40) }
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(button('Start Upgrade')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(page.getByText(/is out of date/)).toBeVisible()
  await resize(360)
  await button('Check for Updates').click()
  await button('Run Preflight').click()
  await expect(button('Review Upgrade')).toBeEnabled()
  await capture('mobile-discovery', '.up-release')
  await capture('mobile-review')
  await button('Review Upgrade').click()
  await button('Start Upgrade').click()
  const queued = page.getByText('Upgrade queued.')
  await expect(queued).toBeVisible()
  await page.reload()
  await expect(queued).toBeVisible()
  assert.equal(starts, 1)
  Object.assign(snapshot.activeJob, {
    status: 'RUNNING',
    stage: 'BUILDING',
    started: new Date(Date.now() - 62000).toISOString(),
  })
  await page.reload()
  await expect(page.locator('[data-stage=BACKUP]')).toHaveAttribute('data-stage-status', 'pending')
  await expect(page.locator('.up-recent li')).toHaveCount(3)
  await capture('mobile-running', '#monitor')
  for (const width of [360, 390, 768, 1024, 1920, 1440]) await resize(width)
  const ratio = await page.evaluate(
    () =>
      document.querySelector('.up-track').offsetWidth /
      document.querySelector('.up-side').offsetWidth
  )
  assert.ok(ratio >= 1.7 && ratio <= 2.2, 'Desktop progress/details ratio ' + ratio)
  await capture('running')
  const theme = (value) => page.evaluate((v) => (document.documentElement.dataset.theme = v), value)
  await theme('dark')
  await capture('dark')
  await resize(390)
  await capture('mobile-dark', '#monitor')
  await theme('light')
  await page.locator('#deployment-logs summary').click()
  const pre = page.locator('#deployment-logs pre')
  await expect.poll(() => pre.evaluate((e) => e.scrollTop)).toBeGreaterThan(0)
  await pre.evaluate((e) => (e.scrollTop = 10))
  await expect(page.getByLabel('Auto-scroll')).not.toBeChecked()
  await button('Copy sanitized logs').click()
  await expect(page.getByText('Sanitized logs copied.')).toBeVisible()
  const text = await page.evaluate(() => window.copiedText)
  assert.equal(
    text,
    logs.map((e) => e.timestamp + ' [' + e.stage + '] ' + e.level + ' ' + e.message).join('\n')
  )
  const downloading = page.waitForEvent('download')
  await button('Download sanitized logs').click()
  assert.equal(await readFile(await (await downloading).path(), 'utf8'), text)
  await expect.poll(() => pre.evaluate((e) => e.scrollTop)).toBe(10)
  await page.locator('.up-history summary').tap()
  await expect(page.locator('.up-history tbody tr')).toHaveCount(8)
  await button('Next').click()
  await capture('mobile-history', '.up-history')
  await capture('mobile-row', '.up-history tbody tr:first-child')
  await button('View job').nth(3).tap()
  await expect(page.locator('.up-side')).toContainText('Unknown account')
  await expect(button('Return to active job')).toBeVisible()
  await page.waitForResponse(
    (r) => r.url().endsWith('/api/server/application-updates') && r.request().method() === 'GET',
    { timeout: 8000 }
  )
  await expect(page.locator('.up-history')).toHaveAttribute('open', '')
  await expect(page.locator('.up-side')).toContainText('Unknown account')
  await resize(1440)
  await capture('history', '.up-history')
  await page.locator('.deployment-details').last().locator('summary').click()
  await button('Copy job identifier').click()
  await expect(page.getByText('Job identifier copied.')).toBeVisible()
  assert.equal(await page.evaluate(() => window.copiedText), history[11].id)
  await page.evaluate(
    () =>
      (navigator.clipboard.writeText = async () => {
        throw new Error('denied')
      })
  )
  await button('Copy account identifier').click()
  await expect(page.getByText(/Could not copy/)).toBeVisible()
  await button('Return to active job').click()
  await expect(page.locator('[data-stage=BUILDING]')).toHaveAttribute('data-stage-status', 'active')
  Object.assign(snapshot.activeJob, {
    status: 'RECOVERY_REQUIRED',
    stage: 'DEPLOYING',
    data: { kind: 'PHASE_TWO', error: 'Service did not start.' },
  })
  await page.reload()
  await expect(button('Review Application-only Recovery')).toBeDisabled()
  await expect(page.getByText('Review the recovery procedure.')).toBeVisible()
  await capture('recovery', '#monitor')
  history[0] = {
    ...history[0],
    stage: 'BUILDING',
    status: 'FAILED',
    data: { kind: 'PHASE_TWO', error: 'Runtime scan requires owner review.' },
  }
  snapshot.activeJob = null
  await page.reload()
  await expect(page.locator('#deployment-logs')).toHaveAttribute('open', '')
  await capture('failed', '#monitor')
  await resize(360)
  const storage = page.locator('#storage')
  await button('Review storage').click()
  await expect(storage.getByText('0 B of build cache')).toBeVisible()
  await expect(button('Run reviewed cleanup')).toHaveCount(0)
  await expect(storage.getByText('123.5GB (88%)')).toBeHidden()
  await storage.getByText('Docker inventory · all categories').tap()
  await expect(storage.getByText('123.5GB (88%)')).toBeVisible()
  await resize(360)
  await capture('empty-build-mobile', '#storage .up-notice >> nth=0')
  await resize(1440)
  await capture('empty-build-cache', '#storage')
  await resize(360)
  hasCache = true
  await button('Review storage').click()
  await expect(storage.getByText('Build cache estimate · 7.2GB')).toBeVisible()
  await expect(button('Run reviewed cleanup')).toBeDisabled()
  await page.getByLabel('Cleanup scope').selectOption('images')
  await button('Review storage').click()
  await expect(page.getByText(/0 selected of 0/)).toBeVisible()
  await expect(storage.getByText(/No image tags qualify/)).toBeVisible()
  await expect(button('Run reviewed cleanup')).toHaveCount(0)
  await resize(360)
  await capture('mobile-storage', '#storage')
  await resize(1440)
  await capture('storage', '#storage')
  tagEligible = true
  await button('Review storage').click()
  await expect(storage.getByText('1 image tag selected')).toBeVisible()
  await expect(storage.getByText(/space gain is unknown/)).toBeVisible()
  await expect(button('Run reviewed cleanup')).toBeDisabled()
  await expect(storage.locator('option[value="legacy"]')).toHaveCount(0)
  await expect(storage.getByText(/requires the legacy image controller/)).toBeVisible()
  snapshot.capabilities.push('storage-legacy-v1', 'phase1-retirement-v1')
  const cleanup = history[1]
  cleanup.status = 'CLEANED'
  cleanup.stage = 'CACHE_CLEANUP'
  cleanup.data = {
    kind: 'STORAGE_RETENTION',
    cacheCleanup: {
      policy: 'scanner',
      days: 30,
      removed: 1,
      beforeAvailableBytes: 2 ** 30,
      afterAvailableBytes: 2 ** 30 + 4096,
      availableDeltaBytes: 4096,
    },
  }
  await page.reload()
  await expect(storage.getByText('4.00 KiB more free space')).toBeVisible()
  await button('View cleanup result').click()
  const monitor = page.locator('#monitor')
  await expect(monitor.getByText(/Deployment filesystem available/)).toBeVisible()
  await expect(monitor.getByText(/Scanner copies removed · 1/)).toBeVisible()
  await monitor.getByText('Exact measurements').click()
  await expect(monitor.getByText('Net change · 4096 B')).toBeVisible()
  cleanup.data.cacheCleanup = {
    policy: 'build',
    beforeAvailableBytes: 2 ** 30,
    afterAvailableBytes: 2 ** 30,
    availableDeltaBytes: 0,
  }
  await page.reload()
  await expect(monitor.getByText('No net change in free space (0 B)')).toBeVisible()
  await button('Review storage').click()
  await expect(storage.getByText('Build cache estimate · 7.2GB')).toBeVisible()
  await capture('cleanup-result', '#storage')
  cleanup.data.cacheCleanup = {
    policy: 'images',
    days: 30,
    removed: 1,
    beforeAvailableBytes: 2 ** 30,
    afterAvailableBytes: 2 ** 30 - 1,
    availableDeltaBytes: -1,
  }
  await page.reload()
  await expect(monitor.getByText('1 B less free space')).toBeVisible()
  await expect(monitor.getByText(/Image tags removed · 1/)).toBeVisible()
  await page.getByLabel('Cleanup scope').selectOption('legacy')
  await button('Review storage').click()
  await expect(storage.getByText('1 selected · 5 kept in this batch')).toBeVisible()
  await storage.getByText('Review exact selection').click()
  await expect(storage.getByText('sha256:' + 'c'.repeat(64))).toBeVisible()
  await expect(storage.getByText('axildb-known-good:' + 'b'.repeat(32) + '-app')).toBeVisible()
  await expect(button('Run reviewed cleanup')).toBeDisabled()
  await storage.getByLabel(/I have a verified recovery copy/).check()
  await expect(button('Run reviewed cleanup')).toBeEnabled()
  await resize(360)
  await capture('legacy-selection', '#storage')
  await page.getByLabel('Keep at least').selectOption('7')
  await expect(button('Run reviewed cleanup')).toHaveCount(0)
  await button('Review storage').click()
  await expect(button('Run reviewed cleanup')).toBeDisabled()
  for (const [scope, resource] of [
    ['containers', 'containers'],
    ['phase1', 'images'],
  ]) {
    await page.getByLabel('Cleanup scope').selectOption(scope)
    await button('Review storage').click()
    await expect(storage.getByText('axildb-caddy-1')).toBeVisible()
    const action = button('Retire reviewed ' + resource)
    await storage.getByLabel(/I approve permanent removal/).check()
    await expect(action).toBeDisabled()
    const field = storage.getByLabel(/Type RETIRE/)
    await field.fill('RETIRE PHASE I ' + resource.toUpperCase())
    await expect(action).toBeDisabled()
    await storage.getByLabel(/I verified a current recovery/).check()
    await expect(action).toBeEnabled()
    await resize(360)
    await capture('review-' + scope, '#storage')
    await field.fill('RETIRE PHASE I')
    await expect(action).toBeDisabled()
  }
  assert.deepEqual(errors, [])
  console.log('Dashboard scenarios passed. Desktop ratio', ratio)
  await touch.close()
}
