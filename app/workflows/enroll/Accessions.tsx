'use client'

import { useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { Button, Select } from '@/components/ui'
import { formatTypography } from '@/lib/typography'
import { enrollmentFilterPage, findEnrollmentAccessions } from '@/app/workflow-actions'

type Plant = { id: string; plantId: string; plantDefinitionId: string }

export function Accessions({slug, initial, target, search, campaign, locations, tags}:{
  slug:string; initial:Plant[]; target?:string; search?:string; campaign:boolean; locations:Option[]; tags:Option[]
}) {
  const [by,setBy]=useState('ACCESSION')
  const [rows,setRows]=useState(initial)
  const [checked,setChecked]=useState(initial.filter(p=>p.id===target))
  const [term,setTerm]=useState(search??'')
  const [busy,setBusy]=useState(false)
  const [failed,setFailed]=useState(false)
  const visible=rows.slice(0,100)
  const outside=checked.filter(p=>!visible.some(row=>row.id===p.id))

  async function find(){
    if(busy) return
    setBusy(true)
    setFailed(false)
    try {
      setRows(await findEnrollmentAccessions(slug,term))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  function onKey(event:KeyboardEvent<HTMLInputElement>){
    if(event.key==='Enter'&&!event.nativeEvent.isComposing){
      event.preventDefault()
      void find()
    }
  }
  function choice(p:Plant){
    const selected=checked.some(row=>row.id===p.id)
    return <label key={p.id} className="block break-words py-2">
      <input type="checkbox" name="plant" checked={selected} value={p.id}
        disabled={!selected&&checked.length>=100}
        onChange={()=>setChecked(current=>selected?current.filter(r=>r.id!==p.id):[...current,p])}/> {p.plantId}
    </label>
  }
  return <>
    {campaign?<input type="hidden" name="by" value="ACCESSION"/>:
      <Select name="by" label="Select by" value={by} onChange={(e:ChangeEvent<HTMLSelectElement>)=>setBy(e.target.value)}>
        <option value="ACCESSION">Checked accessions</option><option value="DEFINITION">Same definition as an accession</option>
        <option value="LOCATION">Location</option><option value="TAG">Tag</option>
      </Select>}
    {by==='LOCATION'||by==='TAG'?<Filter key={by} slug={slug} kind={by} initial={by==='LOCATION'?locations:tags}/>:<>
    <label className="block">Find accessions
      <input type="search" className="ax-control block w-full rounded-md border px-2.5 py-1.5" value={term} maxLength={160} readOnly={busy}
        onKeyDown={onKey} onChange={event=>setTerm(event.target.value)}/>
    </label>
    <Button type="button" disabled={busy} onClick={find}>Search</Button>
    <p role="status">{busy?'Searching…':rows.length>100?'Showing the first 100. Narrow your search to see more.':
      visible.length===1?'1 result':visible.length+' results'}{by==='ACCESSION'&&<> · {checked.length} of 100 selected</>}</p>
    {failed&&<p role="alert">Search failed. The previous list and selections are unchanged.</p>}
    {by==='DEFINITION'?<Select key={JSON.stringify(visible.map(p=>p.id))} required label="Definition of" name="DEFINITION">
      <option value="">Choose an accession</option>
      {visible.map(p=><option key={p.id} value={p.plantDefinitionId}>{p.plantId}</option>)}
    </Select>:<>
    {outside.length>0&&<fieldset className="max-h-64 overflow-auto">
      <legend>Selected outside these results</legend>{outside.map(choice)}
    </fieldset>}
    <div className="max-h-64 overflow-auto">{visible.map(choice)}</div>
    </>}
    </>}
  </>
}

type Option = {id:string;name:string} & ({code:string}|{slug:string})

function Filter({slug,kind,initial}:{slug:string;kind:'LOCATION'|'TAG';initial:Option[]}){
  const [pages,setPages]=useState([initial])
  const [busy,setBusy]=useState(false)
  const [failed,setFailed]=useState(false)
  const current=pages[pages.length-1]
  const label=kind==='LOCATION'?'Location':'Tag'
  async function next(){
    if(busy||current.length<=100) return
    setBusy(true)
    setFailed(false)
    try {
      const {name,id}=current[99]
      const result=await enrollmentFilterPage(slug,kind,{name,id})
      setPages([...pages,result])
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return <>
    <Select key={pages.length} name={kind} label={label} required disabled={busy} defaultValue="">
      <option value="">{kind==='LOCATION'?'Choose a location':'Choose a tag'}</option>
      {current.slice(0,100).map(row=><option key={row.id} value={row.id}>
        {formatTypography(row.name)} · {'code' in row?row.code:row.slug}
      </option>)}
    </Select>
    {(pages.length>1||current.length>100)&&<div className="flex flex-wrap items-center gap-2">
      <Button type="button" disabled={busy||pages.length===1} onClick={()=>{
        setFailed(false)
        setPages(pages.slice(0,-1))
      }}>Previous page</Button>
      <span role="status">{busy?'Loading…':'Page '+pages.length}</span>
      <Button type="button" disabled={busy||current.length<=100} onClick={next}>Next page</Button>
    </div>}
    {failed&&<p role="alert">Could not load the next page. Try again.</p>}
    {kind==='LOCATION'&&<label><input type="checkbox" name="descendants"/> Include child locations</label>}
  </>
}
