import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { reviewDigest } from '../protocols/store'
import { formatTypography, normalizeTypographySearch } from '../typography'
import { typographySearchWhere } from '../typography-search'
import { plantDisplayName } from '../utils'
import { permissionScopes, resourceWhere } from './authorization'
import {
  accessionPermission,
  kind,
  query,
  searchOperation,
  searchRequirements,
  type Hit,
  type Kind,
} from './collection-search-contracts'
import { fail } from './contracts'
import { requireCollectionScope } from './mutations'
import type { Context, DB } from './record-contracts'
import type { Proposal } from './record-review'
import { operations } from './registry'

type Query = z.infer<typeof query>
const position = z.tuple([kind, z.string().min(1).max(100), z.string().length(64)])
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
function decode(token: string) {
  let value: unknown
  try {
    value = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'))
  } catch {
    return fail(400, 'invalid_cursor')
  }
  const parts = position.safeParse(value)
  if (!parts.success || encode(parts.data) !== token) return fail(400, 'invalid_cursor')
  return parts.data
}

// Escape LIKE metacharacters even in accession codes. Only prose gets typographic variants.
const contains = (text: string) => ({
  contains: text.replace(/[\\%_]/g, '\\$&'),
  mode: 'insensitive' as const,
})
function definitionWhere(collectionId: string, q: string): Prisma.PlantDefinitionWhereInput {
  const match = contains(q)
  const terms = normalizeTypographySearch(q)
    .split(/\s+/)
    .map((t) => t.replace(/^['"]|['"]$/g, ''))
    .filter(Boolean)
  const fields = (pattern: ReturnType<typeof contains>) => [
    { genus: pattern },
    { species: pattern },
    { hybridNotation: pattern },
    { cultivarName: pattern },
    { authority: pattern },
    { provisionalTaxon: pattern },
  ]
  // Cap expansion for long pasted descriptions. The full substring is always searched.
  const tokens =
    terms.length && terms.length <= 12 ? [{ AND: terms.map((term) => ({ OR: fields(contains(term)) })) }] : []
  return typographySearchWhere({
    collectionId,
    OR: [...tokens, ...fields(match), { aliases: { some: { collectionId, name: match } } }],
  })
}

async function hits(
  db: DB,
  p: Query,
  source: Kind,
  scope: Prisma.PlantInstanceWhereInput,
  after: string | undefined,
  take: number
): Promise<Hit[]> {
  const { collectionId, q } = p
  const where = { collectionId, id: after ? { gt: after } : undefined }
  const page = { take, orderBy: { id: 'asc' as const } }
  const match = contains(q)
  const named = { ...page, select: { id: true, name: true } }
  const labels = (rows: { id: string; name: string }[]) =>
    rows.map(({ id, name }) => ({
      id,
      kind: source,
      label: formatTypography(name),
      status: null,
    }))
  const treatmentProduct = [{ name: match }, { manufacturer: match }, { activeIngredient: match }]
  switch (source) {
    case 'ACCESSION': {
      const rows = await db.plantInstance.findMany({
        ...page,
        where: {
          ...where,
          status: p.status,
          instanceType: p.instanceType,
          AND: [scope],
          OR: [
            { plantId: match },
            ...(p.kinds.includes('DEFINITION')
              ? [{ plantDefinition: definitionWhere(collectionId, q) }]
              : []),
          ],
        },
        select: { id: true, plantId: true, status: true },
      })
      return rows.map(({ id, plantId, status }) => ({ id, kind: source, label: plantId, status }))
    }
    case 'DEFINITION': {
      const rows = await db.plantDefinition.findMany({
        ...page,
        where: { ...where, AND: [definitionWhere(collectionId, q)] },
        select: {
          id: true,
          genus: true,
          species: true,
          hybridNotation: true,
          cultivarName: true,
          authority: true,
          provisionalTaxon: true,
          identificationStatus: true,
        },
      })
      return rows.map((row) => ({
        id: row.id,
        kind: source,
        label: plantDisplayName(row, { includeAuthority: true }),
        status: null,
      }))
    }
    case 'TREATMENT_PRODUCT':
      return labels(
        await db.treatmentProduct.findMany({
          ...named,
          where: typographySearchWhere({ ...where, OR: treatmentProduct }),
        })
      )
    case 'FERTILIZER_PRODUCT':
      return labels(
        await db.fertilizerProduct.findMany({
          ...named,
          where: typographySearchWhere({ ...where, OR: [{ name: match }, { brand: match }] }),
        })
      )
    case 'TREATMENT':
      return labels(
        await db.treatmentDefinition.findMany({
          ...named,
          where: typographySearchWhere({
            ...where,
            products: { every: { collectionId, product: { collectionId } } },
            OR: [
              { name: match },
              { description: match },
              { instructions: match },
              { products: { some: { collectionId, product: { collectionId, OR: treatmentProduct } } } },
            ],
          }),
        })
      )
    case 'FERTILIZER_RECIPE':
      return labels(
        await db.fertilizerRecipe.findMany({
          ...named,
          where: typographySearchWhere({
            ...where,
            products: { every: { product: { collectionId } } },
            OR: [
              { name: match },
              { description: match },
              { products: { some: { product: { collectionId, name: match } } } },
            ],
          }),
        })
      )
    case 'SUBSTRATE_RECIPE':
      return labels(
        await db.substrateRecipe.findMany({
          ...named,
          where: typographySearchWhere({
            ...where,
            versions: { some: { collectionId } },
            OR: [{ name: match }, { description: match }, { intendedUse: match }],
          }),
        })
      )
    case 'SUBSTRATE_COMPONENT':
      return labels(
        await db.substrateComponent.findMany({
          ...named,
          where: typographySearchWhere({
            ...where,
            OR: [{ name: match }, { description: match }, { particleSize: match }],
          }),
        })
      )
  }
}

export async function read(db: DB, ctx: Context, op: string, input: unknown) {
  if (op !== searchOperation) return fail(400, 'invalid_operation')
  const p = query.parse(input)
  const { cursor, ...filters } = p
  const { collectionId, kinds, limit } = filters
  if ((p.status || p.instanceType) && !kinds.includes('ACCESSION')) return fail(400, 'invalid_input')

  // The shared record service checks role, MFA, operation and collection access.
  // Recheck every selected source before looking up any hits, even on later pages.
  const required = searchRequirements(kinds, operations)
  let scope: Prisma.PlantInstanceWhereInput = {}
  for (const id of required) {
    const permission = operations.find((o) => o.id === id)
    if (!permission) return fail(500, 'operation_unavailable')
    if (
      id === accessionPermission &&
      permissionScopes(ctx, permission).some((s) => s.type === 'resource' || s.type === 'location')
    ) {
      scope = (await resourceWhere(ctx, permission, db)).instance
    } else {
      await requireCollectionScope(db, ctx, permission, collectionId)
    }
  }
  const grants = [op, 'collections.read', ...required].map((id) => [id, ctx.grants[id]])
  const seal = (source: Kind, id: string) =>
    reviewDigest(db, ['collection-search-v1', ctx.authorizationId, ctx.user.id, grants, filters, source, id])
  const key = cursor ? decode(cursor) : null
  if (key && (!kinds.includes(key[0]) || key[2] !== (await seal(key[0], key[1]))))
    return fail(409, 'cursor_changed')

  // Keyset order is the requested kind order, then immutable ID. No offset or unbounded merge.
  const items: Hit[] = []
  const start = key ? kinds.indexOf(key[0]) : 0
  for (const source of kinds.slice(start)) {
    items.push(
      ...(await hits(
        db,
        p,
        source,
        scope,
        key?.[0] === source ? key[1] : undefined,
        limit + 1 - items.length
      ))
    )
    if (items.length > limit) break
  }
  const hasMore = items.length > limit
  const last = items[limit - 1]
  const nextCursor = hasMore ? encode([last.kind, last.id, await seal(last.kind, last.id)]) : null
  return { items: items.slice(0, limit), limit, hasMore, nextCursor }
}

export async function review(_db: DB, _ctx: Context, _op: string, _input: unknown): Promise<Proposal> {
  return fail(400, 'invalid_operation')
}
