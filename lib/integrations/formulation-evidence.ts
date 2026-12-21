import { z } from 'zod'
import type { DB } from './record-contracts'
import { fail } from './contracts'
import { scope, id } from './care-review-spec'

export const evidenceLookup = scope.extend({
  plantInstanceId: id,
  eventId: id.describe('FERTILIZED event from care history'),
})
const literal = z.string().max(4000).nullable().default(null)
const ingredient = z.object({
  recipeId: id,
  productId: id,
  amount: literal,
  unit: literal,
  notes: literal,
  product: z.object({ id, collectionId: id, name: z.string().max(400), brand: literal }),
})
// Parse only fields that describe the recorded mix. Product inventory, prices,
// actor identifiers and the original mutation metadata must stay private.
const snapshot = z.object({
  id,
  collectionId: id,
  name: z.string().max(400),
  updatedAt: z.iso.datetime().nullable().default(null),
  declaredNpk: literal,
  calculatedNpk: literal,
  applicationMethod: literal,
  dilutionInstructions: literal,
  doseAmount: literal,
  doseUnit: literal,
  waterVolume: literal,
  waterVolumeUnit: literal,
  strengthLabel: literal,
  safetyNotes: literal,
  products: z.array(ingredient).max(100).nullable().default(null),
})
export const evidenceResult = z.object({
  eventId: id,
  plantInstanceId: id,
  performedAt: z.iso.datetime(),
  fertilizerRecipeId: id.nullable(),
  status: z.enum(['RECORDED', 'UNAVAILABLE']),
  formulation: snapshot.nullable(),
})
export async function readEvidence(db: DB, input: unknown) {
  const { collectionId, plantInstanceId, eventId } = evidenceLookup.parse(input)
  const event = await db.plantCareEvent.findFirst({
    where: {
      id: eventId,
      collectionId,
      plantInstanceId,
      plantInstance: { collectionId },
      eventType: 'FERTILIZED',
    },
    select: {
      performedAt: true,
      metadata: true,
      fertilizerRecipeId: true,
      fertilizerRecipe: { select: { collectionId: true } },
    },
  })
  if (!event || (event.fertilizerRecipe && event.fertilizerRecipe.collectionId !== collectionId))
    return fail(404, 'resource_not_found')
  const { fertilizerRecipeId } = event
  const metadata = z
    .object({ fertilizerRecipeId: id.nullish(), fertilizerSnapshot: snapshot.nullish() })
    .safeParse(event.metadata ?? {})
  if (!metadata.success) return fail(409, 'review_fertilizer_snapshot')
  const formulation = metadata.data.fertilizerSnapshot ?? null
  if (
    formulation &&
    (formulation.collectionId !== collectionId ||
      formulation.id !== fertilizerRecipeId ||
      (metadata.data.fertilizerRecipeId != null && formulation.id !== metadata.data.fertilizerRecipeId) ||
      formulation.products?.some(
        (link) =>
          link.recipeId !== formulation.id ||
          link.productId !== link.product.id ||
          link.product.collectionId !== collectionId
      ))
  )
    return fail(409, 'review_fertilizer_snapshot')
  return {
    eventId,
    plantInstanceId,
    performedAt: event.performedAt.toISOString(),
    fertilizerRecipeId,
    status: formulation ? 'RECORDED' : 'UNAVAILABLE',
    formulation,
  }
}
