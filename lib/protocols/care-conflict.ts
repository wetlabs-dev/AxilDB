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

export function settingDescription(value:unknown){
  const setting=value as {interval?:number;text?:string;profile?:{name:string;version:number}}
  if(setting.interval) return setting.interval+(setting.interval===1?' day':' days')
  if(setting.text) return setting.text
  if(setting.profile) return setting.profile.name+' · revision '+setting.profile.version
  return 'Unavailable setting'
}
