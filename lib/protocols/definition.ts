import { z } from 'zod'
import { addCalendarDays, dateInputValue, parseDateLocal } from '../time'
import { treatmentApplicationMethods } from '../treatments'
import { cadenceActivities } from '../care-cadences'

const key = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/).refine(v => !Object.hasOwn(Object.prototype, v))
const label = z.string().trim().min(1).max(160)
const note = z.string().trim().min(1).max(2000)
const value = z.union([z.string().max(2000), z.boolean(), z.number().finite()])
const parameter = z.strictObject({
  key, label, required: z.boolean().default(true),
  type: z.enum(['INTEGER','DECIMAL','DURATION','DATE','DATETIME','BOOLEAN','CHOICE','TEXT','INSTRUCTIONS',
    'ACTIVITY','TREATMENT','METHOD','SUBSTRATE','PROFILE','LOCATION']),
  unit: label.optional(), min: z.number().optional(), max: z.number().optional(),
  choices: z.array(label).min(2).max(20).optional(), default: value.optional(),
})
const quantity = z.union([z.number().int().positive().max(3650), z.strictObject({ parameter: key })])
const delay = z.strictObject({ amount: quantity, unit: z.enum(['DAY','HOUR']) })
const action = z.strictObject({
  key, title: label, instructions: note.optional(),
  kind: z.enum(['DEFLASK','RINSE','PLANT','VENT','UNCOVER','MOVE','REPOT','WATER','FERTILIZE',
    'PEST_CHECK','HEALTH_CHECK','BLOOM_CHECK','PROPAGATION_CHECK','TREAT','PHOTO','OBSERVE','MANUAL']),
  phase: z.enum(['ENTRY','EXIT']).optional(),
  required: z.boolean().default(true), waivable: z.boolean().default(false),
  reference: key.optional(), recommendedSubstrate: z.boolean().default(false),
  initial: delay.optional(),
  repeat: z.strictObject({
    interval: delay, count: quantity, anchor: z.enum(['COMPLETION','SCHEDULE']),
    missed: z.enum(['OUTSTANDING','REVIEW']),
  }).optional(),
})
const contribution = z.strictObject({
  dimension: z.enum(['WATERING','FERTILIZING','GENERAL_INSPECTION','PEST_INSPECTION','GUIDANCE','PROFILE']),
  days: quantity.optional(), text: note.optional(), reference: key.optional(),
  start: z.enum(['ENTRY','AFTER_ACTIONS']).default('ENTRY'),
})
const evaluation = z.strictObject({
  reviewEvery: z.number().int().min(1).max(1000).optional(),
  question: label, photo: z.enum(['NONE','OPTIONAL','REQUIRED']).default('OPTIONAL'),
  answers: z.array(z.strictObject({ label, to: key })).min(2).max(10),
})
// One open visit per enrollment, one pending occurrence per action.
export const maxOpenEnrollments=21
const actionsPerStage=20
const settingsPerStage=6
export const maxPendingActions=maxOpenEnrollments*actionsPerStage
export const maxActiveSettings=maxOpenEnrollments*settingsPerStage
const stage = z.strictObject({
  key, title: label, instructions: note.optional(),
  actions: z.array(action).max(actionsPerStage).default([]),
  care: z.array(contribution).max(settingsPerStage).default([]),
  wait: delay.optional(), anchor: z.enum(['ENTRY','ACTIONS','ACTIVATION','DATE']).default('ENTRY'),
  dateParameter: key.optional(), evaluation: evaluation.optional(),
  manual: z.boolean().default(false), next: key.optional(),
})
export const definitionSchema = z.strictObject({
  kind: z.enum(['BOTANICAL','TREATMENT']), name: label, description: note, category: label,
  outcome: note, applicability: note.optional(), estimatedDays: z.number().int().positive().max(36500).optional(),
  parameters: z.array(parameter).max(50).default([]), stages: z.array(stage).min(1).max(50),
})
// Keep editor state renderable while allowing unfinished metadata and graph links.
export const editorDraftSchema = definitionSchema.extend({
  category: z.string().max(160),
  description: z.string().max(2000),
  outcome: z.string().max(2000),
})
export type Definition = z.infer<typeof definitionSchema>
export type Stage = Definition['stages'][number]
export type Action = Stage['actions'][number]
export type Values = Record<string, z.infer<typeof value>>
export type Delay = z.infer<typeof delay>
type Parameter = Definition['parameters'][number]

function unique(values: string[], subject: string) {
  if (new Set(values).size !== values.length) throw Error('Duplicate ' + subject)
}

function validateValue(p: Parameter, input: Values[string]) {
  const v = value.parse(input)
  const limits = (n: number) => n >= (p.min ?? -Infinity) && n <= (p.max ?? Infinity)
  function valid() {
    switch (p.type) {
      case 'INTEGER': case 'DURATION':
        return typeof v === 'number' && Number.isSafeInteger(v) && limits(v) && (p.type !== 'DURATION' || v > 0)
      case 'DECIMAL': return typeof v === 'number' && limits(v)
      case 'BOOLEAN': return typeof v === 'boolean'
      case 'DATE': return z.iso.date().safeParse(v).success
      case 'DATETIME': return z.iso.datetime({ offset: true }).safeParse(v).success
      case 'CHOICE': return typeof v === 'string' && p.choices?.includes(v)
      case 'ACTIVITY': return cadenceActivities.some(a => a.activity === v)
      case 'METHOD': return treatmentApplicationMethods.some(m => m === v)
      case 'INSTRUCTIONS': return typeof v === 'string' && !!v.trim()
      case 'TEXT': return label.safeParse(v).success
      default: return typeof v === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(v)
    }
  }
  if (!valid()) throw Error('Invalid value for ' + p.label)
  return v
}

export function parameters(def: Definition, supplied: unknown): Values {
  const input = z.record(key, value).parse(supplied)
  const result: Values = {}
  for (const k of Object.keys(input)) if (!def.parameters.some(p => p.key === k)) throw Error('Unknown parameter')
  for (const p of def.parameters) {
    const v = input[p.key] ?? p.default
    if (v !== undefined) result[p.key] = validateValue(p, v)
    else if (p.required) throw Error('Missing ' + p.label)
  }
  return result
}

export function quantityOf(q: z.infer<typeof quantity>, values: Values) {
  const n = typeof q === 'number' ? q : values[q.parameter]
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 3650) throw Error('Invalid interval or count')
  return n
}

export function after(at: Date, wait: Delay | undefined, values: Values, zone: string) {
  if (!wait) return at
  const n = quantityOf(wait.amount, values)
  if (wait.unit === 'HOUR') return new Date(at.getTime() + n * 3600000)
  const date = addCalendarDays(at, n, zone)
  date.setUTCMilliseconds(at.getUTCMilliseconds())
  return date
}

// Repeat from each prior calendar instant so DST handling matches the projection.
export function scheduledOccurrence(first:Date,occurrence:number,interval:Delay,values:Values,zone:string){
  if(!Number.isInteger(occurrence)||occurrence<1||occurrence>100) throw Error('Invalid occurrence')
  let date=first
  for(let i=1;i<occurrence;i++) date=after(date,interval,values,zone)
  return date
}

export function routes(stage: Stage) {
  return stage.evaluation?.answers.map(answer => answer.to) ?? [stage.next!]
}

export function validateDefinition(raw: unknown): Definition {
  const def = definitionSchema.parse(raw)
  unique(def.parameters.map(p => p.key), 'parameter')
  unique(def.stages.map(s => s.key), 'stage')
  const stages = new Map(def.stages.map(s => [s.key, s]))
  if (stages.has('complete')) throw Error('The completion key is reserved.')
  for (const p of def.parameters) {
    if ((p.min ?? -Infinity) > (p.max ?? Infinity)) throw Error('Invalid parameter bounds')
    if (p.type === 'INTEGER' || p.type === 'DURATION') {
      for(const bound of [p.min,p.max]){
        if(bound!==undefined&&(!Number.isSafeInteger(bound)||(p.type==='DURATION'&&bound<1)))
          throw Error('Use whole-number limits and positive durations for '+p.label)
      }
    } else if(p.type!=='DECIMAL'&&(p.min!==undefined||p.max!==undefined)){
      throw Error('Only numeric parameters accept bounds.')
    }
    if(p.type!=='CHOICE'&&p.choices) throw Error('Only choice parameters accept a list of choices.')
    if (p.type === 'DURATION' && !['DAY','HOUR'].includes(p.unit ?? '')) throw Error('Duration requires a unit')
    if (p.type === 'CHOICE' && !p.choices) throw Error('Supply answer choices')
    if (p.choices) unique(p.choices, 'choice')
    if (p.default !== undefined) validateValue(p, p.default)
  }
  function reference(id: string | undefined, type: string) {
    const p = def.parameters.find(v => v.key === id)
    if (!p || !p.required || p.type !== type) throw Error('Missing required ' + type + ' parameter')
    return p
  }
  function check(q?: z.infer<typeof quantity>, unit?: string) {
    if (!q || typeof q === 'number') return
    const p = reference(q.parameter, unit ? 'DURATION' : 'INTEGER')
    if (p.unit !== unit && unit) throw Error('Mismatched duration units')
    if ((p.min ?? 0) < 1 || (p.max ?? Infinity) > 3650) throw Error('Supply positive bounded interval parameters')
  }
  let treatments = 0
  for (const s of def.stages) {
    if (Boolean(s.evaluation) === Boolean(s.next)) throw Error('Choose a next stage or evaluation branches')
    if (s.manual && s.evaluation) throw Error('Choose either a manual transition or an evaluation')
    if (s.evaluation) {
      unique(s.evaluation.answers.map(a => a.label.toLowerCase()), 'answer')
      if (!s.evaluation.answers.some(a => a.label.toLowerCase() === 'uncertain')) throw Error('Include an uncertain result')
    }
    if (s.anchor === 'DATE') reference(s.dateParameter, 'DATE')
    if (s.anchor === 'ACTIONS' && !s.actions.some(a => a.required&&a.phase!=='EXIT')) throw Error('Missing required anchor action')
    check(s.wait?.amount, s.wait?.unit)
    unique(s.actions.map(a => a.key), 'milestone')
    unique(s.care.map(c => c.dimension), 'care dimension')
    if(s.care.some(c=>c.dimension==='PROFILE')&&s.care.some(c=>c.dimension.endsWith('_INSPECTION')))
      throw Error('Choose a profile or individual inspection intervals.')
    for (const c of s.care) {
      if(Number(!!c.days)+Number(!!c.text)+Number(!!c.reference)!==1) throw Error('Supply one setting per dimension.')
      if (c.dimension === 'GUIDANCE') {
        if (!c.text) throw Error('Missing guidance')
      } else if (c.dimension === 'PROFILE') reference(c.reference, 'PROFILE')
      else {
        if (!c.days) throw Error('Missing care interval')
        check(c.days, 'DAY')
      }
    }
    for (const a of s.actions) {
      if(a.phase==='EXIT'&&(!a.required||a.kind==='TREAT'))
        throw Error('Exit actions must be required. Schedule treatments from stage entry.')
      if (a.recommendedSubstrate && (a.kind !== 'REPOT' || a.reference))
        throw Error('Use the recommended substrate only for repotting and choose just one substrate source.')
      if (a.reference && !['MOVE','REPOT','TREAT'].includes(a.kind))
        throw Error('This action does not support a reference parameter.')
      if (a.kind === 'TREAT') {
        treatments++
        reference(a.reference, 'TREATMENT')
        if (a.waivable || !a.required || a.repeat?.anchor === 'SCHEDULE') throw Error('Treatment requires actual application timing')
      }
      if (a.kind === 'MOVE') reference(a.reference, 'LOCATION')
      if (a.kind === 'REPOT' && !a.recommendedSubstrate) reference(a.reference, 'SUBSTRATE')
      check(a.initial?.amount, a.initial?.unit)
      if (a.repeat) {
        if(!a.required&&a.repeat.missed==='REVIEW') throw Error('Only required recurring actions can hold a stage for review.')
        check(a.repeat.count)
        check(a.repeat.interval.amount, a.repeat.interval.unit)
        const max = typeof a.repeat.count === 'number' ? a.repeat.count : reference(a.repeat.count.parameter,'INTEGER').max
        if (!max || max > 100) throw Error('Limit an action to 100 occurrences')
      }
    }
    for (const to of routes(s)) if (to !== 'complete' && !stages.has(to)) throw Error('Unknown transition destination')
  }
  if ((def.kind === 'TREATMENT') !== (treatments > 0)) throw Error('Treatment actions require a treatment protocol')
  const seen = new Set<string>()
  function walk(k: string) {
    if (seen.has(k)) return
    seen.add(k)
    if (k !== 'complete') routes(stages.get(k)!).forEach(walk)
  }
  walk(def.stages[0].key)
  if (seen.size !== stages.size + 1) throw Error('Every stage and completion must be reachable')
  if(treatments){
    if(treatments!==1) throw Error('Use exactly one application series per regimen.')
    const checked=new Set<string>()
    function verifySeries(key:string,applied:boolean){
      if(key==='complete'){
        if(!applied) throw Error('A branch skips the required application series.')
        return
      }
      const stage=stages.get(key)!
      const records=stage.actions.some(a=>a.kind==='TREAT')
      if(applied&&records) throw Error('A branch repeats the application series.')
      const state=String(applied)+':'+key
      if(checked.has(state)) return
      checked.add(state)
      for(const dest of routes(stage)) verifySeries(dest,applied||records)
    }
    verifySeries(def.stages[0].key,false)
  }
  const exit = new Set(['complete'])
  for (let i = 0; i < stages.size; i++) for (const s of def.stages)
    if (routes(s).some(k => exit.has(k))) exit.add(s.key)
  if (exit.size !== seen.size) throw Error('A branch cannot reach completion')
  const done = new Set<string>()
  function immediate(k: string, path: Set<string>) {
    if (done.has(k) || k === 'complete') return
    if (path.has(k)) throw Error('Cycles require a delay from actual stage entry')
    const s = stages.get(k)!
    if (s.wait && ['ENTRY','ACTIONS'].includes(s.anchor)) return
    path.add(k)
    routes(s).forEach(to => immediate(to,path))
    path.delete(k)
    done.add(k)
  }
  for (const s of def.stages) immediate(s.key,new Set())
  return def
}

export function anchorDate(s: Stage, entry: Date, activation: Date, last: Date, values: Values, zone: string) {
  if (s.anchor === 'ACTIVATION') return activation
  if (s.anchor === 'ACTIONS') return last
  if (s.anchor !== 'DATE') return entry
  const v = String(values[s.dateParameter!])
  const date = parseDateLocal(v, zone)
  if (!date || dateInputValue(date, zone) !== v) throw Error('Invalid anchor date')
  return date
}
