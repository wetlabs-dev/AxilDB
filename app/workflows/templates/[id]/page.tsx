import Link from 'next/link'
import { notFound } from 'next/navigation'
import { workflowMember } from '@/lib/protocols/access'
import { collectionPath } from '@/lib/collections'
import { prisma } from '@/lib/prisma'
import { formatTypography } from '@/lib/typography'
import { Card } from '@/components/ui'

export default async function ArchivedTemplate({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ page?: string }>
}) {
  const { collection } = await workflowMember()
  const { page } = await searchParams
  const offset = /^\d{1,5}$/.test(page ?? '') ? Number(page) : 0
  const template = await prisma.workflowTemplate.findFirst({
    where: { id: (await params).id, collectionId: collection.id },
    include: { steps: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], take: 51, skip: offset * 50 } },
  })
  if (!template) notFound()
  return <section className="space-y-4 break-words">
    <Link className="underline" href={collectionPath(collection.slug, '/workflows/archive?view=templates')}>Historical templates</Link>
    <h1 className="font-serif text-3xl font-semibold">{formatTypography(template.name)}</h1>
    <p>Archived checklist · Read only</p>
    {template.description && <p>{formatTypography(template.description)}</p>}
    {template.steps.slice(0,50).map(step => <Card key={step.id}>
      <h2 className="font-semibold">{formatTypography(step.title)}</h2>
      {step.instructions && <p>{formatTypography(step.instructions)}</p>}
    </Card>)}
    {offset > 0 && <Link className="mr-6 underline" href={`?page=${offset-1}`}>Previous</Link>}
    {template.steps.length > 50 && <Link className="underline" href={`?page=${offset+1}`}>Next</Link>}
  </section>
}
