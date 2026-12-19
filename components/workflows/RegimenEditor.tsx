import type { Definition } from '@/lib/protocols/definition'
import { formatDateTime } from '@/lib/time'
import { formatTypography as prose } from '@/lib/typography'
import { Card } from '@/components/ui'
import { parameterControl as control,ParameterValue,type ReferenceOptions } from './ParameterValue'

export function ordinary(d:Definition){
  if(d.kind!=='TREATMENT'||d.stages.length!==2) return false
  const [series,review]=d.stages
  const a=series.actions[0]
  return series.actions.length===1&&a.kind==='TREAT'&&a.reference==='recipe'&&
    (!a.initial||a.initial.unit==='DAY'&&typeof a.initial.amount==='number')&&
    a.repeat?.anchor==='COMPLETION'&&typeof a.repeat.count==='object'&&a.repeat.count.parameter==='count'&&
    a.repeat.interval.unit==='DAY'&&typeof a.repeat.interval.amount==='object'&&a.repeat.interval.amount.parameter==='interval'&&
    series.anchor==='ACTIONS'&&series.wait?.unit==='DAY'&&typeof series.wait.amount==='object'&&series.wait.amount.parameter==='follow_up'&&
    !series.manual&&series.next===review.key&&!!review.evaluation&&review.evaluation.answers.every(a=>a.to==='complete')&&
    !review.wait&&!review.actions.length&&!d.stages.some(s=>s.care.length)&&d.parameters.length===4
}

export function RegimenEditor({d,change,options,dates,zone}:{
  d:Definition;change:(apply:(copy:Definition)=>void)=>void;options:ReferenceOptions;dates:string[];zone:string
}){
  const a=d.stages[0].actions[0]
  const recipe=d.parameters.find(p=>p.key==='recipe')?.default
  const initial=typeof a.initial?.amount==='number'?a.initial.amount:0
  return <Card className="space-y-3 break-words">
    <h2 className="font-serif text-xl">Treatment schedule</h2>
    <p>Confirm each interval against the product label. Missing defaults must be supplied before enrollment.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      {d.parameters.map((p,i)=><ParameterValue key={p.key} parameter={p} options={options}
        change={v=>change(c=>{c.parameters[i].default=v})}/>)}
      <label>Days before first application<input className={control} type="number" min={0} max={3650}
        value={initial} onChange={e=>change(c=>{const n=Number(e.target.value)
          c.stages[0].actions[0].initial=n?{unit:'DAY',amount:n}:undefined})}/></label>
      <label>Follow-up question<input className={control} maxLength={160} value={d.stages[1].evaluation!.question}
        onChange={e=>change(c=>{c.stages[1].evaluation!.question=e.target.value})}/></label>
    </div>
    <p>{initial?'First application after the selected delay.':'First application eligible at activation.'} Repeat intervals start at each recorded application. Follow-up starts after the last recorded application.</p>
    <p>The selected recipe determines the application method and dose or concentration. Use Check references and conflicts below to review the formulation and dates. Review the current label before applying.</p>
    <label className="block">Application instructions and reasons to stop early
      <textarea className={control} maxLength={2000} value={a.instructions??''}
        onChange={e=>change(c=>{c.stages[0].actions[0].instructions=e.target.value||undefined})}/></label>
    <p>Stopping early requires a separate pause or cancellation. Instructions do not trigger automatic changes.</p>
    {recipe&&dates.length>0&&<div><h3 className="font-semibold">Projected applications</h3>
      <ol>{dates.map((date,i)=><li key={i}>{i+1} · {formatDateTime(date,zone)}</li>)}</ol></div>}
    <p>{prose(d.stages[1].evaluation!.question)} · {d.stages[1].evaluation!.answers.map(v=>prose(v.label)).join(' · ')}</p>
  </Card>
}
