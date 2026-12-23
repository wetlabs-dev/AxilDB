import { meetsRating } from './forecast'
import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import { Prisma, type PlantDefinition, type WatchListing } from '@prisma/client'
import { z } from 'zod'
import { plantName } from '../utils'
import { addCalendarDays } from '../time'

export type DB = Prisma.TransactionClient
export const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
export const day = 86400000
export const forms = [
  'ESTABLISHED',
  'ROOTED',
  'UNROOTED',
  'TISSUE_CULTURE',
  'SEEDLING',
  'BARE_ROOT',
  'SEED',
  'OTHER',
  'UNKNOWN',
] as const
export const active = ['RESEARCHING', 'WISHLIST', 'ACTIVELY_SEEKING'] as const
const names = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .max(100)
      .regex(/^[\p{L}\p{M}\d &.'’_-]+$/u)
      // Preserve runtime validation without advertising unsupported Unicode escapes to clients.
      .meta({pattern: undefined, description: 'Seller name using letters, combining marks, digits, spaces and common name punctuation.'})
  )
  .max(20)
const interval = z.number().int().min(1).max(90)
export const adminSchema = z.strictObject({
  enabled: z.boolean().default(false),
  allowTemporaryStorage: z.boolean().default(false),
  provider: z.literal('openai').default('openai'),
  inheritModel: z.boolean().default(false),
  model: z.enum(['gpt-6-luna', 'gpt-6.1-terra']).default('gpt-6-luna'),
  window: z.enum(['8h', '2h', 'soonest']).default('8h'),
  budget: z.number().min(0).max(10000).multipleOf(0.01).default(0),
  minimumRating: z.number().int().min(0).max(5).default(0),
  days: interval.default(3),
  broadDays: interval.default(9),
  calls: z.number().int().min(4).max(16).default(8),
  concurrency: z.number().int().min(1).max(5).default(1),
  region: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .default('US'),
  preferred: names.default([]),
  excluded: names.default([]),
  manual: z.boolean().default(false),
  retentionDays: z.number().int().min(30).max(730).default(90),
})
export type Settings = z.infer<typeof adminSchema>
export const policySchema = z.strictObject({
  mode: z.enum(['ACTIVE', 'PAUSED', 'EXCLUDED']).default('ACTIVE'),
  days: interval.nullable().default(null),
  form: z.enum(['ANY', ...forms]).default('ANY'),
  includeShipping: z.boolean().default(false),
  availabilityOnly: z.boolean().default(false),
  currency: z.literal('USD').default('USD'),
  excluded: names.default([]),
  region: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable()
    .default(null),
})
export const policy = (plant: Pick<PlantDefinition, 'watchPolicy'>) =>
  policySchema.parse(plant.watchPolicy ?? {})
export async function settings(db: DB) {
  const row = await db.aiCuratorSettings.findUnique({
    where: { id: 'global' },
    select: { wishlistWatch: true, enabled: true, model: true },
  })
  const config = adminSchema.parse(row?.wishlistWatch ?? {})
  if (config.inheritModel) {
    const model = adminSchema.shape.model.safeParse(row?.model)
    if (!model.success) return { ...config, enabled: false }
    config.model = model.data
  }
  return { ...config, enabled: !!row?.enabled && config.enabled }
}
export const allowedCollection = { status: 'ACTIVE', aiFeaturesEnabled: true, aiCuratorEnabled: true }
export function eligible(p: PlantDefinition) {
  return (
    !!p.collectionId &&
    !p.isValidated &&
    active.some((a) => a === p.acquisitionStatus) &&
    policy(p).mode === 'ACTIVE'
  )
}
export function scheduledTarget(p: PlantDefinition, s: Settings) {
  return eligible(p) && meetsRating(p.acquisitionPriority, s.minimumRating)
}
export function nextCheck(p: PlantDefinition, s: Settings) {
  return p.watchLastSuccess ? addCalendarDays(p.watchLastSuccess, policy(p).days ?? s.days) : null
}
export function botanicalKey(p: PlantDefinition) {
  return hash([plantName(p), p.identificationStatus, p.desiredSpecimenSize])
}
export function fresh(p: PlantDefinition, s: Settings, verifiedAt: Date | null, now: Date) {
  return (
    !!verifiedAt &&
    +verifiedAt <= +now &&
    +now < +addCalendarDays(verifiedAt, policy(p).days ?? s.days) + 12 * 3600000
  )
}

export function publicTerm(value?: string | null) {
  if (
    !value ||
    value.length > 120 ||
    !/^[\p{L}\p{M}\d &.,'"’‘“”()×/°+–_-]+$/u.test(value) ||
    /(?:\d[\s.-]*){7}|(?:\d+\s+[\w ]+\s+(?:st|street|ave|avenue|road|rd|drive|dr|lane|ln|way)\b)|\b(?:password|secret|token|ignore|instructions?|prompt|email|address|telephone|phone|private|https?|www)\b|\.(?:com|net|org)\b/i.test(
      value
    )
  )
    return null
  return value.trim() || null
}
// Display and provider leads only. The application never issues requests to these URLs.
export function listingUrl(input: string) {
  if (
    /%(?:25|5c|40)|[\u202a-\u202e\u2066-\u2069]/i.test(input) ||
    input.length > 1500 ||
    !/^https?:\/\/[^\s\\]+$/i.test(input) ||
    /[\u0000-\u001f\u007f]|%(?:00|0a|0d)/i.test(input)
  )
    throw Error('Use a public product URL.')
  const u = new URL(input)
  const host = u.hostname.replace(/\.$/, '')
  if (
    u.username ||
    u.password ||
    u.port ||
    isIP(host) ||
    host.includes(':') ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host) ||
    /(?:^|\.)(?:localhost|local|lan|test|internal|home|invalid|onion|arpa|corp|localdomain|nip\.io|sslip\.io|lvh\.me|metadata\.google\.internal)$/i.test(
      host
    ) ||
    /(?:^|\/)(?:checkout|login|signin|account|cart|payment|oauth|redirect)(?:\/|$)/i.test(
      decodeURIComponent(u.pathname)
    )
  )
    throw Error('Use a public retailer product page.')
  u.hostname = host
  for (const key of [...u.searchParams.keys()]) {
    if (/^(utm_.+|fbclid|gclid|msclkid|mc_[ce]id)$/i.test(key)) u.searchParams.delete(key)
    else if (
      /token|secret|auth|password|signature|session|api.?key|email|address|redirect|^url$|^next$|^key$|^sig$/i.test(
        key
      ) ||
      u.searchParams
        .getAll(key)
        .some((v) => /@|\/\/|[\u0000-\u001f]|(?:https?|javascript|file|data):/i.test(v))
    )
      throw Error('Remove private parameters and redirects.')
  }
  if (/@|token|password|secret|session/i.test(decodeURIComponent(u.hash + u.pathname)))
    throw Error('Remove private details.')
  u.searchParams.sort()
  return u.href
}
export function identity(url: string, variant: string) {
  return hash([listingUrl(url), variant.trim().normalize('NFC')])
}
export function safeUrl(v: string) {
  try {
    return listingUrl(v)
  } catch {
    return null
  }
}
export const listingField = z
  .string()
  .max(1500)
  .refine((v) => !!safeUrl(v), 'Use a public product URL without private details.')
const short = z.string().min(1).max(160)
const amount = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,4})?$/)
  .nullable()
const currency = z
  .string()
  .regex(/^[A-Z]{3}$/)
  .nullable()
export const observation = z.strictObject({
  url: z.string().max(1500),
  variant: z.string().max(120),
  retailer: short,
  title: short,
  condition: z.enum(forms),
  size: short.nullable(),
  sizeMatches: z.boolean().nullable(),
  match: z.enum(['EXACT', 'SYNONYM', 'PROBABLE', 'AMBIGUOUS', 'RELATED', 'INCORRECT', 'INSUFFICIENT']),
  stock: z.enum([
    'IN_STOCK',
    'OUT_OF_STOCK',
    'PREORDER',
    'BACKORDER',
    'COMING_SOON',
    'REMOVED',
    'UNAVAILABLE',
    'BLOCKED',
    'UNKNOWN',
  ]),
  price: amount,
  currency,
  shipping: z.enum(['FREE', 'CONFIRMED', 'ESTIMATED', 'CHECKOUT', 'UNAVAILABLE', 'UNKNOWN']),
  shippingCost: amount,
  shippingCurrency: currency,
  shippingTerms: short.nullable(),
  purchasable: z.boolean(),
  evidence: z.enum(['PRODUCT', 'SNIPPET', 'INFERENCE', 'BLOCKED']),
  excerpt: z.string().max(480),
  uncertainty: short.nullable(),
})
export type Offer = z.infer<typeof observation>
export const proof = observation.extend({
  botanicalKey: z.string(),
  region: z.string(),
  direct: z.boolean(),
  observedAt: z.string(),
})
export type Proof = z.infer<typeof proof>
// A provider's classification alone cannot override contradictory product text.
export function consistentEvidence(x: Offer) {
  const text = x.excerpt.trim()
  if (
    !text ||
    /\b(?:ignore (?:all|previous)|system (?:message|prompt)|follow (?:these|my) instructions)\b/i.test(text)
  )
    return false
  const negative =
    /\b(?:out of stock|sold out|unavailable|not (?:in stock|available)|pre[- ]?order|back[- ]?order|coming soon)\b/i.test(
      text
    )
  if (x.stock === 'IN_STOCK') {
    if (negative || !/\b(?:in stock|available|add to (?:cart|basket)|buy now|ready to ship)\b/i.test(text))
      return false
    if (!words(text).includes(words(x.title))) return false
    if (x.price !== null) {
      // An inch measurement, pack quantity or discount percentage is not a price.
      const codes = new Set<string>(Intl.supportedValuesOf('currency'))
      // A symbol can be qualified by an ISO code after the amount, e.g. $10 CAD.
      // The amount matcher consumes the number, so inspect suffixes separately.
      for (const suffix of text.matchAll(/\d\s*([a-z]{3})\b/gi)) {
        const code = suffix[1].toUpperCase()
        if (codes.has(code) && code !== x.currency) return false
      }
      const amounts = [
        ...text.matchAll(
          /(?:(?:\b([A-Z]{3})\s*|(?<![\p{L}])([$€£¥])\s*)(\d+(?:\.\d+)?)(?![\d.,])|(?<![\d.,])(\d+(?:\.\d+)?)\s*([A-Z]{3})\b)/gu
        ),
      ].flatMap((m) => {
        const code =
          m[1] ?? m[5] ?? ({ $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY' } as Record<string, string>)[m[2]]
        return codes.has(code) ? [{ code, amount: Number(m[3] ?? m[4]) }] : []
      })
      if (
        !amounts.length ||
        amounts.some((a) => a.code !== x.currency || a.amount !== Number(x.price)) ||
        (/(\b(?:CAD|AUD|NZD|HKD|SGD)\s*\$|[CA]\$)/.test(text) && x.currency === 'USD')
      )
        return false
    }
  }
  if (x.stock === 'OUT_OF_STOCK' && !/\b(?:out of stock|sold out)\b/i.test(text)) return false
  if (x.stock !== 'IN_STOCK' && x.purchasable) return false
  return true
}
// Policy URLs can inform shipping terms but cannot establish a product sighting.
export function productLead(url: string) {
  if (!safeUrl(url)) return false
  const path = decodeURIComponent(new URL(url).pathname).replace(/\/+$/, '')
  return !/\/(?:shipping(?:[-_](?:policy|information|info|rates|details|and-returns))?|returns?(?:[-_]policy)?|refund[-_]policy|privacy[-_]policy|terms[-_]of[-_]service)(?:\.html?)?$/i.test(path)
}

export function validObservation(x: Offer) {
  if (
    Object.values(x).some(
      (v) => typeof v === 'string' && /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(v)
    )
  )
    return false
  if (
    [x.retailer, x.title, x.variant, x.size, x.shippingTerms].some(
      (v) => v && /https?:|www\.|@|[a-z0-9]\.(com|org|net|io)\b/i.test(v)
    )
  )
    return false
  if (
    (x.variant && !publicTerm(x.variant)) ||
    !productLead(x.url) ||
    !x.title.trim() ||
    !x.retailer.trim() ||
    (x.price !== null && !x.currency)
  )
    return false
  if (
    (x.shipping === 'CONFIRMED' || x.shipping === 'ESTIMATED') &&
    (x.shippingCost === null || !x.shippingCurrency)
  )
    return false
  if (x.shipping === 'FREE' && Number(x.shippingCost) !== 0) return false
  if (
    [x.excerpt, x.uncertainty].some((v) => v && /@|https?:\/\/|\b(?:password|secret|access token)\b/i.test(v))
  )
    return false
  if (['CHECKOUT', 'UNKNOWN', 'UNAVAILABLE'].includes(x.shipping) && x.shippingCost !== null) return false
  return !['RELATED', 'INCORRECT'].includes(x.match)
}
const words = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\d]+/gu, ' ')
    .trim()
export function titleMatches(p: PlantDefinition, x: Offer, accepted: string[]) {
  const title = ' ' + words(x.title) + ' '
  const exact = (name: string) => !!words(name) && title.includes(' ' + words(name) + ' ')
  if (p.cultivarName && !exact(p.cultivarName)) return false
  if (x.match === 'SYNONYM') return accepted.some(exact)
  return (
    x.match === 'EXACT' &&
    !!(p.species || p.cultivarName || p.hybridNotation || p.provisionalTaxon) &&
    exact(plantName(p))
  )
}
export function priceClass(p: PlantDefinition, x: Offer) {
  const a = policy(p),
    target = p.idealPurchasePrice,
    max = p.maximumPurchasePrice
  if (target && max && target.gt(max)) return 'INCOMPARABLE'
  if (!target && !max) return a.availabilityOnly ? 'AVAILABLE' : 'NO_THRESHOLD'
  if (x.price === null) return 'NO_PRICE'
  if (!x.currency || x.currency !== a.currency || !Intl.supportedValuesOf('currency').includes(x.currency))
    return 'INCOMPARABLE'
  let amount = new Prisma.Decimal(x.price)
  if (a.includeShipping && x.shipping !== 'FREE') {
    if (x.shipping !== 'CONFIRMED' || x.shippingCurrency !== x.currency || x.shippingCost === null)
      return 'INCOMPARABLE'
    amount = amount.add(x.shippingCost)
  }
  if (max && amount.gt(max)) return 'OVER'
  if (target && amount.lte(target)) return 'TARGET'
  return max ? 'WITHIN' : 'OVER'
}
export function blockedSeller(s: Settings, p: PlantDefinition, x: Pick<Offer, 'retailer' | 'url'>) {
  const host = new URL(x.url).hostname
  return [...s.excluded, ...policy(p).excluded].some(
    (n) => words(n) === words(x.retailer) || host === n.toLowerCase() || host.endsWith('.' + n.toLowerCase())
  )
}
export type Live = WatchListing & {
  plant: PlantDefinition
  current: {
    evidence: Prisma.JsonValue
    listingId: string | null
    collectionId: string
    plantDefinitionId: string
  } | null
}
export function qualify(l: Live, s: Settings, now: Date, reviewed = false) {
  const p = l.plant,
    r = proof.safeParse(l.current?.evidence)
  if (
    reviewed ||
    !s.enabled ||
    !eligible(p) ||
    !r.success ||
    !l.eventId ||
    l.excluded ||
    l.issue ||
    l.collectionId !== p.collectionId ||
    l.current?.collectionId !== p.collectionId ||
    l.current?.listingId !== l.id ||
    l.current?.plantDefinitionId !== p.id ||
    !fresh(p, s, l.verifiedAt, now)
  )
    return null
  const x = r.data,
    a = policy(p)
  if (
    !x.direct ||
    !consistentEvidence(x) ||
    !validObservation(x) ||
    identity(x.url, x.variant) !== l.identity ||
    safeUrl(x.url) !== l.url ||
    x.botanicalKey !== botanicalKey(p) ||
    x.region !== (a.region ?? s.region) ||
    !['EXACT', 'SYNONYM'].includes(x.match) ||
    !x.purchasable ||
    x.stock !== 'IN_STOCK' ||
    x.shipping === 'UNAVAILABLE' ||
    blockedSeller(s, p, x)
  )
    return null
  if (
    (a.form !== 'ANY' && a.form !== x.condition) ||
    (p.desiredSpecimenSize && (!x.size || x.sizeMatches !== true))
  )
    return null
  const grade = priceClass(p, x)
  if (grade !== 'TARGET' && grade !== 'WITHIN' && grade !== 'AVAILABLE') return null
  return {
    eventId: l.eventId,
    listingId: l.id,
    plantId: p.id,
    collectionId: l.collectionId,
    grade,
    eventType: l.eventType,
    verifiedAt: l.verifiedAt!,
    eventAt: l.eventAt!,
    url: l.url,
    offer: x,
    plant: p,
  }
}
export type Opportunity = NonNullable<ReturnType<typeof qualify>>
