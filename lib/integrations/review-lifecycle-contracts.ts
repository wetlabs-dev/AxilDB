import { z } from 'zod'
import { type Spec, id, patch, text } from './care-review-spec'
import { accession, bloom, propagate, propagation, promote as cultivar } from './botanical-contracts'

const status = z.enum(['PENDING', 'SUCCESS', 'PARTIAL', 'FAILED'])
const date = z.iso.datetime()
const observation = { reportedByUser: z.literal(true) }
export const create = propagate.extend({
  childInstanceType: z.enum(['MOTHER', 'PROPAGATION', 'SEED', 'CORM', 'TISSUE_CULTURE']),
  successStatus: status,
  notes: text.optional(),
  reason: text,
})
export const correct = patch.extend({
  ...observation,
  plantInstanceId: id,
  method: propagate.shape.method.optional(),
  occurredAt: date.optional(),
  successStatus: status.optional(),
  notes: text.optional(),
})
const milestoneDates = z
  .strictObject({
    propagationDate: date,
    sownAt: date,
    germinatedAt: date,
    cormStartedAt: date,
    deflaskedAt: date,
    establishedAt: date,
    propagationEstablishedAt: date,
  })
  .partial()
export const milestoneCorrection = patch.extend({ ...observation, fields: milestoneDates })
export const milestoneData = z.object({
  before: milestoneDates,
  after: milestoneDates,
  reason: text,
})
export const establish = patch.extend(observation)
export const revert = establish.extend({ observation: text })
export const promote = cultivar.extend({
  expectedUpdatedAt: date,
  reason: text,
  assessed: z.literal(true),
  authority: text.max(200).optional(),
  description: text.optional(),
  taxonomicAuthorityId: id.optional(),
  cultivarRegistrationNumber: text.max(100).optional(),
})
const pagination = {
  after: id.optional(),
  limit: z.number().int().min(1).max(25).default(10),
}
export const history = accession.extend(pagination)
export const lineage = history.extend({
  direction: z.enum(['ancestors', 'descendants', 'both']).default('both'),
})
export const corrections = history.extend({ eventId: id })
function page<T extends z.core.$ZodType>(item: T) {
  return z.strictObject({ items: z.array(item), nextAfter: id.nullable() })
}
const details = { notes: z.string().nullable() }
const event = propagation.extend(details)
export const revision = event.pick({
  date: true,
  method: true,
  successStatus: true,
  notes: true,
  updatedAt: true,
})
export const correctionData = z.object({
  before: revision,
  after: revision,
  reason: z.string(),
})
const sports = page(
  z.strictObject({
    id,
    propagationEventId: id,
    propagatedTrue: z.boolean(),
    generationNumber: z.number(),
    createdAt: date,
    ...details,
  })
).extend({
  sportStatus: z.string(),
  isSportCandidate: z.boolean(),
  sportDescription: z.string().nullable(),
  updatedAt: date,
})
const role = 'GARDENER'
const group = 'propagation-and-lineage'
const instances = ['plants.instances.read']
const plants = [...instances, 'plants.definitions.read', 'locations.read', 'botany.accessions.read']
const parents = [...plants, 'botany.propagations.read', 'botany.lineage.read']
const evidence = [...parents, 'botany.sports.read']
const sport = 'sports-and-cultivars'
const confirm = 'I confirm the reported facts, dates and observations are accurate.'
export const specs: Spec[] = [
  {
    id: 'lifecycle.lineage.read',
    label: 'Page through direct lineage events and notes. Follow recorded plant IDs to continue the graph.',
    role,
    group,
    input: lineage,
    output: page(event),
    dependencies: parents,
  },
  {
    id: 'lifecycle.corrections.read',
    label: 'Read reviewed propagation corrections and prior values',
    role,
    group,
    input: corrections,
    output: page(correctionData.extend({ id, createdAt: date })),
    dependencies: [...parents, 'lifecycle.lineage.read'],
  },
  {
    id: 'lifecycle.propagate',
    label: 'Record propagation with explicit offspring type, outcome and optional notes',
    role,
    group,
    input: create,
    dependencies: [...evidence, 'botany.propagations.preview', 'botany.propagations.commit'],
    confirm,
  },
  {
    id: 'lifecycle.propagation.correct',
    label: 'Correct a propagation event without changing its parent or child links',
    role,
    group,
    input: correct,
    dependencies: [...evidence, 'lifecycle.lineage.read', 'lifecycle.corrections.read'],
    confirm,
  },
  {
    id: 'lifecycle.milestones.history',
    label: 'Read development date corrections, reasons and previous values',
    role,
    group,
    input: history,
    output: page(milestoneData.extend({ id, createdAt: date })),
    dependencies: parents,
  },
  {
    id: 'lifecycle.milestones.correct',
    label: 'Correct existing development dates. Specify paired establishment dates together.',
    role,
    group,
    input: milestoneCorrection,
    dependencies: [...parents, 'lifecycle.milestones.history', 'care.queue.read'],
    confirm,
  },
  {
    id: 'lifecycle.establish',
    label: 'Mark a propagation established from local day 14 and stop propagation checks',
    role,
    group,
    input: establish,
    dependencies: [...parents, 'care.queue.read'],
    confirm,
  },
  {
    id: 'lifecycle.blooms.read',
    label: 'Read individual flowering events with notes',
    role,
    group: 'flowering',
    input: history,
    output: page(bloom.extend(details)),
    dependencies: [...instances, 'botany.blooms.read'],
  },
  {
    id: 'lifecycle.sports.read',
    label: 'Read sport descriptions and stability observations with notes',
    role,
    group: sport,
    input: history,
    output: sports,
    dependencies: evidence,
  },
  {
    id: 'lifecycle.revert',
    label: 'Record observed sport reversion and retain stability evidence',
    role,
    group: sport,
    input: revert,
    dependencies: [...evidence, 'lifecycle.sports.read'],
    confirm,
  },
  {
    id: 'lifecycle.promote',
    label: 'Promote a personally assessed sport with optional recorded registration details',
    role,
    group: sport,
    input: promote,
    dependencies: [
      ...evidence,
      'lifecycle.sports.read',
      'botany.cultivars.preview',
      'botany.cultivars.commit',
      'botany.definitions.registration',
      'collection.authorities.read',
      'plants.taxonomy.read',
    ],
  },
]
