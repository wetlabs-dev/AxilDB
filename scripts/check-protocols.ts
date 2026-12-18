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
