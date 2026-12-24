import type { Context, DB } from './record-contracts'
import * as s from './record-contracts'
import {details,profileExtras,registrationReview,locked,type Extras} from './identity-review'
import {identityLinks} from './identity-links'
import { fail } from './contracts'
import { reviewDigest } from '../protocols/store'
import { dateInputValue } from '../time'
import { expectedPlantIdForInstance } from '../plant-id'
import { normalizePlantDefinitionIdentity } from '../plant-identity'
import { localDefinitionIdentityWhere } from '../plant-identification-history'
import {
  matchTaxonomicAuthorityScopes,
  reconcileTaxonomicAuthorityMatches,
  taxonomicAuthorityWhere,
} from '../taxonomic-authorities'
import { emitDomainEvent } from '../events/emit'
import {readOrderData, reviewOrder} from './order-review'
import { readCommerce, reviewCommerce } from './purchase-records'
import { readStock, reviewProduct } from './product-records'
import { plantName } from '../utils'

import { type Proposal, zone, paging, page, version, day } from './record-review'
const identityFields = {
  id: true,
  updatedAt: true,
  genus: true,
  species: true,
  hybridNotation: true,
  cultivarName: true,
  authority: true,
  confidence: true,
  provisionalTaxon: true,
  identificationStatus: true,
  description: true,
  wikipediaUrl: true,
  inaturalistUrl: true,
  powoUrl: true,
  gbifUrl: true,
} as const

import { reviewSpec } from './care-review-list'
import * as calendarReview from './review-calendar'
import * as healthReview from './review-health'
import * as therapyReview from './review-therapy'
import * as husbandryReview from './review-husbandry'
import * as lifecycleReview from './review-lifecycle'
import * as designerReview from './review-designer'
import * as obligationsReview from './review-obligations'
import * as campaignsReview from './review-campaigns'
import * as reportsReview from './review-reports'
import * as researchReview from './review-research'
import * as feedbackReview from './review-feedback'
import * as monitoringReview from './review-monitoring'
import * as gallery from './review-gallery'
import * as handoffs from './review-handoffs'
import * as formulation from './review-formulation'
import * as activity from './review-activity'
import * as search from './collection-search'
const careServices={search,activity,formulation,gallery,handoffs,reports:reportsReview,research:researchReview,feedback:feedbackReview,monitoring:monitoringReview,lifecycle:lifecycleReview,designer:designerReview,obligations:obligationsReview,campaigns:campaignsReview,calendar:calendarReview,health:healthReview,therapy:therapyReview,husbandry:husbandryReview}
import {readAdministration,reviewAdministration} from './collection-admin'
export async function readRecords(db: DB, ctx: Context, op: string, input: Record<string, unknown>) {
  if(op==='plants.identity.details.read')return details(db,ctx,input)
  const spec=reviewSpec(op)
  if(spec)return careServices[spec.domain].read(db,ctx,spec.id,input)
  if(op.startsWith('collection.'))return readAdministration(db,ctx,op,input)
  if (op === 'products.inventory.read') return readStock(db, s.lookup.parse(input))
  if (/^botany\.purchases\.(orders|questions)\./.test(op)) return readOrderData(db,ctx,op,input)
  if (op.startsWith('botany.')) return readCommerce(db, ctx, op, input)
  if (op === 'plants.taxonomy.read') {
    const p = s.definitions.parse(input),
      { collectionId } = p
    const pattern = { contains: p.q, mode: 'insensitive' as const }
    const rows = await db.plantDefinition.findMany({
      ...paging(p),
      where: {
        collectionId,
        id: p.id,
        ...(p.exact ? localDefinitionIdentityWhere(collectionId, p.exact) : {}),
        ...(p.q
          ? {
              OR: [
                { genus: pattern },
                { species: pattern },
                { cultivarName: pattern },
                { provisionalTaxon: pattern },
                { aliases: { some: { name: pattern, collectionId } } },
              ],
            }
          : {}),
      },
      select: {
        ...identityFields,
        aliases: { where: { collectionId }, select: { name: true }, orderBy: { id: 'asc' }, take: 101 },
      },
    })
    return page(
      rows.map((r) => {
        if (r.aliases.length > 100) return fail(409, 'alias_limit')
        return { ...r, updatedAt: r.updatedAt.toISOString(), aliases: r.aliases.map((a) => a.name) }
      }),
      p.limit
    )
  }
  const p = s.accessions.parse(input),
    tz = await zone(db, ctx.user.id)
  const fmt = (d: Date | null) => (d ? dateInputValue(d, tz) : null)
  const rows = await db.plantInstance.findMany({
    ...paging(p),
    where: {
      collectionId: p.collectionId,
      id: p.id,
      plantId: p.code,
      status: p.status ?? { in: ['ACTIVE', 'ARCHIVED'] },
      instanceType: p.instanceType,
      plantDefinitionId: p.definitionId,
      plantDefinition: { collectionId: p.collectionId },
    },
    select: {
      id: true,
      plantId: true,
      plantDefinitionId: true,
      updatedAt: true,
      instanceType: true,
      status: true,
      stockNumber: true,
      acquisitionLabel: true,
      sownAt: true,
      cormStartedAt: true,
      germinatedAt: true,
      establishedAt: true,
      deflaskedAt: true,
      propagationDate: true,
    },
  })
  return page(
    rows.map((r) => ({
      ...r,
      updatedAt: r.updatedAt.toISOString(),
      sownAt: fmt(r.sownAt),
      germinatedAt: fmt(r.germinatedAt),
      cormStartedAt: fmt(r.cormStartedAt),
      deflaskedAt: fmt(r.deflaskedAt),
      propagationDate: fmt(r.propagationDate),
      establishedAt: fmt(r.establishedAt),
    })),
    p.limit
  )
}

async function definitionChange(
  db: DB,
  ctx: Context,
  p: ReturnType<typeof s.definition.parse>,
  extras?: Extras
): Promise<Proposal> {
  const {
    collectionId,
    fields: { addAliases = [], ...fields },
    target,
  } = p
  const prior = target
    ? await db.plantDefinition.findFirstOrThrow({
        where: { id: target.id, collectionId, isValidated: false },
      })
    : null
  if (prior && target) version(prior, target.expectedUpdatedAt)
  const profile = extras ? await profileExtras(db, collectionId, prior, extras) : null
  if (!profile && prior && ((await locked(db, prior)) || prior.registrationStatus))
    return fail(409, 'review_protected_definition')
  for (const [key, value] of Object.entries(fields)) {
    if (key.endsWith('Url') && typeof value === 'string') {
      const url = new URL(value)
      if (url.username || url.password) return fail(400, 'invalid_reference')
    }
  }
  if (
    !Object.keys(fields).length &&
    !addAliases.length &&
    !profile?.retired.length &&
    !profile?.additions.length &&
    !Object.keys(profile?.data ?? {}).length
  )
    return fail(400, 'empty_change')
  const identity = normalizePlantDefinitionIdentity({ ...prior, ...fields })
  const changesName =
    !!prior &&
    ['genus', 'species', 'cultivarName', 'hybridNotation', 'provisionalTaxon'].some(
      (k) => k in fields && fields[k as keyof typeof fields] !== prior[k as keyof typeof prior]
    )
  if (
    changesName &&
    (prior?.validatedPlantDefinitionId ||
      prior?.registrationStatus ||
      prior?.validatedSourceDefinitionId ||
      prior?.cultivarRegistrationNumber ||
      prior?.registrationPublicationReference)
  )
    return fail(409, 'review_validated_identity')
  if (
    (changesName || identity.identificationStatus === 'PROVISIONAL') &&
    extras?.confidence &&
    extras.confidence !== 'UNCERTAIN'
  )
    return fail(400, 'review_confidence')
  const data = {
    ...fields,
    ...profile?.data,
    ...identity,
    ...(changesName ? { confidence: 'UNCERTAIN' } : {}),
  }
  const next = { ...prior, ...data }
  const match = localDefinitionIdentityWhere(collectionId, next)!
  if (
    await db.plantDefinition.findFirst({
      where: {
        collectionId,
        id: target ? { not: target.id } : undefined,
        OR: [
          match,
          ...(next.provisionalTaxon
            ? [{ provisionalTaxon: { equals: next.provisionalTaxon, mode: 'insensitive' as const } }]
            : []),
        ],
      },
    })
  )
    return fail(409, 'duplicate_definition')
  const names = [...addAliases, ...(profile?.additions.map((a) => a.name) ?? [])]
  if (
    new Set(names.map((a) => a.toLowerCase())).size !== names.length ||
    (await db.plantAlias.count({
      where: {
        collectionId,
        id: { notIn: profile?.retired.map((a) => a.id) ?? [] },
        name: { in: names, mode: 'insensitive' },
      },
    }))
  )
    return fail(409, 'duplicate_alias')
  const affected = target
    ? await db.plantInstance.findMany({
        where: { plantDefinitionId: target.id },
        orderBy: { id: 'asc' },
        take: 101,
        select: { id: true, collectionId: true, plantId: true, status: true, updatedAt: true },
      })
    : []
  if (
    affected.length > 100 ||
    affected.some((a) => a.collectionId !== collectionId || a.status === 'HISTORICAL_CONSTITUENT')
  )
    return fail(409, 'review_definition_dependencies')
  const authorities = await db.taxonomicAuthority.findMany({
    where: taxonomicAuthorityWhere(collectionId),
    include: { scopeRules: true },
  })
  const candidates = matchTaxonomicAuthorityScopes(next, authorities)
  const automatic = candidates[0]?.authority
  const manual =
    prior?.taxonomicAuthoritySource === 'MANUAL'
      ? authorities.find((a) => a.id === prior.taxonomicAuthorityId)
      : null
  if (prior?.taxonomicAuthoritySource === 'MANUAL' && !manual) return fail(409, 'review_authority_scope')
  const beforeMatches = prior
    ? await db.plantDefinitionAuthorityMatch.findMany({
        where: { plantDefinitionId: prior.id },
        orderBy: { id: 'asc' },
        take: 101,
      })
    : []
  if (
    beforeMatches.length > 100 ||
    candidates.length > 100 ||
    beforeMatches.some(
      (m) =>
        !authorities.some(
          (a) =>
            a.id === m.taxonomicAuthorityId &&
            (!m.scopeRuleId || a.scopeRules.some((r) => r.id === m.scopeRuleId))
        )
    )
  )
    return fail(409, 'review_authority_scope')
  const summary = [
    ...(changesName
      ? ['The shared name changes for every linked accession. Confidence resets to uncertain.']
      : []),
    prior ? 'Update ' + plantName(prior) : 'Create a local definition',
    plantName(next),
    'Automatic authority match · ' + (automatic?.name ?? 'None') + ' · Manual choices are preserved.',
    ...(profile
      ? [
          ...(prior
            ? [
                'Current confidence · ' + prior.confidence,
                'Current placement · ' + JSON.stringify(prior.taxonomicPlacementJson),
                'Current authority · ' +
                  (authorities.find((a) => a.id === prior.taxonomicAuthorityId)?.name ?? 'None'),
              ]
            : []),
          'Authority selection · ' + (manual?.name ?? prior?.taxonomicAuthoritySource ?? 'AUTO'),
          'Matching scopes · ' +
            (candidates
              .map((c) => c.authority.name + ' · ' + c.rule.rank + ' ' + c.rule.taxonName)
              .join(', ') || 'None'),
          'Retired aliases · ' +
            (profile.retired
              .map((a) => a.name + ' · ' + a.aliasType + ' · ' + (a.source ?? 'No source'))
              .join(', ') || 'None'),
          'Local evidence only. No global validation or registration.',
        ]
      : []),
    'Affected accessions · ' + (affected.map((a) => a.plantId).join(', ') || 'None'),
  ]
  return {
    state: [prior, affected, candidates, profile, manual, beforeMatches],
    summary,
    save: async (previewId) => {
      const row = target
        ? await db.plantDefinition.update({
            where: { id: target.id, collectionId, isValidated: false, updatedAt: prior!.updatedAt },
            data,
          })
        : await db.plantDefinition.create({ data: { collectionId, ...data } })
      for (const name of addAliases)
        await db.plantAlias.create({ data: { collectionId, plantDefinitionId: row.id, name } })
      if (profile) {
        for (const a of profile.retired)
          await db.plantAlias.delete({
            where: { id: a.id, updatedAt: a.updatedAt, collectionId, plantDefinitionId: row.id, notes: null },
          })
        for (const a of profile.additions)
          await db.plantAlias.create({ data: { ...a, collectionId, plantDefinitionId: row.id } })
        const before = prior
          ? Object.fromEntries(Object.keys(data).map((k) => [k, prior[k as keyof typeof prior]]))
          : null
        await db.auditLog.create({
          data: {
            collectionId,
            userId: ctx.user.id,
            entityType: 'PLANT_DEFINITION',
            entityId: row.id,
            action: prior ? 'UPDATE' : 'CREATE',
            summary: 'Local identity review',
            metadata: JSON.stringify({
              previewId,
              reason: p.reason,
              before,
              after: data,
              retired: profile.retired,
              added: profile.additions,
            }),
          },
        })
      }
      await reconcileTaxonomicAuthorityMatches(db, row.id, collectionId)
      await emitDomainEvent(db, {
        collectionId,
        actor: { id: ctx.user.id, role: ctx.user.role },
        eventType: target ? 'definition.updated' : 'definition.created',
        aggregateId: row.id,
        idempotencyKey: 'definition:' + row.id + ':' + row.updatedAt.toISOString(),
        payload: {
          subjectId: row.id,
          recordId: row.id,
          recordType: 'PlantDefinition',
          displayName: plantName(row),
          genus: row.genus,
          species: row.species,
          cultivarName: row.cultivarName,
          confidence: row.confidence,
        },
      })
      return { id: row.id }
    },
  }
}

async function accessionChange(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const linked = op === 'plants.identity.reidentify'
  const p =
    op === 'plants.metadata.edit'
      ? s.accession.parse(input)
      : op === 'plants.identity' || linked
      ? s.identify.parse(input)
      : s.code.parse(input)
  const { collectionId, id } = p
  const current = await db.plantInstance.findFirstOrThrow({
    where: { id, collectionId, status: 'ACTIVE', plantDefinition: { collectionId } },
    include: { plantDefinition: { select: identityFields } },
  })
  version(current, p.expectedUpdatedAt)
  const state: unknown[] = [current]
  if (await db.plantInstanceMergeConstituent.count({ where: { plantInstanceId: id } }))
    return fail(409, 'merged_accession')
  const summary = [current.plantId + ' · ' + plantName(current.plantDefinition)]
  let identification: { previous: string; replacement: string } | undefined
  let data: import('@prisma/client').Prisma.PlantInstanceUncheckedUpdateInput
  if (op === 'plants.identity' || linked) {
    const p = s.identify.parse(input)
    if (p.previousDefinitionId !== current.plantDefinitionId || p.definitionId === p.previousDefinitionId)
      return fail(409, 'review_identification')
    const inherited = async (definitionId: string) => {
      const record = await db.plantDefinition.findFirstOrThrow({
        where: { id: definitionId, collectionId },
        select: {
          ...identityFields,
          careCadences: { orderBy: { id: 'asc' }, take: 51 },
          husbandryGuide: {
            select: {
              collectionId: true,
              updatedAt: true,
              fertilizerRecipeId: true,
              fertilizerRecipe: { select: { collectionId: true, name: true, updatedAt: true } },
            },
          },
          substrateRecommendations: {
            take: 51,
            orderBy: { id: 'asc' },
            select: {
              collectionId: true,
              updatedAt: true,
              recipeVersion: {
                select: {
                  collectionId: true,
                  id: true,
                  recipe: { select: { name: true, collectionId: true } },
                },
              },
            },
          },
        },
      })
      const guide = record.husbandryGuide
      if (
        record.careCadences.length > 50 ||
        record.substrateRecommendations.length > 50 ||
        (guide &&
          (guide.collectionId !== collectionId ||
            (guide.fertilizerRecipe && guide.fertilizerRecipe.collectionId !== collectionId))) ||
        record.substrateRecommendations.some((r) =>
          [r.collectionId, r.recipeVersion.collectionId, r.recipeVersion.recipe.collectionId].some(
            (c) => c !== collectionId
          )
        )
      )
        return fail(409, 'review_inheritance')
      state.push(record)
      summary.push(
        [
          plantName(record),
          'Default fertilizer · ' + (guide?.fertilizerRecipe?.name ?? 'None'),
          'Substrates · ' +
            (record.substrateRecommendations.map((r) => r.recipeVersion.recipe.name).join(', ') || 'None'),
          'Schedule · ' +
            (record.careCadences
              .map((r) => [r.activity, r.status, r.interval, r.unit].filter(Boolean).join(' '))
              .join(', ') || 'No configured intervals'),
        ].join(' · ')
      )
      return record
    }
    if (linked) {
      const impact = await identityLinks(db, collectionId, id)
      state.push(impact.state)
      summary.push(...impact.summary)
    } else if (
      await db.plantInstance.findFirst({
        where: {
          id,
          OR: [
            { survivingMerges: { some: {} } },
            { parentLinks: { some: {} } },
            { childLinks: { some: {} } },
          ],
        },
      })
    )
      return fail(409, 'review_lineage')
    await inherited(current.plantDefinitionId)
    const destination = await inherited(p.definitionId)
    const dependencies = await db.protocolEnrollment.count({ where: { collectionId, plantInstanceId: id } })
    if (dependencies && !linked) return fail(409, 'review_workflow_dependencies')

    summary.push(
      'New identification · ' + plantName(destination),
      'Inherited care and substrate recommendations may change. Existing history, location, accession code and explicit overrides remain unchanged.'
    )
    identification = { previous: plantName(current.plantDefinition), replacement: plantName(destination) }
    data = { plantDefinitionId: destination.id }
  } else if (op === 'plants.metadata.edit') {
    const p = s.accession.parse(input)
    const tz = await zone(db, ctx.user.id)
    const { acquisitionLabel, stockNumber, instanceType, ...dates } = p.fields
    if (!Object.keys(p.fields).length) return fail(400, 'empty_change')
    const values = Object.fromEntries(Object.entries(dates).map(([key, d]) => [key, d ? day(d, tz) : null]))
    data = { instanceType, stockNumber, acquisitionLabel, ...values }
    if (
      instanceType &&
      instanceType !== current.instanceType &&
      ((await db.propagationChild.count({ where: { childPlantInstanceId: id } })) ||
        (await db.protocolEnrollment.count({ where: { plantInstanceId: id } })))
    )
      return fail(409, 'review_lifecycle_dependencies')
    const next = { ...current, ...values }
    if (next.germinatedAt && next.sownAt && next.germinatedAt < next.sownAt)
      return fail(400, 'invalid_lifecycle_order')
    state.push(tz, values)
    summary.push('Calendar · ' + tz, 'The accession code and acquisition record stay unchanged.')
  } else {
    const origins = await db.propagationChild.findMany({
      where: { childPlantInstanceId: id },
      take: 2,
      include: { propagationEvent: true },
    })
    if (origins.length > 1 || origins.some((o) => o.propagationEvent.collectionId !== collectionId))
      return fail(409, 'review_lineage')
    state.push(origins)
    const plantId = await expectedPlantIdForInstance(db, { collectionId, plantInstanceId: id })
    if (plantId === current.plantId) return fail(409, 'code_already_current')
    data = { plantId }
    state.push(plantId)
    summary.push('New accession code · ' + plantId, 'The internal link stays the same. Check printed labels.')
  }
  return {
    state,
    summary,
    save: async (previewId) => {
      const updated = await db.plantInstance.update({
        where: { collectionId, id, status: 'ACTIVE', updatedAt: current.updatedAt },
        data,
      })
      const snapshot = (r: typeof updated) => ({
        plantId: r.plantId,
        definitionId: r.plantDefinitionId,
        instanceType: r.instanceType,
        stockNumber: r.stockNumber,
        acquisitionLabel: r.acquisitionLabel,
        propagationDate: r.propagationDate,
        sownAt: r.sownAt,
        germinatedAt: r.germinatedAt,
        cormStartedAt: r.cormStartedAt,
        deflaskedAt: r.deflaskedAt,
        establishedAt: r.establishedAt,
      })
      await db.auditLog.create({
        data: {
          userId: ctx.user.id,
          collectionId,
          entityType: 'PLANT_INSTANCE',
          entityId: id,
          action: 'UPDATE',
          summary: op,
          metadata: JSON.stringify({
            previewId,
            reason: p.reason,
            identification,
            before: snapshot(current),
            after: snapshot(updated),
          }),
        },
      })
      const payload = {
        subjectId: id,
        plantInstanceId: id,
        plantId: updated.plantId,
        displayName: updated.plantId,
        status: updated.status,
      }
      const event = {
        collectionId,
        actor: { id: ctx.user.id, role: ctx.user.role },
        aggregateId: id,
        idempotencyKey: 'plant:' + id + ':updated:' + updated.updatedAt.toISOString(),
      }
      await emitDomainEvent(db, { ...event, eventType: 'plant.updated', payload })
      if (updated.instanceType !== current.instanceType)
        await emitDomainEvent(db, {
          ...event,
          idempotencyKey: event.idempotencyKey + ':type',
          eventType: 'plant.lifecycle_type_changed',
          payload: { ...payload, previousType: current.instanceType, newType: updated.instanceType },
        })
      return { id }
    },
  }
}

// The saved snapshot is checked under the same serializable transaction as the write.
// The callback is never run by a preview, a status lookup or the browser approval.

export async function prepareRecord(db: DB, ctx: Context, operation: string, input: Record<string, unknown>) {
  const op = operation.replace(/\.(preview|commit)$/, '')
  const spec = reviewSpec(operation)
  async function profileChange() {
    const {
      fields: { placement, confidence, aliases, retireAliases, ...fields },
      ...rest
    } = s.identityProfile.parse(input)
    return definitionChange(db, ctx, { ...rest, fields }, { placement, confidence, aliases, retireAliases })
  }
  const review: Proposal =
    op === 'plants.identity.profile'
      ? await profileChange()
      : op === 'plants.identity.registration'
      ? await registrationReview(db, ctx, input)
      : spec
      ? await careServices[spec.domain].review(db, ctx, spec.id, input)
      : op.startsWith('collection.')
      ? await reviewAdministration(db, ctx, op, input, definitionChange)
      : /^botany\.purchases\.(orders|questions)\./.test(op)
      ? await reviewOrder(db, ctx, op, input)
      : op.startsWith('botany.')
      ? await reviewCommerce(db, ctx, op, input)
      : op.startsWith('products.') || op.startsWith('recipes.')
      ? await reviewProduct(db, ctx, op, input)
      : op === 'plants.taxonomy.edit'
      ? await definitionChange(db, ctx, s.definition.parse(input))
      : await accessionChange(db, ctx, op, input)
  const { collectionId, idempotencyKey: _key, ...fields } = input
  const summary = [
    ...review.summary,
    ...Object.entries(fields).map(([k, v]) => k + ' · ' + JSON.stringify(v)),
  ]
  const warnings = review.warnings ?? ['Only these records will change. No physical care is recorded.']
  const hash = await reviewDigest(db, [
    operation.replace(/commit$/, 'preview'),
    input,
    JSON.parse(JSON.stringify(review.state)),
    summary,
    warnings,
    ctx.user.id,
    ctx.authorizationId,
    ctx.grants,
    ctx.maxPermissions,
    ctx.disabledOperations,
  ])
  return {
    hash,
    summary,
    warnings,
    save: async (previewId: string, planPreviewId?: string) => {
      const result = await review.save(previewId, planPreviewId)
      await db.auditLog.create({
        data: {
          collectionId: String(collectionId),
          userId: ctx.user.id,
          action: 'UPDATE',
          entityType: 'INTEGRATION_RECORD',
          entityId: result.id,
          summary: op,
          metadata: JSON.stringify({ previewId, reason: input.reason, hash }),
        },
      })
      return result
    },
  }
}
