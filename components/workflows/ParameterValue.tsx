import { cadenceActivities } from '@/lib/care-cadences'
import { treatmentApplicationMethods } from '@/lib/treatments'
import type { Definition } from '@/lib/protocols/definition'
import { formatTypography as prose } from '@/lib/typography'

export type Parameter=Definition['parameters'][number]
export type ReferenceOptions=Record<string,{id:string;name:string}[]>
export const parameterControl='ax-control rounded-md border p-2 min-w-0 w-full'

export function ParameterValue({parameter:p,options,change,preview}:{
  preview?:boolean;parameter:Parameter;options:ReferenceOptions;change?:(value:Parameter['default'])=>void
}){
  const numeric=['INTEGER','DECIMAL','DURATION'].includes(p.type)
  const items=options[p.type]??(p.type==='BOOLEAN'?[{id:'true',name:'Yes'},{id:'false',name:'No'}]:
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
