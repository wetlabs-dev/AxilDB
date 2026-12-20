import { z } from 'zod'
import { change, id, page, scope, text, type Spec } from './care-review-spec'
import { enroll as selection } from './review-therapy-contracts'

const str = z.string(),
  version = z.number().int().positive()
const index = scope.extend(page)
export const campaigns = index.extend({ campaignId: id.optional(), protocolId: id.optional() })
export const members = index.extend({ campaignId: id })
export const assignees = index
export const enroll = selection.omit({ singlePlan: true })
const targets = z.array(z.strictObject({ id, version })).min(1).max(25)
export const decision = change.extend({ campaignId: id, targets, reason: text.max(1000) })
export const assign = decision.extend({ membershipId: id.nullable() })
const result = (row: z.ZodObject) => z.strictObject({ items: z.array(row), hasMore: z.boolean() })
const card = z.strictObject({
  campaignId: id,
  title: str,
  createdAt: z.iso.datetime(),
  protocolId: id,
  revisionId: id,
  revision: version,
  values: selection.shape.values,
  enrolled: z.number().int(),
  archived: z.boolean(),
})
const member = z.strictObject({
  id,
  version,
  plantInstanceId: id,
  plantId: str,
  revisionId: id,
  status: str,
  stage: str.nullable(),
  endedAt: z.iso.datetime().nullable(),
  activatedAt: z.iso.datetime().nullable(),
  assignment: z.enum(['unassigned', 'eligible', 'unavailable']),
  membershipId: id.nullable(),
})
const picker = z.strictObject({ membershipId: id, label: str, role: str })
const base = [
  'plants.instances.read',
  'plants.definitions.read',
  'locations.read',
  'recipes.read',
  'products.read',
  'protocols.templates.read',
  'protocols.progress.read',
  'protocols.campaigns.read',
  'treatments.history.read',
  'care.profiles.read',
  'substrates.list',
]
const progress = [...base, 'workflows.campaigns.read']
const manage = [
  ...progress,
  'workflows.campaigns.members',
  'protocols.control.preview',
  'protocols.control.commit',
]
const gardener = { role: 'GARDENER', group: 'campaigns-and-progress' } as const
const manager = { role: 'MANAGER', group: 'enrollment-and-control' } as const
export const specs: Spec[] = [
  {
    ...gardener,
    id: 'workflows.campaigns.read',
    label: 'Find botanical campaigns with their original published revision, parameters and enrollment count',
    input: campaigns,
    output: result(card),
    dependencies: base,
  },
  {
    ...gardener,
    id: 'workflows.campaigns.members',
    label:
      'List independent botanical campaign enrollments with their current stage, assignment and decision version',
    input: members,
    output: result(member),
    dependencies: progress,
  },
  {
    ...manager,
    id: 'workflows.members.read',
    label: 'Find eligible collection members by role and short code for Workflow responsibility',
    input: assignees,
    output: result(picker),
    dependencies: ['collections.read'],
  },
  {
    ...gardener,
    group: 'enrollment-and-control',
    id: 'workflows.campaigns.enroll',
    label:
      'enroll up to 100 botanical accessions selected by ID, definition, location or tag with reviewed exclusions',
    input: enroll,
    dependencies: [
      ...progress,
      'collection.tags.read',
      'care.schedule.read',
      'protocols.enroll.preview',
      'protocols.enroll.commit',
    ],
  },
  {
    ...gardener,
    group: 'enrollment-and-control',
    id: 'workflows.campaigns.pause',
    label: 'pause up to 25 active botanical enrollments in one campaign',
    input: decision,
    dependencies: manage,
  },
  {
    ...manager,
    id: 'workflows.campaigns.cancel',
    label: 'cancel up to 25 open botanical enrollments in one campaign',
    input: decision,
    dependencies: manage,
  },
  {
    ...manager,
    id: 'workflows.campaigns.assign',
    label: 'assign responsibility for up to 25 botanical enrollments or clear it with a null membership ID',
    input: assign,
    dependencies: [...manage, 'workflows.members.read'],
  },
]
