import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { editProtocol, transaction, type Actor } from '../lib/protocols/store'
import { activate, previewEnrollment } from '../lib/protocols/enrollment'
import { decide } from '../lib/protocols/engine'
import { tickProtocols } from '../lib/protocols/worker'

// Expected UTC instants are independent of the application's calendar helpers.
export async function clockBoundaries(db:PrismaClient,worker:PrismaClient,actor:Actor,plantDefinitionId:string){
  const {collectionId,userId}=actor
  await db.emailPreference.create({data:{userId,timezone:'America/New_York'}})
  const draft=await transaction(db,tx=>editProtocol(tx,actor,'clock-create',{operation:'CREATE',
    name:'Clock boundaries',kind:'BOTANICAL',draft:{category:'Trial',description:'Actual and projected times',outcome:'Checked',
      parameters:[{key:'selected',type:'DATE',label:'Selected date'}],stages:[
        {key:'entry',title:'Entry',wait:{unit:'DAY',amount:1},next:'activation'},
        {key:'activation',title:'From activation',anchor:'ACTIVATION',wait:{unit:'HOUR',amount:36},next:'calendar'},
        {key:'calendar',title:'Calendar',anchor:'DATE',dateParameter:'selected',wait:{unit:'DAY',amount:1},next:'observe'},
        {key:'observe',title:'Observe',anchor:'ACTIONS',actions:[
          {key:'observe',title:'Observe',kind:'OBSERVE',initial:{unit:'HOUR',amount:2}}],
          wait:{unit:'HOUR',amount:24},next:'complete'}
      ]}}))
  await transaction(db,tx=>editProtocol(tx,actor,'clock-publish',{operation:'PUBLISH',...draft}))
  const revision=await db.protocolRevision.findFirstOrThrow({where:{protocolId:draft.id}})
  const hour=3600000
  for(const [key,start,entryDue,selected,midnight] of [
    ['spring','2026-03-07T15:00Z','2026-03-08T14:00Z','2026-03-09','2026-03-10T04:00Z'],
    ['fall','2026-10-31T14:00Z','2026-11-01T15:00Z','2026-11-02','2026-11-03T05:00Z']
  ]){
    const plant=await db.plantInstance.create({data:{collectionId,plantDefinitionId,plantId:'CLOCK-'+key,instanceType:'ACQUIRED'}})
    const at=new Date(start),first=new Date(entryDue),second=new Date(+at+36*hour),third=new Date(midnight)
    const proposal=await transaction(db,tx=>previewEnrollment(tx,actor,key+'-preview',{title:key,revisionId:revision.id,
      targets:{by:'ACCESSION',ids:[plant.id]},values:{selected}},at))
    assert.deepEqual(proposal.projection.stages.map(s=>s.earliestExit),
      [first,second,third,new Date(+third+26*hour)].map(date=>date.toISOString()))
    const saved=await transaction(db,tx=>activate(tx,actor,key+'-activate',key+'-preview',at))
    const id=saved.enrollments[0].id
    const read=()=>db.protocolEnrollment.findUniqueOrThrow({where:{id},include:{
      visits:{orderBy:{ordinal:'asc'},include:{obligations:true}}}})
    async function through(due:Date,late=0){
      const before=await read()
      assert.equal(before.nextWakeAt?.toISOString(),due.toISOString())
      assert.equal((await tickProtocols(worker,new Date(+due-1))).failed,0)
      assert.equal((await read()).version,before.version)
      const actual=new Date(+due+late)
      assert.equal((await tickProtocols(worker,actual)).failed,0)
      const after=await read()
      assert.equal(after.visits[before.visits.length-1].exitedAt?.toISOString(),actual.toISOString())
      return after
    }
    const delayed=await through(first,hour)
    assert.deepEqual(delayed.visits[1].anchorAt,at)
    await through(second)
    const waiting=await through(third,hour)
    const task=waiting.visits[3].obligations[0]
    assert.equal(+task.eligibleAt,+third+3*hour)
    const performedAt=new Date(+third+5*hour)
    await transaction(db,tx=>decide(tx,actor,key+'-observe',{command:'REPORT',enrollmentId:id,version:waiting.version,
      taskId:task.id,performedAt:performedAt.toISOString(),physicallyCompleted:true},new Date(+performedAt+hour)))
    const completed=await through(new Date(+performedAt+24*hour))
    assert.equal(completed.status,'COMPLETED')
    assert.deepEqual(completed.visits[3].anchorAt,performedAt)
    assert.equal(completed.visits.length,4)
  }
  console.log('Restricted clock respected both DST changes, late entry, activation, local date and actual milestone anchors')
}
