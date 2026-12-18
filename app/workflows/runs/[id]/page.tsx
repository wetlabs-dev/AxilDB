import Link from 'next/link'
import { notFound } from 'next/navigation'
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
  return <main className="space-y-4 break-words">
    <Link className="underline" href={collectionPath(collection.slug, '/workflows/archive')}>Historical checklists</Link>
    <h1 className="font-serif text-3xl font-semibold">{formatTypography(run.title)}</h1>
    <p>{run.status} · {run.startedAt.toISOString()}</p>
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
    {role === 'MANAGER' && run.status === 'ACTIVE' && collection.status === 'ACTIVE' &&
      <form action={reviewLegacyRun} className="grid gap-3">
        <input type="hidden" name="collectionSlug" value={collection.slug} />
        <input type="hidden" name="runId" value={run.id} />
        <input type="hidden" name="updatedAt" value={run.updatedAt.toISOString()} />
        <p>Retiring a run closes the checklist. It preserves all step results and does not record care.</p>
        <label>Review notes<textarea className="block w-full rounded border p-2" required maxLength={1000} name="reason" /></label>
        <label><input type="checkbox" name="reviewed" required /> I reviewed the original records and any uncertain steps.</label>
        <Button>Retire checklist</Button>
      </form>}
  </main>
}
