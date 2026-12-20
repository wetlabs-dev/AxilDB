import type { Prisma } from '@prisma/client'
import type { Context, DB } from './record-contracts'
import { paging, page } from './record-review'
import { visiblePlans, visibleApplications } from '../protocols/plan-scope'
import { measuredVolume } from '../protocols/volumes'
import { treatmentSnapshot } from '../treatments'
import { preparationValues } from './audit-contracts'
import { fail } from './contracts'
import * as s from './review-therapy-contracts'

const scoped = { select: { collectionId: true } } as const
const patient = { select: { collectionId: true, plantInstanceId: true } } as const
const byId = { id: 'asc' } as const
const stepLimit = 101
const planInclude = {
  plantInstance: { select: { plantId: true, collectionId: true, status: true } },
  condition: true,
  protocolEnrollment: {
    include: {
      campaign: { select: { initiatedBy: true } },
      revision: true,
      visits: {
        where: { exitedAt: null },
        take: 2,
        include: {
          obligations: { where: { status: { in: ['PENDING', 'REVIEW'] } }, orderBy: byId, take: stepLimit },
        },
      },
    },
  },
  steps: {
    orderBy: [{ sortOrder: 'asc' }, byId],
    take: stepLimit,
    include: {
      treatment: scoped,
      application: {
        select: {
          id: true,
          plantInstanceId: true,
          treatmentPlanId: true,
          collectionId: true,
          updatedAt: true,
          voidedAt: true,
        },
      },
    },
  },
} satisfies Prisma.TreatmentPlanInclude
function validPlan(p: Prisma.TreatmentPlanGetPayload<{ include: typeof planInclude }>) {
  const { plantInstanceId, collectionId, condition, protocolEnrollment: e } = p
  if (
    p.plantInstance.collectionId !== collectionId ||
    (condition &&
      (condition.collectionId !== collectionId || condition.plantInstanceId !== plantInstanceId)) ||
    p.steps.length >= stepLimit ||
    p.steps.some(
      (t) =>
        t.collectionId !== collectionId ||
        (t.treatment && t.treatment.collectionId !== collectionId) ||
        (t.application &&
          (t.application.plantInstanceId !== plantInstanceId ||
            t.application.collectionId !== collectionId ||
            t.application.treatmentPlanId !== p.id))
    ) ||
    (e &&
      (e.plantInstanceId !== plantInstanceId ||
        e.collectionId !== collectionId ||
        e.visits.length > 1 ||
        e.visits.some((v) => v.obligations.length >= stepLimit)))
  )
    return fail(409, 'review_plan_links')
  return p
}
export async function onePlan(db: DB, userId: string, collectionId: string, id: string) {
  return validPlan(
    await db.treatmentPlan.findFirstOrThrow({
      where: { id, collectionId, ...visiblePlans(userId) },
      include: planInclude,
    })
  )
}
export async function recipeDetail(db: DB, collectionId: string, id: string) {
  const t = await db.treatmentDefinition.findFirstOrThrow({
    where: { collectionId, id },
    include: {
      products: { take: 51, orderBy: byId, include: { product: true } },
      conditionTypes: { take: 51, orderBy: byId },
      cautionTags: { take: 101, orderBy: byId, include: { plantTag: scoped } },
    },
  })
  if (
    t.products.length > 50 ||
    t.conditionTypes.length > 50 ||
    t.cautionTags.length > 100 ||
    t.products.some((i) => i.collectionId !== collectionId || i.product.collectionId !== collectionId) ||
    t.conditionTypes.some((i) => i.collectionId !== collectionId) ||
    t.cautionTags.some((i) => i.collectionId !== collectionId || i.plantTag.collectionId !== collectionId)
  )
    return fail(409, 'review_treatment_references')
  return t
}

// Historic product snapshots may also contain inventory and actor fields. Whitelist
// the version and formulation fields, never serialize a stored JSON blob directly.
function snapshot(row: Prisma.JsonValue, collectionId: string) {
  const data = row as Prisma.JsonObject | null
  const f = data?.formulation as Prisma.JsonObject | undefined
  const products = Array.isArray(f?.products)
    ? f.products.map((i) => {
        const entry = i as Prisma.JsonObject
        const product = entry.product as Prisma.JsonObject
        if (entry.collectionId !== collectionId || product?.collectionId !== collectionId)
          return fail(409, 'review_snapshot_products')
        return { ...product, amount: entry.amount, unit: entry.unit }
      })
    : undefined
  const parsed = f ? s.formulation.safeParse({ ...f, products }) : null
  return { formulation: parsed?.success ? parsed.data : null, safety: data, warnings: data?.warnings ?? null }
}

const appInclude = {
  plantInstance: { select: { collectionId: true, plantId: true } },
  condition: patient,
  plan: patient,
  planStep: { select: { collectionId: true, treatmentPlanId: true } },
  treatment: scoped,
  product: scoped,
  batchItem: { include: { batch: { select: { collectionId: true, treatmentDefinitionId: true } } } },
  outcomes: { take: 51, orderBy: byId },
} satisfies Prisma.TreatmentApplicationInclude
type App = Prisma.TreatmentApplicationGetPayload<{ include: typeof appInclude }>
function validApplication(a: App) {
  const { collectionId, plantInstanceId, batchItem: item } = a
  if (
    [
      a.plantInstance,
      a.condition,
      a.plan,
      a.planStep,
      a.treatment,
      a.product,
      item,
      item?.batch,
      ...a.outcomes,
    ].some((x) => x && x.collectionId !== collectionId) ||
    [a.condition, a.plan, item].some((x) => x && x.plantInstanceId !== plantInstanceId) ||
    a.outcomes.length > 50 ||
    (a.planStep && a.planStep.treatmentPlanId !== a.treatmentPlanId) ||
    (item &&
      (item.batch.treatmentDefinitionId !== a.treatmentDefinitionId ||
        item.treatmentPlanStepId !== a.treatmentPlanStepId ||
        item.plantConditionId !== a.plantConditionId))
  )
    return fail(409, 'review_application_links')
  return a
}
export async function oneApplication(db: DB, userId: string, collectionId: string, id: string) {
  const row = validApplication(
    await db.treatmentApplication.findFirstOrThrow({
      where: { id, collectionId, ...visibleApplications(userId), voidedAt: null },
      include: appInclude,
    })
  )
  const plan = row.treatmentPlanId ? await onePlan(db, userId, collectionId, row.treatmentPlanId) : null
  const links = await db.protocolEvidence.findMany({
    where: { sourceType: 'TreatmentApplication', sourceId: id },
    take: 2,
    include: { obligation: { include: { visit: true } } },
  })
  const e = plan?.protocolEnrollment
  if (
    links.length !== (e ? 1 : 0) ||
    links.some(
      (l) =>
        l.collectionId !== collectionId ||
        l.obligation.kind !== 'TREAT' ||
        l.obligation.id !== row.treatmentPlanStepId ||
        l.obligation.visit.enrollmentId !== e?.id
    )
  )
    return fail(409, 'review_evidence')
  const batch = row.batchItem
    ? await batchDetails(db, userId, { collectionId, id: row.batchItem.batchId, limit: 1, offset: 0 })
    : null
  if (batch && !batch.items.length) return fail(409, 'review_batch')
  return { row, plan, links, batch }
}
function range(p: ReturnType<typeof s.filters.parse>) {
  if (p.from && p.until && Date.parse(p.from) >= Date.parse(p.until)) return fail(400, 'invalid_date_range')
  return { gte: p.from, lt: p.until }
}
async function batchDetails(db: DB, userId: string, p: ReturnType<typeof s.batches.parse>) {
  const { collectionId } = p
  const rows = await db.treatmentApplicationBatch.findMany({
    ...paging(p),
    where: {
      collectionId,
      id: p.id,
      treatment: { collectionId },
      appliedAt: range(p),
      treatmentDefinitionId: p.treatmentDefinitionId,
      items: {
        every: {
          collectionId,
          plantInstance: { collectionId },
          application: { is: { collectionId, ...visibleApplications(userId) } },
        },
        some: {
          plantInstanceId: p.plantInstanceId,
          application: { is: { collectionId, treatmentProductId: p.productId } },
        },
      },
    },
    include: {
      items: {
        take: 251,
        orderBy: byId,
        include: {
          application: {
            select: {
              id: true,
              plantInstanceId: true,
              plantInstance: scoped,
              treatmentDefinitionId: true,
              treatmentProductId: true,
              product: scoped,
              plan: patient,
              voidedAt: true,
              doseAmount: true,
              safetySnapshotJson: true,
            },
          },
        },
      },
    },
  })
  return page(
    rows.map((b) => {
      if (b.items.length > 250) return fail(409, 'batch_limit')
      const applications = b.items.map((i) => {
        const a = i.application
        if (
          !a ||
          a.plantInstanceId !== i.plantInstanceId ||
          a.plantInstance.collectionId !== collectionId ||
          a.treatmentDefinitionId !== b.treatmentDefinitionId ||
          (a.product && a.product.collectionId !== collectionId) ||
          (a.plan &&
            (a.plan.collectionId !== collectionId || a.plan.plantInstanceId !== a.plantInstanceId)) ||
          i.status !== (a.voidedAt ? 'VOIDED' : 'COMPLETED')
        )
          return fail(409, 'review_batch_links')
        return {
          id: a.id,
          plantInstanceId: a.plantInstanceId,
          voidedAt: a.voidedAt,
          individualVolumeMl: measuredVolume(a.safetySnapshotJson),
          doseAmount: a.doseAmount,
        }
      })
      const shared = b.sharedValuesJson as Prisma.JsonObject
      const preparation = shared.sharedPreparationV1
        ? preparationValues.parse(shared.sharedPreparationV1)
        : null
      if (preparation && b.items.some((i) => i.application?.treatmentProductId !== preparation.productId))
        return fail(409, 'review_batch_product')
      const validCount = applications.filter((a) => !a.voidedAt).length
      return {
        id: b.id,
        appliedAt: b.appliedAt,
        treatmentDefinitionId: b.treatmentDefinitionId,
        validCount,
        voidCount: applications.length - validCount,
        shared,
        preparation,
        applications,
      }
    }),
    p.limit
  )
}
async function projection(db: DB, userId: string, op: string, input: unknown) {
  if (op === 'treatments.safety.read') {
    const { collectionId, id, kind } = s.safetyQuery.parse(input)
    if (kind === 'PRODUCT')
      return {
        recipe: null,
        products: [await db.treatmentProduct.findFirstOrThrow({ where: { id, collectionId } })],
      }
    const t = await recipeDetail(db, collectionId, id)
    return {
      recipe: {
        ...treatmentSnapshot(t),
        updatedAt: t.updatedAt,
        maximumApplications: t.maximumApplications,
        active: t.active,
        conditions: t.conditionTypes,
        cautions: t.cautionTags,
        products: t.products.map((i) => ({ ...i.product, amount: i.amount, unit: i.unit })),
      },
      products: t.products.map((i) => i.product),
    }
  }
  if (op === 'treatments.plans.read') {
    const p = s.plans.parse(input)
    const rows = await db.treatmentPlan.findMany({
      ...paging(p),
      where: {
        collectionId: p.collectionId,
        id: p.id,
        plantInstanceId: p.plantInstanceId,
        ...visiblePlans(userId),
        ...(p.campaignId ? { protocolEnrollment: { campaignId: p.campaignId } } : {}),
      },
      include: planInclude,
    })
    return page(
      rows.map(validPlan).map((row) => {
        const e = row.protocolEnrollment
        return {
          ...row,
          steps: row.steps.map((t) => ({
            ...t,
            applicationId: t.application?.id ?? null,
            applicationVoidedAt: t.application?.voidedAt ?? null,
          })),
          enrollment: e
            ? {
                ...e,
                recipe:
                  (e.context as Prisma.JsonObject).regimen &&
                  ((e.context as Prisma.JsonObject).regimen as Prisma.JsonObject).recipe,
                obligations: e.visits.flatMap((v) => v.obligations),
              }
            : null,
        }
      }),
      p.limit
    )
  }
  if (op === 'treatments.batches.read') return batchDetails(db, userId, s.batches.parse(input))
  const p = s.applications.parse(input)
  const rows = await db.treatmentApplication.findMany({
    ...paging(p),
    where: {
      collectionId: p.collectionId,
      id: p.id,
      plantInstanceId: p.plantInstanceId,
      treatmentDefinitionId: p.treatmentDefinitionId,
      treatmentProductId: p.productId,
      treatmentPlanId: p.planId,
      ...(p.batchId ? { batchItem: { batchId: p.batchId } } : {}),
      appliedAt: range(p),
      adverseReaction: p.adverseReaction,
      voidedAt: p.voided === undefined ? undefined : p.voided ? { not: null } : null,
      ...visibleApplications(userId),
    },
    include: appInclude,
  })
  return page(
    rows.map(validApplication).map((a) => ({
      ...a,
      ...snapshot(a.safetySnapshotJson, a.collectionId),
      individualVolumeMl: measuredVolume(a.safetySnapshotJson),
      batchId: a.batchItem?.batchId ?? null,
    })),
    p.limit
  )
}
export async function read(db: DB, ctx: Context, op: string, input: unknown) {
  // Strip non-contract fields here even for callers outside the transport.
  return s.specs
    .find((item) => item.id === op)!
    .output!.parse(JSON.parse(JSON.stringify(await projection(db, ctx.user.id, op, input))))
}
