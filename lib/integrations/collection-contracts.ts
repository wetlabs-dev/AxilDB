import {listingField} from '../wishlist-watch/domain'
import { z } from 'zod'
import { writeIdentity } from './workflow-contracts'
import { temperatureUnits, lightUnits } from '../units/types'
import { plantTagCategories, plantTagIcons, acceptedPlantTagColors } from '../plant-tags'
import {
  DISTRIBUTOR_TYPES,
  DISTRIBUTOR_OUTLET_TYPES,
  SELLER_STOREFRONT_TYPES,
  PARTY_KINDS,
} from '../provenance'
import { TAXONOMIC_SCOPE_RANKS, TAXONOMIC_AUTHORITY_TYPES } from '../taxonomic-authorities'
import { plantInstanceMergeReasons } from '../plant-instance-merges'
const id = z.string().trim().min(1).max(100),
  name = z.string().trim().min(1).max(160),
  text = z.string().trim().min(1).max(2000)
const str = z.string(),
  opt = str.nullable(),
  optional = text.nullable().optional(),
  bool = z.boolean(),
  num = z.number()
const url = z
  .url()
  .max(1000)
  .regex(/^https?:\/\//)
const stamp = { id, updatedAt: str },
  target = z.strictObject({ id, expectedUpdatedAt: z.iso.datetime() })
export const scope = z.strictObject({ collectionId: id })
export const lookup = scope.extend({ id })
const change = scope.extend({ ...writeIdentity, reason: text })
export const patch = change.extend(target.shape)
export const merge = change.extend({ source: target, destination: target })
export const combine = change.extend({
  survivor: target,
  constituents: z.array(target).min(1).max(11),
  mergeDate: z.iso.date(),
  physicallyCombined: z.literal(true),
  mergeReason: z.enum(plantInstanceMergeReasons.map((r) => r[0])),
})
export const profile = patch.extend({
  fields: z.strictObject({ name: name.optional(), description: optional, wishlistIntro: optional }),
})
export const profileResult = z.strictObject({ ...stamp, name: str, description: opt, wishlistIntro: opt })
export const addNote = patch.extend({ note: text })
export const retract = patch.extend({ plantInstanceId: id })
export const noteResult = z.strictObject({
  items: z.array(z.strictObject({ ...stamp, note: str, canRetract: bool })),
})
export const archiveEdit = patch.extend({ archiveReason: name, archiveNotes: optional })
export const archiveResult = z.strictObject({
  ...stamp,
  archiveDate: opt,
  archiveReason: opt,
  archiveNotes: opt,
  status: str,
  transferred: bool,
})
export const transfers = scope.extend({
  direction: z.enum(['INCOMING', 'OUTGOING']),
  offset: num.int().min(0).max(10000).default(0),
})
export const transferResult = z.strictObject({
  connections: z.array(z.strictObject({ id, partner: str })),
  hasMore: bool,
  items: z.array(
    z.strictObject({
      ...stamp,
      status: str,
      connectionId: id,
      plantId: opt,
      requestedAt: str,
      reviewedAt: opt,
    })
  ),
})
export const offer = patch.extend({ connectionId: id })
export const respond = patch.extend({ decision: z.enum(['ACCEPT', 'DECLINE']) })
const status = z.enum(['ACTIVE', 'ARCHIVED']).optional(),
  sortOrder = num.int().min(0).max(99999).optional()
export const location = patch.extend({
  fields: z.strictObject({
    name: name.optional(),
    description: optional,
    parentLocationId: id.nullable().optional(),
    locationTypeId: id.optional(),
    regenerateCode: bool.optional(),
    sortOrder,
    status,
  }),
})
export const typeEdit = change.extend({
  target: target.optional(),
  name,
  description: optional,
  abbreviation: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{1,8}$/),
  sortOrder,
  status,
})
const readings = {
  temperatureMinC: num.nullable(),
  temperatureMaxC: num.nullable(),
  nighttimeTemperatureMinC: num.nullable(),
  nighttimeTemperatureMaxC: num.nullable(),
  humidityMinPercent: num.nullable(),
  humidityMaxPercent: num.nullable(),
  lightMinLux: num.nullable(),
  lightMaxLux: num.nullable(),
  photoperiodHours: num.nullable(),
}
export const treeResult = z.strictObject({
  types: z.array(
    z.strictObject({ ...stamp, name: str, abbreviation: str, description: opt, status: str, sortOrder: num })
  ),
  locations: z.array(
    z.strictObject({
      ...stamp,
      name: str,
      code: str,
      locationTypeId: id,
      description: opt,
      parentLocationId: opt,
      status: str,
      sortOrder: num,
      environment: z.strictObject({ ...readings, updatedAt: str }).nullable(),
    })
  ),
})
export const climate = patch.extend({
  temperatureUnit: z.enum(temperatureUnits),
  lightUnit: z.enum(lightUnits),
  fields: z
    .strictObject({
      temperatureMin: num.nullable(),
      temperatureMax: num.nullable(),
      nighttimeTemperatureMin: num.nullable(),
      nighttimeTemperatureMax: num.nullable(),
      humidityMinPercent: num.min(0).max(100).nullable(),
      humidityMaxPercent: num.min(0).max(100).nullable(),
      lightMin: num.min(0).nullable(),
      lightMax: num.min(0).nullable(),
      photoperiodHours: num.min(0).max(24).nullable(),
    })
    .partial(),
})
export const compare = scope.extend({ locationId: id, kind: z.enum(['PLANT', 'DEFINITION']), id })
export const comparison = z.strictObject({ overallStatus: str, summary: str, missingData: z.array(str) })
export const moves = z.strictObject({
  items: z.array(z.strictObject({ id, fromLocationId: opt, toLocationId: opt, movedAt: str })),
})
export const unassign = patch.extend({ fromLocationId: id, removedFromLocation: z.literal(true) })
export const tags = scope.extend({ definitionId: id.optional() })
export const tagResult = z.strictObject({
  items: z.array(
    z.strictObject({
      ...stamp,
      name: str,
      category: opt,
      description: opt,
      icon: opt,
      colorToken: opt,
      active: bool,
      publicVisible: bool,
      cautions: z.array(z.strictObject({ treatmentDefinitionId: id, severity: str, warningText: str })),
    })
  ),
  assigned: z.array(id),
})
export const tag = change.extend({
  target: target.optional(),
  name,
  category: z.enum(plantTagCategories).optional(),
  description: optional,
  icon: z.enum(plantTagIcons).optional(),
  colorToken: z.enum(acceptedPlantTagColors).optional(),
  active: bool.optional(),
})
export const assign = patch.extend({ tagIds: z.array(id).max(100), confirmClear: bool.optional() })
const kind = z.enum(['SOURCE', 'SELLER', 'STOREFRONT', 'DISTRIBUTOR', 'OUTLET'])
export const partyStatus = patch.extend({ kind, active: bool })
export const partyMerge = merge.extend({ kind })
export const party = change.extend({
  target: target.optional(),
  name,
  entry: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('DISTRIBUTOR'),
      partyKind: z.enum(PARTY_KINDS),
      distributorType: z.enum(DISTRIBUTOR_TYPES),
    }),
    z.strictObject({
      kind: z.literal('OUTLET'),
      distributorId: id,
      outletType: z.enum(DISTRIBUTOR_OUTLET_TYPES),
    }),
    z.strictObject({
      kind: z.literal('STOREFRONT'),
      sellerId: id,
      storefrontType: z.enum(SELLER_STOREFRONT_TYPES),
      distributorId: id.nullable(),
    }),
  ]),
})
const price = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,8})(\.[0-9]{1,2})?$/)
  .nullable()
const preference = z.strictObject({ sellerId: id, sellerStorefrontId: id.nullable() })
export const requestDraft = change.extend({
  name: name.describe('Plant name only. After review this is sent to the configured research provider.'),
  maximum: price.optional().describe('Optional budget for the private review. Never sent to the provider.'),
  consentToResearch: z.literal(true),
})
export const wishLookup = lookup.extend({historyOffset:z.number().int().min(0).max(1000000).optional()})
export const wishResult = z.strictObject({
  historyHasMore:z.boolean().optional(),
  ...stamp,
  acquisitionStatus: opt,
  acquisitionPriority: num.nullable(),
  idealPurchasePrice: opt,
  maximumPurchasePrice: opt,
  desiredLocationId: opt,
  desiredSpecimenSize: opt,
  acquisitionInterestNotes: opt,
  acquisitionResearchSummary: opt,
  preferredSellers: z.array(preference),
  research: z.array(
    z.strictObject({ id, title: str, body: str, sourceCitation: opt, urls: z.array(str), occurredAt: str })
  ),
  observations: z.array(
    z.strictObject({ id, vendor: opt, observedPrice: opt, currency: str, observedAt: str,listingUrl:opt.optional(),listingId:opt.optional(),availability:str.optional(),condition:opt.optional(),specimenSize:opt.optional(),source:str.optional(),stock:opt.optional(),direct:bool.optional(),variant:opt.optional(),match:opt.optional(),shipping:opt.optional(),shippingCost:opt.optional(),shippingCurrency:opt.optional() })
  ),
})
export const wish = patch.extend({
  fields: z
    .strictObject({
      acquisitionStatus: z
        .enum(['RESEARCHING', 'WISHLIST', 'ACTIVELY_SEEKING', 'ON_HOLD', 'NO_LONGER_INTERESTED'])
        .nullable(),
      acquisitionPriority: num.int().min(1).max(5).nullable(),
      idealPurchasePrice: price,
      maximumPurchasePrice: price,
      desiredLocationId: id.nullable(),
      desiredSpecimenSize: name.nullable(),
      acquisitionInterestNotes: text.nullable(),
      acquisitionResearchSummary: text.nullable().describe('Summary shown on the target. May appear on a shared wishlist. Send null with confirmClear to remove it. Separate from dated research.'),
      preferredSellers: z.array(preference).max(25),
    })
    .partial(),
  confirmClear: bool.optional(),
})
export const research = patch.extend({
  date: z.iso.date(),
  entry: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('RESEARCH'),
      title: name,
      body: text,
      sourceCitation: optional,
      urls: z.array(url).max(10),
    }),
    z.strictObject({
      kind: z.literal('OBSERVATION'),
      vendor: name,
      observedPrice: price,
      currency: z.string().regex(/^[A-Z]{3}$/),
      observed: z.literal(true),
      listingUrl:listingField.optional(),variant:z.string().trim().max(120).optional(),
    }),
  ]),
})
export const fulfill = patch.extend({ purchase: target })
export const copy = patch.extend({
  genus: name,
  species: name.nullable(),
  cultivarName: name.nullable(),
  hybridNotation: name.nullable(),
})
export const ready = z.strictObject({
  status: str,
  overallScore: num,
  missing: z.array(str),
  next: z.array(str),
})
const rule = z.strictObject({
  rank: z.enum(TAXONOMIC_SCOPE_RANKS),
  taxonName: name,
  priority: num.int().min(0).max(9999),
  qualifier: optional,
})
const publication = z.strictObject({ name, url: url.nullable(), purpose: optional })
export const authorityResult = z.strictObject({
  items: z.array(
    z.strictObject({
      ...stamp,
      name: str,
      authorityType: str,
      shared: bool,
      website: opt,
      rules: z.array(z.strictObject({ rank: str, taxonName: str, priority: num, qualifier: opt })),
      publications: z.array(z.strictObject({ name: str, url: opt, purpose: opt })),
    })
  ),
})
export const authority = change.extend({
  target: target.optional(),
  name,
  website: url.nullable().optional(),
  authorityType: z.enum(TAXONOMIC_AUTHORITY_TYPES.map((r) => r[0])),
  addRules: z.array(rule).max(20),
  addPublications: z.array(publication).max(20),
})
export const match = patch.extend({
  selection: z.discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('AUTO') }),
    z.strictObject({ mode: z.literal('NONE') }),
    z.strictObject({ mode: z.literal('MANUAL'), authorityId: id }),
  ]),
  cultivarRegistrationNumber: name.nullable().optional(),
  registrationPublicationReference: optional,
})
export const nomination = patch.extend({ kind: z.enum(['NOMINATE', 'DISPUTE']), notes: optional })
