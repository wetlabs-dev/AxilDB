import { checkVolumes, measuredVolume } from '../lib/protocols/volumes'
import { followsApplication } from '../lib/protocols/progress'
import assert from 'node:assert/strict'
import { starters, treatmentExample } from '../lib/protocols/starters'
import { after, validateDefinition } from '../lib/protocols/definition'
import { simulate } from '../lib/protocols/simulate'

const start = new Date('2026-02-01T15:00:00Z')
const zone = 'America/New_York'
const [culture] = starters
assert.equal(starters.length,5)
assert.equal(simulate(culture,{},start,zone).earliestCompletion, '2026-05-24T14:00:00.000Z')
assert.equal(after(start,{ amount:112*24,unit:'HOUR' },{},zone).toISOString(), '2026-05-24T15:00:00.000Z')
assert.throws(() => simulate(treatmentExample(),{},start,zone), /Missing/)
const applications = simulate(treatmentExample(false),{ recipe: 'fixture' },start,zone).stages[0].milestones[0]
assert.deepEqual(applications.dates,['2026-02-01T15:00:00.000Z','2026-02-08T15:00:00.000Z','2026-02-15T15:00:00.000Z'])
const cycle = structuredClone(culture)
delete cycle.stages.find(s => s.key === 'recheck')!.wait
assert.throws(() => validateDefinition(cycle), /Cycles/)
const unreachable = structuredClone(culture)
unreachable.stages[0].next = 'complete'
assert.throws(() => validateDefinition(unreachable), /reachable/)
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
assert.equal(measuredVolume({}),null)
assert.equal(measuredVolume(null),null)
console.log('Exact measured totals, partial allocations, invalid quantities and historical unknowns passed')
