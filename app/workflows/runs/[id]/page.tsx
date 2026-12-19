import Link from 'next/link'
import { notFound } from 'next/navigation'
import { legacyReviewNote, uncertainStep } from '@/lib/protocols/legacy'
import { workflowMember } from '@/lib/protocols/access'
import { collectionPath } from '@/lib/collections'
import { prisma } from '@/lib/prisma'
import { formatTypography } from '@/lib/typography'
import { Card, Button } from '@/components/ui'
import { reviewLegacyRun } from '@/app/workflow-actions'

export default async function ArchivedRun({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ page?: string }>
}) {
  const { collection, role } = await workflowMember()
  const { id } = await params
  const { page } = await searchParams
  const offset = /^\d{1,5}$/.test(page ?? '') ? Number(page) : 0
  const collectionId = collection.id
  const pagination = { take: 51, skip: offset * 50 }
  const run = await prisma.workflowRun.findFirst({
    where: { id, collectionId },
    include: {
      steps: { where: { collectionId }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], ...pagination },
      plants: { where: { collectionId, plantInstance: { collectionId } }, orderBy: { id: 'asc' }, ...pagination,
        select: { plantInstance: { select: { plantId: true } } } },
    },
  })
  if (!run) notFound()
  const active = run.status === 'ACTIVE'
  const interrupted = !active && run.status !== 'RETIRED' && await prisma.workflowRunStep.count({
    where: { collectionId, runId: id, status: 'COMPLETING' },
  })
  const partial = !active && run.status !== 'RETIRED' && await prisma.workflowRunStep.findMany({
    where: {collectionId,runId:id,...uncertainStep,status:{not:'COMPLETING'}},select:{id:true},
    orderBy:[{sortOrder:'asc'},{id:'asc'}],take:1,
  })
  const uncertain = Boolean(interrupted || (partial && partial.length))
  const reviewed = uncertain || run.status === 'RETIRED' ? await prisma.auditLog.findFirst({
    where: { collectionId, entityType: 'WorkflowRun', entityId: id, action: uncertain ? 'REVIEW_LEGACY_INTERRUPTION' : 'RETIRE_LEGACY_RUN' },
    select: { createdAt: true, metadata: role === 'MANAGER' },
  }) : null
  const reviewNote = reviewed && role === 'MANAGER' ? legacyReviewNote(reviewed.metadata) : null
  return <section className="space-y-4 break-words">
    <Link className="underline" href={collectionPath(collection.slug, '/workflows/archive')}>Historical checklists</Link>
    <h1 className="font-serif text-3xl font-semibold">{formatTypography(run.title)}</h1>
    <p>{run.status} · {run.startedAt.toISOString()}</p>
    {partial && partial.length > 0 && <p>Some unfinished steps have recorded output. Check the underlying records before repeating any work.</p>}
    {run.summary && <p>{formatTypography(run.summary)}</p>}
    <p>{run.plants.slice(0,50).map(entry => entry.plantInstance.plantId).join(', ')}</p>
    {run.steps.slice(0,50).map(step => <Card key={step.id}>
      <h2 className="font-semibold">{formatTypography(step.title)} · {step.status}</h2>
      {step.status === 'COMPLETING' && <strong>Interrupted. Check the underlying record before repeating any work.</strong>}
      {step.instructions && <p>{formatTypography(step.instructions)}</p>}
      {step.notes && <p>{formatTypography(step.notes)}</p>}
      {step.completedAt && <time>{step.completedAt.toISOString()}</time>}
      {step.createdRecordId && <p>{step.createdRecordType} · {step.createdRecordId}</p>}
    </Card>)}
    {offset > 0 && <Link className="mr-6 underline" href={`?page=${offset-1}`}>Previous</Link>}
    {Math.max(run.steps.length, run.plants.length) > 50 && <Link className="underline" href={`?page=${offset+1}`}>Next</Link>}
    {reviewed && <Card>
      <p>{interrupted ? 'Interrupted steps reviewed on' : uncertain ? 'Possible effects reviewed on' : 'Checklist retired on'} {reviewed.createdAt.toISOString()}. Original results preserved.</p>
      {reviewNote && <><h2 className="font-semibold">Manager review note</h2>
        <p className="whitespace-pre-wrap">{formatTypography(reviewNote)}</p></>}
    </Card>}
    {role === 'MANAGER' && (active || uncertain) && !reviewed && collection.status === 'ACTIVE' &&
      <form action={reviewLegacyRun} className="grid gap-3">
        <input type="hidden" name="collectionSlug" value={collection.slug} />
        <input type="hidden" name="runId" value={run.id} />
        <input type="hidden" name="updatedAt" value={run.updatedAt.toISOString()} />
        <input type="hidden" name="disposition" value={active ? 'retire' : 'acknowledge'} />
        <p>{active ? 'Retiring a run closes the checklist. It preserves all step results and does not record care.' :
          'This checklist is closed. Acknowledging the review removes it from review and leaves all original results unchanged.'}</p>
        <label>Review notes<textarea className="block w-full rounded border p-2" required maxLength={1000} name="reason" /></label>
        <label><input type="checkbox" name="reviewed" required /> I reviewed the original records and any uncertain steps.</label>
        <Button>{active ? 'Retire checklist' : interrupted ? 'Acknowledge interruption' : 'Acknowledge review'}</Button>
      </form>}
  </section>
}
