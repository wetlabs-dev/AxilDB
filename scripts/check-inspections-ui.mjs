import assert from 'node:assert/strict'
import { randomBytes, createHash } from 'node:crypto'
import { chromium, expect } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
const base='http://127.0.0.1:3105'
const url=new URL(process.env.DATABASE_URL)
assert(url.hostname==='127.0.0.1' && url.port==='55445' && url.pathname==='/axildb_integrations')
const db=new PrismaClient()
const browser=await chromium.launch({channel:'chrome'})
try {
  const collection=await db.collection.create({data:{name:'Inspection tests',slug:'inspection-tests'}})
  const collectionId=collection.id
  const definition=await db.plantDefinition.create({data:{collectionId,genus:'Test'}})
  const plant=await db.plantInstance.create({data:{collectionId,plantDefinitionId:definition.id,plantId:'TEST-001',instanceType:'ACQUIRED'}})
  const page=await browser.newPage({viewport:{width:390,height:844}})
  const user = await db.user.create({ data: { email: `cadence-ui-${Date.now()}@example.test`, passwordHash: 'unused-test-fixture', emailVerifiedAt: new Date(), memberships: { create: { collectionId: collection.id, role: 'MANAGER', status: 'ACTIVE' } }, twoFactor: { create: { enabledAt: new Date(), secretCiphertext: 'test-fixture' } } } })
  const token = randomBytes(32).toString('hex')
  await db.session.create({ data: { userId: user.id, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 3600000), twoFactorVerifiedAt: new Date() } })
  await page.context().addCookies([{ name: 'axildb_session', value: token, url: base }])
  page.setDefaultTimeout(8000)
  const path=base+'/c/'+collection.slug+'/care/inspections?plant='+plant.id
  const start=performance.now()
  await page.goto(path)
  console.log('Initial page load (ms)', Math.round(performance.now()-start))
  const main=page.locator('.inspections')
  await expect(main).toBeVisible()
  await main.getByText('Add missing starter profiles').click()
  await expect(main.locator('summary').filter({hasText:'Resilient'})).toBeVisible()
  await main.getByText('Assign profile').click()
  await main.getByLabel('Instance profile').selectOption({label:'Resilient'})
  await main.getByText('Save assignment').click()
  await expect(main.locator("p").filter({hasText:'Instance profile · Resilient'})).toHaveCount(2)
  await main.getByLabel('I completed the health check').check()
  await main.getByLabel('I completed the pest check').check()
  await main.getByText('Report new issues with or without a check').click()
  await main.getByLabel('Search symptoms, pests and causes').fill('Thrips')
  await main.getByLabel('Thrips',{exact:true}).check()
  await main.getByText('Save selected checks and issues').click()
  await expect(main.locator("summary").filter({hasText:'Thrips'})).toBeVisible()
  assert.equal(await db.plantCareEvent.count({where:{plantInstanceId:plant.id}}),2)
  assert.equal((await db.issueObservation.findFirstOrThrow({where:{issue:{plantInstanceId:plant.id}}})).eventIds.length,2)
  for(const width of [390,1280]){
    await page.setViewportSize({width,height:844})
    if(process.env.INSPECTION_SCREENSHOTS) await page.screenshot({path:process.env.INSPECTION_SCREENSHOTS+'/inspections-'+width+'.png',fullPage:true})
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  }
  console.log('Profile assignment, multi-check issue capture and mobile/desktop widths passed.')
} finally { await browser.close(); await db.$disconnect() }
