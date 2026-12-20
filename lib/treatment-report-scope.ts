import type { Prisma } from '@prisma/client'
import { visibleApplications, visiblePlans } from './protocols/plan-scope'

export function reportPlans(collectionId: string, userId: string): Prisma.TreatmentPlanWhereInput {
  return { collectionId, plantInstance: { collectionId }, ...visiblePlans(userId) }
}
export function reportApplications(
  collectionId: string,
  userId: string
): Prisma.TreatmentApplicationWhereInput {
  return {
    collectionId,
    voidedAt: null,
    plantInstance: { collectionId },
    ...visibleApplications(userId),
    AND: [
      { OR: [{ treatmentDefinitionId: null }, { treatment: { collectionId } }] },
      { OR: [{ treatmentPlanId: null }, { plan: { collectionId, plantInstance: { collectionId } } }] },
    ],
  }
}
