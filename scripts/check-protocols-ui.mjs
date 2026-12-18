import assert from 'node:assert/strict'
import {randomBytes,createHash} from 'node:crypto'
import {PrismaClient} from '@prisma/client'
import {chromium,expect} from '@playwright/test'

const url=new URL(process.env.DATABASE_URL||'')
assert(url.hostname==='127.0.0.1'&&url.port==='55445'&&url.pathname==='/axildb_integrations')
const db=new PrismaClient()
const base='http://127.0.0.1:3105'
const path=base+'/c/protocol-fixture/workflows'
const browser=await chromium.launch({channel:'chrome',headless:true})
try {
  const user=await db.user.findUniqueOrThrow({where:{email:'protocol@example.invalid'}})
  const collection=await db.collection.update({where:{slug:'protocol-fixture'},data:{visibility:'PUBLIC'}})
  await db.user.update({where:{id:user.id},data:{emailVerifiedAt:new Date()}})
  await db.collectionMembership.updateMany({where:{collectionId:collection.id,userId:user.id},data:{role:'MANAGER'}})
  const token=randomBytes(32).toString('hex')
  await db.session.create({data:{userId:user.id,tokenHash:createHash('sha256').update(token).digest('hex'),
    expiresAt:new Date(Date.now()+3600000),twoFactorVerifiedAt:new Date()}})
  const ctx=await browser.newContext()
  await ctx.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort())
  const page=await ctx.newPage()
  page.setDefaultTimeout(9000)
  const errors=[]
  page.on('pageerror',e=>errors.push(new URL(page.url()).pathname+' '+e.message))
  await page.goto(path+'?tab=library')
  assert(!await page.getByText('Editable examples').count())
  const archived=await db.workflowRun.create({data:{collectionId:collection.id,title:'Interrupted private checklist',
    status:'COMPLETED',completedAt:new Date(),startedByUserId:user.id,steps:{create:{collectionId:collection.id,
      title:'Review original work',stepType:'WATER',status:'COMPLETING',notes:'Private historical care notes'}}},
    include:{steps:true}})
  for(const route of ['/archive','/runs/'+archived.id]){
    const response=await page.goto(path+route)
    const body=await response.text()
    assert(!body.includes(archived.title)&&!body.includes(archived.steps[0].notes))
  }
  await ctx.addCookies([{name:'axildb_session',value:token,url:base}])
  await page.setViewportSize({width:390,height:950})
  await page.goto(path+'/archive')
  await page.getByRole('link',{name:/Interrupted private checklist/}).click()
  await expect(page.getByText(archived.steps[0].notes)).toBeVisible()
  await page.getByLabel('Review notes').fill('Verified the original record. No care inferred.')
  await page.getByRole('checkbox',{name:/I reviewed the original/}).check()
  await page.getByRole('button',{name:'Acknowledge interruption'}).click()
  await expect(page.getByText(/Interrupted steps reviewed on/)).toBeVisible()
  await page.goto(path+'/archive')
  await expect(page.getByRole('heading',{name:'Historical checklists'})).toBeVisible()
  await expect(page.getByRole('link',{name:/Interrupted private checklist/})).toHaveCount(0)
  await page.getByRole('link',{name:'All runs'}).click()
  await expect(page.getByRole('link',{name:/Interrupted private checklist/})).toBeVisible()
  assert.deepEqual(await db.workflowRun.findUnique({where:{id:archived.id},include:{steps:true}}),archived)
  console.log('Public archive privacy, manager review and historical record preservation passed')
  const imageLink=await db.protocolEvidence.findFirstOrThrow({where:{collectionId:collection.id,sourceType:'Photo'},
    include:{obligation:{include:{visit:{include:{enrollment:true}}}}}})
  const photographed=imageLink.obligation.visit.enrollment
  await page.goto(base+'/c/protocol-fixture/instances/'+photographed.plantInstanceId+'#photos')
  const figure=page.locator('#photo-'+imageLink.sourceId)
  await figure.getByRole('button',{name:'Delete',exact:true}).click()
  await figure.getByRole('button',{name:'Delete photo',exact:true}).click()
  await expect(figure).toHaveCount(0)
  await page.goto(path+'/accessions/'+photographed.id)
  await expect(page.getByRole('heading',{name:'Review corrected evidence'})).toBeVisible()
  assert.equal(await db.protocolObligation.count({where:{visit:{enrollmentId:photographed.id},status:'REVIEW'}}),2)
  assert.equal(await db.protocolEvidence.count({where:{obligation:{visit:{enrollmentId:photographed.id}}}}),2)
  console.log('Photo removal retained both evidence links and opened correction review')
  for(const width of [390,1440]){
    await page.setViewportSize({width,height:950})
    await page.goto(path+'?tab=library')
    await expect(page.getByText('Editable examples')).toBeVisible()
    await page.getByText('Edit and simulate draft',{exact:true}).first().click()
    await expect(page.getByRole('heading',{name:'Edit protocol'})).toBeVisible()
    await expect(page.getByRole('button',{name:'Save draft'})).toBeEnabled()
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  }
  const assessed=await db.protocolEnrollment.findFirstOrThrow({where:{collectionId:collection.id,status:'COMPLETED',
    treatmentPlanId:{not:null},visits:{some:{obligations:{some:{kind:'EVALUATE',status:'DONE'}}}}}})
  for(const route of [path+'/accessions/'+assessed.id,base+'/c/protocol-fixture/treatments/plans/'+assessed.treatmentPlanId]){
    await page.goto(route)
    const summary=page.getByRole('heading',{name:'Regimen progress'}).locator('..')
    await expect(summary).toContainText('3 of 3 applications completed')
    await expect(summary).toContainText('Uncertain')
    await expect(page.getByText('Amend final outcome')).toHaveCount(0)
    await expect(page.getByText('Duplicate / extend plan')).toHaveCount(0)
  }
  const remaining=await db.treatmentPlanStep.findFirstOrThrow({where:{collectionId:collection.id,status:'PENDING',
    plan:{status:'ACTIVE',protocolEnrollment:{isNot:null}}},include:{plan:true}})
  await page.goto(base+'/c/protocol-fixture/treatments/batch')
  const picker=page.locator('select[name="planStep:'+remaining.plan.plantInstanceId+'"]')
  await expect(picker).toHaveValue('')
  await page.locator('select[name="doseUnit"]').selectOption('ML')
  await page.locator('select[name="applicationMethod"]').selectOption('OTHER')
  await picker.selectOption(remaining.id)
  await expect(picker).toHaveValue(remaining.id)
  await expect(page.locator('input[name="physicallyApplied"]')).not.toBeChecked()
  await page.goto(base+'/c/protocol-fixture/treatments/plans/'+remaining.treatmentPlanId)
  await expect(page.getByText('2 of 3 applications completed',{exact:false})).toBeVisible()
  await expect(page.getByText('Outcome unknown',{exact:true})).toBeVisible()
  const review=page.getByText('Void an application entered in error',{exact:true}).first()
  await review.click()
  const form=review.locator('..').locator('form')
  await form.locator('[name=reason]').fill('Browser fixture verified this was a duplicate record')
  await form.locator('[name=recordedInError]').check()
  await form.getByRole('button',{name:'Void this application'}).click()
  await expect(page.getByRole('heading',{name:/Voided ·/})).toBeVisible()
  assert.equal(await db.treatmentApplication.count({where:{treatmentPlanId:remaining.treatmentPlanId,voidedAt:null}}),1)
  assert.equal(await db.protocolEnrollment.count({where:{treatmentPlanId:remaining.treatmentPlanId,status:'BLOCKED'}}),1)
  console.log('Manager application void and linked review passed in Chrome')
  await page.goto(path+'?tab=library')
  await page.getByRole('button',{name:'Add Bare-Root Establishment'}).click()
  await expect(page.getByRole('heading',{name:'Bare-Root Establishment'})).toBeVisible()
  await page.getByRole('heading',{name:'Bare-Root Establishment'}).locator('..').getByRole('button',{name:'Publish'}).click()
  await page.getByRole('heading',{name:'Bare-Root Establishment'}).locator('..').getByText('Enroll accessions').click()
  await page.locator('input[name="plant"]').first().check()
  await page.getByRole('button',{name:'Preview enrollment'}).click()
  await page.locator('input[name="confirm"]').check()
  await page.getByRole('button',{name:'Activate 1 enrollment'}).click()
  await expect(page.getByRole('heading',{name:'Bare-Root Establishment'})).toBeVisible()
  assert.deepEqual(errors,[])
  console.log('Anonymous exclusion, desktop and mobile editor, publication, preview and activation passed')
} finally {await browser.close();await db.$disconnect()}
