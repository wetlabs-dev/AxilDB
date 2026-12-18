'use client'

import { useState } from 'react'
import { protocolAction } from '@/app/workflow-actions'
import { Card,Button } from '@/components/ui'
import { type Definition,type Stage,type Action,validateDefinition } from '@/lib/protocols/definition'
import { simulate } from '@/lib/protocols/simulate'
import { formatDateTime } from '@/lib/time'
import { formatTypography as prose } from '@/lib/typography'

const control='ax-control rounded-md border p-2 min-w-0 w-full'
const kinds:Action['kind'][]=['MANUAL','DEFLASK','RINSE','PLANT','VENT','UNCOVER','WATER','HEALTH_CHECK','PEST_CHECK',
  'FERTILIZE','MOVE','REPOT','PHOTO','OBSERVE','TREAT']
const uid=()=> 'key_'+crypto.randomUUID().replaceAll('-','')
function text(label:string,value:string,change:(v:string)=>void){
  return <label className="block">{label}<input className={control} value={value} maxLength={160} onChange={e=>change(e.target.value)}/></label>
}
function number(label:string,value:number,change:(v:number)=>void){
  return <label className="block">{label}<input className={control} type="number" min={1} value={value||''} onChange={e=>change(Number(e.target.value))}/></label>
}
function choice(label:string,value:string,items:string[],change:(v:string)=>void){
  return <label className="block">{label}<select className={control} value={value} onChange={e=>change(e.target.value)}>
    {items.map(i=><option key={i} value={i}>{i.toLowerCase().replaceAll('_',' ')}</option>)}</select></label>
}
export function ProtocolEditor({initial,slug,id,version,requestKey,start,zone,options}:{
  initial:Definition;slug:string;id:string;version:number;requestKey:string;start:string;zone:string;
  options:Record<string,{id:string;name:string}[]>
}){
  const [d,set]=useState(initial)
  const change=(apply:(copy:Definition)=>void)=>{const copy=structuredClone(d);apply(copy);set(copy)}
  const stage=(i:number,apply:(s:Stage)=>void)=>change(copy=>apply(copy.stages[i]))
  const action=(i:number,j:number,apply:(a:Action)=>void)=>stage(i,s=>apply(s.actions[j]))
  const destination=(value:string,select:(v:string)=>void)=><label>Continue to<select className={control} value={value} onChange={e=>select(e.target.value)}>
    <option value="complete">Finish protocol</option>
    {d.stages.map((s,i)=><option key={s.key} value={s.key}>{i+1} · {prose(s.title)}</option>)}</select></label>
  let message='',projection,valid=false
  try{
    validateDefinition(d)
    valid=true
    projection=simulate(d,{},new Date(start),zone)
  }catch(error){message=error instanceof Error?error.message:'Review stage settings.'}
  return <form action={protocolAction} className="space-y-4">
    <input type="hidden" name="collectionSlug" value={slug}/><input type="hidden" name="mode" value="edit"/>
    <input type="hidden" name="id" value={id}/><input type="hidden" name="version" value={version}/>
    <input type="hidden" name="requestKey" value={requestKey}/><input type="hidden" name="name" value={d.name}/>
    <input type="hidden" name="definition" value={JSON.stringify(d)}/>
    <Card className="grid gap-3 sm:grid-cols-2">
      {text('Name',d.name,name=>set({...d,name}))}{text('Category',d.category,category=>set({...d,category}))}
      <label>Description<textarea className={control} value={d.description} onChange={e=>set({...d,description:e.target.value})}/></label>
      <label>Expected outcome<textarea className={control} value={d.outcome} onChange={e=>set({...d,outcome:e.target.value})}/></label></Card>
    <Card><h2 className="font-serif text-xl">Parameters</h2>
      <div className="grid gap-3 sm:grid-cols-2">{d.parameters.map((p,i)=><div key={p.key}>
        {options[p.type]?<label>{prose(p.label)}<select className={control} value={String(p.default??'')}
          onChange={e=>change(c=>{c.parameters[i].default=e.target.value||undefined})}>
          <option value="">Choose at enrollment</option>{options[p.type].map(o=><option key={o.id} value={o.id}>{prose(o.name)}</option>)}</select></label>:
          number(prose(p.label)+(p.unit?' · '+p.unit.toLowerCase():''),Number(p.default),v=>change(c=>{c.parameters[i].default=v}))}
      </div>)}</div>
    </Card>
    {d.stages.map((s,i)=><Card key={s.key} className="space-y-3">
      <h2 className="font-serif text-xl">Stage {i+1} · {prose(s.title)}</h2>
      {text('Stage name',s.title,v=>stage(i,t=>{t.title=v}))}
      <label>Instructions<textarea className={control} value={s.instructions??''} onChange={e=>stage(i,t=>{t.instructions=e.target.value||undefined})}/></label>
      <details open={s.actions.length>0}><summary>Actions · {s.actions.length}</summary>
        {s.actions.map((a,j)=><div key={a.key} className="my-3 grid gap-2 rounded-md border p-3 sm:grid-cols-2">
          {text('Milestone',a.title,v=>action(i,j,b=>{b.title=v}))}
          {choice('Action',a.kind,kinds.filter(k=>d.kind==='TREATMENT'||k!=='TREAT'),v=>action(i,j,b=>{
            b.kind=v as Action['kind'];delete b.reference;b.recommendedSubstrate=false
            if(['MOVE','TREAT','REPOT'].includes(v)){
              const key=uid()
              b.reference=key
            }
          }))}
          {['MOVE','TREAT','REPOT'].includes(a.kind)&&<label>Reference<select className={control} value={a.reference??''} onChange={e=>change(c=>{
            const b=c.stages[i].actions[j]
            const type=a.kind==='MOVE'?'LOCATION':a.kind==='TREAT'?'TREATMENT':'SUBSTRATE'
            if(e.target.value==='new'){
              const key=uid();c.parameters.push({key,type,required:true,label:b.title});b.reference=key;b.recommendedSubstrate=false
            }else{b.reference=e.target.value||undefined;b.recommendedSubstrate=!b.reference&&b.kind==='REPOT'}
          })}><option value="">{a.kind==='REPOT'?'Recommended substrate':'Choose a parameter'}</option>
            {d.parameters.filter(p=>p.type===(a.kind==='MOVE'?'LOCATION':a.kind==='TREAT'?'TREATMENT':'SUBSTRATE')).map(p=>
              <option key={p.key} value={p.key}>{p.label}</option>)}<option value="new">Add a parameter</option></select></label>}
          <label><input type="checkbox" checked={a.required} onChange={e=>action(i,j,b=>{b.required=e.target.checked})}/> Required</label>
          <label><input type="checkbox" checked={!!a.repeat} onChange={e=>action(i,j,b=>{b.repeat=e.target.checked?
            {count:2,interval:{amount:7,unit:'DAY'},anchor:'COMPLETION',missed:'OUTSTANDING'}:undefined})}/> Repeat after completion</label>
          {a.repeat&&typeof a.repeat.count==='number'&&number('Occurrences',a.repeat.count,v=>action(i,j,b=>{b.repeat!.count=v}))}
          {a.repeat&&typeof a.repeat.interval.amount==='number'&&number('Days between actions',a.repeat.interval.amount,v=>action(i,j,b=>{b.repeat!.interval.amount=v}))}
          <button type="button" onClick={()=>stage(i,t=>{t.actions.splice(j,1)})}>Remove action</button>
        </div>)}
        <Button type="button" onClick={()=>stage(i,t=>t.actions.push({kind:'MANUAL',title:'Review',key:uid(),required:true,waivable:false,recommendedSubstrate:false}))}>Add action</Button>
      </details>
      <details><summary>Temporary settings · {s.care.length}</summary>
        {s.care.map((c,j)=><div key={j} className="py-2">{c.dimension.toLowerCase().replaceAll('_',' ')}
          {typeof c.days==='number'?number('Days',c.days,v=>stage(i,t=>{t.care[j].days=v})):c.days?d.parameters.find(p=>p.key===(c.days as {parameter:string}).parameter)?.label:
            c.text&&text('Guidance',c.text,v=>stage(i,t=>{t.care[j].text=v}))}
          {choice('Start',c.start,['ENTRY','AFTER_ACTIONS'],v=>stage(i,t=>{t.care[j].start=v as typeof c.start}))}
          <button type="button" onClick={()=>stage(i,t=>{t.care.splice(j,1)})}>Remove setting</button></div>)}
        <div className="flex flex-wrap gap-2">{(['WATERING','FERTILIZING','GENERAL_INSPECTION','PEST_INSPECTION','GUIDANCE'] as const)
          .filter(k=>!s.care.some(c=>c.dimension===k)).map(dimension=><Button type="button" key={dimension} onClick={()=>stage(i,t=>
            t.care.push({dimension,start:'ENTRY',...(dimension==='GUIDANCE'?{text:'Review moisture'}:{days:7})}))}>Add {dimension.toLowerCase().replaceAll('_',' ')}</Button>)}</div>
      </details>
      <details><summary>Timing and transitions</summary>
        <label><input type="checkbox" checked={!!s.wait} onChange={e=>stage(i,t=>{t.wait=e.target.checked?{amount:1,unit:'DAY'}:undefined})}/> Wait before advancing</label>
        {s.wait&&(typeof s.wait.amount==='number'?number('Minimum days',s.wait.amount,v=>stage(i,t=>{t.wait!.amount=v})):
          <p>Uses parameter {s.wait.amount.parameter}</p>)}
        {choice('Start clock at',s.anchor,['ENTRY','ACTIONS','ACTIVATION'],v=>stage(i,t=>{t.anchor=v as Stage['anchor']}))}
        {choice('Transition',s.evaluation?'EVALUATION':s.manual?'MANUAL':'AUTOMATIC',['AUTOMATIC','MANUAL','EVALUATION'],v=>stage(i,t=>{
          t.manual=v==='MANUAL'
          t.next=v==='EVALUATION'?undefined:t.next??'complete'
          t.evaluation=v==='EVALUATION'?{question:'Ready to advance?',photo:'OPTIONAL',answers:[
            {label:'Yes',to:'complete'},{label:'No',to:'complete'},{label:'Uncertain',to:'complete'}]}:undefined
        }))}
        {s.evaluation?<>{text('Question',s.evaluation.question,v=>stage(i,t=>{t.evaluation!.question=v}))}
          {choice('Photo evidence',s.evaluation.photo,['NONE','OPTIONAL','REQUIRED'],v=>stage(i,t=>{t.evaluation!.photo=v as 'NONE'|'OPTIONAL'|'REQUIRED'}))}
          {s.evaluation.answers.map((a,j)=><div className="grid gap-2 sm:grid-cols-2" key={j}>
            {text('Answer',a.label,v=>stage(i,t=>{t.evaluation!.answers[j].label=v}))}
            {destination(a.to,v=>stage(i,t=>{t.evaluation!.answers[j].to=v}))}</div>)}</>:destination(s.next??'complete',v=>stage(i,t=>{t.next=v}))}
      </details>
      <div className="flex gap-4"><button type="button" disabled={!i} onClick={()=>change(c=>{c.stages.splice(i-1,0,...c.stages.splice(i,1))})}>Move earlier</button>
        <button type="button" disabled={d.stages.length===1} onClick={()=>change(c=>{c.stages.splice(i,1)})}>Remove stage</button></div>
    </Card>)}
    <Button type="button" onClick={()=>change(c=>{
      const key=uid()
      const last=c.stages.at(-1)!
      if(last.next==='complete') last.next=key
      c.stages.push({key,title:'New stage',actions:[],care:[],manual:true,anchor:'ENTRY',next:'complete'})
    })}>Add stage</Button>
    <Card><h2 className="font-serif text-xl">Earliest schedule · {zone}</h2>
      <p>Assumes immediate action and review. Branches and delays may extend the schedule.</p>
      {message&&<p role="alert" className="whitespace-pre-wrap break-words">{message}</p>}
      {projection?.stages.map(s=><p key={s.key}>{prose(s.title)} · {formatDateTime(s.entry,zone)} → {formatDateTime(s.earliestExit,zone)}</p>)}</Card>
    <input type="hidden" name="operation" value="SAVE"/><Button disabled={!valid}>Save draft</Button>
  </form>
}
