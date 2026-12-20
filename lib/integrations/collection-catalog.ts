import type { PrismaClient } from '@prisma/client'
import { fail } from './contracts'
import { resourceWhere } from './authorization'
import { operations } from './registry'
import { version, type Proposal } from './record-review'
import type { Context, DB } from './record-contracts'
import { emitDomainEvent } from '../events/emit'
import { evaluatePlantDefinitionCompleteness } from '../plant-definition-completeness'
import { findMatchingValidatedDefinition } from '../validated-definitions'
import {
  taxonomicAuthorityWhere,
  matchTaxonomicAuthorityScopes,
  reconcileTaxonomicAuthorityMatches,
} from '../taxonomic-authorities'
import { normalizePlantTagName, plantTagSlug } from '../plant-tags'
import { auditBefore, dependencies, counts, pendingWork } from './collection-graph'
import * as s from './collection-contracts'
async function authorities(db: DB, collectionId: string) {
  const orderBy = { id: 'asc' as const },
    nested = { orderBy, take: 501 }
  const rows = await db.taxonomicAuthority.findMany({
    where: taxonomicAuthorityWhere(collectionId),
    include: { scopeRules: nested, publications: nested },
    ...nested,
  })
  if (rows.reduce((n, r) => n + 1 + r.scopeRules.length + r.publications.length, 0) > 500)
    return fail(409, 'review_authorities')
  return rows
}
async function tags(db: DB, collectionId: string, plantDefinitionId?: string) {
  if (plantDefinitionId)
    await db.plantDefinition.findFirstOrThrow({ where: { id: plantDefinitionId, collectionId } })
  const options = { orderBy: { id: 'asc' as const }, take: 501 }
  const rows = await db.plantTag.findMany({ where: { collectionId }, ...options })
  const warnings = await db.treatmentTagCaution.findMany({
    where: { collectionId, treatment: { collectionId }, plantTag: { collectionId } },
    ...options,
  })
  const links = plantDefinitionId
    ? await db.plantDefinitionTag.findMany({ where: { collectionId, plantDefinitionId }, ...options })
    : []
  if (
    rows.length > 500 ||
    warnings.length > 500 ||
    links.length > 500 ||
    links.some((l) => !rows.some((t) => t.id === l.plantTagId))
  )
    return fail(409, 'review_tags')
  return { rows, warnings, links }
}
export async function readCatalog(db: DB, op: string, input: unknown) {
  if (op === 'collection.tags.read') {
    const { collectionId, definitionId } = s.tags.parse(input)
    const { rows, warnings, links } = await tags(db, collectionId, definitionId)
    return {
      items: rows.map(
        ({ id, name, category, description, icon, colorToken, active, publicVisible, updatedAt }) => ({
          id,
          name,
          category,
          description,
          icon,
          colorToken,
          active,
          publicVisible,
          updatedAt: updatedAt.toISOString(),
          cautions: warnings
            .filter((w) => w.plantTagId === id)
            .map(({ treatmentDefinitionId, severity, warningText }) => ({
              treatmentDefinitionId,
              severity,
              warningText,
            })),
        })
      ),
      assigned: links.map((r) => r.plantTagId),
    }
  }
  if (op === 'collection.authorities.read') {
    const rows = await authorities(db, s.scope.parse(input).collectionId)
    return {
      items: rows.map(
        ({ id, name, authorityType, collectionId, website, scopeRules, publications, updatedAt }) => ({
          id,
          name,
          authorityType,
          shared: !collectionId,
          website,
          updatedAt: updatedAt.toISOString(),
          rules: scopeRules.map(({ rank, taxonName, priority, qualifier }) => ({
            rank,
            taxonName,
            priority,
            qualifier,
          })),
          publications: publications.map(({ name, url, purpose }) => ({ name, url, purpose })),
        })
      ),
    }
  }
  const { collectionId, id } = s.lookup.parse(input)
  await db.plantDefinition.findFirstOrThrow({ where: { id, collectionId } })
  const result = await evaluatePlantDefinitionCompleteness(db as PrismaClient, id, collectionId)
  return {
    status: result.status,
    overallScore: result.overallScore,
    missing: result.criticalMissing.map((i) => i.label),
    next: result.recommendedNextActions.map((i) => i.label),
  }
}
export async function changeCatalog(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const userId = ctx.user.id,
    actor = { id: userId, role: ctx.user.role }
  if (op === 'collection.tags.edit') {
    const p = s.tag.parse(input),
      { collectionId, target, category, description, icon, colorToken, active } = p
    const name = normalizePlantTagName(p.name),
      slug = plantTagSlug(name)
    if (
      !slug ||
      p.name.length > 60 ||
      (await db.plantTag.count({
        where: { collectionId, slug, id: target ? { not: target.id } : undefined },
      }))
    )
      return fail(409, 'review_tag_name')
    const old = target ? await db.plantTag.findFirstOrThrow({ where: { collectionId, id: target.id } }) : null
    if (old && target) version(old, target.expectedUpdatedAt)
    const graph = target ? await dependencies(db, collectionId, 'PlantTag', [target.id]) : {}
    if (active === false && graph.treatmentTagCaution) return fail(409, 'review_treatment_cautions')
    const data = { name, slug, category, description, icon, colorToken, active }
    return {
      state: [old, graph],
      summary: [old ? 'Edit ' + old.name : 'New private tag', counts(graph)],
      save: async (previewId) => {
        const saved = target
          ? await db.plantTag.update({
              where: { id: target.id, collectionId },
              data: { ...data, archivedAt: active === undefined ? undefined : active ? null : new Date() },
            })
          : await db.plantTag.create({
              data: {
                ...data,
                collectionId,
                createdByUserId: userId,
                publicVisible: false,
                archivedAt: active === false ? new Date() : null,
              },
            })
        await emitDomainEvent(db, {
          eventType: target ? 'tag.updated' : 'tag.created',
          collectionId,
          aggregateId: saved.id,
          actor,
          idempotencyKey: 'tag:' + previewId,
          payload: { subjectId: saved.id, displayName: saved.name, publicVisible: saved.publicVisible },
        })
        return { id: saved.id }
      },
    }
  }
  if (op === 'collection.tags.assign') {
    const p = s.assign.parse(input),
      { collectionId, id, tagIds } = p
    if (new Set(tagIds).size !== tagIds.length || (!tagIds.length && !p.confirmClear))
      return fail(400, 'confirm_assignment')
    const def = await db.plantDefinition.findFirstOrThrow({ where: { id, collectionId, isValidated: false } })
    version(def, p.expectedUpdatedAt)
    const state = await tags(db, collectionId, id)
    const old = state.links.map((l) => l.plantTagId)
    if (tagIds.some((t) => !state.rows.some((r) => r.id === t && (r.active || old.includes(t)))))
      return fail(409, 'inactive_tag')
    const changed = [...old.filter((t) => !tagIds.includes(t)), ...tagIds.filter((t) => !old.includes(t))]
    return {
      state: [state, def],
      summary: [
        'Replace ' + JSON.stringify(old),
        ...state.warnings
          .filter((w) => changed.includes(w.plantTagId))
          .map((w) => w.severity + ' · ' + w.warningText),
      ],
      save: async (previewId) => {
        for (const plantTagId of changed) {
          const remove = old.includes(plantTagId),
            key = { collectionId, plantDefinitionId: id, plantTagId }
          if (remove) await db.plantDefinitionTag.deleteMany({ where: key })
          else
            await db.plantDefinitionTag.create({ data: { ...key, source: 'USER', createdByUserId: userId } })
          await emitDomainEvent(db, {
            eventType: remove ? 'plant_definition.tag_removed' : 'plant_definition.tag_added',
            collectionId,
            aggregateId: id,
            actor,
            idempotencyKey: 'tags:' + previewId + ':' + plantTagId,
            payload: { subjectId: id, plantDefinitionId: id, plantTagId },
          })
        }
        return { id }
      },
    }
  }
  if (op === 'collection.tags.merge') {
    const { collectionId, source, destination } = s.merge.parse(input)
    const ids = [source.id, destination.id]
    const rows = await db.plantTag.findMany({
      where: { collectionId, id: { in: ids }, active: true },
      orderBy: { id: 'asc' },
    })
    if (rows.length !== 2 || rows[0].publicVisible !== rows[1].publicVisible)
      return fail(409, 'incompatible_tags')
    const kept = rows.find((r) => r.id === destination.id)!,
      old = rows.find((r) => r.id === source.id)!
    version(old, source.expectedUpdatedAt)
    version(kept, destination.expectedUpdatedAt)
    const graph = await dependencies(db, collectionId, 'PlantTag', ids)
    const links = graph.plantDefinitionTag ?? [],
      warnings = graph.treatmentTagCaution ?? []
    if (
      Object.keys(graph).some((k) => !['plantDefinitionTag', 'treatmentTagCaution'].includes(k)) ||
      new Set(warnings.map((r) => r.treatmentDefinitionId)).size !== warnings.length ||
      (await db.plantDefinitionTag.count({
        where: { id: { in: links.map((l) => l.id) }, plantDefinition: { collectionId, isValidated: false } },
      })) !== links.length ||
      (await db.treatmentTagCaution.count({
        where: { id: { in: warnings.map((w) => w.id) }, treatment: { collectionId } },
      })) !== warnings.length
    )
      return fail(409, 'review_tag_links')
    await pendingWork(db, collectionId, ids, op)
    const moved = links.filter((r) => r.plantTagId === source.id)
    return {
      state: [rows, graph],
      summary: [old.name + ' → ' + kept.name, counts(graph), ...warnings.map((w) => String(w.warningText))],
      save: async (previewId) => {
        await auditBefore(db, collectionId, userId, kept.id, op, { graph, previewId })
        const duplicate = moved.filter((r) =>
          links.some((l) => l.plantTagId === kept.id && l.plantDefinitionId === r.plantDefinitionId)
        )
        await db.plantDefinitionTag.deleteMany({
          where: { collectionId, id: { in: duplicate.map((l) => l.id) } },
        })
        const where = { collectionId, plantTagId: old.id },
          data = { plantTagId: kept.id }
        await db.plantDefinitionTag.updateMany({ where, data })
        await db.treatmentTagCaution.updateMany({ where, data })
        await db.plantTag.update({
          where: { collectionId, id: old.id },
          data: { active: false, archivedAt: new Date() },
        })
        await emitDomainEvent(db, {
          eventType: 'tag.merged',
          collectionId,
          aggregateId: kept.id,
          actor,
          idempotencyKey: 'tags:' + previewId,
          payload: {
            subjectId: kept.id,
            displayName: kept.name,
            duplicateId: old.id,
            affectedDefinitions: moved.length,
          },
        })
        return { id: kept.id }
      },
    }
  }
  if (op === 'collection.authorities.edit') {
    const { collectionId, target, name, website, authorityType, addRules, addPublications } =
      s.authority.parse(input)
    const old = target
      ? await db.taxonomicAuthority.findFirstOrThrow({
          where: { id: target.id, collectionId },
          include: { scopeRules: { orderBy: { id: 'asc' } }, publications: { orderBy: { id: 'asc' } } },
        })
      : null
    if (target && old) version(old, target.expectedUpdatedAt)
    if (
      await db.taxonomicAuthority.count({
        where: {
          collectionId,
          name: { equals: name, mode: 'insensitive' },
          id: target ? { not: target.id } : undefined,
        },
      })
    )
      return fail(409, 'authority_exists')
    const data = {
      name,
      website,
      authorityType,
      scopeRules: { create: addRules },
      publications: { create: addPublications },
    }
    return {
      state: old,
      summary: ['Local authority · ' + name],
      warnings: ['Append only. Existing selections stay unchanged until reviewed separately.'],
      save: async () =>
        target
          ? db.taxonomicAuthority.update({
              where: { id: target.id, collectionId },
              data,
              select: { id: true },
            })
          : db.taxonomicAuthority.create({ data: { collectionId, ...data }, select: { id: true } }),
    }
  }
  if (op === 'collection.authorities.match') {
    const {
      id,
      collectionId,
      expectedUpdatedAt,
      selection,
      cultivarRegistrationNumber,
      registrationPublicationReference,
    } = s.match.parse(input)
    const def = await db.plantDefinition.findFirstOrThrow({ where: { id, collectionId, isValidated: false } })
    version(def, expectedUpdatedAt)
    if (def.registrationStatus || def.validatedPlantDefinitionId || def.validatedSourceDefinitionId)
      return fail(409, 'review_sealed_evidence')
    const rows = await authorities(db, collectionId)
    if (selection.mode === 'MANUAL' && !rows.some((r) => r.id === selection.authorityId))
      return fail(409, 'invalid_authority')
    const candidates = matchTaxonomicAuthorityScopes(def, rows)
    return {
      state: [def, rows],
      summary: [
        'Reconcile local matches',
        ...candidates.map((c) => c.authority.name + ' · ' + c.rule.taxonName),
      ],
      warnings: ['Evidence only. This does not certify the plant or change its registration status.'],
      save: async () => {
        await db.plantDefinition.update({
          where: { id, collectionId },
          data: { cultivarRegistrationNumber, registrationPublicationReference },
        })
        await reconcileTaxonomicAuthorityMatches(db, id, collectionId, selection)
        return { id }
      },
    }
  }
  const { id, collectionId, expectedUpdatedAt, kind, reason, notes } = s.nomination.parse(input)
  if (kind === 'DISPUTE') {
    const scope = await resourceWhere(ctx, operations.find((o) => o.id === 'plants.definitions.read')!, db)
    const def = await db.plantDefinition.findFirstOrThrow({
      where: { AND: [scope.definition, { id, collectionId: null, isValidated: true }] },
    })
    version(def, expectedUpdatedAt)
    if (
      await db.plantDefinitionDispute.count({
        where: { collectionId, validatedPlantDefinitionId: id, status: 'PENDING' },
      })
    )
      return fail(409, 'already_pending')
    return {
      state: def,
      summary: ['Dispute · ' + def.genus],
      save: async () =>
        db.plantDefinitionDispute.create({
          data: { collectionId, validatedPlantDefinitionId: id, submittedByUserId: userId, reason, notes },
          select: { id: true },
        }),
    }
  }
  const def = await db.plantDefinition.findFirstOrThrow({ where: { id, collectionId, isValidated: false } })
  version(def, expectedUpdatedAt)
  if (
    def.identificationStatus === 'PROVISIONAL' ||
    def.provisionalTaxon ||
    def.validatedPlantDefinitionId ||
    (await findMatchingValidatedDefinition(db, def)) ||
    (await db.plantDefinitionValidationCandidate.count({
      where: { collectionId, plantDefinitionId: id, status: 'PENDING' },
    }))
  )
    return fail(409, 'review_nomination')
  return {
    state: def,
    summary: ['Nominate for human review · ' + def.genus],
    save: async () =>
      db.plantDefinitionValidationCandidate.create({
        data: { collectionId, plantDefinitionId: id, nominatedByUserId: userId, notes: notes ?? reason },
        select: { id: true },
      }),
  }
}
