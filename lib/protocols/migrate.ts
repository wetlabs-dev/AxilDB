import { z } from 'zod'
import { authorize, enrollmentAuthorized, digest, reviewDigest, once, validateReferences, type Actor, type DB } from './store'
import { parameters, validateDefinition } from './definition'
import { history, lockEnrollment } from './engine'

const id=z.string().min(1).max(100)
export const migration=z.strictObject({enrollmentId:id,version:z.number().int().positive(),revisionId:id})
export async function reviewMigration(db:DB,actor:Actor,raw:unknown) {
  await authorize(db,actor,'MANAGER')
  const p=migration.parse(raw)
  const {collectionId}=actor
  const e=await lockEnrollment(db,collectionId,p.enrollmentId)
  if(!await enrollmentAuthorized(db,e)) throw Error('Enrollment authority requires review')
  if(e.version!==p.version||e.status==='BLOCKED') throw Error('Review the current state first.')
  const target=await db.protocolRevision.findFirstOrThrow({where:{collectionId,protocolId:e.protocolId,id:p.revisionId,
    number:{gt:e.revision.number},protocol:{archivedAt:null}},include:{protocol:{select:{version:true}}}})
  const before=validateDefinition(e.revision.definition)
  const after=validateDefinition(target.definition)
  const visits=await db.protocolVisit.findMany({where:{collectionId,enrollmentId:e.id},orderBy:{ordinal:'asc'},
    select:{id:true,stageKey:true,ordinal:true,enteredAt:true,eligibleAt:true,obligations:{orderBy:{id:'asc'},select:{
      id:true,actionKey:true,occurrence:true,status:true,dueAt:true,resolvedAt:true}}},take:101})
  if(visits.length>100) throw Error('Long-running history requires manual review. Continue the current revision.')
  const keys=new Set(visits.map(v=>v.stageKey))
  const changes=Array.from(new Set([...before.stages,...after.stages].map(s=>s.key))).flatMap(key=>{
    const from=before.stages.find(s=>s.key===key)
    const to=after.stages.find(s=>s.key===key)
    return digest(from??null)===digest(to??null)?[]:[{key,from,to,visited:keys.has(key)}]
  })
  const conflicts:string[]=[]
  for(const change of changes) if(change.visited)
    conflicts.push('A visited stage was '+(change.to?'changed':'removed')+' ('+change.key+').')
  const parameterChange=digest(before.parameters)!==digest(after.parameters)
  if(parameterChange) conflicts.push('The parameter definitions changed. Existing values cannot be carried over automatically.')
  if(e.treatmentPlanId!==null&&changes.length) conflicts.push('The linked treatment plan requires its original stages.')
  const references=parameterChange?null:await validateReferences(db,collectionId,after,parameters(after,e.parameters))
  const referenceDrift=parameterChange?null:digest(references)!==digest((e.context as {references:unknown}).references)
  if(referenceDrift) conflicts.push('Referenced records differ from the enrollment snapshot.')
  const mappings=before.stages.map(stage=>({key:stage.key,from:stage.title,
    to:after.stages.find(next=>next.key===stage.key)?.title??null,visited:keys.has(stage.key)}))
  const plant=await db.plantInstance.findFirstOrThrow({where:{id:e.plantInstanceId,collectionId},select:{plantId:true}})
  const review={...p,accession:plant.plantId,plantInstanceId:e.plantInstanceId,protocolName:before.name,
    proposedName:after.name,original:e.revisionId,from:e.revision.number,to:target.number,visits,changes,
    oldParameters:before.parameters,newParameters:after.parameters,values:e.parameters,
    templateVersion:target.protocol.version,mappings,conflicts,parameterChange,compatible:conflicts.length===0,referenceDrift}
  return {...review,hash:await reviewDigest(db,review)}
}

export async function migrate(db:DB,actor:Actor,key:string,raw:unknown,hash:string) {
  const p=migration.parse(raw)
  return once(db,actor,key,{migration:p,hash},'MANAGER',async()=>{
    const review=await reviewMigration(db,actor,p)
    if(review.hash!==hash||!review.compatible) throw Error('Keep the current revision or explicitly cancel and re-enroll.')
    const e=await db.protocolEnrollment.update({where:{id:p.enrollmentId,collectionId:actor.collectionId,version:p.version},
      data:{revisionId:p.revisionId,version:{increment:1}}})
    await history(db,e,actor.userId,'MIGRATION',{...review,approval:actor.approval})
    return {id:e.id,version:e.version}
  })
}
