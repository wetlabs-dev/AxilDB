import type { Definition, Stage } from './definition'
import { treatmentExample } from './starters'

// The editor writes ordinary stages. A delayed branch returns to a fresh
// assessment and never opens an application just because time has elapsed.
export function readinessStages(question='Is this accession ready for treatment?',days=1):Stage[]{
  return [
    {key:'readiness',title:'Assess before treatment',actions:[],care:[],anchor:'ENTRY',manual:false,
      evaluation:{question,photo:'OPTIONAL',answers:[
        {label:'Ready',to:'applications'},
        {label:'Not ready',to:'reassess'},
        {label:'Uncertain',to:'reassess'},
      ]}},
    {key:'reassess',title:'Wait before reassessment',actions:[],care:[],anchor:'ENTRY',manual:false,
      wait:{unit:'DAY',amount:days},next:'readiness'},
  ]
}

function structure(value:unknown){
  return JSON.stringify(value,(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)
    ?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b))):item)
}

// Never offer a simplified toggle that would discard advanced effects or routes.
export function ordinary(d:Definition){
  if(d.kind!=='TREATMENT') return false
  const offset=d.stages[0]?.key==='readiness'?2:0
  const followUp=d.stages.length===offset+2
  const action=d.stages[offset]?.actions[0]
  if(!action||action.initial&&(action.initial.unit!=='DAY'||typeof action.initial.amount!=='number')) return false
  const expected=treatmentExample(followUp)
  const template=expected.stages[0].actions[0]
  template.initial=action.initial
  template.instructions=action.instructions
  if(followUp&&d.stages[offset+1].evaluation)
    expected.stages[1].evaluation!.question=d.stages[offset+1].evaluation!.question
  if(offset){
    const days=d.stages[1]?.wait?.amount
    if(typeof days!=='number') return false
    expected.stages.unshift(...readinessStages(d.stages[0].evaluation?.question,days))
  }
  for(const item of expected.parameters) item.default=d.parameters.find(p=>p.key===item.key)?.default
  return structure(expected.stages)===structure(d.stages)&&structure(expected.parameters)===structure(d.parameters)
}
