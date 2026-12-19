import { history, removeCare } from './engine'
import type { DB } from './store'

export async function reviewCorrection(db:DB,collectionId:string,actorId:string,sourceType:string,sourceId:string,
  reason:string,now:Date){
  const match=sourceType==='Photo'?{OR:[
    {sourceType,sourceId},
    {sourceType:'EVALUATE',snapshot:{path:['photoId'],equals:sourceId}},
  ]}:{sourceType,sourceId}
  const links=await db.protocolEvidence.findMany({where:{collectionId,...match,
    ...(sourceType==='Photo'?{obligation:{status:'DONE'}}:{})},
    orderBy:[{obligation:{visit:{ordinal:'asc'}}},{id:'asc'}],
    include:{obligation:{include:{visit:{include:{enrollment:true}}}}}})
  const reviewed=new Set<string>()
  for(const link of links){
    const task=link.obligation
    const e=task.visit.enrollment
    // A single photo may satisfy an upload and support a subsequent evaluation.
    // Retain both links, but transition each enrollment only once.
    if(reviewed.has(e.id)){
      await db.protocolObligation.update({where:{id:task.id},data:{status:'REVIEW'}})
      await history(db,e,actorId,'RELATED_EVIDENCE_REVIEW',{evidenceId:link.id,sourceType,sourceId,reason,at:now})
      continue
    }
    reviewed.add(e.id)
    const attention='Historical evidence corrected · review dependent work'
    const dependencies=await db.protocolVisit.findMany({where:{collectionId,enrollmentId:e.id,ordinal:{gte:task.visit.ordinal}},
      orderBy:{ordinal:'asc'},select:{id:true,ordinal:true,stageKey:true,exitedAt:true}})
    for(const v of dependencies) if(!v.exitedAt) await removeCare(db,v.id,now)
    await db.protocolObligation.update({where:{id:task.id},data:{status:'REVIEW'}})
    if(e.treatmentPlanId){
      const prior=await db.treatmentPlan.findFirstOrThrow({where:{collectionId,id:e.treatmentPlanId},
        select:{status:true,completedAt:true,cancelledAt:true}})
      await history(db,e,actorId,'PLAN_REVIEW',{...prior,at:now})
    }
    await db.protocolEnrollment.update({where:{id:e.id,version:e.version},data:{attention,nextWakeAt:null,
      status:e.endedAt?e.status:'BLOCKED',version:{increment:1}}})
    if(e.treatmentPlanId){
      if(task.kind==='TREAT')
      await db.treatmentPlanStep.update({where:{id:task.id,treatmentPlanId:e.treatmentPlanId},data:{status:'REVIEW'}})
      await db.treatmentPlan.update({where:{id:e.treatmentPlanId},data:{status:'REVIEW',completedAt:null}})
    }
    await history(db,e,actorId,'CORRECTION_REVIEW',{priorStatus:e.status,priorEndedAt:e.endedAt,evidenceId:link.id,sourceType,sourceId,reason,dependencies,at:now})
  }
}

import { z } from 'zod'
import { advance, closeVisit } from './engine'
import { after, validateDefinition, type Values } from './definition'
import { once, type Actor } from './store'

const resolution=z.strictObject({
  enrollmentId:z.string().min(1),version:z.number().int().positive(),
  reason:z.string().trim().min(1).max(1000),
  decision:z.enum(['RETIRE','ACCEPT_DATE']),
  evidenceId:z.string().optional(),performedAt:z.iso.datetime().optional(),
})

export async function conflictsWithExit(db:DB,collectionId:string,enrollmentId:string,visitId:string,
  stage:import('./definition').Stage,actionKey:string,performedAt:Date,values:Values,zone:string){
  const action=stage.actions.find(a=>a.key===actionKey)
  if(!action?.required||action.phase==='EXIT'||!stage.actions.some(a=>a.phase==='EXIT')) return false
  const opened=await db.protocolHistory.findFirst({where:{collectionId,enrollmentId,kind:'EXIT_ACTIONS_OPENED',
    details:{path:['visitId'],equals:visitId}},select:{details:true}})
  if(!opened) return false
  const at=new Date((opened.details as {at:string}).at)
  const earliest=stage.anchor==='ACTIONS'?after(performedAt,stage.wait,values,zone):performedAt
  return !Number.isFinite(+at)||earliest>at
}

export async function resolveCorrection(db:DB,actor:Actor,key:string,raw:unknown,now:Date){
  const p=resolution.parse(raw)
  const {collectionId,userId}=actor
  return once(db,actor,key,p,'MANAGER',async()=>{
    const e=await db.protocolEnrollment.findFirstOrThrow({
      where:{id:p.enrollmentId,collectionId,version:p.version},
      include:{revision:true,visits:{where:{exitedAt:null}}}})
    const tasks=await db.protocolObligation.findMany({where:{collectionId,status:'REVIEW',visit:{enrollmentId:e.id}},
      include:{evidence:true,visit:true}})
    if(!tasks.length) throw Error('There is no corrected evidence pending review.')
    const where={collectionId,id:e.id,version:e.version}
    let timing: {original:Date; recalculated?:Date}|undefined
    if(p.decision==='RETIRE'){
      // End the disputed progression. Never delete, replay or declare physical work undone.
      for(const task of tasks){
        await db.protocolObligation.update({where:{id:task.id,status:'REVIEW'},data:{status:'DISPUTED'}})
        if(e.treatmentPlanId&&task.kind==='TREAT')
          await db.treatmentPlanStep.update({where:{id:task.id,treatmentPlanId:e.treatmentPlanId,status:'REVIEW'},
            data:{status:'DISPUTED'}})
      }
      for(const visit of e.visits) await closeVisit(db,visit.id,now,'RETIRED')
      if(e.treatmentPlanId){
        await db.treatmentPlanStep.updateMany({where:{collectionId,treatmentPlanId:e.treatmentPlanId,status:'PENDING'},
          data:{status:'CANCELLED'}})
        await db.treatmentPlan.update({where:{collectionId,id:e.treatmentPlanId},data:{status:'CANCELLED',cancelledAt:now}})
      }
      await db.protocolEnrollment.update({where,data:{version:{increment:1},attention:null,status:'RETIRED',
        endedAt:e.endedAt??now,nextWakeAt:null}})
    }else{
      const task=tasks[0],link=task.evidence[0]
      if(tasks.length!==1||task.evidence.length!==1||link.id!==p.evidenceId||link.sourceType!=='PlantCareEvent'||
        task.kind!=='WATER'||task.visit.exitedAt||e.endedAt||e.status!=='BLOCKED'||e.pausedAt||e.treatmentPlanId)
        throw Error('Review downstream work before changing progression.')
      const fact=await db.plantCareEvent.findFirstOrThrow({where:{collectionId,plantInstanceId:e.plantInstanceId,
        id:link.sourceId,eventType:'WATERED'}})
      if(fact.performedAt.toISOString()!==p.performedAt||fact.performedAt<task.eligibleAt||fact.performedAt>now)
        throw Error('The corrected date has changed or falls outside this occurrence.')
      const stage=validateDefinition(e.revision.definition).stages.find(s=>s.key===task.visit.stageKey)!
      const action=stage.actions.find(a=>a.key===task.actionKey&&a.kind==='WATER')
      if(!action) throw Error('The corrected milestone is no longer mapped.')
      if(await conflictsWithExit(db,collectionId,e.id,task.visitId,stage,task.actionKey,fact.performedAt,e.parameters as Values,e.timezone))
        throw Error('The corrected date conflicts with exit work already opened. Review dependent work before retiring this enrollment.')
      const later=await db.protocolObligation.findMany({where:{collectionId,visitId:task.visitId,
        actionKey:task.actionKey,occurrence:{gt:task.occurrence}}})
      if(later.some(t=>t.status!=='PENDING')||later.length>1) throw Error('Dependent work has already occurred.')
      timing={original:link.occurredAt}
      if(later.length&&action.repeat?.anchor==='COMPLETION'){
        const dueAt=after(fact.performedAt,action.repeat.interval,e.parameters as Values,e.timezone)
        timing.recalculated=dueAt
        await db.protocolObligation.update({where:{id:later[0].id,status:'PENDING'},data:{dueAt,eligibleAt:dueAt}})
      }
      await db.protocolObligation.update({where:{id:task.id,status:'REVIEW'},data:{status:'DONE',resolvedAt:fact.performedAt}})
      await db.protocolEnrollment.update({where,data:{status:'ACTIVE',attention:null}})
      await advance(db,collectionId,e.id,userId,now,true)
    }
    await history(db,e,userId,'CORRECTION_RESOLVED',{...p,timing,at:now,taskIds:tasks.map(t=>t.id)})
    return {id:e.id}
  })
}
