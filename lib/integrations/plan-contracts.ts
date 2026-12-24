import { z } from 'zod'
import { scope, change, id } from './care-review-spec'
import { writeIdentity } from './workflow-contracts'

// Positive list. A newly registered write never becomes composable by default.
export const purchase = 'botany.purchases.orders.create.preview'
export const labels = 'documents.artifacts.queue'
export const supported = z.enum([
  purchase,
  labels,
  'botany.purchases.orders.correct.preview',
  'botany.purchases.pot.edit.preview',
  'collection.notes.add.preview',
  'collection.tags.assign.preview',
  'collection.wishlist.edit.preview',
  'collection.wishlist.fulfill.preview',
  'collection.wishlist.research.preview',
  'plants.metadata.edit.preview',
  'plants.identity.profile.preview',
  'care.schedule.preview',
  'care.group.preview',
  'care.visible.record.preview',
  'care.personal.create.preview',
  'care.notifications.follow.preview',
  'care.notifications.delivery.preview',
  'care.guidance.override.preview',
  'care.repot.queue.preview',
  'health.condition.preview',
  'health.quarantine.preview',
  'health.session.preview',
  'treatments.enroll.preview',
  'treatments.outcome.preview',
  'treatments.steps.complete.preview',
  'protocols.enroll.preview',
  'workflows.campaigns.enroll.preview',
  'workflows.campaigns.assign.preview',
  'workflows.context.preview',
  'workflows.inspections.preview',
  'products.inventory.edit.preview',
  'recipes.preferences.add.preview',
  'intelligence.recommendations.feedback.preview',
  'activity.observations.add.preview',
])
export const step = z.strictObject({
  operation: supported,
  input: z
    .record(z.string(), z.unknown())
    .describe(
      'Exact input of the named preview, including its reason where required. Omit collectionId and idempotencyKey. For a queued document use kind labels, explicit plantInstanceIds or from, and no previewHash.'
    ),
  from: z
    .strictObject({ step: z.number().int().min(1).max(11), accession: z.number().int().min(1).max(50) })
    .optional()
    .describe(
      'One-based earlier purchase step and accession across order lines. Only for quarantine START, condition CREATE, ACCESSION schedule (omit targetId, no CLEAR) or labels. Omit the plant ID when referencing a purchase.'
    ),
})
export const preview = change.extend({
  steps: z
    .array(step)
    .min(2)
    .max(12)
    .describe(
      'Ordered changes, at most one purchase. Every step and its dependencies must be authorized independently.'
    ),
})
export const lookup = scope.extend({ previewId: id })
export const commit = lookup.extend(writeIdentity)
export const evidence = z.strictObject({
  operation: supported,
  title: z.string(),
  summary: z.array(z.string()),
  warnings: z.array(z.string()),
  attestation: z.string().optional(),
})
export const review = z.strictObject({
  purpose: z.literal('PLAN'),
  reason: z.string(),
  steps: z.array(evidence),
})
export const proposed = z.strictObject({
  status: z.literal('confirmation_required'),
  previewId: id,
  approvalUrl: z.url(),
  expiresAt: z.iso.datetime(),
  steps: z.array(evidence),
})
export const outcome = z.strictObject({
  operation: supported,
  id: z.string(),
  status: z.enum(['committed', 'queued']),
  accessions: z.array(z.strictObject({ id: z.string(), plantId: z.string() })).optional(),
  children: z.array(z.strictObject({ taskType: z.string(), recordIds: z.array(z.string()) })).optional(),
  results: z
    .array(
      z.strictObject({
        key: z.string(),
        status: z.enum(['completed', 'skipped']),
        eventId: z.string().nullable(),
      })
    )
    .optional(),
  version: z.number().int().optional(),
})
export const committed = z.strictObject({
  previewId: id,
  status: z.literal('committed'),
  steps: z.array(outcome),
})
export const receipt = z.strictObject({
  previewId: id,
  status: z.enum(['pending', 'approved', 'invalidated', 'denied', 'expired', 'committed']),
  expiresAt: z.iso.datetime(),
  receipt: committed.nullable(),
})
