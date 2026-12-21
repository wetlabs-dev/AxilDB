'use server'

import { dateInputValue, parseDateLocal, parseDateTimeLocal, timeZoneForPreference } from '@/lib/time'
import { randomUUID } from 'crypto'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { audit, requireServerAdmin } from '@/lib/auth'
import { collectionPath, requireCollectionGardener, requireCollectionManager } from '@/lib/collections'
import { emitDomainEvent } from '@/lib/events/emit'
import { appendObservation, appendCorrection } from '@/lib/events/manual-history'
import { prisma } from '@/lib/prisma'

const val = (fd: FormData, key: string) => String(fd.get(key) || '').trim()

export async function addManualHistoricalEvent(fd: FormData) {
  const context = await requireCollectionGardener(val(fd, 'collectionSlug'))
  const plantInstanceId = val(fd, 'plantInstanceId')
  const visibility = val(fd, 'visibility') || 'COLLECTION_MEMBER'
  const timezone = timeZoneForPreference(await prisma.emailPreference.findUnique({where:{userId:context.user.id},select:{timezone:true}}))
  const raw = val(fd, 'occurredAt')
  const dateOnly = val(fd, 'dateOnly') === 'on'
  const localDate = raw.slice(0, 10)
  const occurredAt = dateOnly ? parseDateLocal(localDate, timezone) : parseDateTimeLocal(raw, timezone)
  if (!occurredAt || !Number.isFinite(+occurredAt) || occurredAt > new Date() || dateInputValue(occurredAt, timezone) !== localDate)
    throw new Error('A valid historical date and time is required.')
  const saved = await prisma.$transaction(tx => appendObservation(tx, context, {
    plantInstanceId, visibility, occurredAt, dateOnly, timezone, localDate: dateOnly ? localDate : undefined,
    title: val(fd, 'title') || 'Historical observation', description: val(fd, 'description'),
    category: val(fd, 'category') || 'observation', context: val(fd, 'context') || undefined,
  }))
  await audit(context.user, 'CREATE', 'DOMAIN_EVENT', saved.id, 'Added manual historical entry', { plantInstanceId, occurredAt, visibility }, context.collection.id)
  revalidatePath(collectionPath(context.collection.slug, `/instances/${plantInstanceId}`))
  redirect(collectionPath(context.collection.slug, '/activity?manual=added'))
}

export async function correctDomainEvent(fd: FormData) {
  const context = await requireCollectionManager(val(fd, 'collectionSlug'))
  const eventId = val(fd, 'eventId')
  const correction = await prisma.$transaction(tx => appendCorrection(tx, context, {
    eventId, title: val(fd, 'title') || 'Event correction', reason: val(fd, 'reason'), correctedSummary: val(fd, 'correctedSummary'),
  }))
  await audit(context.user, 'CORRECT', 'DOMAIN_EVENT', eventId, 'Corrected historical event', { correctionEventId: correction.id, reason: val(fd, 'reason') }, context.collection.id)
  redirect(collectionPath(context.collection.slug, `/activity/${eventId}`))
}

export async function redactDomainEvent(fd: FormData) {
  const user = await requireServerAdmin()
  const eventId = val(fd, 'eventId')
  const reason = val(fd, 'reason')
  if (!reason) throw new Error('A redaction reason is required.')
  const original = await prisma.domainEvent.findUniqueOrThrow({ where: { id: eventId } })
  const redactedAt = new Date()
  const redactionId = randomUUID()
  const redaction = await prisma.$transaction(async (tx) => {
    const created = await emitDomainEvent(tx, {
      eventType: 'event.redacted', collectionId: original.collectionId, aggregateId: original.id,
      actor: { id: user.id, role: user.role }, visibility: 'SERVER_ADMIN', occurredAt: redactedAt,
      idempotencyKey: `event-redaction:${redactionId}`, causationId: original.id,
      payload: { subjectId: redactionId, targetEventId: original.id, displayName: original.eventType, title: 'Event redacted', summary: reason },
    })
    if (!created) throw new Error('Event engine is disabled.')
    await tx.domainEvent.update({ where: { id: original.id }, data: { redactedAt, supersededByEventId: created.id } })
    return created
  })
  await audit(user, 'REDACT', 'DOMAIN_EVENT', original.id, `Redacted ${original.eventType}`, { redactionEventId: redaction.id, reason }, original.collectionId)
  redirect(`/server/events/${original.id}`)
}

export async function retryDomainEvent(fd: FormData) {
  const user = await requireServerAdmin()
  const eventId = val(fd, 'eventId')
  const event = await prisma.domainEvent.findUniqueOrThrow({ where: { id: eventId } })
  await prisma.domainEvent.update({ where: { id: event.id }, data: { processingStatus: 'PENDING', nextAttemptAt: new Date(), lastProcessingError: null, ignoredAt: null, ignoredByUserId: null, ignoreReason: null } })
  await audit(user, 'RETRY', 'DOMAIN_EVENT', event.id, `Queued ${event.eventType} for retry`, undefined, event.collectionId)
  revalidatePath('/server/events')
}

export async function ignoreDomainEvent(fd: FormData) {
  const user = await requireServerAdmin()
  const eventId = val(fd, 'eventId')
  const reason = val(fd, 'reason')
  if (!reason) throw new Error('An ignore reason is required.')
  const event = await prisma.domainEvent.findUniqueOrThrow({ where: { id: eventId } })
  await prisma.domainEvent.update({ where: { id: event.id }, data: { processingStatus: 'PROCESSED', processedAt: new Date(), ignoredAt: new Date(), ignoredByUserId: user.id, ignoreReason: reason, nextAttemptAt: null } })
  await audit(user, 'IGNORE', 'DOMAIN_EVENT', event.id, `Ignored ${event.eventType}`, { reason }, event.collectionId)
  revalidatePath('/server/events')
}
