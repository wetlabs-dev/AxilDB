import { mergeSpecimens } from '../merge-specimens'
import { lockMergeSelection, guardAccessions } from '../protocols/retention'
import { husbandryGraphIssues, lockHusbandryGraph } from '../husbandry-consolidation'
import { plantName } from '../utils'
import { fail } from './contracts'
import { day, zone, version, type Proposal } from './record-review'
import type { DB, Context } from './record-contracts'
import * as s from './collection-contracts'
import { dependencies, counts, pendingWork, auditBefore } from './collection-graph'
async function specimenGraph(db: DB, collectionId: string, ids: string[]) {
  const g = await dependencies(db, collectionId, 'PlantInstance', ids)
  if (
    g.parentageLink ||
    g.propagationChild ||
    g.plantInstanceMerge ||
    g.plantInstanceMergeConstituent ||
    g.collectionExhibitPlant ||
    g.plantTransferRequest?.some((r) => r.status === 'PENDING') ||
    g.plantQuarantine?.some((r) => r.status === 'ACTIVE') ||
    g.plantCondition?.some((r) => r.status !== 'RESOLVED') ||
    g.bloomEvent?.some((r) => !r.bloomEndDate)
  )
    return fail(409, 'review_linked_history')
  await guardAccessions(db, collectionId, ids)
  const links = g.plantAcquisitionRecordInstance ?? []
  if (
    links.length &&
    (await db.plantAcquisitionRecordInstance.count({
      where: { id: { in: links.map((r) => r.id) }, acquisitionRecord: { collectionId } },
    })) !== links.length
  )
    return fail(409, 'review_purchase_scope')
  return g
}
export async function consolidate(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  if (op === 'collection.accessions.merge') {
    const p = s.combine.parse(input),
      { collectionId, survivor } = p
    const targets = [survivor, ...p.constituents],
      selectedIds = targets.map((t) => t.id)
    if (new Set(selectedIds).size !== selectedIds.length) return fail(400, 'duplicate_specimen')
    await lockMergeSelection(db, collectionId, selectedIds, survivor.id)
    const plants = await db.plantInstance.findMany({
      where: { id: { in: selectedIds }, collectionId, status: 'ACTIVE', plantDefinition: { collectionId } },
      orderBy: { id: 'asc' },
    })
    if (
      plants.length !== selectedIds.length ||
      new Set(plants.map((r) => r.plantDefinitionId)).size !== 1 ||
      new Set(plants.map((r) => r.currentLocationId)).size !== 1
    )
      return fail(409, 'incompatible_specimens')
    const tz = await zone(db, ctx.user.id),
      mergeDate = day(p.mergeDate, tz)
    for (const r of plants) {
      version(r, targets.find((t) => t.id === r.id)!.expectedUpdatedAt)
      if (
        r.acquisitionDate &&
        r.acquisitionDate > mergeDate &&
        r.acquisitionDate.toISOString().slice(0, 10) !== p.mergeDate
      )
        return fail(409, 'before_acquisition')
    }
    const graph = await specimenGraph(db, collectionId, selectedIds)
    const definition = await db.plantDefinition.findFirstOrThrow({
      where: { collectionId, id: plants[0].plantDefinitionId },
    })
    await pendingWork(db, collectionId, selectedIds, op)
    const selections = Object.fromEntries(
      [
        'instanceType',
        'currentLocationId',
        'source',
        'distributor',
        'stockNumber',
        'acquisitionLabel',
        'purchasePrice',
        'substrate',
        'husbandry',
      ].map((k) => [k, survivor.id])
    )
    return {
      state: [plants, graph, definition, tz],
      summary: [
        plantName(definition),
        ...plants.map(
          (r) => (r.id === survivor.id ? 'Keep · ' : 'Retain as historical · ') + r.plantId + ' · ' + r.id
        ),
        counts(graph),
      ],
      warnings: [
        'Permanent combination. Keep all survivor settings. Pause constituent reminders and disable future care for constituents. Historical facts and individual cadence records remain.',
      ],
      save: async (previewId) => {
        await auditBefore(db, collectionId, ctx.user.id, survivor.id, op, {
          previewId,
          reason: p.reason,
          plants,
          adjustments: graph.plantCareAdjustment,
        })
        const result = await mergeSpecimens(
          db,
          {
            user: ctx.user,
            collection: { id: collectionId },
            selectedIds,
            survivingPlantInstanceId: survivor.id,
            mergeDate,
            selections,
            reason: p.mergeReason,
            notes: p.reason,
          },
          () => fail(409, 'invalid_selection')
        )
        return { id: result.merge.id }
      },
    }
  }
  const { collectionId, source, destination, reason } = s.merge.parse(input)
  if (source.id === destination.id) return fail(400, 'same_target')
  await lockHusbandryGraph(db, collectionId)
  const ids = [source.id, destination.id]
  const defs = await db.plantDefinition.findMany({
    where: { collectionId, id: { in: ids }, isValidated: false },
    orderBy: { id: 'asc' },
  })
  if (
    defs.length !== 2 ||
    defs.some(
      (r) =>
        r.validatedPlantDefinitionId ||
        r.validatedSourceDefinitionId ||
        r.registrationStatus ||
        r.acquisitionStatus
    )
  )
    return fail(409, 'review_protected_definition')
  const before = defs.find((r) => r.id === source.id)!,
    after = defs.find((r) => r.id === destination.id)!
  version(before, source.expectedUpdatedAt)
  version(after, destination.expectedUpdatedAt)
  if (
    before.inspectionProfileId ||
    before.primaryRepottingWindowId ||
    before.alternateRepottingWindowId ||
    before.cultivarRegistrationNumber ||
    before.registrationPublicationReference ||
    before.taxonomicAuthoritySource === 'MANUAL' ||
    before.provisionalTaxon ||
    before.desiredLocationId ||
    before.acquisitionInterestNotes ||
    before.preferredVendorsJson ||
    before.acquisitionResearchSummary ||
    before.idealPurchasePrice != null ||
    before.maximumPurchasePrice != null ||
    before.acquisitionPriority != null ||
    before.desiredSpecimenSize
  )
    return fail(409, 'review_definition_evidence')
  const retain = {
    description: before.description,
    notes: before.notes,
    wikipediaUrl: before.wikipediaUrl,
    powoUrl: before.powoUrl,
    inaturalistUrl: before.inaturalistUrl,
    gbifUrl: before.gbifUrl,
  }
  const preserved: Partial<typeof retain> = {}
  for (const key of Object.keys(retain) as (keyof typeof retain)[]) {
    if (retain[key] && after[key] && after[key] !== retain[key])
      return fail(409, 'review_definition_evidence')
    if (retain[key] && !after[key]) preserved[key] = retain[key]
  }
  const graph = await dependencies(db, collectionId, 'PlantDefinition', ids)
  const safe = [
    'plantInstance',
    'plantAlias',
    'plantDefinitionCareCadence',
    'plantHusbandryGuide',
    'plantDefinitionSubstrateRecommendation',
    'plantDefinitionTag',
    'note',
    'photo',
    'reminder',
    'follow',
    'plantDefinitionAuthorityMatch',
  ]
  if (Object.keys(graph).some((k) => !safe.includes(k))) return fail(409, 'review_definition_history')
  const plantIds = (graph.plantInstance ?? []).map((v) => v.id)
  if (
    plantIds.length > 100 ||
    graph.plantInstance?.some((r) => r.status !== 'ACTIVE') ||
    graph.plantHusbandryGuide?.some((r) => r.sourcePlantDefinitionId)
  )
    return fail(409, 'review_defaults')
  const linked = plantIds.length ? await specimenGraph(db, collectionId, plantIds) : {}
  await pendingWork(db, collectionId, [...ids, ...plantIds], op)
  const defaults = [
    'plantDefinitionCareCadence',
    'plantHusbandryGuide',
    'plantDefinitionSubstrateRecommendation',
    'plantDefinitionTag',
  ]
  for (const key of defaults) {
    const rows = graph[key] ?? []
    if (
      rows.some((r) => r.plantDefinitionId === source.id) &&
      (rows.some((r) => r.plantDefinitionId === destination.id) ||
        graph.plantInstance?.some((r) => r.plantDefinitionId === destination.id))
    )
      return fail(409, 'conflicting_defaults')
  }
  if (
    graph.plantInstance?.some((r) => r.plantDefinitionId === source.id) &&
    defaults.some((k) => graph[k]?.some((r) => r.plantDefinitionId === destination.id))
  )
    return fail(409, 'changed_inheritance')
  if (
    graph.follow?.some(
      (r) =>
        r.entityId === source.id &&
        graph.follow.some((t) => t.entityId === destination.id && t.userId === r.userId)
    )
  )
    return fail(409, 'overlapping_followers')
  const prior = await husbandryGraphIssues(db, collectionId)
  if (prior.length) return fail(409, 'review_husbandry')
  return {
    state: [defs, graph, linked],
    summary: [
      'Retain destination identity and carry over · ' +
        (Object.keys(preserved).join(', ') || 'No additional fields'),
      'Consolidate ' + plantName(before) + ' into ' + plantName(after),
      counts(graph),
      counts(linked),
      ...(graph.plantInstance ?? []).map((r) => String(r.plantId) + ' · ' + r.id),
    ],
    warnings: [
      'The destination identity survives. Move aliases, care defaults, attached records and followers. Preserve original identity in audit. No physical merge is recorded.',
    ],
    save: async (previewId) => {
      await auditBefore(db, collectionId, ctx.user.id, destination.id, op, {
        previewId,
        reason,
        before,
        after,
        links: Object.fromEntries(Object.entries(graph).map(([k, v]) => [k, v.map((r) => r.id)])),
        matches: graph.plantDefinitionAuthorityMatch,
      })
      const where = { collectionId, plantDefinitionId: source.id },
        data = { plantDefinitionId: destination.id }
      await db.plantInstance.updateMany({ where, data })
      await db.plantAlias.updateMany({ where, data })
      await db.plantDefinitionCareCadence.updateMany({ where: { plantDefinitionId: source.id }, data })
      await db.plantHusbandryGuide.updateMany({ where, data })
      await db.plantDefinitionSubstrateRecommendation.updateMany({ where, data })
      await db.plantDefinitionTag.updateMany({ where, data })
      const match = { collectionId, entityType: 'PLANT_DEFINITION', entityId: source.id },
        link = { entityId: destination.id }
      await db.note.updateMany({ where: match, data: link })
      await db.photo.updateMany({ where: match, data: link })
      await db.reminder.updateMany({ where: match, data: link })
      await db.follow.updateMany({ where: match, data: { ...link, label: plantName(after) } })
      await db.plantDefinition.update({
        where: { collectionId, id: destination.id },
        data: { ...preserved, updatedAt: new Date() },
      })
      await db.plantDefinition.delete({ where: { id: source.id, collectionId, updatedAt: before.updatedAt } })
      if ((await husbandryGraphIssues(db, collectionId)).length) return fail(409, 'unsafe_husbandry')
      return { id: destination.id }
    },
  }
}
