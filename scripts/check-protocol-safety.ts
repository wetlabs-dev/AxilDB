import { regimenReview } from '../lib/protocols/regimen'
import { treatmentExample } from '../lib/protocols/starters'
import { decide } from '../lib/protocols/engine'
import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { transaction,type Actor } from '../lib/protocols/store'
import { previewEnrollment,activate } from '../lib/protocols/enrollment'
import { recordBatchTreatmentApplicationsService } from '../lib/catalog-service'

// Invoked only by the disposable, restricted Workflow fixture. Each case rolls
// back its own records so the separate 68-member campaign retains exact counts.
export async function checkTreatmentSafety(client:PrismaClient,actor:Actor,revisionId:string,plantDefinitionId:string){
  const {collectionId,userId}=actor
  const origin=new Date('2025-02-01T12:00:00Z')
  const day=(n:number)=>new Date(+origin+86400000*n)
  for(const scenario of ['overlap','interval','missingInterval','limit','expiry','changed','tag','dose','missingProduct','valid','postpone'] as const){
    const done=new Error('Rollback verified treatment fixture')
    await assert.rejects(transaction(client,async db=>{
      const user=await db.user.findUniqueOrThrow({where:{id:userId}})
      const collection=await db.collection.findUniqueOrThrow({where:{id:collectionId}})
      const {id:plantInstanceId}=await db.plantInstance.create({data:{collectionId,plantDefinitionId,
        plantId:'SAFETY',instanceType:'ACQUIRED'}})
      const product=await db.treatmentProduct.create({data:{collectionId,name:'Synthetic product',expirationDate:day(20)}})
      const recipe=await db.treatmentDefinition.create({data:{collectionId,name:'Synthetic preparation',slug:'test-safety',
        instructions:'Fixture only',category:'OTHER',applicationMethod:'OTHER',minimumIntervalDays:scenario==='missingInterval'?null:7,
        maximumApplications:scenario==='limit'?1:3,defaultWaterVolumeMl:1000,
        products:{create:{collectionId,treatmentProductId:product.id,amount:1,unit:'ML'}}}})
      await previewEnrollment(db,actor,'safety-preview',{title:'Fixture',revisionId,
        targets:{by:'ACCESSION',ids:[plantInstanceId]},values:{recipe:recipe.id,count:1}},origin)
      const group=await activate(db,actor,'safety-activate','safety-preview',origin)
      const enrollmentId=group.enrollments[0].id
      const task=await db.protocolObligation.findFirstOrThrow({where:{collectionId,visit:{enrollmentId},kind:'TREAT'}})
      const submit=(n:number,linked:boolean)=>{
        const form=new FormData()
        for(const [key,value] of Object.entries({plantInstanceId,treatmentDefinitionId:recipe.id,
          treatmentProductId:product.id,doseAmount:'1',doseUnit:'ML',waterVolumeMl:'1000',applicationMethod:'OTHER',
          physicallyApplied:'on',timingReviewed:'on',acknowledgeWarnings:'on',intervalOverrideNote:'Fixture only',
          appliedAt:day(n).toISOString().slice(0,16),idempotencyKey:'safety-'+n})) form.set(key,value)
        if(scenario==='missingProduct') form.delete('treatmentProductId')
        if(linked) form.set('planStep:'+plantInstanceId,task.id)
        form.set('individualVolumeMl:'+plantInstanceId,'125')
        form.set('doseAmount:'+plantInstanceId,scenario==='dose'?'0.25':'0.125')
        return recordBatchTreatmentApplicationsService(db,{user,collection},form)
      }
      if(scenario==='interval'||scenario==='missingInterval'||scenario==='limit'){
        await submit(1,false)
        assert.equal(await db.protocolEvidence.count({where:{obligationId:task.id}}),0)
        assert.equal((await db.treatmentPlanStep.findUniqueOrThrow({where:{id:task.id}})).status,'PENDING')
      }
      if(scenario==='changed') await db.treatmentProduct.update({where:{id:product.id},data:{concentration:'Revised'}})
      const state=await db.protocolEnrollment.findUniqueOrThrow({where:{id:enrollmentId}})
      const postpone=(date:string,key='postpone-safety')=>decide(db,actor,key,{command:'POSTPONE',
        enrollmentId,version:state.version,taskId:task.id,localTime:date+'T12:00',reason:'Later visit'},origin)
      if(scenario==='overlap'){
        const second=await db.treatmentDefinition.create({data:{collectionId,name:'Different recipe',slug:'second-safety',
          instructions:'Fixture only',category:'OTHER',applicationMethod:'OTHER',minimumIntervalDays:7,defaultWaterVolumeMl:1000,
          products:{create:{collectionId,treatmentProductId:product.id,amount:2,unit:'ML'}}}})
        const review=()=>regimenReview(db,collectionId,treatmentExample(),{recipe:second.id,count:1},[plantInstanceId],origin)
        await assert.rejects(review(),/same recipe or product/)
        const other=await db.treatmentProduct.create({data:{collectionId,name:'Separate product'}})
        const change=(treatmentDefinitionId:string,treatmentProductId:string)=>db.treatmentDefinitionProduct.updateMany({
          where:{collectionId,treatmentDefinitionId},data:{treatmentProductId}})
        // Editing the original recipe cannot release the product pinned at enrollment.
        await change(recipe.id,other.id)
        await assert.rejects(review(),/same recipe or product/)
        await change(recipe.id,product.id)
        await change(second.id,other.id)
        assert.equal((await review())?.recipe.id,second.id)
        const concurrent=await db.treatmentPlan.create({data:{collectionId,plantInstanceId,title:'Existing plan',status:'PAUSED',
          steps:{create:{collectionId,treatmentDefinitionId:second.id,stepType:'APPLICATION',title:'Second',scheduledAt:day(2)}}}})
        await change(second.id,product.id)
        await assert.rejects(postpone('2025-02-04'),/same recipe or product/)
        assert.equal(await db.protocolEvidence.count({where:{obligationId:task.id}}),0)
        await db.treatmentPlan.update({where:{id:concurrent.id},data:{status:'REVIEW'}})
        await assert.rejects(postpone('2025-02-04'),/same recipe or product/)
        await db.treatmentPlan.update({where:{id:concurrent.id},data:{status:'CANCELLED'}})
        await postpone('2025-02-04','resolved-overlap')
        await db.treatmentPlan.update({where:{id:concurrent.id},data:{status:'BLOCKED'}})
        await assert.rejects(submit(6,true),/same recipe or product/)
        throw done
      }
      if(scenario==='postpone'){
        await assert.rejects(postpone('2025-01-31'),/later treatment time/)
        const saved=await postpone('2025-02-04')
        assert.equal(saved.version,state.version+1)
        assert.deepEqual(await postpone('2025-02-04'),saved)
        await assert.rejects(postpone('2025-02-05','stale-safety'),/updated enrollment/)
        const moved=await db.protocolObligation.findUniqueOrThrow({where:{id:task.id}})
        const step=await db.treatmentPlanStep.findUniqueOrThrow({where:{id:task.id}})
        assert.equal(moved.status,'PENDING')
        assert.equal(step.status,'PENDING')
        assert(moved.dueAt>task.dueAt)
        assert.deepEqual(moved.dueAt,moved.eligibleAt)
        assert.deepEqual(step.scheduledAt,moved.dueAt)
        assert.equal(await db.protocolHistory.count({where:{enrollmentId,kind:'POSTPONE'}}),1)
        assert.equal(await db.treatmentApplication.count({where:{plantInstanceId}}),0)
        assert.equal(await db.protocolEvidence.count({where:{obligationId:task.id}}),0)
        throw done
      }
      if(scenario==='missingInterval'){
        await assert.rejects(postpone('2025-02-04'),/documented minimum application interval/)
      }
      if(scenario==='interval') await assert.rejects(postpone('2025-02-04'),/recorded treatment timing/)
      if(scenario==='limit') await assert.rejects(postpone('2025-02-11'),/maximum application count/)
      if(scenario==='expiry') await assert.rejects(postpone('2025-02-22'),/product and application method/)
      if(scenario==='changed') await assert.rejects(postpone('2025-02-05'),/product and application method/)
      if(scenario==='tag'){
        const tag=await db.plantTag.create({data:{collectionId,name:'Hold',slug:'hold'}})
        await db.treatmentTagCaution.create({data:{collectionId,treatmentDefinitionId:recipe.id,
          plantTagId:tag.id,severity:'BLOCKING',warningText:'Fixture hold'}})
        await db.plantDefinitionTag.create({data:{collectionId,plantTagId:tag.id,plantDefinitionId}})
        await assert.rejects(postpone('2025-02-05'),/blocking plant tag/)
      }
      const dayOfApplication=scenario==='interval'?3:scenario==='expiry'?21:10
      if(scenario==='valid'){
        const result=await submit(dayOfApplication,true)
        const record=await db.treatmentApplication.findFirstOrThrow({where:{batchItem:{batchId:result.id}}})
        assert.equal(record.doseAmount,0.125)
        assert.equal(record.waterVolumeMl,null)
        assert.equal(await db.protocolEvidence.count({where:{obligationId:task.id,sourceId:record.id}}),1)
      }else{
        const expected={missingInterval:/documented minimum application interval/,interval:/conflicts with recorded treatment timing/,limit:/maximum application count/,
          expiry:/selected treatment product/,changed:/product and application method/,tag:/blocking plant tag/,dose:/shared concentration/,missingProduct:/product and application method/}
        await assert.rejects(submit(dayOfApplication,true),expected[scenario])
      }
      if(scenario==='missingInterval'){
        await decide(db,actor,'cancel-no-minimum',{command:'CANCEL',enrollmentId,
          version:state.version,reason:'Review missing interval'},day(10))
        await assert.rejects(previewEnrollment(db,actor,'new-single',{title:'Second single application',revisionId,
          targets:{by:'ACCESSION',ids:[plantInstanceId]},values:{recipe:recipe.id,count:1}},day(11)),/documented minimum application interval/)
      }
      throw done
    }),error=>error===done)
  }
  console.log('Shared product, retained snapshot, distinct product, paused, cancelled and blocked plan checks passed')
  console.log('Intervening treatment, maximum count, expiry, product change, new blocking tag and individual concentration checks passed')
}
