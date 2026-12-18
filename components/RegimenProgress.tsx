import { prisma } from '@/lib/prisma'
import { regimenTotal } from '@/lib/protocols/progress'
import { validateDefinition } from '@/lib/protocols/definition'
import { formatDateTime } from '@/lib/time'
import { formatTypography } from '@/lib/typography'
import { Card } from './ui'

export async function RegimenProgress({collectionId, enrollmentId, planId}: {
  collectionId: string; enrollmentId: string; planId: string
}) {
  const enrollment = await prisma.protocolEnrollment.findFirstOrThrow({
    where: {collectionId, id: enrollmentId, treatmentPlanId: planId},
    select: {
      context: true, status: true, timezone: true, revision: {select: {definition: true}},
      treatmentPlan: {select: {_count: {select: {steps: {where: {status: 'COMPLETED', stepType: 'APPLY_TREATMENT'}}}}}},
      visits: {where: {obligations: {some: {kind: 'EVALUATE', status: {in: ['DONE','PENDING','REVIEW']}}}},
        orderBy: {ordinal:'desc'}, take: 1, select: {stageKey: true, obligations: {
          where: {kind: 'EVALUATE', status: {in: ['DONE','PENDING','REVIEW']}},
          orderBy: {dueAt:'desc'}, take: 1, select: {status: true, dueAt: true, evidence: {
            where: {sourceType:'EVALUATE'}, take: 1, select: {snapshot:true, occurredAt:true}
          }}
        }}}
    }
  })
  const total = regimenTotal(enrollment.context)
  const completed = enrollment.treatmentPlan!._count.steps
  const visit = enrollment.visits[0]
  const task = visit?.obligations[0]
  const observation = task?.status === 'DONE' ? task.evidence[0] : null
  const question = validateDefinition(enrollment.revision.definition).stages.find(s => s.key === visit?.stageKey)?.evaluation
  const answer = (observation?.snapshot as {answer?: string} | undefined)?.answer
  const active = enrollment.status === 'ACTIVE'
  return <Card className="space-y-2" >
    <h3 className="font-serif text-xl font-semibold">Regimen progress</h3>
    <p>{completed} of {total ?? 'unknown'} applications completed · Regimen {enrollment.status.toLowerCase()}</p>
    {total && <progress className="w-full accent-[#2f6b45]" aria-label="Applications completed" max={total} value={completed}/>}
    {task?.status === 'REVIEW' ? <p>Evaluation under review</p> :
      observation && answer && question ? <div>
        <p>{formatTypography(question.question)}</p>
        <p>{formatTypography(answer)} · {formatDateTime(observation.occurredAt,enrollment.timezone)}</p>
      </div> : <p>Outcome unknown{active && task?.status === 'PENDING' && <> · Evaluation due {formatDateTime(task.dueAt,enrollment.timezone)}</>}</p>}
    {active && completed === total && !task && <p>Applications finished. The regimen remains open.</p>}
  </Card>
}
