import { z } from 'zod'
import { husbandrySections } from '../husbandry'
import { change, id, page, patch, scope, text, type Spec } from './care-review-spec'

export const browse = scope.extend({ id: id.optional(), ...page })
const count = z.number().int().nonnegative()
const date = z.iso.datetime().nullable()
const status = z.strictObject({
  id,
  updatedAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  expiresAt: date,
  status: z.string(),
  plantCount: count,
  linkActive: z.boolean(),
})
const sheets = z.strictObject({
  hasMore: z.boolean(),
  items: z.array(
    status.extend({
      startsAt: date,
      mode: z.string(),
      taskCount: count,
      pending: count,
      completed: count,
      skipped: count,
    })
  ),
})
const exhibits = z.strictObject({
  hasMore: z.boolean(),
  items: z.array(
    status.extend({
      audience: z.enum(['PUBLIC', 'UNLISTED']),
      publishedAt: date,
      revokedAt: date,
    })
  ),
})

const selection = change.extend({
  plantInstanceIds: z
    .array(id)
    .min(1)
    .max(20)
    .describe('Ordered, distinct active accessions. No automatic additions.'),
  title: z.string().trim().min(1).max(120),
})
const sectionKeys = husbandrySections.map((entry) => entry.key)
export const checklist = selection.extend({
  mode: z.enum(['CARE_SHEET', 'WEEKLY_CHECKLIST']),
  sections: z
    .array(z.enum(sectionKeys as [string, ...string[]]))
    .min(1)
    .max(sectionKeys.length),
  instructions: text
    .optional()
    .describe('Visible to collection viewers. Omit contact details, credentials and private notes.'),
  from: z.iso.date().optional().describe('Checklist only. First local day, today or later.'),
  through: z.iso
    .date()
    .optional()
    .describe('Checklist only. Last local day, at most 20 days from today.'),
  taskTypes: z
    .array(z.enum(['WATER', 'PEST_CHECK', 'HEALTH_CHECK', 'PROPAGATION_CHECK', 'BLOOM_CHECK']))
    .max(5)
    .default([])
    .describe(
      'Current scheduled tasks only. Excludes condition follow-ups, treatments, private reminders and conflicts.'
    ),
  onlyKeys: z
    .array(z.string().min(1).max(250))
    .min(1)
    .max(50)
    .optional()
    .describe('Optional subset of queue keys matching these types and dates.'),
  customTasks: z
    .array(z.strictObject({ plantInstanceId: id, title: z.string().trim().min(1).max(150) }))
    .max(12)
    .default([])
    .describe('Undated instructions for selected accessions, shown only on this checklist.'),
})
export const draft = selection.extend({
  description: text.optional().describe('Proposed exhibit text. Omit private details.'),
  expiresAt: z.iso.datetime().optional(),
})
export const revoke = patch

const common = { role: 'GARDENER', group: 'documents-and-exports' } as const
const exhibit = { role: 'GARDENER', group: 'exhibit-sharing' } as const
const source = ['plants.instances.read', 'plants.definitions.read']
const care = [...source, 'care.queue.read', 'locations.read']
export const specs: Spec[] = [
  {
    ...common,
    id: 'documents.checklists.read',
    label: 'Read care sheet and sitter status and task counts without notes, recipients or links',
    input: browse,
    output: sheets,
    dependencies: care,
  },
  {
    ...common,
    id: 'documents.checklists.create',
    label:
      'a private care sheet or checklist with exact plants and selected work, without issuing a link',
    input: checklist,
    dependencies: [
      ...care,
      'care.guidance.read',
      'care.profiles.read',
      'botany.blooms.read',
      'botany.propagations.read',
    ],
  },
  {
    ...common,
    id: 'documents.checklists.revoke',
    role: 'MANAGER',
    label: 'revocation of one active care sheet or sitter session',
    input: revoke,
    dependencies: [...care, 'documents.checklists.read'],
  },
  {
    ...exhibit,
    id: 'documents.exhibits.read',
    label:
      'Read persistent exhibit status and plant counts without tokens, sharing links or subscriber details',
    input: browse,
    output: exhibits,
    dependencies: source,
  },
  {
    ...exhibit,
    id: 'documents.exhibits.draft',
    label: 'a private exhibit draft with ordered accessions and optional disclosures off',
    input: draft,
    dependencies: source,
  },
  {
    ...exhibit,
    id: 'documents.exhibits.withdraw',
    role: 'MANAGER',
    label: 'withdrawal of one persistent exhibit publication and its public link',
    input: revoke,
    dependencies: [...source, 'documents.exhibits.read'],
  },
]
