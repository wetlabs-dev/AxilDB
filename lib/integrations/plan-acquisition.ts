import { z } from 'zod'
import { scheduleChange } from './audit-contracts'
import { applySchedule, inspectSchedule } from './schedules'
import { day, zone } from './record-review'
import { careAttestation } from './care-review-list'
import { fail } from './contracts'
import { projectHealthRecord, reviewHealthRecord } from './health-records'
import { requestHash } from './mutations'
import { register } from './purchase-records'
import { order, type Context, type DB } from './record-contracts'
import { condition, quarantine } from './review-health-contracts'

type Projected = { plantId: string; plantDefinitionId: string; currentLocationId: string | null }
type DependentStep = {
  operation: string
  input: Record<string, unknown>
  from: { step: number; accession: number }
}

// Ordinals are one-based across order lines, then by quantity within the line.
// Resolve from the shared order service, never by parsing display summaries.
export async function projectedAccession(
  db: DB,
  ctx: Context,
  orderInput: Record<string, unknown>,
  accession: number
): Promise<Projected> {
  if (!Number.isSafeInteger(accession) || accession < 1 || accession > 50)
    return fail(400, 'invalid_order_accession')
  const proposal = await register(db, ctx, order.parse(orderInput))
  return proposal.plannedAccessions[accession - 1] ?? fail(400, 'invalid_order_accession')
}

const savedOrder = z.object({
  id: z.string().min(1),
  accessions: z
    .array(z.object({ id: z.string().min(1), plantId: z.string().min(1) }))
    .min(1)
    .max(50),
})

// The parent supplies only a result from this transaction. Verify the saved
// acquisition link and exact reviewed code, definition and initial location too.
export async function resolveAccession(
  db: DB,
  collectionId: string,
  projected: Projected,
  orderResult: unknown,
  accession: number
): Promise<string> {
  const result = savedOrder.safeParse(orderResult)
  if (!result.success) return fail(409, 'order_result_unavailable')
  const target = result.data.accessions[accession - 1]
  if (!target || target.plantId !== projected.plantId) return fail(409, 'order_accession_changed')
  const link = await db.plantAcquisitionRecordInstance.findFirst({
    where: {
      plantInstanceId: target.id,
      plantInstance: { ...projected, collectionId, status: 'ACTIVE' },
      acquisitionRecord: {
        collectionId,
        acquisitionBatchId: result.data.id,
        plantDefinitionId: projected.plantDefinitionId,
        initialLocationId: projected.currentLocationId,
      },
    },
    select: { plantInstanceId: true },
  })
  return link?.plantInstanceId ?? fail(409, 'order_accession_changed')
}

// A projected plant has no insertion timestamp. Compare every other field of
// the health review again after the purchase has materialized the exact plant.
function evidence(state: unknown) {
  const { plant, ...rest } = state as { plant: { plantId: string }; [key: string]: unknown }
  return { ...rest, plant: { plantId: plant.plantId } }
}

// Compare schedule inputs and decisions, ignoring only the generated accession
// ID and insertion timestamps. A purchase can update wishlist metadata on the
// definition, but every versioned schedule input must remain unchanged.
function scheduleEvidence(impact: Awaited<ReturnType<typeof inspectSchedule>>) {
  if (impact.plants.length !== 1 || impact.lastCompleted) return fail(409, 'order_schedule_changed')
  const { id, updatedAt: _updated, createdAt: _created, ...plant } = impact.plants[0]
  const { updatedAt: _intent, ...definition } = impact.definition
  return {
    definition,
    plant,
    timezone: impact.result.timezone,
    summary: impact.summary.map((line) =>
      line
        .replace('ACCESSION · ' + id, 'ACCESSION · new-accession')
        .replace('(' + id + ')', '(new-accession)')
    ),
  }
}

async function planSchedule(
  db: DB,
  ctx: Context,
  orderInput: Record<string, unknown>,
  input: Record<string, unknown>,
  from: DependentStep['from']
) {
  if ('targetId' in input) return fail(400, 'invalid_order_target')
  const parsed = scheduleChange.safeParse({ ...input, targetId: 'new-accession' })
  if (!parsed.success || parsed.data.target !== 'ACCESSION' || parsed.data.change === 'CLEAR')
    return fail(400, 'invalid_order_schedule')
  const { collectionId } = parsed.data
  const projected = await projectedAccession(db, ctx, orderInput, from.accession)
  const acquisitionDate = day(order.parse(orderInput).acquiredDate, await zone(db, ctx.user.id))
  const impact = await inspectSchedule(db, ctx.user.id, parsed.data, undefined, {
    ...projected,
    acquisitionDate,
  })
  const reviewed = scheduleEvidence(impact)
  const { idempotencyKey: _key, targetId: _id, collectionId: _collection, ...settings } = parsed.data
  return {
    state: { from, projected, settings, reviewed, definitionVersion: impact.definition.updatedAt },
    summary: [
      'Purchase step ' + from.step + ' · New accession ' + from.accession + ' · ' + projected.plantId,
      ...impact.summary,
      ...Object.entries(settings).map(([key, value]) => key + ' · ' + JSON.stringify(value)),
    ],
    warnings: [
      'Base due dates precede calendar adjustments. Monitoring and temporary settings may take precedence. No physical care is recorded.',
    ],
    attestation: undefined,
    save: async (_previewId: string, orderResult: unknown) => {
      const targetId = await resolveAccession(db, collectionId, projected, orderResult, from.accession)
      const actual = { ...parsed.data, targetId }
      const current = await inspectSchedule(db, ctx.user.id, actual)
      if (requestHash(reviewed) !== requestHash(scheduleEvidence(current)))
        return fail(409, 'order_schedule_changed')
      return applySchedule(db, actual, ctx.user.id)
    },
  }
}

export async function planAcquisition(
  db: DB,
  ctx: Context,
  orderInput: Record<string, unknown>,
  { operation, input, from }: DependentStep
) {
  const parent = order.parse(orderInput)
  const { collectionId } = parent
  if (input.collectionId !== collectionId || 'plantInstanceId' in input)
    return fail(400, 'invalid_order_target')
  if (operation === 'care.schedule.preview') return planSchedule(db, ctx, orderInput, input, from)
  if (operation !== 'health.quarantine.preview' && operation !== 'health.condition.preview')
    return fail(400, 'invalid_order_operation')
  const schema = operation === 'health.quarantine.preview' ? quarantine : condition
  const parsed = schema.safeParse({ ...input, plantInstanceId: 'new-accession' })
  if (!parsed.success) return fail(400, 'invalid_order_follow_up')
  const { record, reason } = parsed.data
  if (record.action !== 'START' && record.action !== 'CREATE') return fail(400, 'invalid_order_follow_up')
  if ((record.action === 'START' ? record.startOn : record.observedOn) < parent.acquiredDate)
    return fail(400, 'action_before_acquisition')
  const projected = await projectedAccession(db, ctx, orderInput, from.accession)
  if (
    record.action === 'START' &&
    record.quarantineLocationId &&
    record.quarantineLocationId !== projected.currentLocationId
  )
    return fail(400, 'quarantine_location_mismatch')
  const op = operation.replace(/\.preview$/, '')
  const preview = await projectHealthRecord(db, ctx, op, parsed.data, projected.plantId)
  const attestation = careAttestation(operation, parsed.data)
  if (!attestation) return fail(409, 'physical_confirmation_unavailable')
  return {
    state: { from, projected, health: preview.state, record, reason },
    summary: [
      'Purchase step ' + from.step + ' · New accession ' + from.accession,
      ...preview.summary,
      'Reason · ' + reason,
      ...Object.entries(record).map(([key, value]) => key + ' · ' + JSON.stringify(value)),
    ],
    warnings: preview.warnings ?? [],
    attestation,
    save: async (previewId: string, orderResult: unknown) => {
      const plantInstanceId = await resolveAccession(db, collectionId, projected, orderResult, from.accession)
      const current = await reviewHealthRecord(db, ctx, op, { ...parsed.data, plantInstanceId })
      if (requestHash(evidence(current.state)) !== requestHash(evidence(preview.state)))
        return fail(409, 'order_health_changed')
      const { id } = await current.save(previewId)
      return { id }
    },
  }
}
