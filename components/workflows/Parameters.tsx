import { Button } from '@/components/ui'
import { ParameterValue,parameterControl as control,type Parameter,type ReferenceOptions } from './ParameterValue'
import type { Definition } from '@/lib/protocols/definition'
import { formatTypography as prose } from '@/lib/typography'

const types:Parameter['type'][]=['DURATION','INTEGER','DECIMAL','DATE','DATETIME','BOOLEAN','CHOICE','TEXT','INSTRUCTIONS',
  'ACTIVITY','METHOD','TREATMENT','SUBSTRATE','LOCATION','PROFILE']
function fresh(type:Parameter['type'],key:string,label:string):Parameter{
  const base={key,label,type,required:true}
  if(type==='DURATION') return {...base,unit:'DAY',min:1,max:3650,default:7}
  if(type==='INTEGER') return {...base,min:1,max:100,default:2}
  if(type==='CHOICE') return {...base,choices:['First choice','Second choice']}
  return base
}
export function Parameters({definition:d,change,options}:{
  definition:Definition;change:(edit:(copy:Definition)=>void)=>void;options:ReferenceOptions
}){
  return <>
    <p className="text-sm">Use a named value in multiple stages. Changing a label preserves its connections.</p>
    {d.parameters.map((p,i)=>{
      const edit=(values:Partial<Parameter>)=>change(c=>Object.assign(c.parameters[i],values))
      const bound=(v?:number|{parameter:string})=>typeof v==='object'&&v.parameter===p.key
      const used=d.stages.some(s=>s.dateParameter===p.key||bound(s.wait?.amount)||
        s.care.some(c=>c.reference===p.key||bound(c.days))||s.actions.some(a=>a.reference===p.key||
          bound(a.initial?.amount)||bound(a.repeat?.count)||bound(a.repeat?.interval.amount)))
      return <details key={p.key} className="border-b py-3">
        <summary>{prose(p.label)||'Unnamed parameter'} · {p.type.toLowerCase()} · {p.required?'required':'optional'}</summary>
        <div className="grid gap-3 pt-3 sm:grid-cols-2">
          <label>Parameter label<input className={control} maxLength={160} value={p.label} onChange={e=>edit({label:e.target.value})}/></label>
          <label>Value type<select disabled={used} className={control} value={p.type}
            onChange={e=>change(c=>{c.parameters[i]=fresh(e.target.value as Parameter['type'],p.key,p.label)})}>
            {types.map(t=><option key={t} value={t}>{t.toLowerCase()}</option>)}</select></label>
          {['INTEGER','DECIMAL'].includes(p.type)&&<label>Measurement unit (optional)<input className={control} maxLength={160}
            value={p.unit??''} onChange={e=>edit({unit:e.target.value||undefined})}/></label>}
          {p.type==='DURATION'&&<label>Unit<select className={control} disabled={used} value={p.unit} onChange={e=>edit({unit:e.target.value})}>
            <option value="DAY">Days</option><option value="HOUR">Hours</option></select></label>}
          {['INTEGER','DURATION','DECIMAL'].includes(p.type)&&(['min','max'] as const).map(k=>
            <label key={k}>{k==='min'?'Minimum':'Maximum'}<input type="number" className={control} step={p.type==='DECIMAL'?'any':1}
              value={p[k]??''} onChange={e=>edit({[k]:e.target.value===''?undefined:Number(e.target.value)})}/></label>)}
          {p.type==='CHOICE'&&<label>Choices, one per line<textarea className={control} value={p.choices?.join('\n')??''}
            onChange={e=>edit({choices:e.target.value.split('\n')})}/></label>}
          <ParameterValue parameter={p} options={options} change={v=>edit({default:v})}/>
          <label><input type="checkbox" disabled={used} checked={p.required} onChange={e=>edit({required:e.target.checked})}/> Required at enrollment</label>
          {used?<p>Disconnect this parameter from its stages before changing its type or removing it.</p>:
            <Button type="button" onClick={()=>change(c=>c.parameters.splice(i,1))}>Remove parameter</Button>}
        </div>
      </details>
    })}
    <Button type="button" disabled={d.parameters.length>=50} onClick={()=>change(c=>c.parameters.push(
      fresh('DURATION','key_'+crypto.randomUUID().replaceAll('-',''),'New parameter')))}>Add parameter</Button>
  </>
}
