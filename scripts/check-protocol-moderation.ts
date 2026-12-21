// Run only on the isolated copy created by check-protocol-upgrade.sh.
// All provider responses and upload bytes are synthetic. No network fallback.
import { treatmentExample } from '../lib/protocols/starters'
import { editProtocol, transaction } from '../lib/protocols/store'
import { previewEnrollment, activate } from '../lib/protocols/enrollment'
import { reconcileProtocolEvent } from '../lib/protocols/events'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { PrismaClient } from '@prisma/client'
import { processPendingImageModeration } from '../lib/image-moderation'

const url=new URL(process.env.DATABASE_URL!)
assert(url.hostname==='127.0.0.1'&&url.pathname==='/protocol_moderation'&&url.username==='axil_app')
const db=new PrismaClient()
url.username='axil_worker'
const worker=new PrismaClient({datasourceUrl:url.href})
async function check(){
  process.chdir(process.argv[2])
  process.env.AXILDB_IMAGE_MODERATION_ENABLED='true'
  process.env.OPENAI_API_KEY='simulated'
  await db.aiCuratorSettings.upsert({where:{id:'global'},create:{deferredImages:true},update:{deferredImages:true}})
  const {id:collectionId}=await db.collection.create({data:{slug:'moderation-fixture',name:'Moderation'}})
  const {id:uploadedByUserId}=await db.user.create({data:{email:'review@fixture.invalid',passwordHash:'disabled'}})
  const {id:plantDefinitionId}=await db.plantDefinition.create({data:{collectionId,genus:'Fixture'}})
  const {id:entityId}=await db.plantInstance.create({data:{collectionId,plantDefinitionId,plantId:'PHOTO',instanceType:'ACQUIRED'}})
  const actor={collectionId,userId:uploadedByUserId}
  const start=new Date(Date.now()-60000)
  await db.userTwoFactor.create({data:{userId:uploadedByUserId,enabledAt:start,secretCiphertext:'fixture'}})
  await db.collectionMembership.create({data:{...actor,status:'ACTIVE',role:'MANAGER'}})
  const recipe=await db.treatmentDefinition.create({data:{collectionId,name:'Test recipe',slug:'fixture',category:'OTHER',
    instructions:'Synthetic test only',applicationMethod:'OTHER',minimumIntervalDays:7,maximumApplications:3,
    defaultDoseAmount:1,defaultDoseUnit:'ML',defaultWaterVolumeMl:1000}})
  const definition=treatmentExample(false)
  const draft=await transaction(db,tx=>editProtocol(tx,actor,'image-create',{operation:'CREATE',
    name:'Photo before treatment',kind:'TREATMENT',draft:{...definition,stages:[
      {key:'image',title:'Upload',actions:[{key:'photo',kind:'PHOTO',title:'Photograph'}],next:definition.stages[0].key},
      ...definition.stages]}}))
  await transaction(db,tx=>editProtocol(tx,actor,'image-publish',{operation:'PUBLISH',...draft}))
  const {id:revisionId}=await db.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
  await transaction(db,tx=>previewEnrollment(tx,actor,'image-preview',{revisionId,title:'Image',
    targets:{by:'ACCESSION',ids:[entityId]},values:{recipe:recipe.id,count:1}},start))
  const {enrollments:[enrollment]}=await transaction(db,tx=>activate(tx,actor,'image-start','image-preview',start))
  await writeFile('public/uploads/sample.jpg','synthetic')
  assert.equal(await db.photo.count({where:{moderationStatus:'PENDING',path:{startsWith:'/uploads/'}}}),0)
  for(const scenario of ['removed','approved','caption','flagged','conflict','uncertain','failure']){
    const {id,createdAt}=await db.photo.create({data:{collectionId,entityType:'PLANT_INSTANCE',entityId,uploadedByUserId,
      filename:'sample.jpg',path:'/uploads/sample.jpg'}})
    let requests=0
    globalThis.fetch=async input=>{
      requests++
      if(String(input).endsWith('/moderations')){
        if(scenario==='approved'||scenario==='conflict')
          await db.photo.update({where:{id},data:{moderationStatus:'APPROVED'}})
        if(scenario==='conflict'){
          const event=await db.domainEvent.create({data:{collectionId,eventType:'plant.photo_added',aggregateType:'PlantInstance',
            aggregateId:entityId,actorUserId:uploadedByUserId,occurredAt:createdAt,visibility:'COLLECTION_MEMBER',
            payloadJson:{subjectId:id},idempotencyKey:'photo:'+id+':added'}})
          await reconcileProtocolEvent(worker,event)
          assert.equal(await db.protocolEvidence.count({where:{collectionId,sourceId:id}}),1)
          const current=await db.protocolEnrollment.findUniqueOrThrow({where:{id:enrollment.id},include:{treatmentPlan:{include:{steps:true}}}})
          assert.equal(current.treatmentPlan?.status,'ACTIVE')
          assert.equal(current.treatmentPlan?.steps[0].status,'PENDING')
        }
        if(scenario==='approved'||scenario==='failure') throw Error('Simulated interruption')
        return Response.json({results:[{flagged:scenario==='flagged'||scenario==='conflict'}]})
      }
      if(scenario==='removed') await db.photo.update({where:{id},data:{moderationStatus:'REMOVED'}})
      if(scenario==='caption') await db.photo.update({where:{id},data:{caption:'Human caption'}})
      return Response.json({output_text:JSON.stringify({containsPlant:scenario==='uncertain'?'uncertain':'yes',
        suggestedCaption:'Automatic caption',confidence:0.9})})
    }
    const result=await processPendingImageModeration(worker,1)
    const saved=await db.photo.findUniqueOrThrow({where:{id}})
    const pending=await db.imageModerationReview.count({where:{photoId:id,status:'PENDING'}})
    assert.equal(requests,['removed','caption','uncertain'].includes(scenario)?2:1)
    assert.equal(result.processed,['caption','flagged','uncertain','conflict'].includes(scenario)?1:0)
    assert.equal(pending,['flagged','uncertain','conflict'].includes(scenario)?1:0)
    assert.equal(saved.moderationFailureCount,scenario==='failure'?1:0)
    assert.equal(saved.nsfwFlagged,scenario==='flagged'||scenario==='conflict')
    assert.equal(saved.moderationStatus,({removed:'REMOVED',conflict:'CENSORED',flagged:'CENSORED',uncertain:'UNCERTAIN_PLANT_CONTENT',
      failure:'PENDING'} as Record<string,string>)[scenario]??'APPROVED')
    if(scenario==='caption') assert.equal(saved.caption,'Human caption')
    if(scenario==='removed') assert.equal(saved.caption,null)
    if(scenario==='conflict'){
      assert.equal(await db.auditLog.count({where:{collectionId,entityId:id,action:'FLAG_NSFW'}}),1)
      assert.equal(await db.protocolEvidence.count({where:{collectionId,sourceId:id,obligation:{status:'REVIEW'}}}),1)
      const held=await db.protocolEnrollment.findUniqueOrThrow({where:{id:enrollment.id},include:{treatmentPlan:{include:{steps:true}}}})
      assert.equal(held.status,'BLOCKED')
      assert.equal(held.treatmentPlan?.status,'BLOCKED')
      assert.equal(held.treatmentPlan?.steps[0].status,'PENDING')
      assert.equal(await db.treatmentApplication.count({where:{collectionId}}),0)
    }
  }
  console.log('Delayed moderation retained removal, approval and caption. Current reviews and conflicting flags were accounted for.')
}
check().finally(async()=>{await worker.$disconnect();await db.$disconnect()})
