import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'
import { prisma } from '../lib/prisma'
import { hashToken } from '../lib/auth'
import { dateInputValue } from '../lib/time'
import { operations } from '../lib/integrations/registry'
const database = new URL(process.env.DATABASE_URL || '')
assert(database.hostname === '127.0.0.1' && database.port === '55445' && database.pathname === '/axildb_integrations')
const base = 'http://localhost:3105'
async function main() {
  const suffix = randomUUID()
  const user = await prisma.user.create({ data: { email: `integration-ui-${suffix}@example.test`, passwordHash: 'fixture', role: 'SERVER_ADMIN', twoFactor: { create: { enabledAt: new Date(), secretCiphertext: 'fixture' } } } })
  const collection = await prisma.collection.create({ data: { name: 'Integration UI Collection', slug: `ui-${suffix}`, isDefault: true } })
  const client = await prisma.integrationClient.create({ data: { name: 'UI reader', type: 'PERSONAL', maxPermissions: JSON.stringify(operations.map(op => op.permission)) } })
  const token = randomBytes(32).toString('hex')
  await prisma.session.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000), twoFactorVerifiedAt: new Date() } })
  await prisma.integrationPolicy.upsert({ where: { id: 'default' }, create: { enabled: true }, update: { enabled: true } })
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const errors: string[] = []
  try {
    const context = await browser.newContext()
    await context.addCookies([{ name: 'axildb_session', value: token, url: base }])
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${base}/account/integrations`)
    await expect(page.getByRole('heading', { name: 'Integrations', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'UI reader', exact: true }).click()
    await page.getByRole('button', { name: 'Minimal connection preset' }).click()
    await page.getByRole('button', { name: 'Review final authorization' }).click()
    await expect(page.getByText('2 explicit permissions for 30 days.')).toBeVisible()
    await page.getByRole('button', { name: 'Confirm authorization' }).click()
    await expect(page.getByRole('heading', { name: 'Copy your personal access token' })).toBeVisible()
    await page.getByRole('button', { name: 'I have saved the token' }).click()
    await page.getByRole('button', { name: 'Review permissions and scopes' }).click()
    await page.getByRole('checkbox', { name: 'View a plant instance', exact: true }).first().check()
    await expect(page.getByLabel('Search eligible resources')).toBeVisible()
    await page.getByLabel('Search eligible resources').fill('Integration UI')
    await page.getByRole('checkbox', { name: 'Integration UI Collection', exact: true }).check()
    await page.getByRole('button', { name: 'Review final authorization' }).click()
    await page.getByRole('button', { name: 'Confirm authorization' }).click()
    await expect(page.getByText('Changes saved.', { exact: true })).toBeVisible()
    await mkdir('/tmp/axildb-integration-ui', { recursive: true })
    for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 })
      await page.evaluate(value => { localStorage.setItem('axildb-theme', value) }, theme)
      await page.reload(); await page.waitForLoadState('networkidle')
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${theme}/${width} overflow`)
      await page.screenshot({ path: `/tmp/axildb-integration-ui/${theme}-${width}.png`, fullPage: true })
    }
    const csrf = await context.request.post(`${base}/api/integrations/manage`, { data: { action: 'policy', enabled: false, disabledOperations: [] }, headers: { Origin: 'https://evil.example' } })
    assert.equal(csrf.status(), 403)
    await page.getByRole('button', { name: 'Revoke authorization', exact: true }).click()
    await expect(page.getByText(/Revoked · 3 permissions/)).toBeVisible()
    const type=await prisma.locationType.create({data:{collectionId:collection.id,name:'Review room',abbreviation:'RR'}})
    const location=await prisma.location.create({data:{collectionId:collection.id,locationTypeId:type.id,name:'Review room',code:'REVIEW'}})
    const definition=await prisma.plantDefinition.create({data:{collectionId:collection.id,genus:'Hoya',species:'carnosa'}})
    const plant=await prisma.plantInstance.create({data:{collectionId:collection.id,plantDefinitionId:definition.id,currentLocationId:location.id,plantId:'APPROVAL-TEST',instanceType:'ACQUIRED'}})
    const apiToken=`axil_${randomUUID()}`
    const writeAuth=await prisma.integrationAuthorization.create({data:{userId:user.id,clientId:client.id,tokenHash:hashToken(apiToken),expiresAt:new Date(Date.now()+3600000),grantsJson:JSON.stringify(Object.fromEntries(['care.record.preview','care.record.commit'].map(id=>[id,[{type:'collection',ids:[collection.id]}]])))}})
    const previewResponse=await context.request.post(`${base}/api/v1/care/record/preview`,{headers:{Authorization:`Bearer ${apiToken}`},data:{collectionId:collection.id,plantInstanceIds:[plant.id],taskType:'WATER',performedDate:dateInputValue(new Date(),'America/New_York'),mode:'PROACTIVE',idempotencyKey:randomUUID()}})
    assert.equal(previewResponse.status(),200,await previewResponse.text())
    const preview=await previewResponse.json()
    const commit={previewId:preview.previewId,idempotencyKey:randomUUID()}
    assert.equal((await context.request.post(`${base}/api/v1/care/record/commit`,{headers:{Authorization:`Bearer ${apiToken}`},data:commit})).status(),409)
    await page.goto(`${base}/account/integrations/review/${preview.previewId}`)
    await expect(page.getByRole('heading',{name:'Review external recording'})).toBeVisible()
    await expect(page.getByText('APPROVAL-TEST',{exact:true})).toBeVisible()
    await page.getByRole('checkbox',{name:/I confirm this work/}).check()
    await page.getByRole('checkbox',{name:/I reviewed the warnings/}).check()
    await page.getByRole('button',{name:'Approve recording'}).click()
    await expect(page.getByText(/Approved. Return to your integration/)).toBeVisible()
    assert.ok((await prisma.integrationMutationPreview.findUniqueOrThrow({where:{id:preview.previewId}})).approvedAt)
    const committed=await context.request.post(`${base}/api/v1/care/record/commit`,{headers:{Authorization:`Bearer ${apiToken}`},data:commit})
    assert.equal(committed.status(),200,await committed.text())
    assert.equal((await committed.json()).completed,1)
    await page.setViewportSize({width:390,height:900});await page.reload()
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await page.screenshot({path:'/tmp/axildb-integration-ui/approval-mobile.png',fullPage:true})
    await prisma.integrationMutationReceipt.deleteMany({where:{authorizationId:writeAuth.id}})
    await prisma.integrationMutationPreview.deleteMany({where:{authorizationId:writeAuth.id}})
    await prisma.plantCareEvent.deleteMany({where:{collectionId:collection.id}})
    await prisma.plantInstance.delete({where:{id:plant.id}})
    await prisma.plantDefinition.delete({where:{id:definition.id}})
    await prisma.location.delete({where:{id:location.id}})
    await prisma.locationType.delete({where:{id:type.id}})
    assert.deepEqual(errors, [])
    console.log('Integration UI passed: consent, preset, scope selection, update, revocation, CSRF rejection, human approval and committed care, light/dark desktop/mobile, no overflow or page errors. Screenshots: /tmp/axildb-integration-ui')
  } finally {
    await browser.close()
    await prisma.integrationClient.delete({ where: { id: client.id } })
    await prisma.collection.delete({ where: { id: collection.id } })
    await prisma.user.delete({ where: { id: user.id } })
  }
}
main().finally(() => prisma.$disconnect()).catch(error => { console.error(error); process.exitCode = 1 })
