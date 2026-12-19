import type { DB } from './store'
import type { Definition } from './definition'

export const referenceKinds=['LOCATION','PROFILE','TREATMENT','SUBSTRATE'] as const
export type ReferenceKind=typeof referenceKinds[number]
export type Option={id:string;name:string}
export type ReferencePage={items:Option[];more:boolean}
export type ReferenceOptions={slug:string;lists:Partial<Record<ReferenceKind,ReferencePage>>}

const limit=100
export async function referencePage(db:DB,collectionId:string,kind:ReferenceKind,term='',page=0,ids?:string[]):Promise<ReferencePage>{
  const bounds={skip:page*limit,take:limit+1}
  const name={contains:term,mode:'insensitive' as const}
  const scope={collectionId,...(ids?{id:{in:ids}}:{})}
  const byName=[{name:'asc' as const},{id:'asc' as const}]
  const standard={...bounds,orderBy:byName,select:{id:true,name:true}}
  let rows:Option[]
  switch(kind){
    case 'LOCATION':
      rows=(await db.location.findMany({...bounds,orderBy:byName,select:{id:true,name:true,code:true},
        where:{...scope,status:'ACTIVE',OR:[{name},{code:name}]}}))
        .map(r=>({id:r.id,name:r.name+' · '+r.code}))
      break
    case 'PROFILE':
      rows=await db.inspectionProfile.findMany({...standard,where:{...scope,name,archived:false}})
      break
    case 'TREATMENT':
      rows=await db.treatmentDefinition.findMany({...standard,where:{...scope,name,active:true,archivedAt:null}})
      break
    case 'SUBSTRATE':
      rows=(await db.substrateRecipeVersion.findMany({...bounds,orderBy:[{recipe:{name:'asc'}},{id:'asc'}],
        where:{...scope,status:'ACTIVE',recipe:{collectionId,name,archivedAt:null},
          activeForRecipe:{collectionId,archivedAt:null}},
        select:{id:true,versionNumber:true,recipe:{select:{name:true}}}}))
        .map(r=>({id:r.id,name:r.recipe.name+' v'+r.versionNumber}))
      break
  }
  return {items:rows.slice(0,limit),more:rows.length>limit}
}

// Keep exact saved choices visible on the first page without reading an entire catalog.
export async function referenceOptions(db:DB,collection:{id:string;slug:string},parameters:Definition['parameters'],editor=false):Promise<ReferenceOptions>{
  const lists:ReferenceOptions['lists']={}
  await Promise.all(referenceKinds.map(async kind=>{
    const fields=parameters.filter(p=>p.type===kind)
    if(!editor&&!fields.length) return
    const page=await referencePage(db,collection.id,kind)
    const missing=fields.flatMap(p=>typeof p.default==='string'&&!page.items.some(r=>r.id===p.default)?[p.default]:[])
    if(page.more&&missing.length) page.items.push(...(await referencePage(db,collection.id,kind,'',0,missing)).items)
    lists[kind]=page
  }))
  return {slug:collection.slug,lists}
}
