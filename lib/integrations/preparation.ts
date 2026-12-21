import { hasTreatmentConflict } from '../protocols/treatment-conflict'
import { treatmentSnapshot } from '../treatments'
import { authorizedRegimens } from '../protocols/authority'
import { applicationDelay } from '../protocols/treatment-timing'
import { visibleApplications } from '../protocols/plan-scope'
import {exactSelection,quantityEvidence,targetEvidence} from './care-evidence'
import { checkVolumes, measuredVolume } from '../protocols/volumes'
import type { Prisma } from '@prisma/client'
import { recordBatchTreatmentApplicationsService } from '../catalog-service'
import { waterMl } from '../recipe-scaling'
import { applicationUnit, checkPreparation } from '../protocols/concentration'
import { authorize, digest, reviewDigest } from '../protocols/store'
import { preparationValues, type preparation, type regimenPreparation } from './audit-contracts'
import { operations } from './registry'
import { previewState } from './workflows'
import { collectionContext } from './mutations'
import type { IntegrationContext } from './authorization'
import { fail } from './contracts'

type DB = Prisma.TransactionClient
type Input = ReturnType<typeof preparation.parse> | ReturnType<typeof regimenPreparation.parse>

// Version the statement together with the locked target and measurement list.
// A change to these semantics must invalidate outstanding approvals.
export function applicationAttestation(p: Input) {
  const total = p.plantInstanceIds.length
  const measured = 'applications' in p
    ? p.applications.filter(item => item.individualVolumeMl !== undefined).length : 0
  const unknown = total - measured
  const text = [
    'I confirm this solution was prepared once and applied to every listed plant.',
    measured === 0 ? 'All individual volumes are unknown.'
      : unknown === 0 ? 'I confirm every listed volume was measured as shown.'
      : 'I confirm the measured volumes as shown. All other individual volumes are unknown.',
  ].join(' ')
  return {version: 2, measured, unknown, text}
}

function quantities(mix:Input['mix']){
  const doseUnit=applicationUnit(mix.productUnit)
  return {doseAmount:mix.productAmount,doseUnit,
    waterVolumeMl:waterMl({amount:mix.preparedVolume,unit:mix.volumeUnit}).toNumber()}
}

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
      quantityEvidence(mix.productAmount,mix.productUnit) +
      ' in ' + quantityEvidence(mix.preparedVolume,mix.volumeUnit),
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
  const linkedConditions = new Map<string,string|null>()
  if ('applications' in p) {
    await authorize(db,{collectionId,userId:ctx.user.id},'GARDENER')
    const targets=new Map(p.applications.map(link=>[link.plantInstanceId,link]))
    if(targets.size!==p.applications.length||targets.size!==plantInstanceIds.length||
      plantInstanceIds.some(id=>!targets.has(id))||new Set(p.applications.map(link=>link.stepId)).size!==targets.size)
      return fail(400,'invalid_regimen_targets')
    const at=new Date(appliedAt)
    if(product.archivedAt||(product.expirationDate&&product.expirationDate<=at)||
      recipe.applicationMethod!==mix.applicationMethod||!recipe.defaultWaterVolumeMl)
      return fail(409,'review_regimen_recipe')
    checkPreparation(recipe,quantities(mix))
    // The regimen operation independently requires recipe read access.
    // Keep the approved formulation and all recorded safeguards together.
    const snapshot=treatmentSnapshot(recipe)
    summary.push(...[snapshot.instructions,snapshot.manufacturerDoseText].filter((v):v is string=>!!v),
      JSON.stringify(snapshot.safety))
    try {
      checkVolumes(p.applications, quantities(mix).waterVolumeMl)
    } catch {
      return fail(400,'invalid_application_volumes')
    }
    warnings[0]='Consumption is counted once. Unmeasured applications, leftovers and discarded volume remain unknown.'
    const steps=await db.treatmentPlanStep.findMany({where:{collectionId,id:{in:p.applications.map(a=>a.stepId)},
      treatmentDefinitionId,stepType:'APPLY_TREATMENT',status:'PENDING',scheduledAt:{lte:at},
      plan:{collectionId,status:'ACTIVE',plantInstanceId:{in:plantInstanceIds}}},
      orderBy:{id:'asc'},select:{id:true,scheduledAt:true,plan:{select:{id:true,plantInstanceId:true,plantConditionId:true,
        plantInstance:{select:{plantId:true,collectionId:true}},protocolEnrollment:{select:{id:true,version:true,collectionId:true,
          plantInstanceId:true,status:true,timezone:true,context:true,revisionId:true,visits:{where:{exitedAt:null},select:{obligations:{
            where:{collectionId,kind:'TREAT',status:'PENDING',eligibleAt:{lte:at}},select:{id:true,occurrence:true,dueAt:true}}}}}}}}}})
    if(steps.length!==targets.size) return fail(409,'unavailable_regimen_steps')
    const selected=p.applications.map(a=>a.enrollmentId)
    const authorized=await authorizedRegimens(db,collectionId,selected)
    if(authorized.size!==steps.length) return fail(409,'stale_regimen_selection')
    for(const step of steps){
      const plan=step.plan
      linkedConditions.set(plan.plantInstanceId,plan.plantConditionId)
      const link=targets.get(plan.plantInstanceId)
      const e=plan.protocolEnrollment
      const task=e?.visits[0]?.obligations.find(t=>t.id===step.id)
      if(!link||!task||!e||e.id!==link.enrollmentId||e.version!==link.version||e.status!=='ACTIVE'||
        e.collectionId!==collectionId||plan.plantInstance.collectionId!==collectionId||
        e.plantInstanceId!==plan.plantInstanceId||link.stepId!==step.id)
        return fail(409,'stale_regimen_selection')
      const delay=applicationDelay(task.dueAt,at,e.timezone)
      if(delay) warnings.push(plan.plantInstance.plantId+' · '+delay+' calendar day'+(delay===1?'':'s')+
        ' late · scheduled '+task.dueAt.toISOString()+' · review timing before approval. The next interval starts at actual application.')
      const pinned=(e.context as unknown as {regimen:{recipe:{id:string;updatedAt:string;products:unknown[]}}}).regimen.recipe
      const ingredient=recipe.products[0]
      if(pinned.id!==recipe.id||pinned.updatedAt!==recipe.updatedAt.toISOString()||
        digest(pinned.products)!==digest([{id:product.id,name:product.name,amount:ingredient.amount,unit:ingredient.unit,
          concentration:product.concentration,updatedAt:product.updatedAt.toISOString()}]))
        return fail(409,'regimen_recipe_changed')
      summary.push(plan.plantInstance.plantId+' · application '+task.occurrence+' · step '+step.id+' · enrollment '+e.id+' · version '+e.version+
        (link.individualVolumeMl===undefined?' · volume unknown':' · '+link.individualVolumeMl+' mL applied'))
    }
    if(await hasTreatmentConflict(db,collectionId,plantInstanceIds,treatmentDefinitionId,[product.id],steps.map(s=>s.plan.id)))
      return fail(409,'treatment_plan_overlap')
    state.push(await reviewDigest(db,steps),digest(recipe))
    warnings.push('Only the listed pending steps will advance. Omitted accessions remain unchanged.')
  }
  const op = operations.find((o) => o.id === 'treatments.record.preview')!
  const reviewed:{id:string;plantId:string}[]=[]
  // Preserve the 50-target safety review bound for each child.
  for (let i = 0; i < plantInstanceIds.length; i += 50) {
    const child = await previewState(db, ctx, op, {
      collectionId,
      treatmentDefinitionId,
      appliedAt,
      plantInstanceIds: plantInstanceIds.slice(i, i + 50),
      applicationMethod: mix.applicationMethod,
      notes: '',
      idempotencyKey: p.idempotencyKey,
    }, 'applications' in p ? linkedConditions : undefined)
    reviewed.push(...child.review.targets)
    state.push(child.hash)
    warnings.push(...child.warnings)
  }
  summary.push(...targetEvidence(exactSelection(plantInstanceIds,reviewed)))
  return { state, summary, warnings: Array.from(new Set(warnings)) }
}
export async function commitPreparation(
  db: DB,
  ctx: IntegrationContext,
  p: Input,
  previewId: string,
  approvedAt: Date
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
  const links='applications' in p?new Map(p.applications.map(a=>[a.plantInstanceId,a.stepId])):undefined
  const measured='applications' in p ? checkVolumes(p.applications,quantities(p.mix).waterVolumeMl) : new Map<string,number>()
  for(const [id,amount] of measured) fd.set('individualVolumeMl:'+id,String(amount))
  if(links){
    // The authenticated commit rechecks the exact approved steps and timing above.
    fd.set('timingReviewed','on')
    fd.set('physicallyApplied','on')
    for(const [key,value] of Object.entries(quantities(p.mix))) fd.set(key,String(value))
  }
  const batch = await recordBatchTreatmentApplicationsService(
    db,
    actor,
    fd,
    true,
    links,
    { previewId, approvedAt: approvedAt.toISOString(), approvedBy: ctx.user.id }
  )
  const rows = await db.treatmentApplication.findMany({
    where: { collectionId: p.collectionId, batchItem: { batchId: batch.id } },
    select: {
      plantInstanceId: true,
      treatmentPlanStepId:true,
      safetySnapshotJson: true,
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
        r.treatmentPlanStepId!==(links?.get(r.plantInstanceId)??null) ||
        measuredVolume(r.safetySnapshotJson)!==(measured.get(r.plantInstanceId)??null) ||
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
  preparationId: string,
  userId: string
) {
  const batch = await db.treatmentApplicationBatch.findFirst({
    where: { id: preparationId, collectionId,
      items: { every: { collectionId, application: { is: {collectionId, ...visibleApplications(userId)} } } },
    },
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
              voidedAt: true,
              waterVolumeMl: true,
              safetySnapshotJson: true,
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
  const applications = batch.items.flatMap((row) => {
    const a = row.application
    if (
      !a ||
      row.collectionId !== collectionId ||
      row.plantInstance.collectionId !== collectionId ||
      a.collectionId !== collectionId ||
      a.plantInstanceId !== row.plantInstanceId ||
      row.status !== (a.voidedAt ? 'VOIDED' : 'COMPLETED') ||
      a.treatmentProductId !== value.data.productId ||
      a.waterVolumeMl !== null ||
      a.doseAmount !== null
    )
      return fail(409, 'application_changed')
    if(a.voidedAt) return []
    return {
      applicationId: a.id,
      plantInstanceId: a.plantInstanceId,
      individualVolumeMl: measuredVolume(a.safetySnapshotJson),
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
