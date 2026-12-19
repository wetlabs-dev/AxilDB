import { useRef } from 'react'
import { readinessStages } from '@/lib/protocols/regimen-editor'
import { treatmentExample } from '@/lib/protocols/starters'
import type { Definition } from '@/lib/protocols/definition'
import { formatDateTime } from '@/lib/time'
import { formatTypography as prose } from '@/lib/typography'
import { Card } from '@/components/ui'
import { parameterControl as control,ParameterValue,type ReferenceOptions } from './ParameterValue'

export function RegimenEditor({d,change,options,dates,zone}:{
  d:Definition;change:(apply:(copy:Definition)=>void)=>void;options:ReferenceOptions;dates:string[];zone:string
}){
  const index=d.stages[0].key==='readiness'?2:0
  const before=index?d.stages[0].evaluation:undefined
  const after=d.stages[index+1]?.evaluation
  const savedBefore=useRef<Definition['stages']|null>(null)
  const savedAfter=useRef<{question:string;days:Definition['parameters'][number]['default']}|null>(null)
  const a=d.stages[index].actions[0]
  const recipe=d.parameters.find(p=>p.key==='recipe')?.default
  const initial=typeof a.initial?.amount==='number'?a.initial.amount:0
  return <Card className="space-y-3 break-words">
    <h2 className="font-serif text-xl">Treatment schedule</h2>
    <p>Confirm each interval against the product label. Missing defaults must be supplied before enrollment.</p>
    <label className="block"><input type="checkbox" checked={!!before} onChange={event=>{
      const enabled=event.target.checked
      change(c=>{
        if(enabled) c.stages.unshift(...(savedBefore.current??readinessStages()))
        else savedBefore.current=c.stages.splice(0,2)
      })
    }}/> Require an assessment before treatment</label>
    {before&&<fieldset className="grid gap-2 rounded-md border p-3">
      <legend>Before treatment</legend>
      <label>Readiness question<input className={control} value={before.question} maxLength={160}
        onChange={event=>change(c=>{c.stages[0].evaluation!.question=event.target.value})}/></label>
      <label>Days before reassessment<input type="number" min={1} max={3650} className={control}
        value={Number(d.stages[1].wait!.amount)||''}
        onChange={event=>change(c=>{c.stages[1].wait!.amount=Number(event.target.value)})}/></label>
      <p>Only Ready opens the application schedule. Not ready and Uncertain require another assessment after the wait. Pause or cancel if treatment should stop.</p>
    </fieldset>}
    <label className="block"><input type="checkbox" checked={!!after} onChange={event=>{
      const enabled=event.target.checked
      change(c=>{
        const series=c.stages[index]
        if(enabled){
          const example=treatmentExample()
          const review=example.stages[1]
          const interval=example.parameters.find(p=>p.key==='follow_up')!
          if(savedAfter.current){
            review.evaluation!.question=savedAfter.current.question
            interval.default=savedAfter.current.days
          }
          c.parameters.push(interval)
          c.stages.push(review)
          series.next=review.key
          series.wait=example.stages[0].wait
          series.anchor='ACTIONS'
        }else{
          savedAfter.current={question:c.stages.pop()!.evaluation!.question,days:c.parameters.pop()!.default}
          series.next='complete'
          delete series.wait
          series.anchor='ENTRY'
        }
      })
    }}/> Require a follow-up evaluation</label>
    <div className="grid gap-3 sm:grid-cols-2">
      {d.parameters.map((p,i)=><ParameterValue key={p.key} parameter={p} options={options}
        change={v=>change(c=>{c.parameters[i].default=v})}/>)}
      <label>Days before first application<input className={control} type="number" min={0} max={3650}
        value={initial} onChange={e=>change(c=>{const n=Number(e.target.value)
          c.stages[index].actions[0].initial=n?{unit:'DAY',amount:n}:undefined})}/></label>
      {after&&<label>Follow-up question<input className={control} maxLength={160} value={after.question}
        onChange={e=>change(c=>{c.stages[index+1].evaluation!.question=e.target.value})}/></label>}
    </div>
    <p>{before?'The first application delay starts after a Ready assessment.':initial?'First application after the selected delay.':'First application eligible at activation.'} Repeat intervals start at each recorded application. {after?'Follow-up starts after the last recorded application.':'The last recorded application ends this regimen. Its outcome remains unknown until observed.'}</p>
    <p>The selected recipe determines the application method and dose or concentration. Use Check references and conflicts below to review the formulation and dates. Review the current label before applying.</p>
    <label className="block">Application instructions and reasons to stop early
      <textarea className={control} maxLength={2000} value={a.instructions??''}
        onChange={e=>change(c=>{c.stages[index].actions[0].instructions=e.target.value||undefined})}/></label>
    <p>Stopping early requires a separate pause or cancellation. Instructions do not trigger automatic changes.</p>
    {recipe&&dates.length>0&&<div><h3 className="font-semibold">Projected applications</h3>
      <ol>{dates.map((date,i)=><li key={i}>{i+1} · {formatDateTime(date,zone)}</li>)}</ol></div>}
    {after&&<p>{prose(after.question)} · {after.answers.map(v=>prose(v.label)).join(' · ')}</p>}
  </Card>
}
