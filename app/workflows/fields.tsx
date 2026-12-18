import { randomUUID } from 'node:crypto'
export function Scope({slug,mode,id,version}:{slug:string;mode:string;id?:string;version?:number}){
  return <>
    <input type="hidden" name="collectionSlug" value={slug}/>
    <input type="hidden" name="mode" value={mode}/>
    <input type="hidden" name="requestKey" value={randomUUID()}/>
    <input type="hidden" name="id" value={id??''}/>
    <input type="hidden" name="version" value={version??''}/>
  </>
}
