import type { Prisma } from '@prisma/client'
import { z } from 'zod'

export const documentReference = z.strictObject({
  kind: z.enum(['RECEIPT', 'INVOICE', 'SUPPORTING']),
  reference: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\\/:@\u0000-\u001f\u007f]+$/)
    .describe('Local document reference only. No URLs, paths or private contents.'),
  sha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional()
    .describe('Optional digest of the original local file. Never guess it.'),
})
// Store references, never the original private receipt in a public image directory.
export async function documents(db: Prisma.TransactionClient, collectionId: string, id: string) {
  const entries = await db.auditLog.findMany({
    where: { collectionId, entityId: id, entityType: 'ACQUISITION_DOCUMENT' },
    select: { metadata: true },
    orderBy: { id: 'asc' },
    take: 11,
  })
  if (entries.length > 10) throw new Error('Unexpected document count')
  return entries.map((r) => documentReference.parse(JSON.parse(r.metadata!).document))
}
