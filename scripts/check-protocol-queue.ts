import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { editProtocol,transaction,type Actor } from '../lib/protocols/store'
import { queueBatches } from '../lib/protocols/queue'

// The disposable upgrade fixture rolls back these campaigns before the main
// progression checks. The final accession has enrollments on both SQL pages.
export async function checkQueuePages(client:PrismaClient,actor:Actor,plantDefinitionId:string,now:Date){
  const {collectionId,userId}=actor
  const done=new Error('Queue pages verified')
  await assert.rejects(transaction(client,async db=>{
    const ids=Array.from({length:126},(_,i)=>'page-'+String(i).padStart(3,'0'))
    await db.plantInstance.createMany({data:ids.map(id=>({id,plantId:id,collectionId,plantDefinitionId,instanceType:'PLANT'}))})
    for(const series of ['a','b']){
      const draft=await editProtocol(db,actor,'queue-create-'+series,{operation:'CREATE',
        kind:'BOTANICAL',name:'Check '+series,draft:{category:'Fixture',description:'Page test',outcome:'Reviewed',
          stages:[{key:'check',title:'Check',next:'complete',actions:[
            {key:'observe',kind:'OBSERVE',title:'Observe'},{key:'health',kind:'HEALTH_CHECK',title:'Check health'}]}]}})
      await editProtocol(db,actor,'queue-publish-'+series,{operation:'PUBLISH',...draft})
      const revision=await db.protocolRevision.findFirstOrThrow({where:{collectionId,protocolId:draft.id}})
      const scope={collectionId,protocolId:draft.id,revisionId:revision.id}
      const campaign=await db.protocolCampaign.create({data:{...scope,initiatedBy:userId,
        title:'Queue '+series,selection:ids,parameters:{}}})
      const entries=ids.map(plantInstanceId=>({id:plantInstanceId+series,plantInstanceId}))
      await db.protocolEnrollment.createMany({data:entries.map(({id,plantInstanceId})=>({
        ...scope,id,plantInstanceId,campaignId:campaign.id,parameters:{},context:{},timezone:'UTC',
        activatedAt:now,status:id==='page-000a'?'PAUSED':id==='page-001b'?'BLOCKED':'ACTIVE',
        attention:id==='page-001b'?'Review enrollment':null
      }))})
      const visits=entries.filter(({id})=>id!=='page-001b')
      await db.protocolVisit.createMany({data:visits.map(({id})=>({...scope,id,enrollmentId:id,ordinal:1,
        stageKey:'check',enteredAt:now,context:{}}))})
      await db.protocolObligation.createMany({data:visits.flatMap(({id})=>['OBSERVE','HEALTH_CHECK'].map(kind=>({
        id:id+'-'+kind,collectionId,visitId:id,actionKey:kind==='OBSERVE'?'observe':'health',kind,
        occurrence:1,required:true,eligibleAt:now,dueAt:now
      })))})
    }
    const seen=new Set<string>()
    let reviews=0
    for await(const page of queueBatches(db,collectionId,ids)){
      assert.equal(page.length,251)
      assert.equal(page.filter(row=>row.e.plantInstanceId==='page-125').length,2)
      for(const {e,visit} of page){
        assert.notEqual(e.id,'page-000a')
        if(!visit){
          assert.equal(e.id,'page-001b')
          assert.equal(e.attention,'Review enrollment')
          reviews++
          continue
        }
        assert.equal(visit.obligations.length,2)
        for(const task of visit.obligations){
          assert.equal(task.id,e.id+'-'+task.kind)
          assert.deepEqual(task.dueAt,now)
          seen.add(task.id)
        }
      }
    }
    assert.equal(reviews,1)
    assert.equal(seen.size,500)
    for await(const page of queueBatches(db,'foreign',ids)) assert.equal(page.length,0)
    throw done
  }),error=>error===done)
  console.log('Queue pages kept 500 distinct tasks and one review together, excluding paused and foreign work')
}
