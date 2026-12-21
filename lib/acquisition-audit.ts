import type { PlantDefinition, Prisma } from '@prisma/client'
import { plantName } from './utils'

const intentKeys = [
  'acquisitionStatus',
  'acquisitionPriority',
  'idealPurchasePrice',
  'maximumPurchasePrice',
  'desiredSpecimenSize',
  'desiredLocationId',
  'acquisitionInterestNotes',
  'acquisitionResearchSummary',
  'preferredVendorsJson',
] as const

type Links = {
  preferredSellers?: { sellerId: string; sellerStorefrontId: string | null }[]
  preferredDistributorIds?: string[]
}

export function intentChanges(
  before: PlantDefinition | null,
  after: PlantDefinition,
  oldLinks: Links = {},
  newLinks: Links = {}
) {
  const changes: Record<string, { before: unknown; after: unknown }> = {}
  function compare(key: string, a: unknown, b: unknown) {
    if (JSON.stringify(a) !== JSON.stringify(b)) changes[key] = { before: a, after: b }
  }
  for (const key of intentKeys) compare(key, before?.[key] ?? null, after[key])
  for (const key of ['preferredSellers', 'preferredDistributorIds'] as const) {
    if (newLinks[key]) compare(key, oldLinks[key] ?? [], newLinks[key])
  }
  return changes
}

// Only the collection administrator audit log receives private before/after values.
// Never attach this data to public events, integration responses or request logs.
export async function auditIntent(
  tx: Prisma.TransactionClient,
  user: { id: string; email?: string | null; role?: string },
  collectionId: string,
  before: PlantDefinition | null,
  after: PlantDefinition,
  source: string,
  oldLinks?: Links,
  newLinks?: Links,
  previewId?: string
) {
  if (
    after.collectionId !== collectionId ||
    (before && (before.id !== after.id || before.collectionId !== collectionId))
  )
    throw new Error('Invalid acquisition audit target.')
  const changes = intentChanges(before, after, oldLinks, newLinks)
  if (!Object.keys(changes).length) return
  await tx.auditLog.create({
    data: {
      collectionId,
      userId: user.id,
      userEmail: user.email,
      userRole: user.role,
      action: before ? 'UPDATE' : 'CREATE',
      entityType: 'PLANT_DEFINITION',
      entityId: after.id,
      summary: (before ? 'Updated acquisition intent for ' : 'Added acquisition target ') + plantName(after),
      metadata: JSON.stringify({ source, previewId, changes }),
    },
  })
}

export function validBudget(ideal?: string | null, maximum?: string | null) {
  return (
    [ideal, maximum].every((v) => v == null || /^\d{1,9}(\.\d{1,2})?$/.test(v)) &&
    (ideal == null || maximum == null || Number(ideal) <= Number(maximum))
  )
}

// Claim exactly the version the browser rendered. A failed transaction rolls back
// the claim as well as its dependent writes, including acquisition records.
export async function claimIntent(
  tx: Prisma.TransactionClient,
  collectionId: string,
  row: Pick<PlantDefinition, 'id' | 'updatedAt'>,
  expected: string | undefined
) {
  if (row.updatedAt.toISOString() !== expected) return false
  const result = await tx.plantDefinition.updateMany({
    where: { id: row.id, collectionId, updatedAt: row.updatedAt },
    data: { updatedAt: new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1)) },
  })
  return result.count === 1
}
