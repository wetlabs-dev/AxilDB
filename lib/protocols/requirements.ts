import { quantityOf, type Action, type Definition, type Stage, type Values } from './definition'

// Count one visit only. Other branches may never be visited, and a human
// evaluation can send the same accession through a stage more than once.
export function visitWorkload(stage:Stage,values:Values,selected:number){
  let required=Number(!!(stage.evaluation||stage.manual))
  let optional=0
  for(const action of stage.actions){
    const count=action.repeat?quantityOf(action.repeat.count,values):1
    if(action.required) required+=count
    else optional+=count
  }
  return {required,optional,totalRequired:required*selected,totalOptional:optional*selected}
}

// Only actions without a separate domain record use the physical report path.
export const reportKinds = ['DEFLASK','RINSE','PLANT','VENT','UNCOVER','OBSERVE'] as const satisfies readonly Action['kind'][]
export function acceptsReport(kind:string):kind is typeof reportKinds[number] {
  return reportKinds.some(value=>value===kind)
}

const records:Record<Exclude<Action['kind'],typeof reportKinds[number]>,string> = {
  MANUAL:'Confirm the manual decision. This does not record physical care.',
  MOVE:'Record a move to the specified destination.',
  REPOT:'Record completed repotting.',
  WATER:'Record watering.',
  FERTILIZE:'Record fertilizer application.',
  HEALTH_CHECK:'Record a health inspection.',
  PEST_CHECK:'Record a pest inspection.',
  BLOOM_CHECK:'Record a bloom inspection.',
  PROPAGATION_CHECK:'Record a propagation inspection.',
  PHOTO:'Add an accession photo.',
  TREAT:'Record the actual treatment application against the linked plan.',
}

// Check reachability even while a draft has missing destinations.
export function canRepeat(definition:Definition,key:string){
  const stages=new Map(definition.stages.map(s=>[s.key,s]))
  const seen=new Set<string>()
  function returns(from:string):boolean{
    const stage=stages.get(from)
    if(!stage||seen.has(from)) return false
    seen.add(from)
    const destinations=stage.evaluation?.answers.map(a=>a.to)??[stage.next]
    return destinations.some(to=>!!to&&(to===key||returns(to)))
  }
  return returns(key)
}

export function requirements(definition:Definition){
  const needs = new Set<string>()
  for(const stage of definition.stages){
    for(const action of stage.actions){
      needs.add(acceptsReport(action.kind)
        ? 'Report physical milestones only after they occur and confirm the time.'
        : records[action.kind])
      if(action.waivable) needs.add('Only a manager can waive an eligible action.')
    }
    if(stage.manual) needs.add('Confirm stage progression manually.')
    if(stage.evaluation){
      needs.add('Submit an evaluation to choose the next stage.')
      if(canRepeat(definition,stage.key)){
        needs.add('Repeated evaluations can continue indefinitely.')
        if(stage.evaluation.reviewEvery) needs.add('A manager must review recurring evaluations at the configured interval.')
      }
      if(stage.evaluation.photo==='REQUIRED') needs.add('Provide a photo of this accession for evaluation.')
    }
    if(stage.care.length) needs.add('Review temporary care settings before enrollment.')
  }
  return [...needs]
}
