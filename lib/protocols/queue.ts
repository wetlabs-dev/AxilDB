import { authorizedInitiator,authorityHold } from './authority'
import { validateDefinition,type Definition } from './definition'
import type { DB } from './store'

type Entry={
  id:string; revisionId:string; timezone:string; plantInstanceId:string
  status:string; attention:string|null; updatedAt:Date; stageKey:string|null
}
type Task={id:string;kind:string;actionKey:string;dueAt:Date;eligibleAt:Date}
type Row=Entry&{taskId:string|null;kind:string|null;actionKey:string|null;dueAt:Date|null;eligibleAt:Date|null}
const size=250

// Page before joining obligations. A page boundary must never split an
// enrollment's tasks, including a review with no pending task or open visit.
async function pageOfWork(db:DB,collectionId:string,ids:string[],after:string|null){
  const rows=await db.$queryRaw<Row[]>`
    WITH page AS MATERIALIZED (
      SELECT e.id,e.status,e."revisionId",e.timezone,e."plantInstanceId",
        CASE WHEN e.status='ACTIVE' AND NOT ${authorizedInitiator} THEN ${authorityHold}::text ELSE e.attention END attention,
        e."updatedAt",e."collectionId"
      FROM "ProtocolEnrollment" e
      JOIN "PlantInstance" p ON p.id=e."plantInstanceId" AND p."collectionId"=e."collectionId"
      WHERE e."collectionId"=${collectionId} AND e."plantInstanceId"=ANY(${ids}::text[]) AND p.status='ACTIVE'
        AND (e.status IN ('ACTIVE','BLOCKED') OR e.attention IS NOT NULL)
        AND (${after}::text IS NULL OR e.id>${after}::text)
      ORDER BY e.id LIMIT ${size}
    )
    SELECT e.id,e.status,e."revisionId",e.timezone,e."plantInstanceId",e.attention,e."updatedAt",v."stageKey",
      o.id AS "taskId",o.kind,o."actionKey",o."dueAt",o."eligibleAt"
    FROM page e
    LEFT JOIN "ProtocolVisit" v ON v."collectionId"=e."collectionId" AND v."enrollmentId"=e.id AND v."exitedAt" IS NULL
    LEFT JOIN "ProtocolObligation" o ON o."collectionId"=e."collectionId" AND o."visitId"=v.id
      AND o.status='PENDING' AND o.kind<>'TREAT'
    ORDER BY e.id,o."dueAt",o.id`
  const page=new Map<string,{e:Entry;visit:{stageKey:string;obligations:Task[]}|null}>()
  for(const {taskId,kind,actionKey,dueAt,eligibleAt,...e} of rows){
    let item=page.get(e.id)
    if(!item){
      item={e,visit:e.stageKey===null?null:{stageKey:e.stageKey,obligations:[]}}
      page.set(e.id,item)
    }
    if(taskId!==null){
      if(!item.visit||!kind||!actionKey||!dueAt||!eligibleAt) throw Error('Incomplete Workflow obligation.')
      item.visit.obligations.push({id:taskId,kind,actionKey,dueAt,eligibleAt})
    }
  }
  return [...page.values()]
}

// Keep all obligations for an accession together for shared inspection matching.
// The cache lives for one queue request. Published revisions are immutable.
export async function* queueBatches(db:DB,collectionId:string,plants:string[]){
  const revisions=new Map<string,Definition>()
  for(let start=0;start<plants.length;start+=size){
    const ids=plants.slice(start,start+size)
    const active:Awaited<ReturnType<typeof pageOfWork>>=[]
    let after:string|null=null
    for(;;){
      const page=await pageOfWork(db,collectionId,ids,after)
      active.push(...page.filter(({e,visit})=>e.attention||visit?.obligations.length))
      if(page.length<size) break
      after=page[page.length-1].e.id
    }
    const missing=[...new Set(active.map(({e})=>e.revisionId).filter(id=>!revisions.has(id)))]
    for(let i=0;i<missing.length;i+=size){
      const rows=await db.protocolRevision.findMany({where:{collectionId,id:{in:missing.slice(i,i+size)}},select:{id:true,definition:true}})
      for(const row of rows) revisions.set(row.id,validateDefinition(row.definition))
    }
    yield active.map(({e,visit})=>{
      const def=revisions.get(e.revisionId)
      if(!def) throw Error('Workflow revision unavailable.')
      return {e,visit,def,stage:def.stages.find(s=>s.key===visit?.stageKey)}
    })
  }
}

// Only current contributions can change routine cadence. Starting with these
// rows avoids loading every active enrollment and its visit a second time.
export async function queueCareSettings(db:DB,collectionId:string,now:Date){
  type Setting={plantInstanceId:string;dimension:string;value:unknown;startsAt:Date}
  const settings=await db.$queryRaw<Setting[]>`
    SELECT e."plantInstanceId", c.dimension, c.value, c."startsAt"
    FROM "ProtocolContribution" c
    JOIN "ProtocolVisit" v ON v.id=c."visitId" AND v."collectionId"=c."collectionId"
    JOIN "ProtocolEnrollment" e ON e.id=v."enrollmentId" AND e."collectionId"=v."collectionId"
    JOIN "PlantInstance" p ON p.id=e."plantInstanceId" AND p."collectionId"=e."collectionId"
    WHERE c."collectionId"=${collectionId} AND c."endsAt" IS NULL AND c."startsAt"<=${now}
      AND v."exitedAt" IS NULL AND e."endedAt" IS NULL AND e.status='ACTIVE' AND p.status='ACTIVE'
      AND ${authorizedInitiator}
    ORDER BY c."startsAt", c.id`
  const byPlant=new Map<string,Setting[]>()
  for(const row of settings){
    const group=byPlant.get(row.plantInstanceId)??[]
    group.push(row)
    byPlant.set(row.plantInstanceId,group)
  }
  return byPlant
}
