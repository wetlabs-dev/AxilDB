import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { PrismaClient } from '@prisma/client'
import { chromium } from '@playwright/test'
import { hashToken } from '../lib/auth'
import { adminSchema, type Offer } from '../lib/wishlist-watch/domain'
import { opportunities, recordResults } from '../lib/wishlist-watch/listings'
import { template } from '../lib/wishlist-watch/worker'
import { renderDigest } from '../lib/wishlist-watch/digest'
const d = new URL(process.env.DATABASE_URL!)
assert.equal(d.host, '127.0.0.1:55445')
assert.equal(d.pathname, '/axildb_integrations')
assert(!process.env.OPENAI_API_KEY)
const db = new PrismaClient()
const out = 'security-artifacts/watch-ui'
async function main() {
  await mkdir(out, { recursive: true })
  const id = randomUUID(),
    token = randomUUID()
  const user = await db.user.create({
    data: {
      role: 'SERVER_ADMIN',
      email: 'watch-' + id.slice(0, 6) + '@example.test',
      emailVerifiedAt: new Date(),
      passwordHash: 'disabled',
      twoFactor: { create: { enabledAt: new Date(), secretCiphertext: 'synthetic' } },
    },
  })
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 3600000),
      twoFactorVerifiedAt: new Date(),
    },
  })
  const c = await db.collection.create({
    data: {
      name: 'Greenhouse journal',
      slug: 'garden-' + id.slice(0, 8),
      aiCuratorEnabled: true,
      memberships: { create: { userId: user.id, role: 'MANAGER', status: 'ACTIVE' } },
    },
  })
  const s = adminSchema.parse({ enabled: true, allowTemporaryStorage: true, budget: 12, manual: true })
  await db.aiCuratorSettings.upsert({
    where: { id: 'global' },
    create: { enabled: true, wishlistWatch: s },
    update: { enabled: true, wishlistWatch: s },
  })
  const plants = await Promise.all(
    ['Monstera acacoyaguensis', 'Hoya carnosa', 'Anthurium crystallinum'].map((n, i) =>
      db.plantDefinition.create({
        data: {
          genus: n.split(' ')[0],
          species: n.split(' ')[1],
          cultivarName: i === 1 ? 'Krimson Queen' : null,
          collectionId: c.id,
          acquisitionStatus: 'WISHLIST',
          idealPurchasePrice: 10,
          maximumPurchasePrice: 15,
          acquisitionPriority: 5 - i,
        },
      })
    )
  )
  const origin = 'http://localhost:3105',
    base = origin + '/c/' + c.slug
  const browser = await chromium.launch()
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1050 } })
    await ctx.addCookies([{ name: 'axildb_session', value: token, url: origin }])
    const page = await ctx.newPage()
    page.setDefaultTimeout(8000)
    const errors: string[] = []
    page.on('pageerror', (err) => errors.push(err.message.slice(0, 160)))
    const visit = async (path: string) => {
      const resp = await page.goto(path, { timeout: 80000 })
      await page.waitForLoadState('networkidle')
      if (!resp?.ok()) throw Error((await page.locator('body').innerText()).slice(0, 350))
    }
    const shot = async (name: string, selector?: string) => {
      if (selector)
        await page
          .locator(selector)
          .first()
          .evaluate((el) => el.scrollIntoView({ block: 'start' }))
      await page.waitForTimeout(250)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert(overflow <= 1, name + ' overflow ' + overflow)
      assert.deepEqual(errors, [])
      await page.screenshot({ path: out + '/' + name + '.png' })
      console.log('Captured', name)
    }
    await visit(base + '/wishlist')
    if (!(await page.locator('#new-sightings').count()))
      throw Error((await page.locator('body').innerText()).slice(-500))
    const watch = page.locator('#new-sightings')
    const schedule = watch.getByText(/Automatic monitoring · Last check/)
    const manual = watch.getByText('Manual Research', { exact: true })
    const queue = watch.getByRole('button', { name: 'Queue selected plants' })
    assert(await schedule.isVisible())
    if (process.env.TEST_MODEL_CATALOG === 'fixture') {
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 1050 })
        assert(await manual.isVisible())
        assert(await queue.isHidden())
        await watch.screenshot({ path: out + '/manual-closed-' + width + '.png' })
        await manual.focus()
        await page.keyboard.press('Enter')
        assert(await queue.isVisible())
        assert(await schedule.isVisible())
        assert.equal(await watch.getByRole('checkbox').count(), plants.length)
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        await watch.screenshot({ path: out + '/manual-open-' + width + '.png' })
        await page.keyboard.press('Space')
        assert(await queue.isHidden())
      }
    } else {
      assert.equal(await manual.count(), 0)
    }
    await shot('empty')
    for (const [i, p] of plants.entries()) {
      const offer: Offer = {
        url: 'https://shop.example.org/product/' + i,
        variant: '',
        retailer: ['Orchard House', 'North Creek Plants', 'Field & Fern'][i],
        title: [p.genus, p.species, p.cultivarName].filter(Boolean).join(' '),
        condition: 'ESTABLISHED',
        size: i === 2 ? null : '4 inch pot',
        sizeMatches: true,
        match: 'EXACT',
        stock: 'IN_STOCK',
        price: ['9.50', '12.00', '10.00'][i],
        currency: 'USD',
        shipping: i === 0 ? 'CONFIRMED' : i === 1 ? 'CHECKOUT' : 'UNKNOWN',
        shippingCost: i === 0 ? '8.95' : null,
        shippingCurrency: i === 0 ? 'USD' : null,
        shippingTerms: null,
        purchasable: true,
        evidence: 'PRODUCT',
        excerpt: 'In stock · ' + p.genus + ' ' + p.species + ' · ' + ['9.50', '12.00', '10.00'][i] + ' USD',
        uncertainty: null,
      }
      for (const sold of i === 0 ? [true, false] : [false]) {
        const finishedAt = new Date(Date.now() - (sold ? 5 * 86400000 : (i + 1) * 600000))
        await db.plantDefinition.update({
          where: { id: p.id },
          data: { watchLastAttempt: finishedAt, watchLastSuccess: finishedAt, watchLastBroad: finishedAt },
        })
        const job = await db.watchJob.create({
          data: { collectionId: c.id, plantDefinitionId: p.id, state: 'COMPLETED', finishedAt },
        })
        const item = {
          ...offer,
          ...(sold ? { stock: 'OUT_OF_STOCK', purchasable: false } : {}),
          excerpt: offer.title + ' · ' + (sold ? 'Sold out' : 'In stock') + ' · ' + offer.price + ' USD',
        }
        await db.$transaction((tx) =>
          recordResults(
            tx,
            p,
            s,
            job.id,
            template(s),
            {
              id: 'resp_local',
              state: 'completed',
              opened: [offer.url],
              sources: [],
              data: { target: '', complete: true, broadPerformed: true, listings: [item] },
            },
            finishedAt
          )
        )
      }
    }
    await visit(base + '/wishlist')
    const section = page.locator('#new-sightings')
    assert.equal(await section.locator('article').count(), 3)
    await page.getByLabel('3 unread Wishlist sightings').first().waitFor({ state: 'attached' })
    await shot('wishlist')
    await section.locator('article summary').first().focus()
    await page.keyboard.press('Enter')
    await shot('expanded')
    await section
      .getByRole('button', { name: /Dismiss/ })
      .first()
      .click()
    await page.getByLabel('2 unread Wishlist sightings').first().waitFor({ state: 'attached' })
    assert.equal(await section.locator('article').count(), 2)
    await shot('dismissed')
    const theme = async (value: string) =>
      page.evaluate((v) => {
        localStorage.setItem('axildb-theme', v)
        document.documentElement.dataset.theme = v
      }, value)
    await theme('dark')
    await shot('dark')
    await page.setViewportSize({ width: 820, height: 1100 })
    await shot('tablet')
    await page.setViewportSize({ width: 390, height: 844 })
    await shot('mobile')
    const standalone = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      colorScheme: 'dark',
      viewport: { width: 390, height: 844 },
      args: ['--app=' + origin + '/manifest.webmanifest', '--disable-background-networking'],
    })
    try {
      await standalone.addCookies([{ name: 'axildb_session', value: token, url: origin }])
      const app = standalone.pages()[0]
      await app.goto(base + '/wishlist')
      await app.waitForLoadState('networkidle')
      assert.equal(await app.locator('link[rel=manifest]').count(), 1)
      assert(await app.evaluate(() => matchMedia('(display-mode: standalone)').matches))
      assert(await app.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches))
      assert.equal(await app.locator('#new-sightings article').count(), 2)
      assert(await app.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      await app.screenshot({ path: out + '/pwa-system.png' })
      console.log('Standalone application mode with dark system preference passed')
    } finally {
      await standalone.close()
    }
    await theme('dark')
    await visit(base + '/acquisitions?definition=' + plants[0].id + '#sightings')
    await shot('seller-mobile', '#sightings')
    await theme('light')
    await page.setViewportSize({ width: 1360, height: 980 })
    await shot('seller', '#sightings')
    await page.locator('#monitoring > summary').click()
    await shot('monitoring', '#sightings')
    await page.locator('#monitoring input[name="days"]').fill('5')
    await page.getByRole('button', { name: 'Save monitoring' }).click()
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(700)
    assert.equal(
      (
        (await db.plantDefinition.findUniqueOrThrow({ where: { id: plants[0].id } })).watchPolicy as {
          days: number
        }
      ).days,
      5
    )
    await page.getByText('Add sighting', { exact: true }).first().click()
    await page
      .locator('input[name="listingUrl"]')
      .fill('https://nursery.example.org/example?utm_campaign=manual')
    await page.locator('#sightings input[name="vendor"]').fill('Town Nursery')
    await page.getByRole('button', { name: 'Save sighting' }).click()
    await page.getByText('nursery.example.org', { exact: false }).first().waitFor()
    assert.equal(
      await db.plantObservation.count({
        where: { collectionId: c.id, listingUrl: 'https://nursery.example.org/example' },
      }),
      1
    )
    await visit(origin + '/account#wishlist-digest')
    await shot('preferences', '#wishlist-digest')
    await page.locator('#wishlist-digest [name="frequency"]').selectOption('DAILY')
    await page.getByRole('button', { name: 'Save digest preferences' }).click()
    await page.waitForTimeout(900)
    assert((await db.emailPreference.findUniqueOrThrow({ where: { userId: user.id } })).watchNextDigestAt)
    await visit(origin + '/server/ai-curator#wishlist-watch')
    await page.locator('#wishlist-watch details > summary').click()
    const rating = page.locator('#wishlist-watch [name="minimumRating"]')
    await rating.selectOption('4')
    const preview = page.locator('#wishlist-watch [aria-live="polite"]')
    await preview.getByText('2 of 3 eligible plants', { exact: false }).waitFor()
    assert.match(await preview.innerText(), /16 estimated checks/)
    await rating.selectOption('5')
    await preview.getByText('1 of 3 eligible plants', { exact: false }).waitFor()
    await rating.selectOption('4')
    if (process.env.TEST_MODEL_CATALOG === 'fixture') {
      const group = page.locator('fieldset').filter({ has: page.locator('[name="task.cadence"]') })
      const cadence = group.locator('[name="task.cadence"]')
      await group.getByText('Showing supported models available to this project.').waitFor()
      assert.match(await cadence.innerText(), /GPT-6 Luna · Recommended/)
      assert.doesNotMatch(await cadence.innerText(), /mini/)
      assert.match(await group.locator('[name="task.assistant"]').innerText(), /mini/)
      await group.getByRole('button',{name:'Refresh models'}).click()
      await group.getByText(/Check the API key/).waitFor()
      assert.equal(await cadence.inputValue(),'inherit')
      await group.getByRole('button',{name:'Refresh models'}).click()
      await group.getByText(/No supported models found/).waitFor()
      await group.getByRole('button',{name:'Refresh models'}).click()
      await group.getByText('Showing supported models available to this project.').waitFor()
    }
    await shot('budget', '#wishlist-watch')
    await page.setViewportSize({ width: 390, height: 844 })
    await shot('rating-mobile', '#wishlist-watch [name="minimumRating"]')
    await page.setViewportSize({ width: 1360, height: 980 })
    await page.locator('#wishlist-watch [name="budget"]').fill('15.00')
    await page.getByRole('button', { name: 'Save watch settings' }).click()
    await page.waitForTimeout(900)
    assert.equal(
      (
        (await db.aiCuratorSettings.findUniqueOrThrow({ where: { id: 'global' } })).wishlistWatch as {
          budget: number
        }
      ).budget,
      15
    )
    await page.locator('#deferred-research').waitFor({ state: 'visible' })
    await shot('deferred', '#deferred-research')
    if (process.env.TEST_MODEL_CATALOG === 'fixture') {
      await page.locator('[name="task.cadence"]').selectOption('gpt-6.1-terra')
      await shot('task-models','fieldset:has([name="task.cadence"])')
      await page.setViewportSize({width:390,height:844})
      await shot('task-models-mobile','fieldset:has([name="task.cadence"])')
      await page.setViewportSize({width:1360,height:980})
    }
    await page.locator('#deferred-research input[name="deferredCurator"]').check()
    await page.getByRole('button', { name: 'Save Curator settings' }).click()
    await page.waitForTimeout(1000)
    const prefs = await db.aiCuratorSettings.findUniqueOrThrow({where:{id:'global'}})
    assert.equal(adminSchema.parse(prefs.wishlistWatch).minimumRating, 4)
    if (process.env.TEST_MODEL_CATALOG === 'fixture') {
      assert.equal((prefs.taskModels as {cadence:string}).cadence,'gpt-6.1-terra')
      assert.equal(prefs.model,'gpt-6-luna')
    }
    assert(prefs.deferredCurator && !prefs.deferredBriefings && !prefs.deferredImages)
    assert.equal((prefs.wishlistWatch as {budget:number}).budget,15)
    await visit(base + '/wishlist')
    assert.match(await page.locator('#new-sightings').innerText(), /2 monitored/)
    await visit(base + '/acquisitions?definition=' + plants[2].id)
    assert.match(await page.locator('#monitoring summary').innerText(), /Below the minimum Wishlist rating/)
    const rows = await opportunities(db, user.id, c.id, { includeReviewed: true })
    const alternate = renderDigest(
      rows.map((row, i) => ({
        ...row,
        grade: 'AVAILABLE' as const,
        collection: c.name,
        slug: c.slug,
        plant: {
          ...row.plant,
          cultivarName: 'A very long botanical cultivar name for narrow mobile displays',
        },
        offer: {
          ...row.offer,
          price: '125.00',
          shippingCost: null,
          shippingCurrency: null,
          currency: i ? 'EUR' : 'CAD',
          shipping: 'UNKNOWN',
          size: null,
        },
      })),
      'America/New_York'
    )
    assert(
      alternate.text.includes('EUR 125.00') &&
        alternate.html.includes('CAD 125.00') &&
        alternate.text.includes('Shipping unknown')
    )
    await writeFile(out + '/digest-long.html', alternate.html)
    const email = renderDigest(
      rows.map((row) => ({ ...row, collection: c.name, slug: c.slug })),
      'America/New_York'
    )
    await writeFile(out + '/digest.html', email.html)
    await writeFile(out + '/digest.txt', email.text)
    await page.goto('about:blank')
    await page.setContent(email.html)
    await page.evaluate(() => window.scrollTo(0, 0))
    await shot('digest')
    await page.setViewportSize({ width: 390, height: 844 })
    await shot('digest-mobile')
    await page.setContent(alternate.html)
    await shot('digest-long')
    await page.setViewportSize({ width: 1360, height: 980 })
    await visit(base + '/acquisitions?definition=' + plants[0].id)
    await page.getByLabel('2 unread Wishlist sightings').first().waitFor({ state: 'attached' })
    await db.plantDefinition.update({ where: { id: plants[1].id }, data: { acquisitionStatus: 'FULFILLED' } })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.getByLabel('1 unread Wishlist sightings').first().waitFor({ state: 'attached' })
    await db.session.updateMany({ where: { userId: user.id }, data: { twoFactorVerifiedAt: null } })
    await visit(base + '/wishlist')
    assert.equal(await page.locator('#new-sightings').count(), 0)
    assert.equal(await page.getByLabel(/unread Wishlist sightings/).count(), 0)
    console.log('Cross-route badge refresh and missing MFA suppression passed')
    await db.session.updateMany({ where: { userId: user.id }, data: { twoFactorVerifiedAt: new Date() } })
    const current = await opportunities(db, user.id, c.id)
    assert.equal(current.length, 1)
    const plant = plants.find((p) => p.id === current[0].plantId)!
    const listings = Array.from({ length: 20 }, (_, i) => ({
      ...current[0].offer,
      url: 'https://shop.example.org/size/' + i,
    }))
    // Include only the provider's public fields in the synthetic response.
    const { observation } = await import('../lib/wishlist-watch/domain')
    const job = await db.watchJob.create({
      data: { collectionId: c.id, plantDefinitionId: plant.id, state: 'COMPLETED', finishedAt: new Date() },
    })
    await db.$transaction((tx) =>
      recordResults(
        tx,
        plant,
        s,
        job.id,
        template(s),
        {
          id: 'resp_pages',
          state: 'completed',
          opened: listings.map((o) => o.url),
          sources: [],
          data: {
            target: '',
            complete: true,
            broadPerformed: true,
            listings: listings.map((o) => observation.strip().parse(o)),
          },
        },
        new Date()
      )
    )
    await visit(base + '/wishlist?sightings=2')
    assert.equal(await section.locator('article').count(), 1)
    assert(await section.getByText(/Automatic monitoring · Last check/).isVisible())
    await section.getByRole('button', { name: 'Mark all 21 sightings reviewed' }).click()
    await section.getByText(/No new sightings/).waitFor()
    assert.equal((await opportunities(db, user.id, c.id)).length, 0)
    assert.equal(await page.getByLabel(/unread Wishlist sightings/).count(), 0)
    assert.deepEqual(errors, [])
    console.log('Review across 21 opportunities from page two passed')
    if (process.env.TEST_MODEL_CATALOG === 'fixture') {
      for (const missingMfa of [true, false]) {
        const other = await ctx.newPage()
        await other.goto(origin + '/server/ai-curator', {waitUntil:'networkidle'})
        const models = other.locator('#task-models')
        await models.getByText('Showing supported models available to this project.').waitFor()
        const cadence = models.locator('[name="task.cadence"]')
        assert.equal(await cadence.inputValue(),'gpt-6.1-terra')
        if (missingMfa) assert.match(await cadence.innerText(),/Unavailable/)
        await cadence.selectOption('gpt-6-luna')
        if (missingMfa) await db.session.updateMany({where:{userId:user.id},data:{twoFactorVerifiedAt:null}})
        else await db.user.update({where:{id:user.id},data:{role:'USER'}})
        try {
          const response = other.waitForResponse(r=>r.request().method()==='POST')
          await other.getByRole('button',{name:'Save Curator settings'}).click()
          const blocked = await response
          assert(blocked.status() >= 400 || blocked.headers()['x-action-redirect'])
          const after = await db.aiCuratorSettings.findUniqueOrThrow({where:{id:'global'}})
          assert.equal((after.taskModels as {cadence:string}).cadence,'gpt-6.1-terra')
        } finally {
          await other.close()
          await db.session.updateMany({where:{userId:user.id},data:{twoFactorVerifiedAt:new Date()}})
          await db.user.update({where:{id:user.id},data:{role:'SERVER_ADMIN'}})
        }
      }
      console.log('Project access loss, expired MFA and revoked administrator access preserved model settings.')
    }
  } finally {
    await browser.close()
    await db.session.deleteMany({ where: { userId: user.id } })
  }
}
main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => db.$disconnect())
