import { Prisma } from '@prisma/client'
import { authorize } from './store'

// Match the installer’s count of interrupted steps and other possible effects.
export const uncertainStep: Prisma.WorkflowRunStepWhereInput = {OR:[
  {status:'COMPLETING'},
  {status:{notIn:['COMPLETED','COMPLETING']},OR:[
    {createdRecordId:{not:null}},{outputJson:{not:Prisma.DbNull}},{completedAt:{not:null}},
  ]},
]}

export function legacyReviewRequest(form:FormData){
  function field(name:string){
    const entries=form.getAll(name)
    if(entries.length!==1||typeof entries[0]!=='string'||!entries[0].trim())
      throw Error('Review the original checklist and submit one decision.')
    return entries[0]
  }
  const disposition=field('disposition')
  if(disposition!=='retire'&&disposition!=='acknowledge') throw Error('Choose a checklist decision.')
  if(field('reviewed')!=='on') throw Error('Review the original evidence first.')
  const stamp=field('updatedAt')
  const updatedAt=new Date(stamp)
  if(!Number.isFinite(+updatedAt)||updatedAt.toISOString()!==stamp) throw Error('Refresh the original checklist.')
  return {collectionSlug:field('collectionSlug'),disposition,runId:field('runId'),updatedAt,reason:field('reason')}
}

export function legacyReviewNote(metadata:string|null){
  if(!metadata) return null
  try{
    const note=JSON.parse(metadata)?.reason
    return typeof note==='string'&&note.length<=1000?note:null
  }catch{
    return null
  }
}

export async function retireLegacyRun(db: Prisma.TransactionClient, input: {
  collectionId: string; userId: string; runId: string; updatedAt: Date; reason: string
}) {
  const { collectionId, userId, runId, updatedAt } = input
  const reason = input.reason.trim()
  if (!reason || reason.length > 1000) throw Error('Enter a review note of up to 1,000 characters.')
  await authorize(db,{collectionId,userId},'MANAGER')
  const result = await db.workflowRun.updateMany({
    where: { id: runId, collectionId, updatedAt, status: 'ACTIVE' },
    data: { status: 'RETIRED' },
  })
  if (result.count !== 1) throw Error('The run has changed. Review it again.')
  await db.auditLog.create({ data: {
    collectionId, userId, action: 'RETIRE_LEGACY_RUN', entityType: 'WorkflowRun', entityId: runId,
    summary: 'Retired a checklist without replaying steps or confirming any physical activity.',
    metadata: JSON.stringify({ reason, previousStatus: 'ACTIVE', updatedAt }),
  } })
}

export async function pendingLegacyReviews(db: Prisma.TransactionClient, collectionId: string, offset: number) {
  return db.$queryRaw<{id:string; title:string; status:string}[]>`
    SELECT r.id, r.title, r.status FROM "WorkflowRun" r
    WHERE r."collectionId" = ${collectionId} AND (
      r.status = 'ACTIVE' OR (
        r.status <> 'RETIRED' AND EXISTS (
          SELECT 1 FROM "WorkflowRunStep" s WHERE s."collectionId" = r."collectionId"
          AND s."runId" = r.id AND (s.status = 'COMPLETING' OR
            (s.status NOT IN ('COMPLETED','COMPLETING') AND
              (s."createdRecordId" IS NOT NULL OR s."outputJson" IS NOT NULL OR s."completedAt" IS NOT NULL)))
        ) AND NOT EXISTS (
          SELECT 1 FROM "AuditLog" a WHERE a."collectionId" = r."collectionId"
          AND a."entityType" = 'WorkflowRun' AND a."entityId" = r.id AND a.action = 'REVIEW_LEGACY_INTERRUPTION'
        )
      )
    ) ORDER BY r."startedAt" DESC, r.id ASC LIMIT 31 OFFSET ${offset}`
}

// Closed runs keep their exact status and timestamps, including contradictory step states.
export async function acknowledgeInterruption(db: Prisma.TransactionClient,
  input: Parameters<typeof retireLegacyRun>[1]) {
  const { collectionId, userId, runId, updatedAt } = input
  const reason = input.reason.trim()
  if (!reason || reason.length > 1000) throw Error('Enter a review note of up to 1,000 characters.')
  await authorize(db, { collectionId, userId }, 'MANAGER')
  const run = await db.workflowRun.findFirst({
    where: { id: runId, collectionId, updatedAt, status: { notIn: ['ACTIVE','RETIRED'] },
      steps: { some: { collectionId, ...uncertainStep } } },
    select: { status: true },
  })
  if (!run) throw Error('The interrupted checklist has changed. Review it again.')
  await db.auditLog.create({ data: {
    id: 'legacy-review-' + runId, collectionId, userId, action: 'REVIEW_LEGACY_INTERRUPTION',
    entityType: 'WorkflowRun', entityId: runId,
    summary: 'Reviewed uncertain steps without changing the original checklist or recording physical work.',
    metadata: JSON.stringify({ reason, previousStatus: run.status, updatedAt }),
  } })
}
