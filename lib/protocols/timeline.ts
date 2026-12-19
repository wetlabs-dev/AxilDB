import { Prisma } from '@prisma/client'
import type { PlantTimelineEvent } from '../timeline/plantTimeline'
import type { DB } from './store'

const labels:Record<string,string>={
  ACTIVATE:'Workflow enrollment activated',ENTER:'Workflow stage entered',TRANSITION:'Workflow stage completed',
  PAUSE:'Workflow paused',RESUME:'Workflow resumed',CANCEL:'Workflow cancelled',
  CONFLICT:'Temporary setting conflict',CONFLICT_RESOLVED:'Temporary setting conflict resolved',
  MIGRATION:'Workflow revision changed',EVALUATE:'Workflow evaluation recorded',
  REPORT:'Workflow milestone reported',ADVANCE:'Workflow transition confirmed',WAIVER:'Workflow milestone waived',
  CORRECTION_REVIEW:'Workflow evidence under review',CORRECTION_RESOLVED:'Workflow correction reviewed'
}
const sources=['PlantCareEvent','PlantLocationMove','Photo','TreatmentApplication']
type Entry={
  id:string;enrollment:string;kind:string;created:Date;occurred:string|null;source:string|null
  name:string|null;number:number|null;stage:string|null;destination:string|null;prior:string|null
}

// Called only for authorized member views, after health metrics have been computed.
// Canonical facts inherit links only when the original fact is already visible.
export async function workflowTimeline(db:DB,collectionId:string,plantId:string,root:string,events:PlantTimelineEvent[]){
  const rows=await db.$queryRaw<Entry[]>(Prisma.sql`
    WITH recent AS (
      SELECT h.id,h.kind,h."createdAt" created,h.details,e.id enrollment,e."protocolId"
      FROM "ProtocolHistory" h JOIN "ProtocolEnrollment" e ON e.id=h."enrollmentId"
        AND e."collectionId"=h."collectionId"
      WHERE h."collectionId"=${collectionId} AND e."plantInstanceId"=${plantId}
        AND h.kind IN (${Prisma.join([...Object.keys(labels),...sources])})
      ORDER BY h."createdAt" DESC,h.id DESC LIMIT 200
    )
    SELECT h.id,h.kind,h.created,h.enrollment,h.details->>'sourceId' source,
      h.details->>'at' occurred,h.details->>'to' destination,h.details->>'from' prior,
      r.definition->>'name' name,r.number,
      (SELECT s->>'title' FROM jsonb_array_elements(r.definition->'stages') s
       WHERE s->>'key'=coalesce(h.details->>'stage',
         CASE WHEN h.kind='TRANSITION' THEN h.details->>'from' END,h.details->>'recordedStage',
         -- Migration reviews snapshot visits in ordinal order. Later progression
         -- must never change the stage displayed for a historical migration.
         CASE WHEN h.kind='MIGRATION' THEN h.details->'visits'-> (-1) ->>'stageKey' END) LIMIT 1) stage
    FROM recent h LEFT JOIN "ProtocolRevision" r ON r."collectionId"=${collectionId}
      AND r."protocolId"=h."protocolId" AND r.id=coalesce(h.details->>'recordedRevisionId',h.details->>'revisionId')
    ORDER BY h.created,h.id`)
  const links=new Map<string,Map<string,string>>()
  const additions:PlantTimelineEvent[]=[]
  for(const row of rows){
    const href=root+'/accessions/'+encodeURIComponent(row.enrollment)
    const summary=[row.name,row.number&&'revision '+row.number,row.stage,
      row.kind==='MIGRATION'&&row.prior?'previous revision '+row.prior:null].filter(Boolean).join(' · ')
    if(sources.includes(row.kind)){
      const key=row.kind+':'+row.source
      const group=links.get(key)??new Map<string,string>()
      group.set(href,summary||'Workflow details')
      links.set(key,group)
      continue
    }
    const finished=row.kind==='TRANSITION'&&row.destination==='complete'
    const date=row.occurred?new Date(row.occurred):row.created
    additions.push({id:'protocol-'+row.id,type:'protocol.'+row.kind,category:'documentation',
      title:finished?'Workflow completed':labels[row.kind],summary,icon:'📋',colorVariant:finished?'green':'sage',
      date:Number.isFinite(+date)?date:row.created,href,sourceModel:'ProtocolHistory',sourceId:row.id})
  }
  return [...events.map(event=>{
    const group=links.get(event.sourceModel+':'+event.sourceId)
    return group?{...event,workflowLinks:Array.from(group,([href,label])=>({href,label}))}:event
  }),...additions].sort((a,b)=>+a.date- +b.date)
}
