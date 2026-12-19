import type { Action, Definition } from './definition'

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
  PHOTO:'Add an accession photo.',
  TREAT:'Record the actual treatment application against the linked plan.',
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
      if(stage.evaluation.photo==='REQUIRED') needs.add('Provide a photo of this accession for evaluation.')
    }
    if(stage.care.length) needs.add('Review temporary care settings before enrollment.')
  }
  return [...needs]
}
