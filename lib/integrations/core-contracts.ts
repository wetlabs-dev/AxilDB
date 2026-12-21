import { z } from 'zod'
import { id, scope, change } from './care-review-spec'
import { temperatureUnits, lightUnits } from '../units/types'

export const label = scope.extend({ payload: z.string().min(1).max(2048) })
export const resolved = scope.extend({ plantInstanceId: id, plantId: z.string() })
export const self = z.strictObject({})
const settings = z.strictObject({
  timezone: z.string().min(1).max(100),
  temperatureUnit: z.enum(temperatureUnits),
  lightUnit: z.enum(lightUnits),
})
const version = z.iso.datetime().nullable()
export const preferences = settings.extend({
  siteTimezone: z.string(),
  source: z.enum(['PERSONAL', 'DEFAULTS']),
  updatedAt: version,
  day: z.strictObject({ localDate: z.iso.date(), start: z.iso.datetime(), endExclusive: z.iso.datetime() }),
})
export const edit = change.omit({ collectionId: true }).extend({
  expectedUpdatedAt: version.describe(
    'Use the version from the account preferences read, or null when no settings exist.'
  ),
  changes: settings.partial(),
})
