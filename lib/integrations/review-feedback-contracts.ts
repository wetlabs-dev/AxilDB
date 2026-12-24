import { z } from 'zod'
import { id, lookup, page, patch, type Spec } from './care-review-spec'
import { proposal } from './intelligence-contracts'
import { decisions, jobStatuses } from '../curator-research'

const date = z.iso.datetime()
export const outcome = z.enum(['HELPFUL', 'INEFFECTIVE', 'UNCERTAIN'])
export const feedback = patch.extend({ outcome })
export const trace = lookup.extend(page)

const recordKind = z.enum(['ISSUE', 'DEFINITION', 'CARE_EVENT', 'GUIDE_RECORD', 'CURATOR_JOB'])
export const evidence = patch.extend({ recordKind, recordId: id })
const common = { id, plantInstanceId: id }
const target = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('EVIDENCE'), id, recordKind, recordedAt: date }),
  z.strictObject({
    kind: z.literal('GUIDE'),
    id,
    dimension: z.enum(['temperature', 'humidity']),
    min: z.number(),
    max: z.number(),
  }),
  z.strictObject({ kind: z.literal('OVERRIDE_SET'), ...common, ...proposal.shape.cadence.unwrap().shape }),
  z.strictObject({
    kind: z.literal('OVERRIDE_CLEARED'),
    ...common,
    activity: proposal.shape.cadence.unwrap().shape.activity,
  }),
  z.strictObject({ kind: z.literal('WATCH_ENDED'), ...common }),
  z.strictObject({ kind: z.literal('RESEARCH_JOB'), id }),
])

// The approved association must survive expiry of the preview and receipt payload.
export const link = z.strictObject({
  version: z.literal(1),
  definitionId: id,
  approvedAt: date,
  committedAt: date,
  target,
})

export const decision = z.enum(['ACCEPTED', 'DISMISSED', 'SNOOZED', 'REVIEW'])
const actor = z.enum(['self', 'other', 'unknown'])
export const proposalStatus = z.enum(decisions)
const reference = z.strictObject({ id, status: proposalStatus, updatedAt: date })
export const jobStatus = z.enum(jobStatuses)
const result = z.strictObject({
  id,
  definitionId: id,
  topic: proposal.shape.topic,
  updatedAt: date,
  review: z.strictObject({
    status: z.enum([...decision.options, 'CONFLICT']),
    decidedAt: date.nullable(),
    reviewer: actor,
  }),
  implementation: z.strictObject({
    execution: z.enum(['NONE', 'REFERRED', 'COMMITTED', 'QUEUED_FOR_RESEARCH', 'EVIDENCE_LINKED']),
    approvedAt: date.nullable(),
    committedAt: date.nullable(),
    target: z.union([target, z.strictObject({ kind: z.literal('CADENCE_PROPOSAL'), id })]).nullable(),
    result: z
      .enum(['NONE', 'CURRENT', 'CHANGED', 'UNAVAILABLE', 'PROPOSAL', 'JOB'])
      .describe(
        'Current configuration or linked records only. No conclusion about physical care or effectiveness.'
      ),
    jobStatus: jobStatus.nullable(),
    proposals: z.array(reference).max(25),
    hasMoreProposals: z.boolean(),
  }),
  latestFeedback: outcome.nullable(),
  feedback: z.array(z.strictObject({ id, outcome, reviewer: actor, recordedAt: date })).max(100),
  hasMore: z.boolean(),
})
const base = ['plants.instances.read', 'plants.definitions.read', 'intelligence.recommendations.read']
export const specs: Spec[] = [
  {
    id: 'intelligence.recommendations.evidence',
    role: 'MANAGER',
    group: 'research-and-recommendations',
    label: 'link an existing record as evidence for accepted advice without certifying completion',
    input: evidence,
    dependencies: [...base, 'intelligence.recommendations.trace'],
    confirm:
      'I verified this record belongs to the recommendation. Linking it does not confirm completion or effectiveness.',
  },
  {
    id: 'intelligence.recommendations.trace',
    role: 'GARDENER',
    group: 'research-and-recommendations',
    label:
      'Trace one recommendation, its browser decision, separately authorized target and feedback revisions',
    input: trace,
    output: result,
    dependencies: base,
  },
  {
    id: 'intelligence.recommendations.feedback',
    role: 'GARDENER',
    group: 'research-and-recommendations',
    label:
      'record feedback on one accepted recommendation without recording care or confirming implementation',
    input: feedback,
    dependencies: [...base, 'intelligence.recommendations.trace'],
  },
]
