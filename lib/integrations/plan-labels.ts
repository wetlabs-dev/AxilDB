import { z } from 'zod'
import { defaultLabelOrientation, plantLabelNameLines } from '../plant-labels'
import { recordQrUrl } from '../qr-labels'
import { artifacts, queueAccess } from './artifacts'
import { fail } from './contracts'
import { preview, queue } from './media-contracts'
import { collectionContext, requestHash, requireCollectionScope } from './mutations'
import { projectedAccession, resolveAccession } from './plan-acquisition'
import type { Context, DB } from './record-contracts'
import { operations } from './registry'
import { reportAccess } from './report-access'
import { documentReport } from './reports'

const operation = 'documents.artifacts.queue'
const options = queue
  .pick({
    collectionId: true,
    idempotencyKey: true,
    format: true,
    orientation: true,
    sort: true,
  })
  .extend({
    kind: z.literal('labels'),
    plantInstanceIds: queue.shape.plantInstanceIds.unwrap().min(1).optional(),
  })

type LabelStep = {
  input: Record<string, unknown>
  from?: { step: number; accession: number }
}

// A new accession has no ID at approval. Resource- or location-only grants
// cannot authorize a projected target. Require the same grants on replay.
export async function labelAccess(db: DB, ctx: Context, collectionId: string) {
  const { collection } = await collectionContext(db, ctx, collectionId, 'GARDENER')
  for (const id of [
    operation,
    'documents.report.preview',
    'documents.report.generate',
    'documents.artifacts.read',
    'plants.instances.read',
  ]) {
    await requireCollectionScope(db, ctx, operations.find((o) => o.id === id)!, collectionId)
  }
  return collection
}

export async function planLabels(
  db: DB,
  ctx: Context,
  orderInput: Record<string, unknown> | undefined,
  step: LabelStep
) {
  const parsed = options.safeParse(step.input)
  if (!parsed.success) return fail(400, 'invalid_label_selection')
  const { idempotencyKey, plantInstanceIds, ...report } = parsed.data
  const { collectionId, format } = report
  const collection = await labelAccess(db, ctx, collectionId)
  const { from } = step
  if (
    !!from !== !!orderInput ||
    !!from === !!plantInstanceIds ||
    (plantInstanceIds && new Set(plantInstanceIds).size !== plantInstanceIds.length)
  )
    return fail(400, 'select_exact_targets')

  const inspect = async (ids: string[]) => {
    const input = { ...report, plantInstanceIds: ids }
    await reportAccess(db, ctx, 'documents.report.generate', input)
    return preview.parse(await documentReport(db, ctx, collection, 'documents.report.preview', input))
  }
  const existing = plantInstanceIds ? await inspect(plantInstanceIds) : undefined
  const projected =
    from && orderInput ? await projectedAccession(db, ctx, orderInput, from.accession) : undefined
  let lines = existing?.lines ?? []
  if (projected) {
    const definition = await db.plantDefinition.findFirst({
      where: { id: projected.plantDefinitionId, collectionId },
      select: { genus: true, species: true, cultivarName: true, hybridNotation: true },
    })
    if (!definition) return fail(404, 'selection_unavailable')
    lines = [
      'AxilDB · labels',
      collection.name,
      format + ' · ' + (report.orientation ?? defaultLabelOrientation(format)),
      projected.plantId,
      ...plantLabelNameLines(definition),
    ]
  }
  const summary =
    projected && from
      ? [
          ...lines,
          'QR code for step ' +
            from.step +
            ', accession ' +
            from.accession +
            ' · ' +
            recordQrUrl('plant', collection.slug, '[new accession ID]'),
        ]
      : lines
  return {
    state: [collection.slug, report, existing?.previewHash ?? null, projected ?? null, summary],
    summary,
    warnings: [
      'Queues a private PDF for seven days. Rendering happens after commit and may fail if the selections or permissions change. No labels are printed.',
    ],
    save: async (_previewId: string, orderResult?: unknown) => {
      // Bind the reviewed plant code and print data to its actual ID only
      // after purchase creation, in the same transaction as all plan changes.
      const ids =
        projected && from
          ? [await resolveAccession(db, collectionId, projected, orderResult, from.accession)]
          : plantInstanceIds!
      const current = await inspect(ids)
      if (
        existing
          ? current.previewHash !== existing.previewHash
          : requestHash(current.lines) !==
            requestHash([...lines, recordQrUrl('plant', collection.slug, ids[0])])
      )
        return fail(409, 'preview_stale')
      const data = { ...report, plantInstanceIds: ids, previewHash: current.previewHash, idempotencyKey }
      await queueAccess(db, ctx, data)
      const job = await artifacts(db, ctx, operation, data)
      if (!('id' in job)) return fail(409, 'document_unavailable')
      return { id: job.id }
    },
  }
}
