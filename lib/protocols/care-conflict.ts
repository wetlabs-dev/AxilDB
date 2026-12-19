import { quantityOf,type Stage,type Values } from './definition'
import { digest } from './store'

export function compareSetting(c:Stage['care'][number],values:Values,references:Record<string,unknown>|undefined,
  existing:{dimension:string;value:unknown}[]){
  const profile=references?.[c.reference!]
  const value=c.days?{interval:quantityOf(c.days,values),unit:'DAY'}:c.text?{text:c.text}:{profileId:values[c.reference!],profile}
  const conflict=existing.some(r=>(c.dimension==='PROFILE'&&r.dimension.endsWith('_INSPECTION'))||
    (c.dimension.endsWith('_INSPECTION')&&r.dimension==='PROFILE')||
    (r.dimension===c.dimension&&digest(r.value)!==digest(value)))
  return {value,conflict}
}
