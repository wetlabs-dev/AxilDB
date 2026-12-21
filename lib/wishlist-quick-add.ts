import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { auditIntent, claimIntent, validBudget } from './acquisition-audit'
import { emitDomainEvent } from './events/emit'
import { normalizePlantDefinitionIdentity } from './plant-identity'
import { plantName } from './utils'
import { draftWhere, readWishlistDraft, wishInput } from './wishlist-draft'

type DB = Prisma.TransactionClient
const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const quickReview = wishInput.extend({
  id: z.string().max(100).default(''),
  choice: z.string().min(1).max(100),
  review: z.string().length(64),
  note: z.string().trim().max(2000),
  request: z.uuid(),
  label: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .regex(/[\p{L}\p{N}]/u),
  acknowledged: z.literal(true),
})

const normalized = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

export async function matchingTargets(tx: DB, collectionId: string, names: string[]) {
  const terms = [
    ...new Set(names.filter(Boolean).flatMap((n) => normalized(n).split(' ').filter(Boolean).slice(0, 5))),
  ].slice(0, 14)
  if (!terms.length) return []
  const contains = (token: string) => ({ contains: token, mode: 'insensitive' as const })
  const where = { collectionId, isValidated: false }
  const rows = await tx.plantDefinition.findMany({
    where: {
      ...where,
      OR: terms.map((t) => ({
        OR: [
          { provisionalTaxon: contains(t) },
          { genus: contains(t) },
          { species: contains(t) },
          { cultivarName: contains(t) },
          { aliases: { some: { collectionId, name: contains(t) } } },
        ],
      })),
    },
    select: {
      id: true,
      genus: true,
      species: true,
      cultivarName: true,
      hybridNotation: true,
      identificationStatus: true,
      provisionalTaxon: true,
      acquisitionStatus: true,
      maximumPurchasePrice: true,
      updatedAt: true,
      aliases: { where: { collectionId }, select: { name: true }, take: 12, orderBy: { id: 'asc' } },
      _count: { select: { instances: { where: { collectionId, status: 'ACTIVE' } } } },
    },
    orderBy: { id: 'asc' },
    take: 501,
  })
  const wanted = names.filter(Boolean).map(normalized)
  return rows
    .map((r) => {
      const name = plantName(r)
      const exact = wanted.includes(normalized(name))
      const aliases = r.aliases.map((a) => normalized(a.name))
      const alias = aliases.some((a) => wanted.includes(a))
      const tokens = normalized([name, ...aliases].join(' ')).split(' ')
      const score = exact ? 100 : alias ? 90 : terms.filter((t) => tokens.includes(t)).length
      return {
        id: r.id,
        name,
        exact,
        alias,
        score,
        status: r.acquisitionStatus,
        maximum: r.maximumPurchasePrice?.toString() ?? '',
        owned: r._count.instances,
        updatedAt: r.updatedAt.toISOString(),
      }
    })
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, 20)
}
export async function reviewTarget(tx: DB, collectionId: string, userId: string, name: string, id: string) {
  const draft = id ? await readWishlistDraft(tx, collectionId, userId, id) : null
  if (id && (!draft || draft.name !== name || draft.status === 'CANCELLED')) return null
  const proposal = draft?.proposal
  const matches = await matchingTargets(tx, collectionId, [
    name,
    proposal?.identity || '',
    ...(proposal?.alternatives ?? []),
    ...(proposal?.aliases ?? []),
  ])
  const version = id
    ? await tx.aiCuratorJob.findFirstOrThrow({
        where: { ...draftWhere(collectionId, userId), id },
        select: { updatedAt: true },
      })
    : null
  return { matches, draft, review: fingerprint([collectionId, userId, name, draft, matches, version]) }
}

export async function recordWish(
  tx: DB,
  collectionId: string,
  user: { id: string; role: string; email: string },
  input: z.infer<typeof quickReview>
) {
  const { name, id, choice, maximum, note, request, label } = input
  const auditId = 'quick-' + fingerprint([collectionId, user.id, request])
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(186105, hashtext(${collectionId}))`
  const previous = await tx.auditLog.findUnique({ where: { id: auditId } })
  if (previous) return { error: 'This review was already submitted. Reload your wishlist.' }
  const reviewed = await reviewTarget(tx, collectionId, user.id, name, id)
  if (!reviewed || input.review !== reviewed.review)
    return { error: 'The draft or matching plants changed. Review the name again.' }
  const match = reviewed.matches.find((m) => m.id === choice)
  const prior = match
    ? await tx.plantDefinition.findFirst({ where: { id: choice, collectionId, isValidated: false } })
    : null
  if (choice !== 'new' && (!prior || !match || prior.updatedAt.toISOString() !== match.updatedAt))
    return { error: 'Review the existing definition again.' }
  if (!validBudget(prior?.idealPurchasePrice?.toString(), maximum || undefined))
    return { error: 'The maximum is below the existing ideal price.' }
  const status = prior?.acquisitionStatus === 'ACTIVELY_SEEKING' ? 'ACTIVELY_SEEKING' : 'WISHLIST'
  const priority = prior?.acquisitionPriority ?? 3
  const data = {
    acquisitionStatus: status,
    acquisitionPriority: priority,
    maximumPurchasePrice: maximum || undefined,
  } as const
  if (prior && !(await claimIntent(tx, collectionId, prior, match?.updatedAt))) throw Error('Conflicting edit')
  const row = prior
    ? await tx.plantDefinition.update({ where: { id: prior.id, collectionId }, data })
    : await tx.plantDefinition.create({
        data: {
          collectionId,
          ...normalizePlantDefinitionIdentity({
            genus: 'Unidentified',
            species: 'sp.',
            provisionalTaxon: label,
          }),
          confidence: 'UNCERTAIN',
          ...data,
        },
      })
  await auditIntent(tx, user, collectionId, prior, row, 'quick-add')
  await tx.auditLog.create({
    data: {
      id: auditId,
      userId: user.id,
      userEmail: user.email,
      userRole: user.role,
      collectionId,
      action: 'CONFIRM',
      entityType: 'WISHLIST_REVIEW',
      entityId: row.id,
      summary: 'Confirmed Wishlist Quick Add',
      metadata: JSON.stringify({ name, draftId: id || null, reused: !!prior }),
    },
  })
  const displayName = plantName(row)
  const event = { collectionId, aggregateId: row.id, actor: { id: user.id, role: user.role } }
  await emitDomainEvent(tx, {
    ...event,
    eventType: 'acquisition.intent_updated',
    idempotencyKey: auditId + ':intent',
    payload: { subjectId: row.id, displayName, title: 'Confirmed wishlist intent', status, priority },
  })
  if (status !== prior?.acquisitionStatus)
    await emitDomainEvent(tx, {
      ...event,
      eventType:
        prior?.acquisitionStatus === 'FULFILLED'
          ? 'wishlist.reactivated'
          : prior?.acquisitionStatus
          ? 'wishlist.status_changed'
          : 'wishlist.added',
      idempotencyKey: auditId + ':wishlist',
      payload: {
        subjectId: row.id,
        displayName,
        status,
        priority,
        previousStatus: prior?.acquisitionStatus ?? null,
      },
    })
  if (note) {
    const draft = reviewed.draft
    const title = draft?.proposal ? 'Quick Add · reviewed AI draft' : 'Quick Add · research note'
    const created = await tx.acquisitionResearchEntry.create({
      data: {
        collectionId,
        plantDefinitionId: row.id,
        createdByUserId: user.id,
        title,
        body: note,
        occurredAt: new Date(),
        sourceCitation: draft?.proposal ? 'AI suggestion reviewed by user · ' + draft.completedAt : null,
        urlsJson: draft?.proposal?.sources ?? [],
      },
    })
    await emitDomainEvent(tx, {
      ...event,
      eventType: 'acquisition.research_added',
      idempotencyKey: auditId + ':note',
      payload: {
        subjectId: row.id,
        recordId: created.id,
        recordType: 'AcquisitionResearchEntry',
        displayName,
        title,
        summary: title,
      },
    })
  }
  if (id)
    await tx.aiCuratorJob.updateMany({
      where: {
        ...draftWhere(collectionId, user.id),
        id,
        status: { in: ['QUEUED', 'DEFERRED', 'WAITING_FOR_HUMAN'] },
      },
      data: { status: 'CANCELLED', resultSummary: 'Manual entry chosen.' },
    })
  return { id: row.id }
}
