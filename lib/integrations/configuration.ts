import type { PriorEnrollments } from './plan-pairing'
import { order as orderInput } from './record-contracts'
import { resolveModel } from '@/lib/task-models'
import {prepareDigest,readDigest} from './wishlist-watch'
import {selfAccess,selfScope,preferences,preparePreferences,resolveLabel} from './core-access'
import {observationAccess} from './review-activity'
import { acquiredPot } from '../acquired-pot'
import { potChange } from './record-contracts'
import { evidenceAccess, feedbackAccess, linkImplementation } from './review-feedback'
import { proposal } from './intelligence-contracts'
import {cadenceActivities} from '../care-cadences'
import {reconcileCareAdjustment} from '../care-cadence-service'
import {session} from './review-health-contracts'
import {reviewSpec} from './care-review-list'
import {collectionRoleAtLeast} from '../roles'
import {prepareRecord,readRecords} from './records'
import { protocolReviewRole, protocolRead, changes, isProtocol, inspectProtocol, applyProtocol } from './protocols'
import { authorize, hasAuthority, reviewDigest } from '../protocols/store'
import { reviewWatering, correctWatering } from './watering-correction'
import { reminderDeliveryState } from "../reminder-state"
import {
  applicationAttestation,
  reviewPreparation,
  commitPreparation,
  readPreparation,
} from './preparation'
import { inspectGroup, recordGroup } from './composite'
import { inspectAdmin, applyAdmin, directory } from './administration'
import { reviewPlanControl, applyPlanControl } from "./planning"
import { tasks, preparePlan, startPlan, readPlan } from './planning'
import { reviewRepot, recordRepot, substrateState } from './repot'
import { operationalRead } from './operations-care'
import { inspectSchedule, applySchedule } from './schedules'
import type { Prisma } from '@prisma/client'
import { profileImpact } from '../inspection-impact'
import { fail } from './contracts'
import { publicBaseUrl } from './config'
import {
  collectionContext,
  requestHash,
  requireCollectionScope,
  withReceipt,
} from './mutations'
import type { IntegrationContext } from './authorization'
import { operations, type Operation } from './registry'
import * as s from './audit-contracts'
type DB = Prisma.TransactionClient
const _contracts = [
  ...changes,
  s.wateringCorrection,
  s.scheduleChange,
  s.reminderControl,
  s.reminderChange,
  s.planControl,
  s.planDraft,
  s.provisional,
  s.wishlist,
  s.newLocation,
  s.acquisition,
  s.regimenPreparation,
  s.preparation,
  s.composite,
  s.repot,
  s.profile,
  s.override,
  s.stop,
  s.location,
  s.guide,
  s.researchJob,
] as const
type Change = ReturnType<(typeof _contracts)[number]['parse']>
const opFor = (id: string) => operations.find((o) => o.id === id)!
// Optional evidence must remain authorized on preview, browser review, commit and retry.
export async function sessionAccess(db:DB,ctx:IntegrationContext,op:Operation,input:unknown) {
  // Check saved parameters too, before returning approval details or replaying a receipt.
  const change = input as { collectionId: string; target?: string }
  if (op.id.startsWith('care.watering.correction.') ||
      (op.id.startsWith('care.schedule.') && change.target === 'DEFINITION')) {
    if ((await collectionContext(db, ctx, change.collectionId, 'GARDENER')).role !== 'MANAGER')
      return fail(403, 'manager_required')
  }
  if (op.id.startsWith('botany.purchases.orders.create.')) {
    const {lines, collectionId}=orderInput.parse(input)
    const needed=new Set<string>()
    for(const line of lines){
      if(line.fulfillmentChoice==='FULFILLED')needed.add('collection.wishlist.fulfill')
      if(line.fulfillmentChoice==='REPEAT_PURCHASE')needed.add('collection.wishlist.edit')
    }
    for(const id of needed)for(const suffix of ['.preview','.commit'])
      await requireCollectionScope(db,ctx,opFor(id+suffix),collectionId)
  }
  if (op.id.startsWith('botany.purchases.questions.resolve.')) {
    const p=input as {id:string;collectionId:string;decision:string;commerce?:unknown}
    if(p.decision==='LINK'&&p.commerce) {
      for(const id of ['botany.purchases.orders.read','botany.purchases.orders.correct.preview','botany.purchases.orders.correct.commit'])
        await requireCollectionScope(db,ctx,opFor(id),p.collectionId)
    }
    if(p.decision==='LINK'&&await db.provenanceReconciliationItem.findFirst({
      where:{collectionId:p.collectionId,id:p.id,entityType:'DistributorOutlet'},select:{id:true}
    }))for(const suffix of ['.preview','.commit'])
      await requireCollectionScope(db,ctx,opFor('collection.directory.status'+suffix),p.collectionId)
  }
  if (op.id.startsWith('botany.purchases.pot.edit.')) {
    const p = potChange.parse(input)
    const current = await acquiredPot(db, p.collectionId, p.plantInstanceId)
    if (current.status !== 'RECORDED' || current.view.id !== p.id) return fail(409, 'review_purchase_links')
  }
  if(op.id.startsWith('activity.observations.'))return observationAccess(db,ctx,op.id,input)
  if (op.id.startsWith('intelligence.recommendations.evidence.')) return evidenceAccess(db, ctx, input)
  if (op.id.startsWith('intelligence.recommendations.feedback.')) return feedbackAccess(db, ctx, input)
  if (!op.id.startsWith('health.session.')) return
  const {collectionId,photoId,treatmentId}=session.parse(input)
  if (photoId) await requireCollectionScope(db,ctx,opFor('media.timeline.read'),collectionId)
  if (treatmentId) await requireCollectionScope(db,ctx,opFor('care.plans.read'),collectionId)
}
export async function permission(
  db: DB,
  ctx: IntegrationContext,
  op: Operation,
  c: string
) {
  if(op.id.startsWith('account.preferences.'))return selfAccess(db,ctx,op,c)
  const spec=reviewSpec(op.id)
  const note=op.id.startsWith('collection.notes.')||spec?.role==='LOGGER'
  const actor = await collectionContext(db, ctx, c, note?'LOGGER':'GARDENER')
  if (
    [
      'adminChange',
      'locationTypes',
      'wishlistList',
      'intelLocation',
      'intelGuide',
      'intelExecute',
    ].includes(op.handler) &&
    actor.role !== 'MANAGER'
  )
    return fail(403, 'manager_required')
  if(op.handler==='recordChange'||op.handler==='recordRead'){
    const manager=spec?.role==='MANAGER'||/^collection\.(profile\.|wishlist\.|directory\.(merge|status)|definitions\.(merge|submit)|accessions\.merge|locations\.(edit|types|climate))|^botany\.purchases\.|^plants\.identity\.|^plants\.taxonomy\.edit\./.test(op.id)
    if(!actor.membership || (manager&&actor.role!=='MANAGER'))return fail(403,'membership_required')
    if(note){
      if(actor.collection.status!=='ACTIVE'||!collectionRoleAtLeast(actor.membership.role,'LOGGER')||!(await db.userTwoFactor.findUnique({where:{userId:ctx.user.id}}))?.enabledAt)return fail(403,'membership_required')
    }else await authorize(db,{userId:ctx.user.id,collectionId:c},manager?'MANAGER':'GARDENER')
  }
  if (/^(care\.plans|treatments\.regimen)\.(preview|commit)$/.test(op.id) &&
      !await hasAuthority(db, { userId: ctx.user.id, collectionId: c }, 'GARDENER'))
    return fail(403, 'membership_required')
  if(op.id.startsWith('protocols.')) await authorize(db,{userId:ctx.user.id,collectionId:c},
    protocolReviewRole(op.id))
  const pair = [
    opFor(op.id.replace(/commit$/, 'preview')),
    opFor(op.id.replace(/preview$/, 'commit')),
  ]
  for (const id of new Set(
    pair.flatMap((o) => [o.id, ...(o.dependencies ?? [])])
  ))
    await requireCollectionScope(db, ctx, opFor(id), c)
}
export async function inspect(
  db: DB,
  ctx: IntegrationContext,
  op: Operation,
  params: unknown,
  prior?: PriorEnrollments
) {
  const p = opFor(op.id.replace(/commit$/, 'preview')).inputSchema.parse(
    params
  ) as Change
  const c = op.id.startsWith('account.preferences.')?selfScope(ctx):p.collectionId
  const recommendationId =
    'recommendationId' in p ? p.recommendationId : undefined
  await permission(db, ctx, op, c)
  if(op.id.startsWith('account.preferences.watch.'))return {...await prepareDigest(db,ctx,p),p}
  if(op.id.startsWith('account.preferences.'))return {...await preparePreferences(db,ctx,p),p}
  if(op.handler==='recordChange'){
    const record=await prepareRecord(db,ctx,op.id,p)
    return {...record,p}
  }
  const { idempotencyKey: _key, ...fields } = p
  const summary = Object.entries(fields).map(([k, v]) => k + ' · ' + String(v))
  const warnings = [
    'Only the reviewed records may change. No physical care will be recorded.',
  ]
  const state: unknown[] = [
    fields,
    ctx.grants,
    ctx.maxPermissions,
    ctx.disabledOperations,
  ]
  if(isProtocol(p)){
    const reviewed=await inspectProtocol(db,{collectionId:c,userId:ctx.user.id},p,prior)
    state.push(reviewed.state,ctx.user.id,ctx.authorizationId,p.idempotencyKey)
    if('protocolReport' in p) warnings[0]='Only report an action you explicitly confirmed was performed.'
    return {hash:await reviewDigest(db,state),summary:reviewed.summary,warnings,p,enrollmentPlan:'enrollmentPlan' in reviewed ? reviewed.enrollmentPlan : undefined}
  }
  if (recommendationId) {
    await requireCollectionScope(
      db,
      ctx,
      opFor('intelligence.recommendations.read'),
      c
    )
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'advice:' + c},0))`
    const r = await db.aiCuratorSuggestion.findFirst({
      where: {
        id: recommendationId,
        collectionId: c,
        phase: 'COLLECTION_INTELLIGENCE',
        suggestionType: 'ADVICE',
        plantDefinition: { collectionId: c },
        status: 'ACCEPTED',
      },
    })
    if (!r || r.targetEntityId || !r.plantDefinitionId ||
        await db.careCadenceProposal.findUnique({
          where: { recoveryKey: 'advice:' + recommendationId },
          select: { id: true },
        }))
      return fail(409, 'recommendation_unavailable')
    const advice = proposal.parse(r.suggestedValue)
    if (advice.definitionId !== r.plantDefinitionId || advice.topic !== r.targetField ||
        (advice.cadence && (!('activity' in p) || p.change !== 'SET' ||
          advice.cadence.activity !== p.activity || advice.cadence.interval !== p.interval ||
          advice.cadence.unit !== p.unit)))
      return fail(409, 'recommendation_target_mismatch')
    const plant =
      'plantInstanceId' in p
        ? await db.plantInstance.findFirst({
            where: { collectionId: c, id: p.plantInstanceId },
            select: { plantDefinitionId: true },
          })
        : null
    const target =
      'definitionId' in p ? p.definitionId : plant?.plantDefinitionId
    if (
      target !== r.plantDefinitionId ||
      r.targetField !==
        ('kind' in p ? 'RESEARCH' : 'dimension' in p ? 'ENVIRONMENT' : 'CARE')
    )
      return fail(409, 'recommendation_target_mismatch')
    state.push(r.updatedAt)
    summary.push('Linked advice · ' + r.title)
  }
  if (
    'provisionalTaxon' in p ||
    'wishlistStatus' in p ||
    'locationTypeId' in p ||
    'acquiredDate' in p
  ) {
    const info = await inspectAdmin(db, ctx.user.id, p)
    state.push(info.state)
    summary.push(...info.summary)
  } else if ('startDate' in p) {
    const plan = await preparePlan(db, ctx, p)
    state.push(plan.state)
    summary.push(...plan.summary)
    warnings.push(...plan.warnings)
  } else if ('preparedAndApplied' in p) {
    const review = await reviewPreparation(db, ctx, p)
    const attestation = applicationAttestation(p)
    state.push(review.state, attestation, review.summary)
    summary.splice(0, summary.length, ...review.summary)
    warnings.splice(0, warnings.length, ...review.warnings)
  } else if ('children' in p) {
    const group = await inspectGroup(db, ctx, p)
    summary.splice(0, summary.length, ...group.summary)
    state.push(group.state)
    warnings[0] =
      'All reported care is recorded together. If any activity was already recorded, the entire change is rejected.'
  } else if ('physicallyCompleted' in p) {
    const review = await reviewRepot(db, ctx.user.id, p)
    state.push(review.state)
    summary.push(...review.summary)
    warnings[0] =
      'Records completed physical repotting and replaces the current substrate. Only approve work that actually happened.'
  } else if ('wateringEventId' in p) {
    const review = await reviewWatering(db, ctx, p)
    state.push(review.state)
    summary.push(...review.summary)
    warnings.push('Changes the existing event date. Calendar adjustments may alter the displayed due date. The audit log retains the previous date.')
  } else if ('planAction' in p) {
    const plan = await reviewPlanControl(db, p)
    state.push(plan)
    summary.push(plan.plantInstance.plantId + ' · ' + plan.title)
    for (const step of plan.steps.filter(item => !p.stepId || item.id === p.stepId))
      summary.push(step.title + ' · ' + step.status + ' · ' + step.scheduledAt.toISOString())
    warnings.push(p.planAction === 'SKIP'
      ? 'This step will no longer be required.'
      : 'Closing this plan removes pending steps from the active queue.')
  } else if ('control' in p) {
    const old = await db.reminder.findFirst({
      where: {
        id: p.reminderId, collectionId: c, userId: ctx.user.id, category: 'GENERAL',
        entityId: null, entityType: null, rrule: null, completedAt: null,
      },
    })
    if (!old) return fail(404, 'reminder_unavailable')
    if ((p.control === 'PAUSE' && old.pausedAt) || (p.control === 'RESUME' && !old.pausedAt))
      return fail(409, 'invalid_reminder_transition')
    state.push(old)
    summary.push(old.title + ' · due ' + old.dueAt.toISOString())
    if (p.control === 'RESUME' && old.dueAt <= new Date())
      warnings.push('This overdue reminder may be sent immediately.')
    if (p.control === 'COMPLETE')
      warnings.push('Completion removes this reminder from outstanding tasks and stops future delivery.')
  } else if ('reminderAction' in p) {
    if (new Date(p.dueAt) <= new Date())
      return fail(400, 'future_date_required')
    if (p.reminderAction === 'CREATE') {
      if (!p.title || p.reminderId) return fail(400, 'invalid_reminder')
    } else {
      if (!p.reminderId || p.title) return fail(400, 'invalid_reminder')
      const old = await db.reminder.findFirst({
        where: {
          id: p.reminderId,
          collectionId: c,
          userId: ctx.user.id,
          category: 'GENERAL',
          entityId: null,
          entityType: null,
          rrule: null,
          completedAt: null,
          pausedAt: null,
        },
      })
      if (!old) return fail(404, 'reminder_unavailable')
      state.push(old)
      summary.push(old.title + ' · previously due ' + old.dueAt.toISOString())
    }
  } else if ('target' in p) {
    const impact = await inspectSchedule(db, ctx.user.id, p)
    summary.push(...impact.summary)
    state.push(impact.state)
    warnings.push(
      'Base due dates use the collection records before calendar adjustments. Active monitoring and independent overrides can take precedence.'
    )
  } else if ('health' in p) {
    const old = p.profileId
      ? await db.inspectionProfile.findFirst({
          where: { id: p.profileId, collectionId: c },
        })
      : null
    if (p.profileId && !old) return fail(404, 'profile_unavailable')
    if (!old && p.archived) return fail(400, 'invalid_profile')
    const impact = old ? await profileImpact(db, c, old.id) : null
    if (impact && impact.targets.length > 100)
      return fail(422, 'impact_too_large')
    state.push(old, impact)
    if (old)
      summary.push(
        'Previous description · ' + (old.description ?? 'None'),
        'Previously ' +
          old.name +
          ' · ' +
          old.health +
          ' ' +
          old.healthUnit +
          ' / ' +
          old.pest +
          ' ' +
          old.pestUnit,
        ...impact!.targets.map((t) => JSON.stringify(t))
      )
  } else if ('plantInstanceId' in p) {
    const plant = await db.plantInstance.findFirst({
      where: { id: p.plantInstanceId, collectionId: c, status: 'ACTIVE' },
      select: {
        plantId: true,
        updatedAt: true,
        inspectionProfileId: true,
        careCadenceOverrides: { orderBy: { activity: 'asc' } },
        inspectionWatches: { where: { endedAt: null }, orderBy: { id: 'asc' } },
      },
    })
    if (!plant) return fail(404, 'plant_unavailable')
    state.push(plant)
    summary.push('Accession · ' + plant.plantId)
    if ('watchId' in p) {
      const watch = plant.inspectionWatches.find((w) => w.id === p.watchId)
      if (!watch) return fail(404, 'watch_unavailable')
      summary.push('End monitoring · ' + watch.activity)
    } else {
      if (p.change === 'SET' ? !p.unit || !p.interval : p.unit || p.interval)
        return fail(400, 'invalid_override')
      const old = plant.careCadenceOverrides.find(
        (o) => o.activity === p.activity
      )
      const taskType=cadenceActivities.find(a=>a.activity===p.activity)!.task
      state.push(await db.plantCareAdjustment.findFirst({where:{collectionId:c,plantInstanceId:p.plantInstanceId,taskType}}))
      summary.push('Reset legacy cadence and disabled flags. Keep pending dates and snoozes.')
      if (!old && p.change === 'CLEAR') return fail(409, 'override_missing')
      summary.push(
        'Previous interval · ' +
          (old
            ? old.mode + ' ' + (old.interval ?? '') + ' ' + (old.unit ?? '')
            : 'Inherited')
      )
    }
  } else if ('dimension' in p) {
    if (p.min > p.max || (p.dimension === 'humidity' && (p.min < 0||p.max>100))||(p.dimension==='temperature' && (p.min< -60||p.max>80)))
      return fail(400, 'invalid_range')
    const location = 'locationId' in p
    const row = location
      ? await db.location.findFirst({
          where: { collectionId: c, id: p.locationId },
          include: { environmentProfile: true },
        })
      : await db.plantDefinition.findFirst({
          where: { collectionId: c, id: p.definitionId },
          include: { husbandryGuide: true },
        })
    if (!row) return fail(404, 'target_unavailable')
    const old =
      'environmentProfile' in row ? row.environmentProfile : row.husbandryGuide
    if (
      old &&
      (old.collectionId !== c ||
        ('sourcePlantDefinitionId' in old && old.sourcePlantDefinitionId))
    )
      return fail(409, 'shared_guide')
    const prefix = location
      ? p.dimension
      : 'environment' +
        (p.dimension === 'temperature' ? 'Temperature' : 'Humidity')
    const suffix = p.dimension === 'temperature' ? 'C' : 'Percent'
    const values = old as Record<string, unknown> | null
    summary.push(
      'Previous local range · ' +
        String(values?.[prefix + 'Min' + suffix] ?? 'unknown') +
        ' – ' +
        String(values?.[prefix + 'Max' + suffix] ?? 'unknown')
    )
    warnings.push(
      'Inherited comparisons may change. Verify the supplied evidence independently.'
    )
    state.push(row)
  } else {
    const [allowed] = await db.$queryRaw<
      { ok: boolean }[]
    >`SELECT bool_and(has_column_privilege('axil_worker',attrelid,attnum,'SELECT')) AS ok FROM pg_attribute WHERE attrelid='public."PlantDefinitionCareCadence"'::regclass AND attnum>0 AND NOT attisdropped`
    if (!allowed?.ok) return fail(409, 'cadence_worker_read_required')
    const settings = await db.aiCuratorSettings.findUnique({
      where: { id: 'global' },
    })
    const d = await db.plantDefinition.findFirst({
      where: {
        id: p.definitionId,
        collectionId: c,
        collection: {
          aiFeaturesEnabled: true,
          aiCuratorEnabled: true,
          status: 'ACTIVE',
        },
      },
      select: {
        updatedAt: true,
        careCadences: { orderBy: { activity: 'asc' } },
      },
    })
    if (
      !d ||
      !settings?.enabled || !settings.deferredCurator || !['gpt-6-luna', 'gpt-6.1-terra'].includes(settings.model) ||
      Number(settings.dailyBudgetDollars) <= 0 ||
      Number(settings.monthlyBudgetDollars) <= 0
    )
      return fail(409, 'research_disabled')
    state.push(
      d,
      resolveModel(settings, 'cadence'), settings.deferredCurator, settings.maxTokens, settings.reasoningEffort, settings.hardLimitPercent,
      settings.dailyBudgetDollars,
      settings.monthlyBudgetDollars
    )
    warnings.push(
      'Queues paid eight-hour background research with temporary provider storage for missing cadences. Suggestions require separate approval.'
    )
  }
  return { hash: requestHash(state), summary, warnings, p }
}
export async function loadChange(
  db: DB,
  ctx: IntegrationContext,
  op: Operation,
  id: string,
  verify: boolean
) {
  const row = await db.integrationMutationPreview.findFirst({
    where: {
      id,
      userId: ctx.user.id,
      authorizationId: ctx.authorizationId,
      operation: op.id,
    },
  })
  if (!row) return fail(404, 'preview_not_found')
  await permission(db, ctx, op, row.collectionId)
  const p = opFor(op.id.replace(/commit$/, 'preview')).inputSchema.parse(
    row.parameters
  ) as Change
  await sessionAccess(db,ctx,op,p)
  if ('recommendationId' in p && p.recommendationId)
    await requireCollectionScope(
      db,
      ctx,
      opFor('intelligence.recommendations.read'),
      row.collectionId
    )
  if((op.id.startsWith('account.preferences.')?selfScope(ctx):p.collectionId)!==row.collectionId)return fail(409,'preview_stale')
  if (verify) {
    const current = await inspect(db, ctx, op, p)
    if (current.hash !== row.stateHash) return fail(409, 'preview_stale')
    if ('save' in current){
      if(requestHash(row.review)!==requestHash({purpose:'CONFIGURATION',summary:current.summary,warnings:current.warnings}))
        return fail(409,'preview_stale')
      return {row,p,save:current.save}
    }
    if ('children' in p && requestHash(row.review)!==requestHash({
      purpose:'CONFIGURATION',summary:current.summary,warnings:current.warnings
    })) return fail(409,'preview_stale')
    if ('preparedAndApplied' in p && requestHash(row.review) !== requestHash({
      purpose: 'CONFIGURATION', summary: current.summary, warnings: current.warnings,
      attestation: applicationAttestation(p),
    })) return fail(409, 'preview_stale')
  }
  return { row, p }
}
export async function apply(
  db: DB,
  p: Change,
  ctx: IntegrationContext,
  previewId: string,
  approvedAt: Date
) {
  if(isProtocol(p)) return applyProtocol(db,{collectionId:p.collectionId,userId:ctx.user.id,
    approval:{previewId,approvedBy:ctx.user.id,approvedAt:approvedAt.toISOString()}},p,previewId)
  if ('preparedAndApplied' in p) return commitPreparation(db, ctx, p, previewId, approvedAt)
  if ('children' in p) return recordGroup(db, ctx, p, previewId)
  const userId = ctx.user.id
  if (
    'provisionalTaxon' in p ||
    'wishlistStatus' in p ||
    'locationTypeId' in p ||
    'acquiredDate' in p
  )
    return applyAdmin(db, ctx, p)
  if ('wateringEventId' in p) return correctWatering(db, ctx, p, previewId)
  if ('planAction' in p) return applyPlanControl(db, ctx, p)
  if ('startDate' in p) return startPlan(db, ctx, p, previewId, approvedAt)
  if ('physicallyCompleted' in p) return recordRepot(db, ctx, p)
  if ('control' in p) {
    const where = { id: p.reminderId, collectionId: p.collectionId, userId, completedAt: null }
    const old = await db.reminder.findFirstOrThrow({ where })
    return db.reminder.update({
      where: { ...where, updatedAt: old.updatedAt },
      data: p.control === 'COMPLETE'
        ? { completedAt: new Date(), pausedAt: null, nextSendAt: null }
        : reminderDeliveryState(p.control, old),
    })
  }
  if ('reminderAction' in p) {
    const dueAt = new Date(p.dueAt)
    const data = { dueAt, nextSendAt: dueAt }
    return p.reminderAction === 'CREATE'
      ? db.reminder.create({
          data: {
            ...data,
            collectionId: p.collectionId,
            userId,
            title: p.title!,
          },
        })
      : db.reminder.update({
          where: { id: p.reminderId!, collectionId: p.collectionId, userId },
          data,
        })
  }
  if ('target' in p) return applySchedule(db, p,ctx.user.id)
  const collectionId = p.collectionId
  if ('health' in p) {
    const {
      profileId,
      idempotencyKey: _key,
      ...data
    } = p
    return profileId
      ? db.inspectionProfile.update({
          where: { id: profileId, collectionId },
          data: { ...data, version: { increment: 1 } },
        })
      : db.inspectionProfile.create({ data })
  }
  if ('watchId' in p)
    return db.inspectionWatch.update({
      where: {
        id: p.watchId,
        plantInstanceId: p.plantInstanceId,
        endedAt: null,
      },
      data: { endedAt: new Date() },
    })
  if ('activity' in p) {
    const taskType=cadenceActivities.find(a=>a.activity===p.activity)!.task
    await reconcileCareAdjustment(db,{collectionId,plantInstanceId:p.plantInstanceId,taskType},ctx.user.id,false)
    const key = { plantInstanceId: p.plantInstanceId, activity: p.activity }
    const where = { plantInstanceId_activity: key }
    const data = {
      mode: 'OVERRIDE',
      interval: p.interval,
      unit: p.unit,
      activatedAt: new Date(),
    }
    return p.change === 'CLEAR'
      ? db.plantInstanceCareCadenceOverride.delete({ where })
      : db.plantInstanceCareCadenceOverride.upsert({
          where,
          create: { ...key, ...data },
          update: data,
        })
  }
  if ('locationId' in p) {
    const data =
      p.dimension === 'humidity'
        ? { humidityMinPercent: p.min, humidityMaxPercent: p.max }
        : { temperatureMinC: p.min, temperatureMaxC: p.max }
    return db.locationEnvironmentProfile.upsert({
      where: { locationId: p.locationId },
      create: { collectionId, locationId: p.locationId, ...data },
      update: data,
    })
  }
  if ('dimension' in p) {
    const data =
      p.dimension === 'humidity'
        ? {
            environmentHumidityMinPercent: p.min,
            environmentHumidityMaxPercent: p.max,
          }
        : {
            environmentTemperatureMinC: p.min,
            environmentTemperatureMaxC: p.max,
          }
    return db.plantHusbandryGuide.upsert({
      where: { plantDefinitionId: p.definitionId },
      create: { collectionId, plantDefinitionId: p.definitionId, ...data },
      update: data,
    })
  }
  const { queueReviewedResearch } = await import('../ai-curator')
  return queueReviewedResearch(db, collectionId, p.definitionId)
}
export async function configuration(
  db: DB,
  ctx: IntegrationContext,
  op: Operation,
  input: Record<string, unknown>,
  replayOnly=false
) {
  if(op.handler==='resolveLabel')return op.outputSchema.parse(await resolveLabel(db,ctx,op,input))
  const c = op.id.startsWith('account.preferences.')?selfScope(ctx):String(input.collectionId)
  await permission(db, ctx, op, c)
  if(op.id==='account.preferences.watch.read')return readDigest(db,ctx)
  if(op.id==='account.preferences.read')return preferences(db,ctx)
  if(op.id.endsWith('.preview'))await sessionAccess(db,ctx,op,input)
  if(op.handler==='recordRead')return op.outputSchema.parse(await readRecords(db,ctx,op.id,input))
  if (['locationTypes', 'wishlistList'].includes(op.handler))
    return op.outputSchema.parse(
      await directory(
        db,
        op.handler === 'locationTypes',
        s.directoryQuery.parse(input)
      )
    )
  if (op.handler === 'protocolRead')
    return op.outputSchema.parse(await protocolRead(db,{collectionId:c,userId:ctx.user.id},op.id,input))
  if (op.handler === 'preparationRead')
    return op.outputSchema.parse(
      await readPreparation(db, c, String(input.preparationId), ctx.user.id)
    )
  if (op.handler === 'tasks')
    return op.outputSchema.parse(await tasks(db, ctx, s.taskPage.parse(input)))
  if (op.handler === 'planQuery')
    return op.outputSchema.parse(await readPlan(db, c, String(input.planId), ctx.user.id))
  if (op.handler === 'substrateHistory')
    return op.outputSchema.parse(
      await substrateState(db, s.substrateHistory.parse(input))
    )
  if (op.handler === 'scheduleRead')
    return (
      await inspectSchedule(db, ctx.user.id, s.scheduleQuery.parse(input))
    ).result
  if (op.accessType === 'read')
    return op.outputSchema.parse(
      await operationalRead(db, ctx.user.id, op.handler, input)
    )
  if (input.recommendationId)
    await requireCollectionScope(
      db,
      ctx,
      opFor('intelligence.recommendations.read'),
      c
    )
  if (op.id.endsWith('.commit')) {
    const row = await loadChange(db, ctx, op, String(input.previewId), false)
    if (row.row.collectionId !== c) return fail(404, 'preview_not_found')
  }
  return withReceipt(db, ctx, op, input, async () => {
    // A concurrent commit can miss a receipt in its serializable snapshot.
    // Recheck access in a fresh transaction, but never run effects on retry.
    if(replayOnly)return fail(409,'configuration_changed_or_unavailable')
    if (op.id.endsWith('.preview')) {
      const { hash, summary, warnings, p } = await inspect(db, ctx, op, input)
      const row = await db.integrationMutationPreview.create({
        data: {
          authorizationId: ctx.authorizationId,
          userId: ctx.user.id,
          operation: op.id.replace(/preview$/, 'commit'),
          collectionId: c,
          parameters: JSON.parse(JSON.stringify(input)),
          stateHash: hash,
          review: { purpose: 'CONFIGURATION', summary, warnings,
            ...('preparedAndApplied' in p ? {attestation: applicationAttestation(p)} : {}),
          },
          expiresAt: new Date(Date.now() + 900000),
        },
      })
      return {
        status: 'confirmation_required',
        previewId: row.id,
        approvalUrl: publicBaseUrl() + '/account/integrations/review/' + row.id,
        expiresAt: row.expiresAt.toISOString(),
        summary,
        warnings,
      }
    }
    const previewId = String(input.previewId)
    await db.$queryRaw`SELECT id FROM "IntegrationMutationPreview" WHERE id=${previewId} FOR UPDATE`
    if (reviewSpec(op.id)?.domain === 'formulation' || op.handler === 'preparationWrite'||['treatments.batch.commit','treatments.steps.apply.commit','treatments.void.commit'].includes(op.id))
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
        c + ':catalog'
      },0))`
    if (op.handler === 'careGroup' || op.handler === 'repotChange' || reviewSpec(op.id)) {
      await db.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${
        c + ':catalog'
      },0))`
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
        'care-calendar:' + c
      },0))`
    }
    const change = await loadChange(db, ctx, op, previewId, true)
    const {row,p}=change
    if (
      row.consumedAt ||
      row.deniedAt ||
      !row.approvedAt ||
      row.expiresAt <= new Date()
    )
      return fail(409, 'approval_required')
    const applied = change.save ? await change.save(previewId) : await apply(db, p, ctx, previewId, row.approvedAt)
    await db.integrationMutationPreview.update({
      where: { id: previewId },
      data: { consumedAt: new Date() },
    })
    if ('recommendationId' in p && p.recommendationId) {
      if ('locationId' in p) return fail(409, 'recommendation_target_mismatch')
      await linkImplementation(db, p, previewId, row.approvedAt, applied.id)
    }
    return {
      previewId,
      id: applied.id,
      ...( ('version' in applied && (op.id.startsWith('workflows.drafts.') || /^protocols\.(edit|publish)\./.test(op.id))) ? { version: applied.version } : {}),
      ...('results' in applied ? { results: applied.results } : {}),
      ...('children' in applied ? { children: applied.children } : {}),
      ...('accessions' in applied ? { accessions: applied.accessions } : {}),
      status: 'committed',
    }
  })
}
