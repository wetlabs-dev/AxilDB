import { documentReference } from '../acquisition-evidence'
import { z } from 'zod'
import { validAcquiredPotSize } from '../acquired-pot-size'
import { plantInstanceTypes } from '../plant-instance-types'
import { SOURCE_ROLES, SOURCE_TYPES, PARTY_KINDS } from '../provenance'
import { writeIdentity } from './workflow-contracts'

const id = z.string().trim().min(1).max(100)
const text = z.string().trim().min(1).max(200)
const optional = text.nullable().optional()
const date = z.iso.date().nullable().optional()
const amount = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,8})(\.[0-9]{1,2})?$/)
  .nullable()
  .describe('Unit price in the stated currency. Null means unknown, 0 means free.')
const version = { expectedUpdatedAt: z.iso.datetime() }
const scope = z.strictObject({ collectionId: id })
export const lookup = scope.extend({ id })
const paging = {
  offset: z.number().int().min(0).max(10000).default(0),
  limit: z.number().int().min(1).max(50).default(25),
}
const edit = scope.extend({ ...writeIdentity, reason: z.string().trim().min(1).max(500) })
const patch = edit.extend({ id, ...version })
const stamp = { id, updatedAt: z.string() }
const str = z.string().nullable()
const life = {
  propagationDate: date,
  sownAt: date,
  germinatedAt: date,
  cormStartedAt: date,
  deflaskedAt: date,
  establishedAt: date,
}
export const accessions = scope.extend({
  ...paging,
  id: id.optional(),
  code: text.optional(),
  definitionId: id.optional(),
  instanceType: z.enum(plantInstanceTypes).optional(),
  status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
})
export const accessionResult = z.strictObject({
  hasMore: z.boolean(),
  items: z.array(
    z.strictObject({
      ...stamp,
      plantId: id,
      plantDefinitionId: id,
      status: z.string(),
      instanceType: z.string(),
      acquisitionLabel: str,
      stockNumber: str,
      propagationDate: str,
      sownAt: str,
      germinatedAt: str,
      cormStartedAt: str,
      deflaskedAt: str,
      establishedAt: str,
    })
  ),
})
export const accession = patch.extend({
  fields: z.strictObject({
    ...life,
    instanceType: z.enum(plantInstanceTypes).optional(),
    acquisitionLabel: optional,
    stockNumber: optional,
  }),
})
export const code = patch
export const identify = patch.extend({ definitionId: id, previousDefinitionId: id })
const botanical = { genus: text, species: optional, cultivarName: optional, hybridNotation: optional }
const url = z
  .url()
  .max(1000)
  .regex(/^https?:\/\//)
  .nullable()
  .optional()
const references = { wikipediaUrl: url, inaturalistUrl: url, powoUrl: url, gbifUrl: url }
export const definitions = scope.extend({
  ...paging,
  id: id.optional(),
  q: text.optional(),
  exact: z.strictObject(botanical).optional(),
})
export const definitionResult = z.strictObject({
  hasMore: z.boolean(),
  items: z.array(
    z.strictObject({
      ...stamp,
      genus: z.string(),
      species: str,
      cultivarName: str,
      hybridNotation: str,
      authority: str,
      provisionalTaxon: str,
      identificationStatus: z.string(),
      confidence: z.string(),
      aliases: z.array(z.string()),
      description: str,
      wikipediaUrl: str,
      inaturalistUrl: str,
      powoUrl: str,
      gbifUrl: str,
    })
  ),
})
export const definition = edit.extend({
  target: z.strictObject({ id, ...version }).optional(),
  fields: z.strictObject({
    ...botanical,
    genus: text.optional(),
    authority: optional,
    provisionalTaxon: optional,
    description: z.string().max(4000).nullable().optional(),
    addAliases: z.array(text).min(1).max(15).optional(),
    ...references,
  }),
})
const rankFields = { order: optional, family: optional, tribe: optional, section: optional }
const confidence = z.enum(['CONFIRMED', 'PROBABLE', 'UNCERTAIN', 'TRADE_ASSUMED', 'DISPUTED'])
const alias = z.strictObject({
  name: text,
  aliasType: z.enum([
    'SYNONYM',
    'TRADE_NAME',
    'OBSOLETE_TAXONOMY',
    'COMMON_NAME',
    'MISAPPLIED_NAME',
    'SHORTHAND',
  ]),
  source: text.nullable(),
  confidence,
})
export const identityProfile = definition.extend({
  fields: definition.shape.fields.omit({ addAliases: true }).extend({
    confidence: confidence.optional(),
    placement: z.strictObject(rankFields).optional(),
    aliases: z.array(alias).min(1).max(15).optional(),
    retireAliases: z
      .array(z.strictObject({ id, ...version, name: text }))
      .min(1)
      .max(15)
      .optional(),
  }),
})
const evidence = z.strictObject({
  registrationRequired: z.boolean().nullable(),
  registrationStatus: z
    .enum(['REPORTED_APPLICATION', 'REPORTED_REGISTRATION', 'REPORTED_REJECTION'])
    .nullable(),
  registrationDate: z.iso.date().nullable(),
  registrationApplicationDate: z.iso.date().nullable(),
  cultivarAccepted: z.boolean().nullable(),
  officialCultivarName: text.nullable(),
  registrationPublicationReference: z.string().trim().min(1).max(1000).nullable(),
  cultivarRegistrationNumber: text.nullable(),
})
export const registration = patch.extend({
  evidence: evidence.describe(
    'Replace all local evidence. Cite the source. Null clears a field. No external filing or certification.'
  ),
})
export const identityResult = z.strictObject({
  ...stamp,
  placement: z.strictObject({ order: str, family: str, tribe: str, section: str }),
  aliases: z.array(
    z.strictObject({
      ...stamp,
      name: z.string(),
      aliasType: z.string(),
      source: str,
      confidence: z.string(),
      hasNotes: z.boolean(),
    })
  ),
  authorityId: str,
  automaticAuthorityId: str,
  authoritySource: z.string(),
  confidence: z.string(),
  timeZone: z.string(),
  profileLocked: z.boolean(),
  evidenceLocked: z.boolean(),
  evidence: evidence.extend({
    registrationStatus: str,
    registrationDate: str,
    registrationApplicationDate: str,
    officialCultivarName: str,
    registrationPublicationReference: str,
    cultivarRegistrationNumber: str,
  }),
})

const party = z.enum(['SOURCE', 'SELLER', 'STOREFRONT', 'DISTRIBUTOR', 'OUTLET'])
export const directory = scope.extend({
  ...paging,
  kind: party,
  includeInactive: z.boolean().default(false),
  q: text.optional(),
})
export const directoryResult = z.strictObject({
  items: z.array(
    z.strictObject({ ...stamp, name: z.string(), active: z.boolean(), parentId: str, classification: str })
  ),
  hasMore: z.boolean(),
})
export const business = edit.extend({
  target: z.strictObject({ id, ...version }).optional(),
  entry: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('SOURCE'),
      name: text,
      partyKind: z.enum(PARTY_KINDS),
      sourceType: z.enum(SOURCE_TYPES),
    }),
    z.strictObject({ kind: z.literal('SELLER'), name: text, partyKind: z.enum(PARTY_KINDS) }),
  ]),
})
const sources = z
  .array(z.strictObject({ sourceId: id, role: z.enum(SOURCE_ROLES), isPrimary: z.boolean() }))
  .max(12)
const commerce = {
  sellerId: id.nullable().optional(),
  sellerStorefrontId: id.nullable().optional(),
  distributorId: id.nullable().optional(),
  distributorOutletId: id.nullable().optional(),
}
const potSize = text
  .refine(validAcquiredPotSize)
  .nullable()
  .describe(
    'Pot size at acquisition exactly as recorded, including units. Null means unknown. Never infer from specimen size or repotting.'
  )
export const potQuery = scope.extend({ plantInstanceId: id })
export const potResult = z.strictObject({
  status: z.enum(['UNRECORDED', 'BLOCKED', 'RECORDED']),
  line: z
    .strictObject({
      id,
      version: z.string(),
      potSize: str,
      hasReceiptLine: z.boolean(),
      receiptPotSize: str,
      conflict: z.boolean(),
      plants: z.array(z.strictObject({ id, plantId: z.string() })).max(50),
    })
    .nullable(),
})
export const potChange = edit.extend({
  plantInstanceId: id,
  id,
  expectedVersion: z.string().regex(/^[a-f0-9]{64}$/),
  potSize,
  reconcile: z
    .boolean()
    .default(false)
    .describe(
      'Set true only after checking conflicting receipt and acquisition values. The approved value replaces both.'
    ),
})
const line = z.strictObject({
  definitionId: id,
  quantity: z.number().int().min(1).max(12),
  unitPrice: amount,
  locationId: id.nullable(),
  instanceType: z.enum(['MOTHER', 'ACQUIRED_PROPAGATION', 'SEED', 'CORM', 'TISSUE_CULTURE']),
  potSize: potSize.optional(),
  specimenSize: optional,
  label: optional,
  stockNumber: optional,
  sources,
  substrate: z.strictObject({
    mode: z.enum(['RECIPE', 'RECEIVED_SUBSTRATE', 'CUSTOM_UNKNOWN', 'NO_SUBSTRATE', 'UNKNOWN']),
    recipeVersionId: id.optional(),
    description: text.optional(),
  }),
})
export const purchase = edit.extend({
  ...commerce,
  acquiredDate: z.iso.date(),
  acquisitionConfirmed: z.literal(true),
  currency: z.string().regex(/^[A-Z]{3}$/),
  lines: z.array(line).min(1).max(12),
})
export const correction = patch.extend({
  fields: z.strictObject({
    unitPrice: amount.optional(),
    potSize: potSize.optional(),
    specimenSize: optional,
    sources: sources.optional(),
    acquiredDate: z.iso.date().optional(),
    commerce: z.strictObject(commerce).optional(),
    vendorReview: z.strictObject({ id, ...version, decision: z.enum(['LINK', 'DISMISS']) }).optional(),
  }),
})
export const purchases = scope.extend({
  ...paging,
  id: id.optional(),
  plantInstanceId: id.optional(),
  batchId: id.optional(),
})
export const purchaseResult = z.strictObject({
  hasMore: z.boolean(),
  items: z.array(
    z.strictObject({
      ...stamp,
      definitionId: id,
      quantity: z.number(),
      currency: z.string(),
      unitPrice: str,
      acquiredDate: z.string(),
      vendor: str,
      pendingVendor: z.strictObject(stamp).nullable(),
      sellerId: str,
      sellerStorefrontId: str,
      distributorId: str,
      distributorOutletId: str,
      potSize: str,
      specimenSize: str,
      sources: z.array(z.strictObject({ sourceId: id, role: z.string(), isPrimary: z.boolean() })),
      batchId: str,
      plantInstanceIds: z.array(id),
    })
  ),
})
export const inventory = patch.extend({
  fields: z.strictObject({
    purchaseDate: date,
    expirationDate: date,
    containerSize: text.max(80).nullable().optional(),
    lotNumber: text.max(120).nullable().optional(),
    storageLocation: optional,
  }),
})
export const stock = z.strictObject({
  ...stamp,
  purchaseDate: str,
  expirationDate: str,
  containerSize: str,
  lotNumber: str,
  storageLocation: str,
})
export const lifecycle = patch.extend({ active: z.boolean() })
export const productLifecycle = lifecycle.extend({ kind: z.enum(['TREATMENT', 'FERTILIZER']) })
export type DB = import('@prisma/client').Prisma.TransactionClient
export type Context = import('./authorization').IntegrationContext

// The original purchase contracts remain available to existing grants.
const choice = z.enum(['KEEP_ACTIVE', 'FULFILLED', 'REPEAT_PURCHASE'])
const charges = {
  subtotal: amount.describe('Reported subtotal before shipping and tax, or null if unknown.'),
  shippingCost: amount.describe('Reported shipping or null. Zero means free shipping.'),
  tax: amount.describe('Reported tax or null.'),
  totalCost: amount.describe('Reported order total or null. Never estimate.'),
}
const orderNumber = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\u0000-\u001f]+$/)
  .nullable()
const orderLine = line.extend({
  quantity: z.number().int().min(1).max(50),
  observationId: id
    .optional()
    .describe('Exact same-definition sighting. Never infer prices or acquisition from a listing.'),
  fulfillmentChoice: choice.describe(
    'KEEP_ACTIVE leaves intent unchanged. FULFILLED ends monitoring. REPEAT_PURCHASE keeps seeking.'
  ),
})
export const order = purchase.extend({
  orderNumber,
  ...charges,
  documents: z.array(documentReference).max(10),
  lines: z.array(orderLine).min(1).max(50),
  reviewedDuplicates: z
    .array(id)
    .max(20)
    .optional()
    .describe('Only after reviewing every possible duplicate. Supply the exact matching batch IDs.'),
})
export const orderQuery = scope.extend({
  ...paging,
  acquiredDate: z.iso.date().optional(),
  definitionId: id.optional(),
  id: id.optional(),
  orderNumber: orderNumber.unwrap().optional(),
})
const ids = { sellerId: str, sellerStorefrontId: str, distributorId: str, distributorOutletId: str }
export const orderResult = z.strictObject({
  hasMore: z.boolean(),
  items: z.array(
    z.strictObject({
      ...stamp,
      ...ids,
      orderNumber: str,
      currency: z.string(),
      acquiredDate: z.string(),
      subtotal: str,
      shippingCost: str,
      tax: str,
      totalCost: str,
      documents: z.array(documentReference),
      receiptOnFile: z.boolean(),
      status: z.string(),
      lines: z.array(
        z.strictObject({
          id,
          definitionId: id,
          quantity: z.number(),
          unitPrice: str,
          observationId: str,
          fulfillmentChoice: choice,
          accessions: z.array(z.strictObject({ id, plantId: z.string() })),
        })
      ),
    })
  ),
})
export const orderCorrection = patch.extend({
  fields: z.strictObject({
    acquiredDate: z.iso.date().optional(),
    commerce: z.strictObject(commerce).optional(),
    orderNumber: orderNumber.optional(),
    charges: z.strictObject(charges).optional(),
    prices: z
      .array(z.strictObject({ id, unitPrice: amount }))
      .min(1)
      .max(50)
      .optional(),
    documents: z
      .array(documentReference)
      .min(1)
      .max(10)
      .optional()
      .describe('Append new document references. Existing evidence is retained.'),
  }),
})
export const questions = scope.extend({ ...paging, id: id.optional() })
export const questionResult = z.strictObject({
  hasMore: z.boolean(),
  items: z.array(
    z.strictObject({
      ...stamp,
      entityType: z.string(),
      entityId: id,
      legacyField: z.string(),
      legacyValue: z.string(),
    })
  ),
})
export const resolution = patch.extend({
  decision: z.enum(['LINK', 'DISMISS']),
  commerce: z.strictObject(commerce).optional(),
  sourceId: id.optional(),
})
