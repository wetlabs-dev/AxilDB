import { maxPendingActions } from './definition'
import type { ProtocolEnrollment } from '@prisma/client'
import type { DB } from './store'
import { validateDefinition, type Stage, type Values } from './definition'

export const destinationHold='Conflicting workflow destinations · '

export const substrateDestinationHold=destinationHold+'review the requested substrate versions.'

// Check only materialized actions. An exit action can follow a different
// destination at entry, but two open requests cannot prescribe different ones.
export async function destinationConflict(db:DB,e:ProtocolEnrollment,visitId:string,stage:Stage,omit:string[]=[],
  projected?:{keys:string[];substrate:string|null;replace:boolean}){
  const kinds=stage.actions.filter(a=>a.kind==='MOVE'||a.kind==='REPOT').map(a=>a.kind)
  if(!kinds.length) return null
  const rows=await db.protocolObligation.findMany({
    where:{collectionId:e.collectionId,status:'PENDING',...(omit.length?{id:{notIn:omit}}:{}),kind:{in:kinds},
      visit:{exitedAt:null,enrollment:{collectionId:e.collectionId,plantInstanceId:e.plantInstanceId,
        endedAt:null,OR:projected?.replace?[{status:'ACTIVE'}]:[{status:'ACTIVE'},{id:e.id}]}}},
    select:{kind:true,actionKey:true,visitId:true,visit:{select:{context:true,stageKey:true,
      enrollment:{select:{parameters:true,revision:{select:{definition:true}}}}}}},
    take:maxPendingActions+1,orderBy:{id:'asc'}
  })
  if(rows.length>maxPendingActions) return destinationHold+'review open movement and repotting requests.'
  const own=new Set(rows.filter(t=>t.visitId===visitId).map(t=>t.kind))
  const targets=new Map<string,string>()
  for(const action of stage.actions){
    if(!projected?.keys.includes(action.key)||!kinds.includes(action.kind)) continue
    own.add(action.kind)
    const target=action.recommendedSubstrate?projected.substrate:
      action.reference?(e.parameters as Values)[action.reference]:null
    if(typeof target!=='string'||(targets.has(action.kind)&&targets.get(action.kind)!==target))
      return action.kind==='MOVE'?destinationHold+'review the requested locations.':substrateDestinationHold
    targets.set(action.kind,target)
  }
  for(const row of rows){
    if(!own.has(row.kind)) continue
    const {enrollment,stageKey,context}=row.visit
    const current=row.visitId===visitId?stage:validateDefinition(enrollment.revision.definition).stages.find(s=>s.key===stageKey)
    const action=current?.actions.find(a=>a.key===row.actionKey&&a.kind===row.kind)
    const target=action?.recommendedSubstrate?(context as {substrate?:string}).substrate:
      action?.reference?(enrollment.parameters as Values)[action.reference]:null
    if(typeof target!=='string'||(targets.has(row.kind)&&targets.get(row.kind)!==target))
      return row.kind==='MOVE'?destinationHold+'review the requested locations.':substrateDestinationHold
    targets.set(row.kind,target)
  }
  return null
}
