import { RecipeReview, type ReviewedRecipe } from './workflows/RecipeReview'
import { prisma } from '@/lib/prisma'
import { labelizeTreatment } from '@/lib/treatments'
import { followsApplication, regimenTotal } from '@/lib/protocols/progress'
import { validateDefinition } from '@/lib/protocols/definition'
import { formatDateTime } from '@/lib/time'
import { formatTypography } from '@/lib/typography'
import { Card } from './ui'

export async function RegimenProgress({collectionId, enrollmentId, planId, userId}: {
  collectionId: string; enrollmentId: string; planId: string; userId:string
}) {
  const scope = {collectionId, enrollmentId, enrollment: {treatmentPlanId: planId}}
  const [enrollment, application, current] = await prisma.$transaction([
    prisma.protocolEnrollment.findFirstOrThrow({
      where: {collectionId, id: enrollmentId, treatmentPlanId: planId},
      select: {
        context: true, status: true, timezone: true,
        treatmentPlan: {select: {condition: {select: {status:true}}, _count: {select: {steps: {where: {status: 'COMPLETED', stepType: 'APPLY_TREATMENT'}}}}}},
        visits: {where: {obligations: {some: {kind: 'EVALUATE', status: {in: ['DONE','PENDING','REVIEW']}}}},
          orderBy: {ordinal:'desc'}, take: 1, select: {ordinal:true, revision:{select:{definition:true}}, stageKey: true, obligations: {
            where: {kind: 'EVALUATE', status: {in: ['DONE','PENDING','REVIEW']}},
            orderBy: {dueAt:'desc'}, take: 1, select: {status: true, dueAt: true, evidence: {
              where: {sourceType:'EVALUATE'}, take: 1, select: {snapshot:true, occurredAt:true}
            }}
          }}}
      }
    }),
    prisma.protocolObligation.findFirst({
      where: {collectionId, visit:scope, kind:'TREAT', status:'DONE',
        evidence:{some:{sourceType:'TreatmentApplication'}}},
      orderBy:[{visit:{ordinal:'desc'}},{resolvedAt:'desc'},{id:'desc'}],
      select:{visit:{select:{ordinal:true}},resolvedAt:true}
    }),
    prisma.protocolVisit.findFirst({
      where:{...scope,exitedAt:null},orderBy:{ordinal:'desc'},
      select:{stageKey:true,eligibleAt:true,revision:{select:{definition:true}},obligations:{
        where:{kind:'TREAT',status:'PENDING'},orderBy:{eligibleAt:'asc'},take:1,select:{eligibleAt:true}
      }}
    })
  ], {isolationLevel:'RepeatableRead'})
  const total = regimenTotal(enrollment.context)
  const completed = enrollment.treatmentPlan!._count.steps
  const visit = enrollment.visits[0]
  const task = visit?.obligations[0]
  const observation = task?.status === 'DONE' ? task.evidence[0] : null
  const question = visit && validateDefinition(visit.revision.definition).stages.find(s => s.key === visit.stageKey)?.evaluation
  const response = observation && visit && followsApplication(
    {ordinal:visit.ordinal,observedAt:observation.occurredAt},
    application?.resolvedAt ? {ordinal:application.visit.ordinal,appliedAt:application.resolvedAt} : null)
  const recipe=(enrollment.context as unknown as {regimen?:{recipe?:ReviewedRecipe}})?.regimen?.recipe
  const condition = enrollment.treatmentPlan?.condition
  const next = current?.obligations[0]
  const stages = current && validateDefinition(current.revision.definition).stages
  const stage = stages?.find(s=>s.key===current?.stageKey)
  const following = stages?.find(s=>s.key===stage?.next)
  const awaiting = stage?.evaluation || (following?.evaluation && !following.wait &&
    following.anchor === 'ENTRY' && !following.actions.length)
  const answer = (observation?.snapshot as {answer?: string} | undefined)?.answer
  const active = enrollment.status === 'ACTIVE'
  return <Card className="space-y-2" >
    <h3 className="font-serif text-xl font-semibold">Regimen progress</h3>
    <p>{completed} of {total ?? 'unknown'} applications completed · Regimen {enrollment.status.toLowerCase()}</p>
    {total && <progress className="w-full accent-[#2f6b45]" aria-label="Applications completed" max={total} value={completed}/>}
    <p>{condition ? 'Linked condition · ' + labelizeTreatment(condition.status) : 'No linked condition'}</p>
    {recipe?.safety&&recipe.defaults&&Array.isArray(recipe.products)&&<details>
      <summary className="cursor-pointer underline">Recipe at enrollment · {formatTypography(recipe.name)}</summary>
      <p>Historical reference. Check the current label and any new restrictions before application.</p>
      <RecipeReview recipe={recipe} userId={userId}/>
    </details>}
    {active && stage && <p>Current phase · {formatTypography(stage.title)}</p>}
    {active && next && <p>Next scheduled application · {formatDateTime(next.eligibleAt,enrollment.timezone)}</p>}
    {task?.status === 'REVIEW' ? <p>Evaluation under review</p> :
      observation && answer && question ? <div>
        <p>{response ? 'Observation after application' : 'Earlier evaluation'} · {formatTypography(question.question)}</p>
        <p>{formatTypography(answer)} · {formatDateTime(observation.occurredAt,enrollment.timezone)}</p>
      </div> : null}
    {!response && <p>Outcome unknown</p>}
    {active && task?.status === 'PENDING' && <p>{application ? 'Follow-up evaluation pending' : 'Evaluation pending'} · {formatDateTime(task.dueAt,enrollment.timezone)}</p>}
    {active && total && completed === total && task?.status !== 'PENDING' &&
      <p>Applications finished. {awaiting && current?.eligibleAt && !stage?.manual
        ? <>Follow-up evaluation pending · earliest {formatDateTime(current.eligibleAt,enrollment.timezone)}</>
        : 'The regimen remains open.'}</p>}
  </Card>
}
