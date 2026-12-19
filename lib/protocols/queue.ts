import { validateDefinition,type Definition } from './definition'
import type { DB } from './store'

// Keep all obligations for an accession together for shared inspection matching.
// The cache lives for one queue request. Published revisions are immutable.
export async function* queueBatches(db:DB,collectionId:string,plants:string[]){
  const revisions=new Map<string,Definition>()
  const size=250
  for(let start=0;start<plants.length;start+=size){
    const ids=plants.slice(start,start+size)
    const read=(after?:string)=>db.protocolEnrollment.findMany({
      where:{collectionId,plantInstanceId:{in:ids},plant:{collectionId,status:'ACTIVE'},id:after?{gt:after}:undefined,
        OR:[{status:{in:['ACTIVE','BLOCKED']}},{attention:{not:null}}]},
      orderBy:{id:'asc'},take:size,
      select:{id:true,revisionId:true,timezone:true,plantInstanceId:true,attention:true,updatedAt:true,
        visits:{where:{collectionId,exitedAt:null},take:1,select:{stageKey:true,
          obligations:{where:{collectionId,status:'PENDING',kind:{not:'TREAT'}},
            select:{id:true,kind:true,dueAt:true,eligibleAt:true,actionKey:true}}}}}
    })
    const active:Awaited<ReturnType<typeof read>>=[]
    for(;;){
      const page=await read(active.at(-1)?.id)
      active.push(...page)
      const missing=[...new Set(page.map(e=>e.revisionId).filter(id=>!revisions.has(id)))]
      if(missing.length){
        const rows=await db.protocolRevision.findMany({where:{collectionId,id:{in:missing}},select:{id:true,definition:true}})
        for(const row of rows) revisions.set(row.id,validateDefinition(row.definition))
      }
      if(page.length<size) break
    }
    yield active.filter(e=>e.attention||e.visits[0]?.obligations.length).map(e=>{
      const visit=e.visits[0]
      const def=revisions.get(e.revisionId)
      if(!def) throw Error('Workflow revision unavailable.')
      return {e,visit,def,stage:def.stages.find(s=>s.key===visit?.stageKey)}
    })
  }
}
