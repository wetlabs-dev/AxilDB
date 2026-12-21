import type { CollectionExhibit, Prisma } from '@prisma/client'
import { emitDomainEvent } from './events/emit'
import { publicationKey, revokeExhibitKey } from './exhibit-revocations'

type Actor = { id: string; role?: string | null }

// Only the native manager action can publish. This service always creates a draft,
// including when the browser reserves a token in advance.
export async function createExhibitDraft(
  tx: Prisma.TransactionClient,
  actor: Actor,
  fields: Pick<
    Prisma.CollectionExhibitUncheckedCreateInput,
    | 'collectionId'
    | 'title'
    | 'slug'
    | 'accessMode'
    | 'token'
    | 'description'
    | 'introMarkdown'
    | 'expiresAt'
    | 'settingsJson'
    | 'updateSettingsJson'
  >,
  plantInstanceIds: string[] = []
) {
  const row = await tx.collectionExhibit.create({
    data: {
      ...fields,
      createdByUserId: actor.id,
      status: 'DRAFT',
      plants: {
        create: plantInstanceIds.map((plantInstanceId, sortOrder) => ({ plantInstanceId, sortOrder })),
      },
    },
  })
  await emitDomainEvent(tx, {
    eventType: 'exhibit.created',
    collectionId: row.collectionId,
    aggregateId: row.id,
    occurredAt: row.createdAt,
    actor,
    idempotencyKey: `exhibit:${row.id}:created`,
    payload: {
      subjectId: row.id,
      recordId: row.id,
      recordType: 'CollectionExhibit',
      displayName: row.title,
      slug: row.slug,
      accessMode: row.accessMode,
      summary: row.description || undefined,
    },
  })
  return row
}

export async function withdrawExhibit(
  tx: Prisma.TransactionClient,
  actor: Actor,
  exhibit: CollectionExhibit
) {
  const { id, updatedAt, collectionId } = exhibit
  const unpublishedAt = new Date()
  await tx.collectionExhibit.update({
    where: {
      id,
      collectionId,
      updatedAt,
      publishedAt: exhibit.publishedAt,
      status: exhibit.status,
      AND: [{ token: exhibit.token }],
    },
    data: { status: 'UNPUBLISHED', revokedAt: unpublishedAt },
  })
  await emitDomainEvent(tx, {
    eventType: 'exhibit.unpublished',
    collectionId,
    aggregateId: id,
    occurredAt: unpublishedAt,
    actor,
    idempotencyKey: `exhibit:${id}:unpublished:${unpublishedAt.toISOString()}`,
    payload: {
      subjectId: id,
      recordId: id,
      recordType: 'CollectionExhibit',
      displayName: exhibit.title,
      slug: exhibit.slug,
    },
  })
  // The durable marker must precede commit. A later transaction failure can
  // leave this publication blocked, never reactivate it after a database restore.
  await revokeExhibitKey(publicationKey(exhibit))
  return { id }
}
