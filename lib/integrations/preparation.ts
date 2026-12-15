import type { Prisma } from '@prisma/client'
import { recordBatchTreatmentApplicationsService } from '../catalog-service'
import { preparationValues, type preparation } from './audit-contracts'
import { operations } from './registry'
import { previewState } from './workflows'
import { collectionContext } from './mutations'
import type { IntegrationContext } from './authorization'
import { fail } from './contracts'

type DB = Prisma.TransactionClient
type Input = ReturnType<typeof preparation.parse>

export async function reviewPreparation(
  db: DB,
  ctx: IntegrationContext,
  p: Input
) {
  const {
    collectionId,
    treatmentDefinitionId,
    appliedAt,
    mix,
    plantInstanceIds,
  } = p
  if (
    new Date(mix.preparedAt) > new Date(appliedAt) ||
    new Date(appliedAt) > new Date() ||
    new Set(plantInstanceIds).size !== plantInstanceIds.length
  )
    return fail(400, 'invalid_preparation')
  const recipe = await db.treatmentDefinition.findFirstOrThrow({
    where: {
      collectionId,
      id: treatmentDefinitionId,
      active: true,
      archivedAt: null,
    },
    include: { products: { include: { product: true } } },
  })
  const product = recipe.products[0]?.product
  if (
    recipe.products.length !== 1 ||
    !product ||
    product.collectionId !== collectionId ||
    product.id !== mix.productId ||
    !product.active
  )
    return fail(409, 'single_active_product_required')
  const state: string[] = []
  const summary = [
    'One preparation · ' +
      product.name +
      ' · ' +
      mix.productAmount +
      ' ' +
      mix.productUnit +
      ' in ' +
      mix.preparedVolume +
      ' ' +
      mix.volumeUnit,
    'Prepared ' +
      mix.preparedAt +
      ' · applied ' +
      appliedAt +
      ' · ' +
      mix.applicationMethod,
    recipe.name + ' · ' + plantInstanceIds.length + ' plants',
  ]
  const warnings = [
    'Product consumption is counted once. Individual amounts, remaining solution and discarded volume are unknown.',
  ]
  const op = operations.find((o) => o.id === 'treatments.record.preview')!
  // Preserve the 50-target safety review bound for each child. No volume
  // or dose is passed to individual applications.
  for (let i = 0; i < plantInstanceIds.length; i += 50) {
    const child = await previewState(db, ctx, op, {
      collectionId,
      treatmentDefinitionId,
      appliedAt,
      plantInstanceIds: plantInstanceIds.slice(i, i + 50),
      applicationMethod: mix.applicationMethod,
      notes: '',
      idempotencyKey: p.idempotencyKey,
    })
    summary.push(...child.plants.map((t) => t.plantId + ' (' + t.id + ')'))
    state.push(child.hash)
    warnings.push(...child.warnings)
  }
  return { state, summary, warnings: Array.from(new Set(warnings)) }
}
export async function commitPreparation(
  db: DB,
  ctx: IntegrationContext,
  p: Input,
  previewId: string
) {
  const actor = await collectionContext(db, ctx, p.collectionId, 'GARDENER')
  const fd = new FormData()
  const key = 'shared-preparation:' + previewId
  if (
    await db.treatmentApplicationBatch.count({
      where: { collectionId: p.collectionId, idempotencyKey: key },
    })
  )
    return fail(409, 'preparation_exists')
  for (const id of p.plantInstanceIds) fd.append('plantInstanceId', id)
  for (const [k, v] of Object.entries({
    idempotencyKey: key,
    treatmentDefinitionId: p.treatmentDefinitionId,
    treatmentProductId: p.mix.productId,
    appliedAt: p.appliedAt,
    applicationMethod: p.mix.applicationMethod,
    acknowledgeWarnings: 'on',
  }))
    fd.set(k, v)
  const batch = await recordBatchTreatmentApplicationsService(
    db,
    actor,
    fd,
    true
  )
  const rows = await db.treatmentApplication.findMany({
    where: { collectionId: p.collectionId, batchItem: { batchId: batch.id } },
    select: {
      plantInstanceId: true,
      doseAmount: true,
      waterVolumeMl: true,
      treatmentProductId: true,
    },
  })
  if (
    rows.length !== p.plantInstanceIds.length ||
    rows.some(
      (r) =>
        !p.plantInstanceIds.includes(r.plantInstanceId) ||
        r.doseAmount !== null ||
        r.waterVolumeMl !== null ||
        r.treatmentProductId !== p.mix.productId
    )
  )
    return fail(409, 'preparation_inconsistent')
  await db.treatmentApplicationBatch.update({
    where: { id: batch.id },
    data: {
      sharedValuesJson: {
        ...(batch.sharedValuesJson as Prisma.JsonObject),
        sharedPreparationV1: p.mix,
        integration: {
          previewId,
          authorizationId: ctx.authorizationId,
          clientId: ctx.clientId,
        },
      },
    },
  })
  return { id: batch.id }
}
export async function readPreparation(
  db: DB,
  collectionId: string,
  preparationId: string
) {
  const batch = await db.treatmentApplicationBatch.findFirst({
    where: { id: preparationId, collectionId },
    include: {
      items: {
        take: 101,
        orderBy: { id: 'asc' },
        include: {
          plantInstance: { select: { collectionId: true } },
          application: {
            select: {
              id: true,
              collectionId: true,
              plantInstanceId: true,
              waterVolumeMl: true,
              doseAmount: true,
              treatmentProductId: true,
            },
          },
        },
      },
    },
  })
  const value = preparationValues.safeParse(
    (batch?.sharedValuesJson as Prisma.JsonObject | null)?.sharedPreparationV1
  )
  if (
    !batch ||
    !value.success ||
    !batch.items.length ||
    batch.items.length > 100
  )
    return fail(404, 'preparation_unavailable')
  const applications = batch.items.map((row) => {
    const a = row.application
    if (
      !a ||
      row.collectionId !== collectionId ||
      row.plantInstance.collectionId !== collectionId ||
      a.collectionId !== collectionId ||
      a.plantInstanceId !== row.plantInstanceId ||
      a.treatmentProductId !== value.data.productId ||
      a.waterVolumeMl !== null ||
      a.doseAmount !== null
    )
      return fail(409, 'application_changed')
    return {
      applicationId: a.id,
      plantInstanceId: a.plantInstanceId,
      individualVolumeMl: null,
    }
  })
  return {
    preparationId,
    mix: value.data,
    treatmentDefinitionId: batch.treatmentDefinitionId,
    appliedAt: batch.appliedAt.toISOString(),
    applications,
    remainingVolume: null,
    discardedVolume: null,
  }
}
