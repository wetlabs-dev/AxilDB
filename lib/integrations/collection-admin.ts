import {changeWatch,readWatch} from './wishlist-watch'
import { readWishlistDraft, wishInput } from '../wishlist-draft'
import { queueWishlistResearch } from '../wishlist-queue'
import { fail } from './contracts'
import { legacyOutputIds } from '../protocols/legacy-outputs'
import { guardAccessions } from '../protocols/retention'
import { emitDomainEvent } from '../events/emit'
import { version, type Proposal } from './record-review'
import type { Context, DB } from './record-contracts'
import { definition } from './record-contracts'
import { auditBefore, dependencies, counts } from './collection-graph'
import { history, transfer } from './collection-transfers'
import { consolidate } from './collection-merges'
import { readPlaces, changePlace } from './collection-locations'
import { readCatalog, changeCatalog } from './collection-catalog'
import { wishlist, commerce } from './collection-commerce'
import * as s from './collection-contracts'

async function notes(db: DB, ctx: Context, collectionId: string, entityId: string) {
  const rows = await db.note.findMany({
    where: { collectionId, entityType: 'PLANT_INSTANCE', entityId },
    orderBy: { id: 'asc' },
    take: 501,
  })
  if (rows.length > 500) return fail(409, 'review_capacity')
  const ids = rows.map((r) => r.id)
  const legacy = await legacyOutputIds(db, collectionId, ids)
  const manager = await db.collectionMembership.findFirst({
    where: { collectionId, userId: ctx.user.id, status: 'ACTIVE', role: { in: ['MANAGER', 'OWNER'] } },
  })
  const own = new Set(
    (
      await db.auditLog.findMany({
        where: {
          collectionId,
          entityType: 'NOTE',
          entityId: { in: ids },
          userId: ctx.user.id,
          action: 'CREATE',
        },
      })
    ).map((r) => r.entityId)
  )
  return rows
    .filter((r) => !legacy.has(r.id))
    .map(({ id, note, updatedAt }) => ({
      id,
      note,
      updatedAt: updatedAt.toISOString(),
      canRetract: !!manager || own.has(id),
    }))
}
async function archived(db: DB, collectionId: string, id: string) {
  const plant = await db.plantInstance.findFirstOrThrow({
    where: { id, collectionId, status: 'ARCHIVED', mergeConstituent: null },
  })
  const transferred = !!(await db.plantTransferRequest.count({
    where: { sourcePlantInstanceId: id, status: 'ACCEPTED' },
  }))
  const { status, archiveDate, archiveReason, archiveNotes, updatedAt } = plant
  return {
    id,
    status,
    archiveDate: archiveDate?.toISOString() ?? null,
    archiveReason,
    archiveNotes,
    updatedAt: updatedAt.toISOString(),
    transferred,
  }
}
const places = /^collection\.(movement|locations)\./
export async function readAdministration(db: DB, ctx: Context, op: string, input: unknown) {
  if (op === 'collection.transfer.history') return history(db, input)
  if (places.test(op)) return readPlaces(db, op, input)
  if(op==='collection.wishlist.watch.read')return readWatch(db,ctx,input)
  if (op === 'collection.wishlist.draft.read') {
    const { collectionId, id } = s.lookup.parse(input)
    return (await readWishlistDraft(db, collectionId, ctx.user.id, id)) ?? fail(404, 'draft_unavailable')
  }
  if (op === 'collection.wishlist.read') return wishlist(db, input)
  if (op === 'collection.profile.read') {
    const row = await db.collection.findUniqueOrThrow({
      where: { id: s.scope.parse(input).collectionId },
      select: { id: true, name: true, description: true, wishlistIntro: true, updatedAt: true },
    })
    return { ...row, updatedAt: row.updatedAt.toISOString() }
  }
  if (op === 'collection.archive.read' || op === 'collection.notes.read') {
    const { id, collectionId } = s.lookup.parse(input)
    if (op === 'collection.archive.read') return archived(db, collectionId, id)
    await db.plantInstance.findFirstOrThrow({ where: { id, collectionId, status: 'ACTIVE' } })
    return { items: await notes(db, ctx, collectionId, id) }
  }
  return readCatalog(db, op, input)
}
export async function reviewAdministration(
  db: DB,
  ctx: Context,
  op: string,
  input: unknown,
  createDefinition: (db: DB, ctx: Context, p: ReturnType<typeof definition.parse>) => Promise<Proposal>
): Promise<Proposal> {
  if (places.test(op)) return changePlace(db, ctx, op, input)
  if(op.startsWith('collection.wishlist.watch.'))return changeWatch(db,ctx,op,input)
  if (op === 'collection.wishlist.draft') {
    const { collectionId, name, maximum } = s.requestDraft.parse(input)
    const request = wishInput.parse({ name, maximum: maximum ?? '' })
    const config = await db.aiCuratorSettings.findUnique({ where: { id: 'global' }, select: { enabled: true, deferredCurator: true, model: true, updatedAt: true } })
    if (!config?.enabled || !config.deferredCurator || !['gpt-6-luna','gpt-6.1-terra'].includes(config.model) || !process.env.OPENAI_API_KEY || !await db.collection.count({
      where: { id: collectionId, status: 'ACTIVE', aiFeaturesEnabled: true, aiCuratorEnabled: true },
    })) return fail(409, 'research_unavailable')
    return {
      state: [request, config.updatedAt.toISOString()],
      summary: ['Request a private Wishlist draft for ' + name],
      warnings: ['Eight-hour background research uses temporary provider storage and may incur web search charges. Only the name is shared. Final creation requires a separate review in Wishlist.'],
      save: async () => {
        try {
          return await queueWishlistResearch(db, collectionId, ctx.user.id, request)
        } catch (error) {
          if (error instanceof Error && /^(AI provider unavailable|AI Curator is disabled|Background research is unavailable|Research budget unavailable|Hourly research limit reached)/.test(error.message))
            return fail(409, 'research_unavailable')
          throw error
        }
      },
    }
  }
  if (op.startsWith('collection.transfer.')) return transfer(db, ctx, op, input)
  if (/^collection\.(directory|wishlist)\./.test(op)) return commerce(db, ctx, op, input)
  if (['collection.accessions.merge', 'collection.definitions.merge'].includes(op))
    return consolidate(db, ctx, op, input)
  const userId = ctx.user.id
  if (op === 'collection.profile.edit') {
    const p = s.profile.parse(input),
      { collectionId, id, fields } = p
    if (id !== collectionId || !Object.keys(fields).length) return fail(400, 'invalid_profile')
    const row = await db.collection.findUniqueOrThrow({ where: { id } })
    version(row, p.expectedUpdatedAt)
    return {
      state: row,
      summary: Object.keys(fields).map(
        (k) => k + ' previously · ' + JSON.stringify(row[k as keyof typeof fields])
      ),
      warnings: ['This wording may be public. Links, membership and visibility stay unchanged.'],
      save: async () => db.collection.update({ where: { id }, data: fields, select: { id: true } }),
    }
  }
  if (op.startsWith('collection.notes.')) {
    const p = op.endsWith('.add') ? s.addNote.parse(input) : s.retract.parse(input)
    const { collectionId, id } = p,
      entityId = 'note' in p ? id : p.plantInstanceId
    const plant = await db.plantInstance.findFirstOrThrow({
      where: { collectionId, id: entityId, status: 'ACTIVE', mergeConstituent: null },
    })
    if ('note' in p) {
      version(plant, p.expectedUpdatedAt)
      return {
        state: plant,
        summary: ['Add a note · ' + plant.plantId],
        save: async () => {
          const note = await db.note.create({
            data: { collectionId, entityType: 'PLANT_INSTANCE', entityId, note: p.note },
          })
          await db.auditLog.create({
            data: {
              collectionId,
              userId,
              entityType: 'NOTE',
              entityId: note.id,
              action: 'CREATE',
              summary: 'Added accession note',
            },
          })
          return { id: note.id }
        },
      }
    }
    const prior = (await notes(db, ctx, collectionId, entityId)).find((r) => r.id === id)
    if (!prior?.canRetract || prior.updatedAt !== p.expectedUpdatedAt) return fail(409, 'review_note')
    return {
      state: [plant, prior],
      summary: ['Retract from ' + plant.plantId, prior.note],
      save: async () => db.note.delete({ where: { id, collectionId, entityId }, select: { id: true } }),
    }
  }
  if (op.startsWith('collection.archive.')) {
    const p = s.patch.or(s.archiveEdit).parse(input)
    const { collectionId, id } = p,
      prior = await archived(db, collectionId, id)
    if (prior.transferred || prior.updatedAt !== p.expectedUpdatedAt) return fail(409, 'review_archive')
    await guardAccessions(db, collectionId, [id])
    const graph = await dependencies(db, collectionId, 'PlantInstance', [id])
    if (graph.plantTransferRequest?.some((r) => r.status === 'PENDING')) return fail(409, 'pending_transfer')
    return {
      state: [prior, graph],
      summary: [JSON.stringify(prior), counts(graph)],
      warnings: ['Restoration resumes care eligibility and may notify followers. No care is completed.'],
      save: async (previewId) => {
        await auditBefore(db, collectionId, userId, id, op, { prior, previewId })
        const plant = await db.plantInstance.update({
          where: { id, collectionId, status: 'ARCHIVED' },
          data:
            'archiveReason' in p
              ? { archiveReason: p.archiveReason, archiveNotes: p.archiveNotes }
              : { status: 'ACTIVE', archiveDate: null, archiveNotes: null, archiveReason: null },
        })
        if (plant.status === 'ACTIVE')
          await emitDomainEvent(db, {
            eventType: 'plant.restored',
            collectionId,
            aggregateId: id,
            actor: { id: userId, role: ctx.user.role },
            occurredAt: new Date(),
            idempotencyKey: 'restore:' + previewId,
            payload: {
              subjectId: id,
              plantInstanceId: id,
              plantId: plant.plantId,
              displayName: plant.plantId,
            },
          })
        return { id }
      },
    }
  }
  if (op === 'collection.definitions.copy') {
    const { id, collectionId, expectedUpdatedAt, reason, idempotencyKey, ...fields } = s.copy.parse(input)
    const prior = await db.plantDefinition.findFirstOrThrow({
      where: { collectionId, id, isValidated: false },
    })
    version(prior, expectedUpdatedAt)
    const { wikipediaUrl, inaturalistUrl, powoUrl, gbifUrl, description } = prior
    const references = { wikipediaUrl, inaturalistUrl, powoUrl, gbifUrl, description }
    const change = await createDefinition(
      db,
      ctx,
      definition.parse({ collectionId, reason, idempotencyKey, fields: { ...fields, ...references } })
    )
    return {
      ...change,
      state: [prior, change.state],
      summary: ['Copy local description and references · ' + JSON.stringify(references), ...change.summary],
    }
  }
  return changeCatalog(db, ctx, op, input)
}
