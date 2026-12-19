'use client'

import { ordinary } from '@/lib/protocols/regimen-editor'
import { RegimenEditor } from './RegimenEditor'
import { ProtocolRequirements } from '@/components/workflows/ProtocolRequirements'
import { ParameterValue } from './ParameterValue'
import { checkDraft } from '@/app/workflows/editor/forecast'
import { Parameters } from './Parameters'
import { useEffect, useRef, useState } from 'react'
import { protocolAction } from '@/app/workflow-actions'
import { Card,Button } from '@/components/ui'
import { type Definition,type Stage,type Action,routes,editorDraftSchema,validateDefinition } from '@/lib/protocols/definition'
import { canRepeat } from '@/lib/protocols/requirements'
import { simulate } from '@/lib/protocols/simulate'
import { formatDateTime } from '@/lib/time'
import { formatTypography as prose } from '@/lib/typography'

function elapsed(start:string,end:string){
  const mins=Math.ceil((Date.parse(end)-Date.parse(start))/60000)
  if(!mins) return 'immediate if all conditions are met'
  const days=Math.floor(mins/1440),hours=Math.floor(mins%1440/60),minutes=mins%60
  return [days&&days+(days===1?' day':' days'),hours&&hours+(hours===1?' hour':' hours'),
    minutes&&minutes+(minutes===1?' minute':' minutes')].filter(Boolean).join(' ')
}
const control='ax-control rounded-md border p-2 min-w-0 w-full'
const kinds:Action['kind'][]=['MANUAL','DEFLASK','RINSE','PLANT','VENT','UNCOVER','WATER','HEALTH_CHECK','PEST_CHECK','BLOOM_CHECK','PROPAGATION_CHECK',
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
  const headings=useRef(new Map<string,HTMLHeadingElement>())
  const focusStage=useRef<string|null>(null)
  const [announcement,announce]=useState('')
  useEffect(()=>{
    if(focusStage.current) headings.current.get(focusStage.current)?.focus()
    focusStage.current=null
  },[d.stages])
  const [advanced,setAdvanced]=useState(false)
  const simple=ordinary(d)
  const [accession,setAccession]=useState('')
  const [test,setTest]=useState<Record<string,string|number|boolean>>({})
  const [pending,setPending]=useState(false)
  const [checked,setChecked]=useState<{key:string;response:Awaited<ReturnType<typeof checkDraft>>}>()
  const scenario=JSON.stringify([d,accession,test])
  const generation=useRef(0)
  useEffect(()=>{
    generation.current++
    setChecked(undefined)
  },[scenario])
  const response=checked?.key===scenario?checked.response:undefined
  async function review(){
    const request=generation.current
    setChecked(undefined)
    setPending(true)
    try{
      const response=await checkDraft(slug,id,accession,d,test)
      if(request===generation.current) setChecked({key:scenario,response})
    }catch{
      if(request===generation.current) setChecked({key:scenario,response:{error:'Unable to check the draft. Please try again.'}})
    }finally{setPending(false)}
  }
  const change=(apply:(copy:Definition)=>void)=>{const copy=structuredClone(d);apply(copy)
    setTest(prev=>Object.fromEntries(Object.entries(prev).filter(([key])=>copy.parameters.some(p=>
      p.key===key&&p.type===d.parameters.find(old=>old.key===key)?.type))))
    set(copy)}
  function moveStage(index:number,delta:-1|1){
    const position=index+delta
    if(position<0||position>=d.stages.length) return
    const current=d.stages[index]
    focusStage.current=current.key
    change(copy=>{copy.stages.splice(position,0,...copy.stages.splice(index,1))})
    announce(`Moved stage ${index+1} to position ${position+1} of ${d.stages.length}. Review the entry stage and transitions.`)
  }
  function removeStage(index:number){
    if(d.stages.length<2) return
    focusStage.current=(d.stages[index+1]??d.stages[index-1]).key
    change(copy=>{copy.stages.splice(index,1)})
    announce(`Removed stage ${index+1}.`)
  }
  const stage=(i:number,apply:(s:Stage)=>void)=>change(copy=>apply(copy.stages[i]))
  const action=(i:number,j:number,apply:(a:Action)=>void)=>stage(i,s=>apply(s.actions[j]))
  const quantity=(label:string,q:number|{parameter:string},unit:string|undefined,update:(v:number|{parameter:string})=>void)=>
    <div className="min-w-0"><label>{label} source<select className={control} value={typeof q==='number'?'':q.parameter}
      onChange={e=>update(e.target.value?{parameter:e.target.value}:1)}>
      <option value="">Fixed value</option>
      {d.parameters.filter(p=>p.required&&(unit?p.type==='DURATION'&&p.unit===unit:p.type==='INTEGER')).map(p=>
        <option key={p.key} value={p.key}>{prose(p.label)}</option>)}</select></label>
      {typeof q==='number'&&number(label,q,update)}</div>
  const delay=(label:string,wait:NonNullable<Stage['wait']>,update:(v:NonNullable<Stage['wait']>)=>void)=>
    <div className="grid min-w-0 gap-2 sm:grid-cols-2">
      {choice(label+' unit',wait.unit,['DAY','HOUR'],unit=>update({amount:1,unit:unit as 'DAY'|'HOUR'}))}
      {quantity(label,wait.amount,wait.unit,amount=>update({...wait,amount}))}</div>
  const missing=(key:string)=>key!=='complete'&&!d.stages.some(s=>s.key===key)
  const destination=(value:string,select:(v:string)=>void)=><label>Continue to<select className={control} value={value} onChange={e=>select(e.target.value)}>
    {missing(value)&&<option disabled value={value}>Missing destination — choose a stage</option>}
    <option value="complete">Finish protocol</option>
    {d.stages.map((s,i)=><option key={s.key} value={s.key}>{i+1} · {prose(s.title)}</option>)}</select></label>
  const title=(key:string)=>key==='complete'?'Finish protocol':prose(d.stages.find(s=>s.key===key)?.title??'Missing destination')
  let message='',projection
  try{
    validateDefinition(d)

    projection=simulate(d,test,new Date(start),zone,response?.result?.minimumDays)
  }catch(error){message=error instanceof Error&&error.name!=='ZodError'?error.message:'Check the required fields, lengths and numeric limits.'}
  const showSchedule=d.kind!=='TREATMENT'||!!response?.result
  return <form action={protocolAction} className="space-y-4">
    <input type="hidden" name="collectionSlug" value={slug}/><input type="hidden" name="mode" value="edit"/>
    <input type="hidden" name="id" value={id}/><input type="hidden" name="version" value={version}/>
    <input type="hidden" name="requestKey" value={requestKey}/><input type="hidden" name="name" value={d.name}/>
    <input type="hidden" name="definition" value={JSON.stringify(d)}/>
    <Card className="grid gap-3 sm:grid-cols-2">
      {text('Name',d.name,name=>set({...d,name}))}{text('Category',d.category,category=>set({...d,category}))}
      <label>Description<textarea className={control} value={d.description} onChange={e=>set({...d,description:e.target.value})}/></label>
      <label>Expected outcome<textarea className={control} value={d.outcome} onChange={e=>set({...d,outcome:e.target.value})}/></label>
      <label>Applicability guidance (optional)<textarea className={control} maxLength={2000} value={d.applicability??''}
        onChange={e=>set({...d,applicability:e.target.value||undefined})}/></label>
      <label>Estimated duration in days (optional)<input className={control} type="number" min={1} max={36500}
        value={d.estimatedDays??''} onChange={e=>set({...d,estimatedDays:e.target.value?Number(e.target.value):undefined})}/></label>
      <p>You can save an unfinished draft. Publishing requires a complete definition.</p></Card>
    <ProtocolRequirements definition={d}/>
    {simple&&<Button type="button" onClick={()=>setAdvanced(!advanced)}>{advanced?'Use schedule editor':'Edit advanced stages'}</Button>}
    {simple&&!advanced?<RegimenEditor d={d} change={change} options={options} zone={zone}
      dates={!showSchedule||Object.keys(test).length?[]:projection?.stages.find(s=>s.key==='applications')?.milestones[0]?.dates??[]}/>:<>
    <Card><h2 className="font-serif text-xl">Parameters</h2>
      <Parameters definition={d} change={change} options={options}/>
    </Card>
    <p className="text-sm">The first stage starts the protocol. Moving stages keeps their existing transitions. Review each destination after reordering.</p>
    <p role="status" className="text-sm">{announcement}</p>
    {d.stages.map((s,i)=><Card key={s.key} className="space-y-3">
      <h2 tabIndex={-1} ref={node=>{if(node) headings.current.set(s.key,node);else headings.current.delete(s.key)}}
        className="scroll-mt-28 break-words font-serif text-xl focus:outline focus:outline-2">Stage {i+1} · {prose(s.title)}</h2>
      {routes(s).some(missing)&&<p role="alert">Stage {i+1} has a missing destination. Open Timing and transitions to choose a new destination.</p>}
      {text('Stage name',s.title,v=>stage(i,t=>{t.title=v}))}
      <label>Instructions<textarea className={control} value={s.instructions??''} onChange={e=>stage(i,t=>{t.instructions=e.target.value||undefined})}/></label>
      <details open={s.actions.length>0}><summary>Actions · {s.actions.length}</summary>
        {s.actions.map((a,j)=><div key={a.key} className="my-3 grid gap-2 rounded-md border p-3 sm:grid-cols-2">
          {text('Milestone',a.title,v=>action(i,j,b=>{b.title=v}))}
          {choice('Action',a.kind,kinds.filter(k=>d.kind==='TREATMENT'||k!=='TREAT'),v=>action(i,j,b=>{
            if(v==='TREAT') delete b.phase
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
          {a.kind!=='TREAT'&&<label>Action timing<select className={control} value={a.phase??'ENTRY'}
            onChange={e=>action(i,j,b=>{if(e.target.value==='EXIT'){b.phase='EXIT';b.required=true}else delete b.phase})}>
            <option value="ENTRY">At stage entry</option><option value="EXIT">After required entry actions and the stage wait</option>
          </select></label>}
          {a.phase==='EXIT'&&<p>Finish this action before evaluation or transition. Any first-action delay begins when the exit actions open.</p>}
          <label><input type="checkbox" disabled={a.phase==='EXIT'} checked={a.required} onChange={e=>action(i,j,b=>{b.required=e.target.checked;if(!b.required&&b.repeat)b.repeat.missed="OUTSTANDING"})}/> Required</label>
          <label><input type="checkbox" checked={!!a.repeat} onChange={e=>action(i,j,b=>{b.repeat=e.target.checked?
            {count:2,interval:{amount:7,unit:'DAY'},anchor:'COMPLETION',missed:'OUTSTANDING'}:undefined})}/> Repeat this action</label>
          {a.repeat&&quantity('Occurrences',a.repeat.count,undefined,v=>action(i,j,b=>{b.repeat!.count=v}))}
          {a.repeat&&<>
            <label>Repeat from<select className={control} value={a.repeat.anchor}
              onChange={e=>action(i,j,b=>{b.repeat!.anchor=e.target.value==='SCHEDULE'?'SCHEDULE':'COMPLETION'})}>
              <option value="COMPLETION">Actual completion</option>
              {a.kind!=='TREAT'&&<option value="SCHEDULE">Previous scheduled date</option>}
            </select></label>
            <label>After a full interval without a record<select className={control} value={a.repeat.missed}
              onChange={e=>action(i,j,b=>{b.repeat!.missed=e.target.value==='REVIEW'?'REVIEW':'OUTSTANDING'})}>
              <option value="OUTSTANDING">Leave the occurrence outstanding</option>
              {a.required&&<option value="REVIEW">Hold for manager review</option>}
            </select></label>
            <p>{a.required?'All required occurrences must be resolved before leaving this stage.':'Any unfinished optional occurrence is superseded when the stage ends.'}</p>
          </>}
          {a.repeat&&delay('Interval',a.repeat.interval,v=>action(i,j,b=>{b.repeat!.interval=v}))}
          <label><input type="checkbox" checked={!!a.initial} onChange={e=>action(i,j,b=>{
            b.initial=e.target.checked?{amount:1,unit:'DAY'}:undefined})}/> Delay first action</label>
          {a.initial&&delay('First action delay',a.initial,v=>action(i,j,b=>{b.initial=v}))}
          {a.kind!=='TREAT'&&<label><input type="checkbox" checked={a.waivable}
            onChange={e=>action(i,j,b=>{b.waivable=e.target.checked})}/> Allow a manager to waive this milestone</label>}
          <button type="button" onClick={()=>stage(i,t=>{t.actions.splice(j,1)})}>Remove action</button>
        </div>)}
        <Button type="button" onClick={()=>stage(i,t=>t.actions.push({kind:'MANUAL',title:'Review',key:uid(),required:true,waivable:false,recommendedSubstrate:false}))}>Add action</Button>
      </details>
      <details><summary>Temporary settings · {s.care.length}</summary>
        {s.care.map((c,j)=><div key={j} className="py-2">{c.dimension.toLowerCase().replaceAll('_',' ')}
          {c.days?quantity('Days',c.days,'DAY',v=>stage(i,t=>{t.care[j].days=v})):
            c.dimension==='GUIDANCE'&&text('Guidance',c.text??'',v=>stage(i,t=>{t.care[j].text=v}))}
          {c.dimension==='PROFILE'&&<label>Inspection profile parameter<select className={control} value={c.reference??''}
            onChange={e=>stage(i,t=>{t.care[j].reference=e.target.value||undefined})}>
            <option value="">Choose a parameter</option>{d.parameters.filter(p=>p.required&&p.type==='PROFILE').map(p=>
              <option key={p.key} value={p.key}>{prose(p.label)}</option>)}</select></label>}
          {choice('Start',c.start,['ENTRY','AFTER_ACTIONS'],v=>stage(i,t=>{t.care[j].start=v as typeof c.start}))}
          <button type="button" onClick={()=>stage(i,t=>{t.care.splice(j,1)})}>Remove setting</button></div>)}
        <div className="flex flex-wrap gap-2">{(['WATERING','FERTILIZING','GENERAL_INSPECTION','PEST_INSPECTION','GUIDANCE','PROFILE'] as const)
          .filter(k=>!s.care.some(c=>c.dimension===k)).map(dimension=><Button type="button" key={dimension} onClick={()=>stage(i,t=>
            t.care.push({dimension,start:'ENTRY',...(dimension==='GUIDANCE'?{text:'Review moisture'}:dimension==='PROFILE'?{}:{days:7})}))}>Add {dimension.toLowerCase().replaceAll('_',' ')}</Button>)}</div>
      </details>
      <details><summary>Timing and transitions</summary>
        <label><input type="checkbox" checked={!!s.wait} onChange={e=>stage(i,t=>{t.wait=e.target.checked?{amount:1,unit:'DAY'}:undefined})}/> Wait before advancing</label>
        {s.wait&&delay('Minimum duration',s.wait,v=>stage(i,t=>{t.wait=v}))}
        {choice('Start clock at',s.anchor,['ENTRY','ACTIONS','ACTIVATION','DATE'],v=>stage(i,t=>{
          t.anchor=v as Stage['anchor'];delete t.dateParameter}))}
        {s.anchor==='DATE'&&<label>Start date parameter<select className={control} value={s.dateParameter??''}
          onChange={e=>stage(i,t=>{t.dateParameter=e.target.value||undefined})}>
          <option value="">Choose a date parameter</option>{d.parameters.filter(p=>p.required&&p.type==='DATE').map(p=>
            <option key={p.key} value={p.key}>{prose(p.label)}</option>)}</select></label>}
        {choice('Transition',s.evaluation?'EVALUATION':s.manual?'MANUAL':'AUTOMATIC',['AUTOMATIC','MANUAL','EVALUATION'],v=>stage(i,t=>{
          t.manual=v==='MANUAL'
          t.next=v==='EVALUATION'?undefined:t.next??'complete'
          t.evaluation=v==='EVALUATION'?{question:'Ready to advance?',photo:'OPTIONAL',answers:[
            {label:'Yes',to:'complete'},{label:'No',to:'complete'},{label:'Uncertain',to:'complete'}]}:undefined
        }))}
        {s.evaluation?<>{text('Question',s.evaluation.question,v=>stage(i,t=>{t.evaluation!.question=v}))}
          {canRepeat(d,s.key)&&<>
            <p>This evaluation can repeat indefinitely. Leave the interval blank to continue without a manager review.</p>
            <label>Manager review after this many answers, repeated at the same interval
              <input type="number" className={control} min={1} max={1000} value={s.evaluation.reviewEvery??''}
                onChange={e=>stage(i,t=>{t.evaluation!.reviewEvery=e.target.value?Number(e.target.value):undefined})}/>
            </label>
            <p>Review is required only if this accession returns to the question.</p>
          </>}
          {choice('Photo evidence',s.evaluation.photo,['NONE','OPTIONAL','REQUIRED'],v=>stage(i,t=>{t.evaluation!.photo=v as 'NONE'|'OPTIONAL'|'REQUIRED'}))}
          {s.evaluation.answers.map((a,j)=><div className="grid gap-2 sm:grid-cols-2" key={j}>
            {text('Answer',a.label,v=>stage(i,t=>{t.evaluation!.answers[j].label=v}))}
            {destination(a.to,v=>stage(i,t=>{t.evaluation!.answers[j].to=v}))}</div>)}</>:destination(s.next??'complete',v=>stage(i,t=>{t.next=v}))}
      </details>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="min-h-11 rounded-md border px-3" disabled={!i}
          aria-label={`Move earlier · stage ${i+1}`} onClick={()=>moveStage(i,-1)}>Move earlier</button>
        <button type="button" className="min-h-11 rounded-md border px-3" disabled={i===d.stages.length-1}
          aria-label={`Move later · stage ${i+1}`} onClick={()=>moveStage(i,1)}>Move later</button>
        <button type="button" className="min-h-11 rounded-md border px-3" disabled={d.stages.length===1}
          aria-label={`Remove stage ${i+1}`} onClick={()=>removeStage(i)}>Remove stage</button>
      </div>
    </Card>)}
    <Button type="button" disabled={d.stages.length>=50} onClick={()=>change(c=>{
      const key=uid()
      focusStage.current=key
      announce(`Added stage ${d.stages.length+1}.`)
      const last=c.stages.at(-1)!
      if(last.next==='complete') last.next=key
      c.stages.push({key,title:'New stage',actions:[],care:[],manual:true,anchor:'ENTRY',next:'complete'})
    })}>Add stage</Button></>}
    <Card><h2 className="font-serif text-xl">Earliest schedule · {zone}</h2>
      <p>Assumes immediate action and review. Branches and delays may extend the schedule.</p>
      <div className="my-3 grid gap-3">
        <label>Accession ID for simulation<input form="simulation-only" className={control} maxLength={160}
          placeholder="Leave blank for a hypothetical accession" value={accession} onChange={e=>setAccession(e.target.value)}/></label>
        <details><summary>Try other parameter values</summary>
          <p>These values affect only this preview. Clear a value to return to the draft default.</p>
          <div className="grid min-w-0 gap-2 sm:grid-cols-2">{d.parameters.map(p=>
            <ParameterValue key={p.key} parameter={{...p,default:test[p.key]??p.default}} options={options} preview
              change={value=>setTest(prev=>{
                const next={...prev}
                if(value===undefined) delete next[p.key]
                else next[p.key]=value
                return next
              })}/>)}</div>
          <Button type="button" onClick={()=>setTest({})}>Reset test values</Button>
        </details>
        <Button type="button" disabled={pending||!projection} onClick={review}>{pending?'Checking…':'Check references and conflicts'}</Button>
        <div aria-live="polite" className="break-words">
          {response?.error&&<p role="alert">{prose(response.error)}</p>}
          {response?.result&&<>
            <p className="font-semibold">Simulation · {response.result.subject}</p>
            {response.result.resolved.map((line,i)=><p key={i}>{prose(line)}</p>)}
            {response.recipePanel&&<section className="my-3 space-y-2 rounded-md border p-3">
              <h3 className="font-semibold">Recipe used for this simulation</h3>
              {response.recipePanel}
              <p>The reference dose describes a preparation. Individual applications are recorded separately.</p>
            </section>}
            {response.result.warnings.map((line,i)=><p key={i}>{prose(line)}</p>)}
            {!response.result.warnings.length&&<p>No conflicts detected in the checked settings.</p>}
            <p>Enrollment checks the current settings again.</p>
          </>}
        </div>
      </div>
      {message&&<p role="alert"  className="whitespace-pre-wrap break-words">{message}</p>}
      {projection&&!showSchedule&&<p>Check references and conflicts to see dates based on the current recipe.</p>}
      {projection&&showSchedule&&<div className="space-y-3 break-words">
        {d.kind==='TREATMENT'&&response?.result?.minimumDays!=null&&<p>Dates include the minimum elapsed interval from the reviewed recipe.</p>}
        <p>Minimum projected duration · {elapsed(start,projection.earliestCompletion)}</p>
        <p>Earliest projected completion · {formatDateTime(projection.earliestCompletion,zone)}</p>
        {projection.stages.map(s=><details key={s.key}>
          <summary>{prose(s.title)} · {formatDateTime(s.entry,zone)} → {formatDateTime(s.earliestExit,zone)}</summary>
          {s.care.map(c=><p key={c.dimension}>{c.dimension.toLowerCase().replaceAll('_',' ')} · {c.days?
            'every '+c.days+(c.days===1?' day':' days'):c.text??d.parameters.find(p=>p.key===c.reference)?.label}
            {c.start==='AFTER_ACTIONS'?' after required actions':' on entry'}</p>)}
          {s.milestones.map(m=><details key={m.key}><summary>{prose(m.title)} · {m.dates.length} projected</summary>
            <ol>{m.dates.map((date,index)=><li key={index}>{index+1} · {formatDateTime(date,zone)}</li>)}</ol></details>)}
          {s.branches?.map(a=><p key={a.label}>{prose(a.label)} → {title(a.to)}</p>)}
          {s.next&&<p>Continue to · {title(s.next)}</p>}
        </details>)}
      </div>}</Card>
    <input type="hidden" name="operation" value="SAVE"/><Button disabled={!editorDraftSchema.safeParse(d).success}>Save draft</Button>
  </form>
}
