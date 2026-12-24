import type { PlantDefinition, Prisma } from '@prisma/client'
import type { Context, DB } from './record-contracts'
import * as s from './record-contracts'
import { day, version, zone, type Proposal } from './record-review'
import { fail } from './contracts'
import { dateInputValue } from '../time'
import { taxonomicPlacementValue, taxonomicAuthorityWhere } from '../taxonomic-authorities'
import { plantName } from '../utils'
import { emitDomainEvent } from '../events/emit'

const ranks = ['order', 'family', 'tribe', 'section'] as const
type Profile = ReturnType<typeof s.identityProfile.parse>
export type Extras = Pick<Profile['fields'], 'placement' | 'aliases' | 'retireAliases' | 'confidence'>
const reported = s.registration.shape.evidence.shape.registrationStatus
function evidenceOf(row: PlantDefinition, tz: string) {
  const {
    registrationStatus,
    registrationRequired,
    registrationDate,
    registrationApplicationDate,
    cultivarAccepted,
    officialCultivarName,
    registrationPublicationReference,
    cultivarRegistrationNumber,
  } = row
  return {
    registrationStatus,
    registrationRequired,
    registrationDate: registrationDate ? dateInputValue(registrationDate, tz) : null,
    registrationApplicationDate: registrationApplicationDate
      ? dateInputValue(registrationApplicationDate, tz)
      : null,
    cultivarAccepted,
    officialCultivarName,
    registrationPublicationReference,
    cultivarRegistrationNumber,
  }
}
export async function locked(db: DB, row: PlantDefinition) {
  return !!(
    row.isValidated ||
    row.validatedAt ||
    row.validatedPlantDefinitionId ||
    row.validatedSourceDefinitionId ||
    row.validatedSourceCollectionId ||
    !reported.safeParse(row.registrationStatus).success ||
    (await db.plantDefinitionValidationCandidate.count({
      where: { plantDefinitionId: row.id, status: 'PENDING' },
    }))
  )
}
async function aliases(db: DB, collectionId: string, id: string) {
  const list = await db.plantAlias.findMany({
    where: { plantDefinitionId: id },
    orderBy: { id: 'asc' },
    take: 101,
  })
  if (list.length > 100 || list.some((a) => a.collectionId !== collectionId))
    return fail(409, 'review_alias_scope')
  return list
}
export async function details(db: DB, ctx: Context, input: unknown) {
  const { id, collectionId } = s.lookup.parse(input)
  const row = await db.plantDefinition.findFirstOrThrow({ where: { collectionId, id } })
  const tz = await zone(db, ctx.user.id)
  const ids = [row.taxonomicAuthorityId, row.automaticTaxonomicAuthorityId].filter((v): v is string => !!v)
  if (
    (await db.taxonomicAuthority.count({
      where: { ...taxonomicAuthorityWhere(collectionId), id: { in: ids } },
    })) !== new Set(ids).size
  )
    return fail(409, 'review_authority_scope')
  const sealed = await locked(db, row)
  return s.identityResult.parse({
    id,
    updatedAt: row.updatedAt.toISOString(),
    placement: Object.fromEntries(
      ranks.map((k) => [k, taxonomicPlacementValue(row.taxonomicPlacementJson, k) || null])
    ),
    aliases: (await aliases(db, collectionId, id)).map(
      ({ id, updatedAt, name, aliasType, source, confidence, notes }) => ({
        id,
        updatedAt: updatedAt.toISOString(),
        name,
        aliasType,
        source,
        confidence,
        hasNotes: notes !== null,
      })
    ),
    authorityId: row.taxonomicAuthorityId,
    automaticAuthorityId: row.automaticTaxonomicAuthorityId,
    authoritySource: row.taxonomicAuthoritySource,
    confidence: row.confidence,
    timeZone: tz,
    profileLocked: sealed || !!row.registrationStatus,
    evidenceLocked: sealed,
    evidence: evidenceOf(row, tz),
  })
}
export async function profileExtras(
  db: DB,
  collectionId: string,
  prior: PlantDefinition | null,
  extra: Extras
) {
  if (prior && ((await locked(db, prior)) || prior.registrationStatus))
    return fail(409, 'review_protected_definition')
  const existing = prior ? await aliases(db, collectionId, prior.id) : []
  const removals = extra.retireAliases ?? [],
    additions = extra.aliases ?? []
  if (
    new Set(removals.map((a) => a.id)).size !== removals.length ||
    existing.length - removals.length + additions.length > 100
  )
    return fail(409, 'review_aliases')
  const retired = removals.map((a) => {
    const current = existing.find((v) => v.id === a.id)
    if (!current || current.notes !== null || current.name !== a.name) return fail(409, 'review_aliases')
    version(current, a.expectedUpdatedAt)
    return current
  })
  const data: { confidence?: string; taxonomicPlacementJson?: Prisma.InputJsonObject } = {}
  if (extra.confidence) data.confidence = extra.confidence
  if (extra.placement) {
    const old = prior?.taxonomicPlacementJson
    if (
      !Object.keys(extra.placement).length ||
      (old !== null && old !== undefined && (typeof old !== 'object' || Array.isArray(old)))
    )
      return fail(409, 'review_placement')
    const placement: Prisma.JsonObject = { ...old }
    for (const [key, value] of Object.entries(extra.placement)) {
      delete placement[key.toUpperCase()]
      delete placement[key]
      if (value) placement[key] = value
    }
    data.taxonomicPlacementJson = placement
  }
  return { data, existing, retired, additions }
}
export async function registrationReview(db: DB, ctx: Context, input: unknown): Promise<Proposal> {
  const { id, collectionId, expectedUpdatedAt, evidence, reason } = s.registration.parse(input)
  const row = await db.plantDefinition.findFirstOrThrow({ where: { id, collectionId, isValidated: false } })
  version(row, expectedUpdatedAt)
  if (await locked(db, row)) return fail(409, 'review_sealed_evidence')
  const tz = await zone(db, ctx.user.id)
  const before = evidenceOf(row, tz)
  const affected = await db.plantInstance.findMany({
    where: { plantDefinitionId: id },
    orderBy: { id: 'asc' },
    take: 101,
    select: { id: true, plantId: true, collectionId: true, status: true, updatedAt: true },
  })
  if (
    affected.length > 100 ||
    affected.some((v) => v.collectionId !== collectionId || v.status === 'HISTORICAL_CONSTITUENT')
  )
    return fail(409, 'review_definition_dependencies')
  const {
    registrationStatus: status,
    registrationDate,
    registrationApplicationDate,
    registrationPublicationReference: source,
    cultivarAccepted,
    officialCultivarName,
    cultivarRegistrationNumber: number,
  } = evidence
  const applied = registrationApplicationDate ? day(registrationApplicationDate, tz) : null,
    registered = registrationDate ? day(registrationDate, tz) : null
  if (
    (Object.values(evidence).some((v) => v !== null) && (!source || !row.cultivarName)) ||
    (registered && applied && registered < applied) ||
    (status === 'REPORTED_REGISTRATION' && (!registered || !number || cultivarAccepted === false)) ||
    (registered && status !== 'REPORTED_REGISTRATION') ||
    (status === 'REPORTED_APPLICATION' &&
      (!applied || number || cultivarAccepted !== null || officialCultivarName)) ||
    (status === 'REPORTED_REJECTION' && (cultivarAccepted !== false || number || officialCultivarName)) ||
    (!status && (applied || cultivarAccepted !== null || officialCultivarName)) ||
    (officialCultivarName && cultivarAccepted !== true)
  )
    return fail(400, 'invalid_registration_evidence')
  if (source && /^(?:[a-z][a-z0-9+.-]*:\/\/|(?:javascript|data|file|vbscript|https?):|\/\/)/i.test(source)) {
    const url = URL.parse(source)
    if (!url || !/^https?:\/\//i.test(source) || url.username || url.password)
      return fail(400, 'invalid_reference')
  }
  if (JSON.stringify(evidence) === JSON.stringify(before)) return fail(409, 'unchanged_evidence')
  return {
    state: [row, tz, affected],
    summary: [
      'Affected accessions · ' + (affected.map((a) => a.plantId).join(', ') || 'None'),
      'Replace local registration evidence · ' + plantName(row),
      'Previous evidence · ' + JSON.stringify(before),
      'Calendar · ' + tz,
    ],
    warnings: [
      'Null values clear existing evidence. A reported status protects the shared profile until cleared. No filing, validation or external certification.',
    ],
    save: async (previewId) => {
      const saved = await db.plantDefinition.update({
        where: { id, collectionId, updatedAt: row.updatedAt, isValidated: false },
        data: { ...evidence, registrationDate: registered, registrationApplicationDate: applied },
      })
      await db.auditLog.create({
        data: {
          userId: ctx.user.id,
          collectionId,
          entityId: id,
          entityType: 'PLANT_DEFINITION',
          action: 'UPDATE',
          summary: 'Local registration evidence',
          metadata: JSON.stringify({ previewId, reason, before, after: evidence, tz }),
        },
      })
      await emitDomainEvent(db, {
        collectionId,
        actor: { id: ctx.user.id, role: ctx.user.role },
        eventType: 'definition.updated',
        aggregateId: id,
        idempotencyKey: 'definition:' + id + ':' + saved.updatedAt.toISOString(),
        payload: {
          subjectId: id,
          recordId: id,
          recordType: 'PlantDefinition',
          displayName: plantName(row),
          genus: row.genus,
          species: row.species,
          cultivarName: row.cultivarName,
          confidence: row.confidence,
        },
      })
      return { id }
    },
  }
}
