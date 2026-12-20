import * as s from './record-contracts'
import type { Context, DB } from './record-contracts'
import { fail } from './contracts'
import { type Proposal, version } from './record-review'
import { setProductAvailability } from '../product-availability'
import { emitDomainEvent } from '../events/emit'

const date = (v: Date | null) => v?.toISOString().slice(0, 10) ?? null
export async function readStock(db: DB, where: { collectionId: string; id: string }) {
  const p = await db.treatmentProduct.findFirstOrThrow({ where })
  return {
    id: p.id,
    updatedAt: p.updatedAt.toISOString(),
    containerSize: p.containerSize,
    storageLocation: p.storageLocation,
    purchaseDate: date(p.purchaseDate),
    expirationDate: date(p.expirationDate),
    lotNumber: p.lotNumber,
  }
}
export async function reviewProduct(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  if (op === 'products.inventory.edit') {
    const { collectionId, id, fields, expectedUpdatedAt } = s.inventory.parse(input)
    const where = { collectionId, id },
      row = await db.treatmentProduct.findFirstOrThrow({ where })
    version(row, expectedUpdatedAt)
    if (!Object.keys(fields).length) return fail(400, 'empty_change')
    const { purchaseDate, expirationDate, ...changes } = fields
    const asDate = (value: string | null | undefined) => (value ? new Date(value + 'T12:00:00Z') : value)
    const data = { ...changes, purchaseDate: asDate(purchaseDate), expirationDate: asDate(expirationDate) }
    const bought = purchaseDate === undefined ? date(row.purchaseDate) : purchaseDate
    const expires = expirationDate === undefined ? date(row.expirationDate) : expirationDate
    if (bought && expires && bought > expires) return fail(400, 'invalid_inventory_dates')
    return {
      state: row,
      summary: [
        row.name + ' · ' + row.id,
        'Calendar dates stay as entered. No quantity or stock balance is inferred.',
      ],
      save: async () => {
        const saved = await db.treatmentProduct.update({
          where: { ...where, updatedAt: row.updatedAt },
          data,
        })
        await emitDomainEvent(db, {
          collectionId,
          actor: { id: ctx.user.id, role: ctx.user.role },
          aggregateId: id,
          eventType: 'treatment.product_updated',
          idempotencyKey: 'treatment-product:' + id + ':updated:' + saved.updatedAt.toISOString(),
          payload: { subjectId: id, displayName: saved.name },
        })
        return { id }
      },
    }
  }
  const p =
    op === 'products.lifecycle'
      ? s.productLifecycle.parse(input)
      : { ...s.lifecycle.parse(input), kind: 'DEFINITION' as const }
  const { collectionId, id, kind, active } = p,
    where = { collectionId, id }
  const product =
    kind === 'FERTILIZER'
      ? await db.fertilizerProduct.findFirstOrThrow({ where })
      : kind === 'TREATMENT'
      ? await db.treatmentProduct.findFirstOrThrow({ where })
      : await db.treatmentDefinition.findFirstOrThrow({ where })
  version(product, p.expectedUpdatedAt)
  if (product.active === active) return fail(409, 'already_in_requested_state')
  const formulas =
    kind === 'FERTILIZER'
      ? await db.fertilizerRecipe.findMany({
          where: { products: { some: { productId: id } } },
          select: { id: true, collectionId: true, updatedAt: true, name: true, active: true },
          take: 101,
          orderBy: { id: 'asc' },
        })
      : await db.treatmentDefinition.findMany({
          where: kind === 'TREATMENT' ? { products: { some: { treatmentProductId: id } } } : where,
          select: { id: true, collectionId: true, updatedAt: true, name: true, active: true },
          take: 101,
          orderBy: { id: 'asc' },
        })
  if (formulas.length > 100 || formulas.some((r) => r.collectionId !== collectionId))
    return fail(409, 'review_dependencies')
  if (kind === 'DEFINITION' && active) {
    const links = await db.treatmentDefinitionProduct.findMany({
      where: { treatmentDefinitionId: id },
      include: { product: true },
      take: 101,
    })
    if (
      !links.length ||
      links.length > 100 ||
      links.some(
        (l) =>
          l.collectionId !== collectionId ||
          l.product.collectionId !== collectionId ||
          !l.product.active ||
          l.product.archivedAt
      )
    )
      return fail(409, 'review_ingredients')
  }
  const ids = formulas.map((f) => f.id)
  if (
    kind !== 'FERTILIZER' &&
    (await db.treatmentPlanStep.count({
      where: { treatmentDefinitionId: { in: ids }, plan: { status: { in: ['ACTIVE', 'PAUSED'] } } },
    }))
  )
    return fail(409, 'review_active_plans')
  if (!active && kind !== 'DEFINITION' && formulas.some((f) => f.active))
    return fail(409, 'review_active_formulas')
  const pending = await db.integrationMutationPreview.findMany({
    where: {
      collectionId,
      consumedAt: null,
      deniedAt: null,
      expiresAt: { gt: new Date() },
      operation: { notIn: ['products.lifecycle.commit', 'recipes.treatment.lifecycle.commit'] },
    },
    select: { parameters: true },
    take: 501,
  })
  if (
    pending.length > 500 ||
    pending.some((r) => [id, ...ids].some((k) => JSON.stringify(r.parameters).includes(JSON.stringify(k))))
  )
    return fail(409, 'review_pending_changes')
  return {
    state: [product, formulas],
    summary: [
      (active ? 'Restore ' : 'Archive ') + product.name + ' · ' + id,
      'Formulations reviewed · ' + (formulas.map((f) => f.name + ' (' + f.id + ')').join(', ') || 'None'),
      'Previous applications and recipe activation states remain unchanged.',
    ],
    save: async () => {
      await setProductAvailability(db, ctx.user, collectionId, id, kind, active)
      return { id }
    },
  }
}
