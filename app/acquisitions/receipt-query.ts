import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

export const identity = {
  id: true,
  genus: true,
  species: true,
  cultivarName: true,
  hybridNotation: true,
  authority: true,
  provisionalTaxon: true,
  identificationStatus: true,
  acquisitionStatus: true,
} as const
export const parties = {
  seller: { select: { name: true } },
  sellerStorefront: { select: { handleOrName: true } },
  distributor: { select: { name: true } },
  distributorOutlet: { select: { name: true } },
} as const

const receiptFields = {
  plantDefinition: { select: identity },
  ...parties,
  initialLocation: { select: { name: true } },
  sources: { include: { source: { select: { name: true } } }, orderBy: { sortOrder: 'asc' } },
  plantInstances: {
    include: { plantInstance: { select: { id: true, plantId: true, collectionId: true } } },
    orderBy: { plantInstanceId: 'asc' },
  },
  acquisitionBatch: {
    select: {
      id: true,
      collectionId: true,
      orderNumber: true,
      sharedNotes: true,
      currency: true,
      subtotal: true,
      shippingCost: true,
      tax: true,
      totalCost: true,
      status: true,
    },
  },
} satisfies Prisma.PlantAcquisitionRecordInclude
export type Line = Prisma.PlantAcquisitionRecordGetPayload<{ include: typeof receiptFields }>

// Group only on an explicit canonical batch. An individual record stays independent,
// even when the seller, plant and acquisition date are identical.
export async function receipts(collectionId: string, page: number, definitionId?: string, filter = '') {
  const size = 8
  const records = await prisma.$queryRaw<{ batch: string | null; record: string | null }[]>`
    SELECT "acquisitionBatchId" AS batch, CASE WHEN "acquisitionBatchId" IS NULL THEN id END AS record
    FROM "PlantAcquisitionRecord"
    WHERE "collectionId"=${collectionId}
    ${definitionId ? Prisma.sql`AND "plantDefinitionId"=${definitionId}` : Prisma.empty}
    ${
      filter === 'batch'
        ? Prisma.sql`AND "acquisitionBatchId" IS NOT NULL`
        : filter === 'single'
        ? Prisma.sql`AND "acquisitionBatchId" IS NULL`
        : Prisma.empty
    }
    GROUP BY 1,2 ORDER BY max("acquiredAt") DESC, max(id) DESC LIMIT ${size + 1} OFFSET ${size * (page - 1)}`
  const window = records.slice(0, size)
  const lines = window.length
    ? await prisma.plantAcquisitionRecord.findMany({
        where: {
          collectionId,
          OR: window.map((x) => (x.batch !== null ? { acquisitionBatchId: x.batch } : { id: x.record! })),
        },
        include: receiptFields,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
    : []
  const groups = window
    .map((x) =>
      lines.filter((line) => (x.batch !== null ? x.batch === line.acquisitionBatchId : x.record === line.id))
    )
    .filter((group) => group.length)
  return { groups, more: records.length > size }
}
