import { z } from 'zod'
import { applyCareQueueMutation, type MutationContext } from '../care-queue-mutations'
import { lockEnrollment } from './engine'
import { enrollmentAuthorized, once, type DB } from './store'

const inspection=z.strictObject({
  enrollmentId:z.string().min(1),taskId:z.string().min(1),version:z.number().int().positive(),
  kind:z.enum(['BLOOM_CHECK','PROPAGATION_CHECK']),confirmed:z.literal(true),
})

// An inspection records a check only. The normal event consumer resolves
// ambiguous matches and never infers a bloom, propagation or outcome.
export async function recordInspection(db:DB,context:MutationContext,key:string,raw:unknown,now:Date){
  const input=inspection.parse(raw)
  const collectionId=context.collection.id
  return once(db,{collectionId,userId:context.user.id},key,{inspection:input},'GARDENER',async()=>{
    const e=await lockEnrollment(db,collectionId,input.enrollmentId)
    const visit=e.visits[0]
    if(!visit||e.status!=='ACTIVE'||e.version!==input.version||!await enrollmentAuthorized(db,e))
      throw Error('Review the current enrollment before recording an inspection.')
    await db.protocolObligation.findFirstOrThrow({where:{collectionId,id:input.taskId,visitId:visit.id,
      kind:input.kind,status:'PENDING',eligibleAt:{lte:now}}})
    const form=new FormData()
    form.set('plantInstanceId',e.plantInstanceId)
    form.set('taskType',input.kind)
    form.set('queueCompletion','on')
    const result=await applyCareQueueMutation(db,context,'complete',form)
    return {id:e.id,skipped:!!result.skipped}
  })
}
