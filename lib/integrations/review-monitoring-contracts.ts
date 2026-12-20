import { z } from 'zod'
import { monitor } from './intelligence-contracts'
import { frequency, pause } from '../collection-watch-contracts'
import { scope, change, id, type Spec } from './care-review-spec'

const digest = z.string().regex(/^[a-f0-9]{64}$/)
const amount = z.number().int().nonnegative()
const observation = {
  revision: amount,
  digest: digest.nullable(),
  count: amount.nullable(),
  configurationRevision: amount,
}
const status = z.strictObject({
  ...observation,
  version: digest,
  frequency,
  status: z.enum(['UNCONFIGURED', 'WATCHING', 'PAUSED', 'TRIGGERED']),
  pausedBecause: pause.nullable(),
  timezone: z.string(),
  preferenceTimezone: z.string(),
  nextCheck: z.iso.datetime().nullable(),
  lastCheck: z.iso.datetime().nullable(),
})
export const history = scope.extend({
  beforeId: id.optional(),
  limit: z.number().int().min(1).max(50).default(20),
})
const log = z.strictObject({
  items: z.array(
    z.strictObject({
      ...observation,
      id,
      at: z.iso.datetime(),
      action: z.enum(['WATCH_SCHEDULE', 'WATCH_CHANGE', 'WATCH_PAUSE']),
      previousFrequency: frequency.nullable(),
      frequency: frequency.nullable(),
      timezone: z.string().nullable(),
      pausedBecause: pause.nullable(),
    })
  ),
  nextBeforeId: id.nullable(),
})
export const configure = change.extend({ frequency, expectedVersion: digest })
const common = { role: 'GARDENER', group: 'watches-and-monitoring' } as const
const sources = [
  'intelligence.attention.read',
  'plants.instances.read',
  'plants.definitions.read',
  'care.inspections.read',
  'care.issues.read',
  'locations.read',
  'botany.sports.read',
]
const deps = [...sources, 'intelligence.schedule.read']
export const specs: Spec[] = [
  {
    ...common,
    id: 'intelligence.monitor.read',
    label: 'Read the last on-demand attention check and threshold for this connection without running a check',
    input: scope,
    output: z.strictObject({ state: monitor.nullable() }),
    dependencies: sources,
  },
  {
    ...common,
    id: 'intelligence.schedule.read',
    label:
      'Read your scheduled checks for open issues and missing placements, including the last digest and next check',
    input: scope,
    output: status,
    dependencies: sources,
  },
  {
    ...common,
    id: 'intelligence.schedule.history',
    label: 'Read your collection watch changes, schedule edits and pauses',
    input: history,
    output: log,
    dependencies: deps,
  },
  {
    ...common,
    id: 'intelligence.schedule.configure',
    label: 'change your scheduled collection checks or turn them off, separately from on-demand thresholds',
    input: configure,
    dependencies: deps,
  },
]
