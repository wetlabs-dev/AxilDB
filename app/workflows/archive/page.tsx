import { pendingLegacyReviews } from '@/lib/protocols/legacy'
import Link from 'next/link'
import { workflowMember } from '@/lib/protocols/access'
import { collectionPath } from '@/lib/collections'
import { prisma } from '@/lib/prisma'
import { formatTypography } from '@/lib/typography'
import { Card } from '@/components/ui'

export default async function Archive({ searchParams }: { searchParams: Promise<{ page?: string; view?: string }> }) {
  const { collection } = await workflowMember()
  const query = await searchParams
  const page = /^\d{1,5}$/.test(query.page ?? '') ? Number(query.page) : 0
  const view = query.view === 'templates' || query.view === 'runs' ? query.view : 'review'
  const pagination = { take: 31, skip: page * 30 }
  const where = { collectionId: collection.id }
  const root = collectionPath(collection.slug, '/workflows')
  const rows = view === 'templates'
    ? (await prisma.workflowTemplate.findMany({ where, ...pagination, orderBy: { id: 'asc' }, select: { id: true, name: true } }))
      .map(row => ({ id: row.id, title: row.name, status: 'Template' }))
    : view === 'review' ? await pendingLegacyReviews(prisma, collection.id, pagination.skip)
    : await prisma.workflowRun.findMany({
      where,
      ...pagination, orderBy: [{ startedAt: 'desc' }, { id: 'asc' }], select: { id: true, title: true, status: true },
    })
  return <section className="space-y-4">
    <Link href={root} className="underline">Workflows</Link>
    <h1 className="font-serif text-3xl font-semibold">Historical checklists</h1>
    <p>Old checklists cannot run again. Check the original care, movement and photo records before deciding what still needs attention.</p>
    <nav aria-label="Archive" className="flex flex-wrap gap-4">
      {Object.entries({ review: 'Needs review', runs: 'All runs', templates: 'Templates' }).map(([key, label]) =>
        <Link className="underline" key={key} aria-current={key === view ? 'page' : undefined} href={root + '/archive?view=' + key}>{label}</Link>)}
    </nav>
    <Card>
      {!rows.length && <p>No checklists in this view.</p>}
      {rows.slice(0,30).map(row => <Link className="block break-words py-3 underline" key={row.id}
        href={root + '/' + (view === 'templates' ? view : 'runs') + '/' + row.id}>
        {formatTypography(row.title)} · {row.status}</Link>)}
    </Card>
    {page > 0 && <Link className="mr-6 underline" href={`?view=${view}&page=${page-1}`}>Previous</Link>}
    {rows.length > 30 && <Link className="underline" href={`?view=${view}&page=${page+1}`}>Next</Link>}
  </section>
}
