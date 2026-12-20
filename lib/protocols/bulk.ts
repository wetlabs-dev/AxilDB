import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { decide } from './engine'
import { eligibleAssignee } from './responsibility'
import { authorize,reviewDigest,once,type Actor,type DB } from './store'

const id=z.string().min(1).max(100)
const targets=z.array(z.strictObject({id,version:z.number().int().positive()})).min(1).max(25)
  .refine(rows=>new Set(rows.map(row=>row.id)).size===rows.length)
const request=z.discriminatedUnion('command',[
  z.strictObject({campaignId:id,targets,command:z.enum(['PAUSE','CANCEL']),reason:z.string().trim().min(1).max(1000)}),
  z.strictObject({campaignId:id,targets,command:z.literal('ASSIGN'),assigneeId:id.nullable()})
])
type Request=z.infer<typeof request>
const role=(p:Request)=>p.command==='PAUSE'?'GARDENER':'MANAGER'

export async function snapshot(db:DB,{collectionId}:Actor,input:Request){
  const member=input.command==='ASSIGN'&&input.assigneeId?await eligibleAssignee(db,collectionId,input.assigneeId):null
  const rows=await db.protocolEnrollment.findMany({
    where:{collectionId,campaignId:input.campaignId,endedAt:null,plant:{status:'ACTIVE'},
      id:{in:input.targets.map(t=>t.id)}},orderBy:{id:'asc'},
    select:{id:true,version:true,status:true,assigneeId:true,attention:true,revisionId:true,
      campaign:{select:{title:true}},plant:{select:{id:true,plantId:true}},revision:{select:{number:true}},
      treatmentPlan:{select:{id:true,status:true,updatedAt:true}},
      visits:{where:{exitedAt:null},take:2,select:{id:true,stageKey:true,
        contributions:{where:{endsAt:null},orderBy:{id:'asc'},select:{dimension:true,value:true}},
        _count:{select:{obligations:{where:{status:'PENDING'}}}}}}}})
  if(rows.length!==input.targets.length||rows.some(row=>row.visits.length!==1||
    row.version!==input.targets.find(t=>t.id===row.id)?.version||
    (input.command==='PAUSE'&&row.status!=='ACTIVE'))) throw Error('Review the selected enrollments again.')
  if(await db.protocolObligation.count({where:{collectionId,status:'REVIEW',
    visit:{enrollmentId:{in:rows.map(r=>r.id)}}}})) throw Error('Resolve corrected evidence first.')
  return {member,rows}
}

export async function previewBulk(db:DB,actor:Actor,key:string,raw:unknown,now:Date){
  const input=request.parse(raw)
  return once(db,actor,key,{bulk:input},role(input),async()=>{
    const state=await snapshot(db,actor,input)
    return {type:'CAMPAIGN_REVIEW' as const,input,state,hash:await reviewDigest(db,state),expiresAt:+now+900000}
  })
}

export async function readBulk(db:DB,actor:Actor,key:string){
  const receipt=await db.protocolReceipt.findFirst({where:{collectionId:actor.collectionId,actorId:actor.userId,requestKey:key}})
  const review=receipt?.result as unknown as Awaited<ReturnType<typeof previewBulk>>
  if(!receipt||review?.type!=='CAMPAIGN_REVIEW') return null
  await authorize(db,actor,role(review.input))
  return {review,commitKey:'campaign.'+receipt.id}
}

// Run in one serializable transaction. The preview receipt fixes the operation,
// selection and retry identity across reloads, double clicks and concurrent requests.
export async function commitBulk(db:DB,actor:Actor,key:string,now:Date){
  const saved=await readBulk(db,actor,key)
  if(!saved) throw Error('Review unavailable.')
  const {review,commitKey}=saved
  const input=request.parse(review.input)
  return once(db,actor,commitKey,{bulkReview:key},role(input),async()=>{
    if(review.expiresAt<=+now||await reviewDigest(db,await snapshot(db,actor,input))!==review.hash)
      throw Error('Review changed or expired.')
    const outcomes=[]
    for(const row of review.state.rows){
      const change=input.command==='ASSIGN'?{command:input.command,assigneeId:input.assigneeId}:
        {command:input.command,reason:input.reason}
      const result=await decide(db,actor,randomUUID(),{...change,enrollmentId:row.id,version:row.version},now)
      outcomes.push({...result,accession:row.plant.plantId,command:input.command})
    }
    return {type:'CAMPAIGN_RESULT' as const,campaignId:input.campaignId,outcomes}
  })
}
