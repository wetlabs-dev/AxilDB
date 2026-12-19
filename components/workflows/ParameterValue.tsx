'use client'

import { useEffect,useState } from 'react'
import { searchProtocolReferences } from '@/app/workflow-actions'
import type { ReferenceOptions,ReferenceKind,ReferencePage,Option } from '@/lib/protocols/reference-options'
import { cadenceActivities } from '@/lib/care-cadences'
import { treatmentApplicationMethods } from '@/lib/treatments'
import type { Definition } from '@/lib/protocols/definition'
import { formatTypography as prose } from '@/lib/typography'

export type Parameter=Definition['parameters'][number]
export type { ReferenceOptions }
export const parameterControl='ax-control rounded-md border p-2 min-w-0 w-full'

export function ParameterValue({parameter:p,options,change,preview}:{
  preview?:boolean;parameter:Parameter;options:ReferenceOptions;change?:(value:Parameter['default'])=>void
}){
  const numeric=['INTEGER','DECIMAL','DURATION'].includes(p.type)
  const kind=p.type as ReferenceKind
  const page=options.lists[kind]
  if(page) return <ReferenceField key={options.slug+':'+kind+':'+p.key} slug={options.slug} kind={kind}
    initial={page} parameter={p} change={change} preview={preview}/>
  const items=(p.type==='BOOLEAN'?[{id:'true',name:'Yes'},{id:'false',name:'No'}]:
    p.type==='CHOICE'?(p.choices??[]).map(v=>({id:v,name:v})):
    p.type==='METHOD'?treatmentApplicationMethods.map(id=>({id,name:id.toLowerCase().replaceAll('_',' ')})):
    p.type==='ACTIVITY'?cadenceActivities.map(({activity:id})=>({id,name:id.toLowerCase().replaceAll('_',' ')})):null)
  const value=String(p.default??'')
  const props={className:parameterControl,form:preview?'simulation-only':undefined,...(change?{value,onChange:(event:{target:{value:string}})=>{
    const raw=event.target.value
    change(raw===''?undefined:numeric?Number(raw):p.type==='BOOLEAN'?raw==='true':raw)
  }}:{defaultValue:value,required:p.required,name:'param.'+p.key})}
  return <label className="block min-w-0 break-words">{preview?'Test · ':change?'Default · ':''}{prose(p.label)}{p.unit?' · '+(p.type==='DURATION'?p.unit.toLowerCase():p.unit):''}
    {items?<select {...props}>
      <option value="">{preview?'Use draft setting':change?'Choose at enrollment':p.required?'Choose a value':p.default!==undefined?'Use default':'Unset'}</option>
      {value&&!items.some(item=>item.id===value)&&<option disabled value={value}>Unavailable · choose another</option>}
      {items.map((item,i)=><option key={i} value={item.id}>{prose(item.name)}</option>)}
    </select>:p.type==='INSTRUCTIONS'?<textarea {...props} maxLength={2000}/>:
      <input {...props} type={numeric?'number':p.type==='DATE'?'date':'text'} min={p.min} max={p.max}
        step={p.type==='DECIMAL'?'any':numeric?1:undefined} maxLength={p.type==='TEXT'?160:undefined}/>}
    {p.type==='DATETIME'&&<span className="text-sm">Include the UTC offset, for example 2026-06-01T08:00:00-04:00.</span>}
  </label>
}

function ReferenceField({slug,kind,initial,parameter:p,change,preview}:{
  slug:string;kind:ReferenceKind;initial:ReferencePage;parameter:Parameter
  change?:(value:Parameter['default'])=>void;preview?:boolean
}){
  const [selected,setSelected]=useState(String(p.default??''))
  const value=change?String(p.default??''):selected
  const [picked,setPicked]=useState<Option>()
  const [term,setTerm]=useState('')
  const [page,setPage]=useState({...initial,query:'',index:0})
  const [busy,setBusy]=useState(false)
  const [failed,setFailed]=useState(false)
  const pinned=picked?.id===value?picked:initial.items.find(item=>item.id===value)
  const missing=!!value&&!pinned&&!page.items.some(item=>item.id===value)
  // An editor can transfer a new default into a separate simulation control.
  useEffect(()=>{
    if(!missing||!initial.more) return
    let cancelled=false
    searchProtocolReferences(slug,kind,'',0,value).then(result=>{
      if(!cancelled) setPicked(result.items[0])
    }).catch(()=>{if(!cancelled) setFailed(true)})
    return ()=>{cancelled=true}
  },[missing,initial.more,slug,kind,value])
  const items=pinned&&!page.items.some(item=>item.id===value)?[pinned,...page.items]:page.items
  async function load(query:string,index:number){
    setBusy(true)
    setFailed(false)
    try{
      const result=await searchProtocolReferences(slug,kind,query,index)
      setPage({...result,query,index})
    }catch{setFailed(true)}finally{setBusy(false)}
  }
  return <div className="min-w-0 space-y-1">
    <label className="block break-words">{preview?'Test · ':change?'Default · ':''}{prose(p.label)}
      <select className={parameterControl} value={value} name={change?undefined:'param.'+p.key}
        required={!change&&p.required} form={preview?'simulation-only':undefined}
        onChange={event=>{
          const id=event.target.value
          setPicked(items.find(item=>item.id===id))
          setSelected(id)
          change?.(id||undefined)
        }}>
        <option value="">{preview?'Use draft setting':change?'Choose at enrollment':p.required?'Choose a value':p.default!==undefined?'Use default':'Unset'}</option>
        {missing&&<option disabled value={value}>Unavailable · choose another</option>}
        {items.map(item=><option key={item.id} value={item.id}>{prose(item.name)}</option>)}
      </select>
    </label>
    {initial.more&&<details>
      <summary className="cursor-pointer underline">Find more choices for {prose(p.label)}</summary>
      <label className="block">Search by name{kind==='LOCATION'?' or code':''}
        <input type="search" maxLength={160} className={parameterControl} value={term} readOnly={busy}
          onChange={e=>setTerm(e.target.value)} onKeyDown={e=>{
            if(e.key==='Enter'){e.preventDefault();if(!busy) void load(term,0)}
          }}/>
      </label>
      <div className="flex flex-wrap gap-3">
        <button className="min-h-11 underline" disabled={busy} type="button" onClick={()=>load(term,0)}>Find choices</button>
        {page.index>0&&<button className="min-h-11 underline" disabled={busy} type="button" onClick={()=>load(page.query,page.index-1)}>Previous choices</button>}
        {page.more&&<button className="min-h-11 underline" disabled={busy} type="button" onClick={()=>load(page.query,page.index+1)}>Next choices</button>}
      </div>
      <p role="status">{busy?'Searching…':page.items.length?'Page '+(page.index+1)+' · Choose from the list above.':'No matches. Your selection is unchanged.'}</p>
      {failed&&<p role="alert">Search failed. Try again.</p>}
    </details>}
  </div>
}
