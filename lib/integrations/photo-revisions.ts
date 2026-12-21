import type { DB } from './record-contracts'
import { revision } from './review-gallery-contracts'

// Keep contributor identity in the private audit trail, never in the public caption.
export async function saveRevision(
  db: DB,
  collectionId: string,
  userId: string,
  photo: { id: string; entityType: string; entityId: string },
  action: 'CAPTION' | 'METADATA' | 'FRAMING' | 'TYPE',
  reason: string,
  before: unknown,
  after: unknown
) {
  const metadata = revision.parse({
    entityType: photo.entityType,
    entityId: photo.entityId,
    reason,
    before,
    after,
  })
  await db.auditLog.create({
    data: {
      collectionId,
      userId,
      entityType: 'PHOTO',
      entityId: photo.id,
      action: 'PHOTO_REVISION_' + action,
      summary: 'External photo correction',
      metadata: JSON.stringify(metadata),
    },
  })
}
