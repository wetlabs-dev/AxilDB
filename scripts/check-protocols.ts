import { readinessStages, ordinary } from '../lib/protocols/regimen-editor'
import { requirements, acceptsReport, visitWorkload } from '../lib/protocols/requirements'
import { applicationDelay, postponedTime } from '../lib/protocols/treatment-timing'
import { checkVolumes, measuredVolume, checkBatchMeasurements } from '../lib/protocols/volumes'
import { followsApplication } from '../lib/protocols/progress'
import assert from 'node:assert/strict'
import { starters, treatmentExample } from '../lib/protocols/starters'
import { cadenceActivities } from '../lib/care-cadences'
import { treatmentApplicationMethods } from '../lib/treatments'
import { parameters, after, editorDraftSchema, validateDefinition } from '../lib/protocols/definition'
import { simulate } from '../lib/protocols/simulate'

const start = new Date('2026-02-01T15:00:00Z')
const zone = 'America/New_York'
const beforeFallback=new Date('2026-10-31T14:00:00Z')
assert.equal(after(beforeFallback,{amount:1,unit:'DAY'},{},zone).toISOString(),'2026-11-01T15:00:00.000Z')
assert.equal(after(beforeFallback,{amount:24,unit:'HOUR'},{},zone).toISOString(),'2026-11-01T14:00:00.000Z')
const [culture] = starters
assert.equal(starters.length,5)
// The editor and direct publication must agree on the source of a recipe.
const withAction=(action:object)=>validateDefinition({...culture,stages:[{
  key:'test',title:'Test',next:'complete',actions:[{key:'work',title:'Work',...action}]}]})
assert.doesNotThrow(()=>withAction({kind:'REPOT',recommendedSubstrate:true}))
assert.throws(()=>withAction({kind:'REPOT',recommendedSubstrate:true,reference:'recipe'}),/one substrate source/)
assert.throws(()=>withAction({kind:'WATER',recommendedSubstrate:true}),/only for repotting/)
assert.throws(()=>withAction({kind:'FERTILIZE',reference:'recipe'}),/does not support a reference/)
assert.throws(()=>withAction({kind:'MOVE'}),/required LOCATION/)
// Classification is descriptive. It cannot select another execution engine or
// move botanical deadlines, even when its text resembles a treatment label.
const baselineProjection=simulate(culture,{},start,zone)
for (const category of ['Acclimatization','Establishment','Propagation','Germination','Rehabilitation',
  'Quarantine','Dormancy','Environmental transition','Botanical evaluation','Other','Treatment','Local trial']){
  const classified=validateDefinition({...culture,category})
  assert.equal(classified.category,category)
  assert.equal(classified.kind,'BOTANICAL')
  assert.deepEqual(simulate(classified,{},start,zone).stages,baselineProjection.stages)
}
assert.throws(()=>validateDefinition({...culture,kind:'CUSTOM'}))
assert.throws(()=>validateDefinition({...culture,kind:'TREATMENT'}),/Treatment actions/)
assert.throws(()=>validateDefinition({...treatmentExample(),kind:'BOTANICAL'}),/Treatment actions/)
for(const change of [{waivable:true},{required:false},{phase:'EXIT'},
    {repeat:{...treatmentExample().stages[0].actions[0].repeat,anchor:'SCHEDULE'}}]){
  const unsafe=treatmentExample(false)
  Object.assign(unsafe.stages[0].actions[0],change)
  assert.throws(()=>validateDefinition(unsafe),/Treatment requires|Schedule treatments/)
}
console.log('Botanical classifications preserved scheduling and treatment validation rejected unsafe type combinations')
assert(requirements(culture).some(s=>s.includes('indefinitely')))
for(const reviewEvery of [0,1.5,1001]){
  assert.throws(()=>validateDefinition({...culture,stages:culture.stages.map(s=>s.evaluation?
    {...s,evaluation:{...s.evaluation,reviewEvery}}:s)}))
}
assert.throws(()=>validateDefinition({...culture,stages:culture.stages.map(s=>s.evaluation?{...s,manual:true}:s)}),/manual transition/)
assert.equal(acceptsReport('VENT'),true)
for(const kind of ['TREAT','MOVE','WATER','PHOTO','MANUAL','unknown']) assert.equal(acceptsReport(kind),false)
assert(requirements(culture).some(line=>line.includes('physical milestones')))
assert(requirements(treatmentExample()).some(line=>line.includes('actual treatment application')))
assert(!requirements(treatmentExample()).includes('Record watering.'))
const unfinished = editorDraftSchema.parse({...culture,category:'',description:'',outcome:''})
assert.throws(()=>validateDefinition(unfinished))
assert.equal(validateDefinition({...culture,applicability:'Young plants',estimatedDays:120}).estimatedDays,120)
assert.throws(()=>editorDraftSchema.parse({...culture,estimatedDays:-1}))
assert.throws(()=>editorDraftSchema.parse({...culture,name:''}))
assert.equal(simulate(culture,{},start,zone).earliestCompletion, '2026-05-24T14:00:00.000Z')
assert.equal(after(start,{ amount:112*24,unit:'HOUR' },{},zone).toISOString(), '2026-05-24T15:00:00.000Z')
assert.throws(() => simulate(treatmentExample(),{},start,zone), /Missing/)
const applications = simulate(treatmentExample(false),{ recipe: 'fixture' },start,zone).stages[0].milestones[0]
const [series,followUp]=treatmentExample().stages
assert.deepEqual(visitWorkload(series,{count:3},68),{required:3,optional:0,totalRequired:204,totalOptional:0})
assert.deepEqual(visitWorkload(followUp,{},68),{required:1,optional:0,totalRequired:68,totalOptional:0})
const optionalObservation={...culture.stages[0].actions[0],kind:'OBSERVE' as const,required:false}
assert.deepEqual(visitWorkload({...culture.stages[0],manual:true,actions:[optionalObservation]}, {}, 2),
  {required:1,optional:1,totalRequired:2,totalOptional:2})
assert.deepEqual(applications.dates,['2026-02-01T15:00:00.000Z','2026-02-08T15:00:00.000Z','2026-02-15T15:00:00.000Z'])
const cycle = structuredClone(culture)
delete cycle.stages.find(s => s.key === 'recheck')!.wait
assert.throws(() => validateDefinition(cycle), /Cycles/)
const unreachable = structuredClone(culture)
unreachable.stages[0].next = 'complete'
assert.throws(() => validateDefinition(unreachable), /reachable/)
const invalidRoute = structuredClone(culture)
invalidRoute.stages[0].next = 'missing_stage'
const noCompletion = structuredClone(culture)
for (const stage of noCompletion.stages) {
  if (stage.next === 'complete') stage.next = 'recheck'
  for (const answer of stage.evaluation?.answers ?? []) {
    if (answer.to === 'complete') answer.to = 'recheck'
  }
}
for (const [draft, message] of [
  [invalidRoute, /Unknown transition destination/],
  [noCompletion, /completion must be reachable/],
  [cycle, /Cycles require a delay/],
  [unreachable, /reachable/],
] as const) {
  assert.throws(() => validateDefinition(draft), message)
  assert.throws(() => simulate(draft, {}, start, zone), message)
}
const original = structuredClone(culture)
const projection = simulate(culture, { retry: 1 }, start, zone)
assert.deepEqual(culture, original)
assert.equal(projection.stages.length, culture.stages.length)
assert.equal(new Set(projection.stages.map(stage => stage.key)).size, culture.stages.length)
const retry = projection.stages.find(stage => stage.key === 'recheck')!
assert.equal(retry.next, 'ready')
assert.ok(Date.parse(retry.earliestExit) > Date.parse(retry.entry))
assert.throws(() => simulate(culture, { initial_water: 0 },start,zone))
assert.throws(() => simulate(culture, { extra: true },start,zone))
assert.throws(() => validateDefinition({...culture, execute: 'unsupported'}))
console.log('Protocol structure, delayed loop, projection, DST and treatment timing passed')

const repeated=treatmentExample()
repeated.stages[1].evaluation!.answers[0].to=repeated.stages[0].key
assert.throws(()=>validateDefinition(repeated),/repeats the application/)
const bypass=treatmentExample()
const entry=structuredClone(bypass.stages[1])
entry.key='entry'
entry.evaluation!.answers[0].to=bypass.stages[0].key
bypass.stages.unshift(entry)
assert.throws(()=>validateDefinition(bypass),/skips the required/)

import { checkPreparation, reviewedDose } from '../lib/protocols/concentration'
const reference = {defaultDoseAmount:null,defaultDoseUnit:null,defaultWaterVolumeMl:1000,products:[{amount:1,unit:'ML'}]}
const scaled = {doseAmount:0.3,doseUnit:'ML',waterVolumeMl:300}
checkPreparation(reference,scaled)
assert.throws(()=>reviewedDose({...reference,defaultWaterVolumeMl:null}))
assert.throws(()=>reviewedDose({...reference,defaultDoseAmount:2,defaultDoseUnit:'ML'}))
assert.throws(()=>reviewedDose({...reference,products:[]}))
assert.throws(()=>checkPreparation(reference,{...scaled,doseAmount:Infinity}))
assert.throws(()=>checkPreparation(reference,{...scaled,doseAmount:0.3001}))

import { sharedInspection } from '../lib/protocols/shared-care'
const common = {enrollmentId:'a',kind:'PEST_CHECK',title:'Check pests',timezone:zone,dueAt:start}
const other = {...common,enrollmentId:'b'}
assert(sharedInspection([common,other]))
for (const mismatch of [common,{...other,kind:'HEALTH_CHECK'},{...other,instructions:'Inspect roots'},
  {...other,stageInstructions:'Check undersides'},{...other,dueAt:new Date(+start+86400000)}]) {
  assert(!sharedInspection([common,mismatch]))
}

const assessment={ordinal:2,observedAt:start}
assert(!followsApplication(assessment,null))
assert(!followsApplication(assessment,{ordinal:3,appliedAt:start}))
assert(!followsApplication(assessment,{ordinal:2,appliedAt:new Date(+start+1)}))
assert(followsApplication(assessment,{ordinal:1,appliedAt:start}))

const portions=[{plantInstanceId:'one',individualVolumeMl:0.1},{plantInstanceId:'two',individualVolumeMl:0.2}]
assert.equal(checkVolumes(portions,0.3).size,2)
assert.throws(()=>checkVolumes(portions,0.29))
assert.throws(()=>checkVolumes([...portions,{plantInstanceId:'three'}],0.3))
assert.throws(()=>checkVolumes([portions[0],portions[0]],1))
assert.throws(()=>checkVolumes(portions,null))
for(const amount of [0,-1,Infinity,NaN]) assert.throws(()=>checkVolumes([{plantInstanceId:'one',individualVolumeMl:amount}],10))
{
  const fd=new FormData()
  const portions=(ids=['one','two'])=>checkBatchMeasurements(fd,ids,{doseAmount:0.3,doseUnit:'ML',waterVolumeMl:300})
  fd.set('doseAmount:one','0.1')
  fd.set('individualVolumeMl:two','200')
  assert.deepEqual([...portions().doses],[['one',0.1]])
  assert.deepEqual([...portions().volumes],[['two',200]])
  assert.throws(()=>portions(['one','two','three']),/unmeasured/)
  fd.set('individualVolumeMl:one','100')
  assert.equal(portions().volumes.size,2)
  fd.set('individualVolumeMl:one','99')
  assert.throws(()=>portions(),/concentration/)
  fd.delete('individualVolumeMl:one')
  fd.set('doseAmount:one','0.1001')
  assert.throws(()=>portions(),/preparation/)
  fd.set('doseAmount:one','0.1')
  assert.throws(()=>portions(['two']),/selected/)
  fd.append('doseAmount:one','0.1')
  assert.throws(()=>portions(),/Duplicate/)
  for(const value of ['0','-1','not measured','Infinity']){
    fd.set('doseAmount:one',value)
    assert.throws(()=>portions(),/positive/)
  }
}
assert.equal(measuredVolume({}),null)
assert.equal(measuredVolume(null),null)
console.log('Exact measured totals, partial allocations, invalid quantities and historical unknowns passed')

const beforeDST=new Date('2026-03-04T15:00:00Z')
const acrossDST=simulate(treatmentExample(),{recipe:'fixture'},beforeDST,zone,7)
assert.equal(acrossDST.stages[0].milestones[0].dates[1],'2026-03-11T15:00:00.000Z')
assert.equal(applicationDelay(beforeDST,new Date('2026-03-05T04:59:00Z'),zone),0)
assert.equal(applicationDelay(beforeDST,new Date('2026-03-05T05:00:00Z'),zone),1)
console.log('Local date review and minimum elapsed treatment interval across daylight saving passed')

// Reference existence and collection boundaries are checked separately in the database.
const parameterCases = [
  ['INTEGER',0,1.2,{min:0,max:5}],['DECIMAL',0.125,-1,{min:0,unit:'mL'}],
  ['DURATION',2,0,{unit:'HOUR'}],['BOOLEAN',false,'false',{}],
  ['DATE','2028-02-29','2027-02-29',{}],['DATETIME','2027-02-01T12:30:00-05:00','2027-02-01T12:30:00',{}],
  ['CHOICE','East','North',{choices:['East','West']}],['TEXT','A',' ',{}],
  ['INSTRUCTIONS','Inspect the roots.','',{}],['ACTIVITY',cadenceActivities[0].activity,'unsupported',{}],
  ['METHOD',treatmentApplicationMethods[0],'unsupported',{}],
  ...['SUBSTRATE','TREATMENT','LOCATION','PROFILE'].map(type=>[type,'fixture_1','https://invalid.example',{}] as const),
] as const
const sample=(spec:object)=>validateDefinition({name:'Test',kind:'BOTANICAL',description:'Test',category:'Test',outcome:'Test',
  stages:[{key:'one',title:'Review',manual:true,next:'complete'}],parameters:[{key:'input',label:'Input',...spec}]})
for(const [type,valid,invalid,options] of parameterCases){
  const def=sample({type,...options})
  assert.throws(()=>parameters(def,{}),/Missing/)
  assert.throws(()=>parameters(def,{input:invalid}),/Invalid/)
  assert.deepEqual(parameters(def,{input:valid}),{input:valid})
  assert.deepEqual(parameters(sample({type,...options,required:false}),{}),{})
  assert.deepEqual(parameters(sample({type,...options,default:valid}),{}),{input:valid})
}
for(const spec of [{type:'INTEGER',min:1.1,max:1.9},{type:'DURATION',unit:'DAY',max:0},
  {type:'TEXT',max:4},{type:'BOOLEAN',choices:['Yes']}]) assert.throws(()=>sample(spec))
console.log('All 15 parameter types, defaults, omissions and impossible bounds passed')

assert.throws(()=>postponedTime('2026-11-01T01:30','America/New_York'),/unambiguous/)
assert.throws(()=>postponedTime('2026-03-08T02:30','America/New_York'),/unambiguous/)
assert.equal(postponedTime('2026-03-08T03:30','America/New_York').toISOString(),'2026-03-08T07:30:00.000Z')


for(const followUp of [false,true]){
  const schedule=treatmentExample(followUp)
  assert(ordinary(schedule))
  schedule.stages.unshift(...readinessStages('Is the plant ready?',3))
  const saved=validateDefinition(JSON.parse(JSON.stringify(schedule)))
  assert(ordinary(saved))
  const projected=simulate(saved,{recipe:'fixture'},start,zone,7)
  assert.equal(projected.stages.find(stage=>stage.key==='applications')!.milestones[0].dates.length,3)
  saved.stages[0].evaluation!.answers[1].to='applications'
  assert(!ordinary(saved))
  saved.stages[0].evaluation!.answers[1].to='complete'
  assert.throws(()=>validateDefinition(saved),/skips the required application/)
}
console.log('Treatment assessments with and without follow-up preserve conditional routes and cannot bypass applications')

// Each gate uses its own origin, even when an earlier stage delayed entry.
const timingDefinition={
  kind:'BOTANICAL',name:'Timing',category:'Trial',description:'Calendar gates',outcome:'Review',
  parameters:[{key:'selected',type:'DATE',label:'Selected date'}],
  stages:[
    {key:'first',title:'Wait',wait:{unit:'DAY',amount:2},next:'second'},
    {key:'second',title:'Activation',anchor:'ACTIVATION',wait:{unit:'DAY',amount:3},next:'third'},
    {key:'third',title:'Calendar',anchor:'DATE',dateParameter:'selected',wait:{unit:'DAY',amount:1},next:'fourth'},
    {key:'fourth',title:'Observe',anchor:'ACTIONS',actions:[
      {key:'check',title:'Check',kind:'OBSERVE',initial:{unit:'HOUR',amount:12}},
      {key:'later',title:'Optional',kind:'OBSERVE',required:false,initial:{unit:'DAY',amount:5}}
    ],wait:{unit:'HOUR',amount:24},next:'complete'}
  ]
}
const calendarTrial=(selected:string)=>simulate(timingDefinition,{selected},beforeDST,zone)
assert.deepEqual(calendarTrial('2026-03-08').stages.map(s=>s.earliestExit),[
  '2026-03-06T15:00:00.000Z','2026-03-07T15:00:00.000Z',
  '2026-03-09T04:00:00.000Z','2026-03-10T16:00:00.000Z'
])
assert.equal(calendarTrial('2026-03-01').stages[2].earliestExit,'2026-03-07T15:00:00.000Z')
assert.throws(()=>calendarTrial('2026-02-29'),/Selected date/)
console.log('Activation, entry, calendar and required-action gates across a clock change passed')
