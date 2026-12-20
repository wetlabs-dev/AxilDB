import { z } from 'zod'
import { evaluationLink } from '../protocols/evaluation'
import { evaluate } from './protocol-contracts'
import { change, id, scope, type Spec } from './care-review-spec'

const text = z.string(),
  optional = text.nullable(),
  number = z.number().int()
export const progress = scope.extend({ enrollmentId: id })
export const evidence = progress.extend({
  offset: number.min(0).max(1000000).default(0),
  limit: number.min(1).max(25).default(15),
})
const current = change.extend({ enrollmentId: id, version: number.positive() })
export const advance = current.extend({
  taskId: id,
  confirmManualStep: z
    .literal(true)
    .describe('Confirm only a manual checkpoint. This does not report physical work.'),
})
export const context = change.extend({
  ...evaluate.shape.protocolEvaluation.shape,
  photoId: id.optional(),
  observationId: id.optional(),
  noteLink: evaluationLink
    .optional()
    .describe('Current accession note created during this stage. Supply this or quarantineLink, or both.'),
  quarantineLink: evaluationLink.optional().describe('Currently active quarantine at the observation time.'),
})
export const inspections = current.extend({
  performedAt: z.iso.datetime({ offset: true }),
  checks: z
    .array(
      z.strictObject({
        taskId: id,
        kind: z.enum(['BLOOM_CHECK', 'PROPAGATION_CHECK']),
        physicallyChecked: z
          .literal(true)
          .describe('Only when the user reports performing this check at the stated time.'),
      })
    )
    .min(1)
    .max(2),
})

const obligation = z.strictObject({
  taskId: id,
  actionKey: text,
  kind: text,
  title: text,
  instructions: optional,
  phase: text,
  required: z.boolean(),
  occurrence: number,
  eligibleAt: text,
  dueAt: text,
  eligible: z.boolean(),
  target: optional,
  recurrence: z
    .strictObject({
      amount: number,
      unit: text,
      count: number,
      anchor: text,
      missed: text,
      deadline: optional,
    })
    .nullable(),
})
const result = z.strictObject({
  enrollmentId: id,
  version: number,
  plantInstanceId: id,
  revisionId: id,
  status: text,
  timezone: text,
  nextWakeAt: optional,
  blockedBy: optional,
  correctionStatus: optional,
  stage: z
    .strictObject({
      visitId: id,
      key: text,
      title: text,
      instructions: optional,
      enteredAt: text,
      anchorAt: optional,
      eligibleAt: optional,
      manual: z.boolean(),
      question: optional,
      photoRequirement: optional,
      reviewEvery: number.nullable(),
      destinations: z.array(z.strictObject({ answer: optional, key: text, title: text })),
    })
    .nullable(),
  tasks: z.array(obligation),
  careSources: z.array(z.strictObject({ id, dimension: text, setting: text, startsAt: text, policy: text })),
})
const links = z.strictObject({
  hasMore: z.boolean(),
  items: z.array(
    z.strictObject({
      evidenceId: id,
      taskId: id,
      visitId: id,
      actionKey: text,
      kind: text,
      occurrence: number,
      status: text,
      sourceType: text,
      sourceId: optional,
      photoId: optional,
      occurredAt: text,
    })
  ),
})
const workflow = [
  'plants.instances.read',
  'plants.definitions.read',
  'locations.read',
  'recipes.read',
  'products.read',
  'protocols.templates.read',
  'protocols.progress.read',
  'treatments.history.read',
]
const reads = [
  ...workflow,
  'substrates.list',
  'care.profiles.read',
  'care.schedule.read',
  'care.history.read',
  'care.inspections.read',
]
const role = 'GARDENER',
  group = 'campaigns-and-progress',
  control = 'enrollment-and-control'
export const specs: Spec[] = [
  {
    id: 'workflows.obligations.read',
    label: 'Read current workflow instructions, timing, destinations and care sources',
    input: progress,
    output: result,
    dependencies: reads,
    role,
    group,
  },
  {
    id: 'workflows.evidence.read',
    label: 'Read available evidence links and correction status without private reasons',
    input: evidence,
    output: links,
    dependencies: [
      ...workflow,
      'protocols.history.read',
      'care.history.read',
      'botany.blooms.read',
      'media.timeline.read',
    ],
    role,
    group,
  },
  {
    id: 'workflows.advance',
    label: 'one eligible manual checkpoint without recording physical work',
    input: advance,
    dependencies: [...reads, 'workflows.obligations.read'],
    role,
    group: control,
  },
  {
    id: 'workflows.context',
    label: 'a botanical evaluation linked to an accession note or active quarantine',
    input: context,
    dependencies: [
      ...reads,
      'workflows.obligations.read',
      'collection.notes.read',
      'health.quarantines.read',
      'botany.blooms.read',
      'media.timeline.read',
      'care.issues.read',
      'care.plans.read',
      'health.observations.read',
      'protocols.evaluate.preview',
      'protocols.evaluate.commit',
      'protocols.evidence.preview',
      'protocols.evidence.commit',
      'protocols.observation.preview',
      'protocols.observation.commit',
    ],
    role,
    group: control,
  },
  {
    id: 'workflows.inspections',
    label: 'a reported bloom or propagation check, or both, without inferring outcomes',
    input: inspections,
    dependencies: [
      ...reads,
      'workflows.obligations.read',
      'botany.blooms.read',
      'botany.propagations.read',
      'care.record.preview',
      'care.record.commit',
      'care.group.preview',
      'care.group.commit',
    ],
    role,
    group: control,
    confirm:
      'I confirm that I physically performed each listed inspection at the stated time. No outcome is implied.',
  },
]
