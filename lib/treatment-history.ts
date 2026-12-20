import type {
  TreatmentApplication,
  TreatmentPlan,
  TreatmentPlanStep,
  TreatmentApplicationOutcome,
} from '@prisma/client'
import type { CatalogContext } from './catalog-service'
import { emitDomainEvent } from './events/emit'
import { reviewCorrection } from './protocols/corrections'
import type { DB } from './protocols/store'
import { addTreatmentDays } from './treatments'

type Application = TreatmentApplication & { plantInstance: { plantId: string } }
type Actor = Pick<CatalogContext['user'], 'id' | 'role'>
type Observation = Pick<TreatmentApplicationOutcome, 'outcome' | 'effectiveness'> &
  Partial<
    Pick<
      TreatmentApplicationOutcome,
      'observedAt' | 'conditionResponse' | 'adverseEffects' | 'observedConditionSeverity' | 'notes'
    >
  >
export async function saveApplicationOutcome(tx: DB, user: Actor, a: Application, data: Observation) {
  const {
    collectionId,
    id,
    plantInstanceId,
    plantInstance: { plantId },
    treatmentNameSnapshot: displayName,
  } = a
  const eligible = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "TreatmentApplication"
      WHERE id=${id} AND "collectionId"=${collectionId} AND "voidedAt" IS NULL FOR UPDATE`
  if (!eligible.length) throw Error('Review the current application before recording an outcome.')
  const created = await tx.treatmentApplicationOutcome.create({
    data: { collectionId, treatmentApplicationId: id, recordedByUserId: user.id, ...data },
  })
  // Changing the application version also serializes a concurrent correction or void
  // against new evidence, including responses without adverse effects.
  await tx.treatmentApplication.update({
    where: { id, collectionId, voidedAt: null },
    data: {
      updatedAt: new Date(),
      ...(created.adverseEffects || created.outcome === 'ADVERSE_REACTION' ? { adverseReaction: true } : {}),
    },
  })
  await emitDomainEvent(tx, {
    eventType: 'treatment.application_outcome_recorded',
    collectionId,
    aggregateId: created.id,
    actor: { id: user.id, role: user.role },
    idempotencyKey: 'treatment-outcome:' + created.id,
    payload: {
      subjectId: created.id,
      plantInstanceId,
      plantId,
      displayName,
      effectiveness: data.effectiveness,
      outcome: data.outcome,
    },
  })
  return created
}
export type Correction = Partial<
  Pick<
    TreatmentApplication,
    | 'doseAmount'
    | 'doseUnit'
    | 'waterVolumeMl'
    | 'strength'
    | 'applicationMethod'
    | 'notes'
    | 'adverseReaction'
    | 'adverseReactionNotes'
  >
>
export function checkCorrection(a: TreatmentApplication, data: Correction) {
  if (
    a.treatmentApplicationBatchItemId &&
    ['doseAmount', 'doseUnit', 'waterVolumeMl', 'strength', 'applicationMethod'].some((k) => k in data)
  )
    throw Error('Shared preparation details cannot be changed on an individual application.')
}
export async function amendApplication(
  tx: DB,
  user: Actor,
  a: Application,
  correctionReason: string,
  data: Correction
) {
  checkCorrection(a, data)
  const {
    collectionId,
    id,
    plantInstanceId,
    plantInstance: { plantId },
    treatmentNameSnapshot: displayName,
  } = a
  const updated = await tx.treatmentApplication.update({
    where: { id, collectionId, voidedAt: null, updatedAt: a.updatedAt },
    data: { ...data, correctedAt: new Date(), correctedByUserId: user.id, correctionReason },
  })
  await reviewCorrection(tx, collectionId, user.id, 'TreatmentApplication', id, correctionReason, new Date())
  await emitDomainEvent(tx, {
    eventType: 'treatment.application_corrected',
    collectionId,
    aggregateId: id,
    actor: { id: user.id, role: user.role },
    idempotencyKey: 'treatment-application-corrected:' + id + ':' + updated.updatedAt.toISOString(),
    payload: { subjectId: id, plantInstanceId, plantId, displayName, correctionReason },
  })
  return updated
}

export function amendAssessment(
  db: DB,
  plan: TreatmentPlan,
  userId: string,
  reason: string,
  data: Pick<TreatmentPlan, 'finalOutcome' | 'finalEffectiveness' | 'finalNotes'>
) {
  return db.treatmentPlan.update({
    where: {
      id: plan.id,
      collectionId: plan.collectionId,
      updatedAt: plan.updatedAt,
      status: 'COMPLETED',
      protocolEnrollment: null,
    },
    data: { ...data, finalOutcomeAmendmentReason: reason, updatedByUserId: userId },
  })
}
type StepDetails = Pick<
  TreatmentPlanStep,
  'stepType' | 'title' | 'instructions' | 'scheduledAt' | 'required'
> &
  Partial<Pick<TreatmentPlanStep, 'sortOrder' | 'treatmentDefinitionId'>>
export function saveTreatmentStep(
  db: DB,
  collectionId: string,
  treatmentPlanId: string,
  step: TreatmentPlanStep | null,
  data: StepDetails
) {
  return step
    ? db.treatmentPlanStep.update({
        where: {
          id: step.id,
          collectionId,
          treatmentPlanId,
          updatedAt: step.updatedAt,
          status: 'PENDING',
          plan: { status: 'ACTIVE', protocolEnrollment: null },
        },
        data,
      })
    : db.treatmentPlanStep.create({ data: { collectionId, treatmentPlanId, ...data } })
}
export async function finishTreatmentStep(
  tx: DB,
  { user, collection }: CatalogContext,
  step: TreatmentPlanStep & { plan: TreatmentPlan & { plantInstance: { plantId: string } } },
  notes: string | null,
  now: Date
) {
  const { id } = step
  if (step.stepType === 'APPLY_TREATMENT')
    throw Error('Treatment application steps require application details.')

  const result = await tx.treatmentPlanStep.updateMany({
    where: {
      id,
      collectionId: collection.id,
      updatedAt: step.updatedAt,
      status: 'PENDING',
      plan: { protocolEnrollment: null },
    },
    data: { status: 'COMPLETED', completedAt: now, completedByUserId: user.id, completionNotes: notes },
  })
  if (result.count !== 1) return result
  if (step.stepType === 'START_QUARANTINE') {
    const active = await tx.plantQuarantine.findFirst({
      where: { collectionId: collection.id, plantInstanceId: step.plan.plantInstanceId, status: 'ACTIVE' },
      select: { id: true },
    })
    if (!active) {
      const quarantine = await tx.plantQuarantine.create({
        data: {
          collectionId: collection.id,
          plantInstanceId: step.plan.plantInstanceId,
          reason: `Started by treatment plan step: ${step.title}`,
          riskLevel: 'UNKNOWN',
          startDate: now,
          targetReleaseDate: addTreatmentDays(now, 14, 'UTC'),
          notes: notes,
          createdByUserId: user.id,
        },
      })
      await emitDomainEvent(tx, {
        eventType: 'quarantine.started',
        collectionId: collection.id,
        aggregateId: quarantine.id,
        actor: { id: user.id, role: user.role },
        idempotencyKey: `quarantine:${quarantine.id}:started`,
        payload: {
          subjectId: quarantine.id,
          plantInstanceId: step.plan.plantInstanceId,
          plantId: step.plan.plantInstance.plantId,
          displayName: step.plan.plantInstance.plantId,
          treatmentPlanId: step.treatmentPlanId,
          summary: quarantine.reason,
        },
      })
    }
  }
  if (step.stepType === 'RELEASE_QUARANTINE') {
    const quarantine = await tx.plantQuarantine.findFirst({
      where: { collectionId: collection.id, plantInstanceId: step.plan.plantInstanceId, status: 'ACTIVE' },
      orderBy: { startDate: 'desc' },
    })
    if (quarantine) {
      await tx.plantQuarantine.update({
        where: { id: quarantine.id },
        data: {
          status: 'RELEASED',
          releasedAt: now,
          releasedByUserId: user.id,
          notes: notes || quarantine.notes,
        },
      })
      await emitDomainEvent(tx, {
        eventType: 'quarantine.released',
        collectionId: collection.id,
        aggregateId: quarantine.id,
        actor: { id: user.id, role: user.role },
        idempotencyKey: `quarantine:${quarantine.id}:released`,
        payload: {
          subjectId: quarantine.id,
          plantInstanceId: step.plan.plantInstanceId,
          plantId: step.plan.plantInstance.plantId,
          displayName: step.plan.plantInstance.plantId,
          treatmentPlanId: step.treatmentPlanId,
          summary: notes || 'Released during treatment plan.',
        },
      })
    }
  }
  await emitDomainEvent(tx, {
    eventType: 'treatment.plan_step_completed',
    collectionId: collection.id,
    aggregateId: id,
    actor: { id: user.id, role: user.role },
    idempotencyKey: `treatment-plan-step:${id}:completed`,
    payload: {
      subjectId: id,
      plantInstanceId: step.plan.plantInstanceId,
      plantId: step.plan.plantInstance.plantId,
      treatmentPlanId: step.treatmentPlanId,
      displayName: step.title,
    },
  })
  return result
}
