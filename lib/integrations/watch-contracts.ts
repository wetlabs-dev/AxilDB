import { z } from 'zod'
import { patch, lookup } from './collection-contracts'
import { edit } from './core-contracts'
import { policySchema } from '../wishlist-watch/domain'
import { digestSchema } from '../wishlist-watch/digest'
const str = z.string(),
  opt = str.nullable()
export const digestResult = z.strictObject({ updatedAt: opt, preference: digestSchema, timezone: str })
export const digestEdit = edit.omit({ changes: true }).extend({
  preference: z.strictObject({
    frequency: digestSchema.shape.frequency.removeDefault().optional(),
    time: digestSchema.shape.time.removeDefault().optional(),
    threshold: digestSchema.shape.threshold.removeDefault().optional(),
    discoveries: digestSchema.shape.discoveries.removeDefault().optional(),
    restocks: digestSchema.shape.restocks.removeDefault().optional(),
    priceDrops: digestSchema.shape.priceDrops.removeDefault().optional(),
  }),
})
export const monitor = patch.extend({
  policy: z.strictObject({
    mode: policySchema.shape.mode.removeDefault().optional(),
    days: policySchema.shape.days.removeDefault().optional(),
    form: policySchema.shape.form.removeDefault().optional(),
    includeShipping: policySchema.shape.includeShipping.removeDefault().optional(),
    availabilityOnly: policySchema.shape.availabilityOnly.removeDefault().optional(),
    currency: policySchema.shape.currency.removeDefault().optional(),
    excluded: policySchema.shape.excluded.removeDefault().optional(),
    region: policySchema.shape.region.removeDefault().optional(),
  }),
})
export const request = patch.extend({ consentToResearch: z.literal(true) })
export const dismiss = patch.extend({ eventId: z.uuid(), dismiss: z.boolean() })
export const statusInput = lookup.extend({
  jobId: z.string().max(100).optional(),
  offset: z.number().int().min(0).max(10000).default(0),
})
export const status = z.strictObject({
  id: str,
  updatedAt: str,
  enabled: z.boolean(),
  manual: z.boolean(),
  policy: policySchema,
  defaultDays: z.number(),
  lastAttempt: opt,
  lastSuccess: opt,
  nextCheck: opt,
  lastBroad: opt,
  job: z.strictObject({ id: str, state: str, reason: opt }).nullable(),
  hasMore: z.boolean(),
  listings: z.array(
    z.strictObject({
      id: str,
      url: str,
      variant: str,
      excluded: z.boolean(),
      observationId: opt,
      issue: opt,
      direct: z.boolean(),
      fresh: z.boolean(),
      eventType: opt,
      verifiedAt: opt,
      stock: opt,
      match: opt,
      shipping: opt,
      shippingCost: opt,
      shippingCurrency: opt,
      eventId: opt,
      grade: opt,
      unread: z.boolean(),
      price: opt,
      currency: opt,
      size: opt,
      condition: opt,
      retailer: opt,
    })
  ),
})
