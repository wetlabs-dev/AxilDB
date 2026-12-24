import Link from 'next/link'
import { revalidatePath } from 'next/cache'
import { requireServerAdmin } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { names, readManualState, revision } from '@/lib/admin/manual-screenshots'

const section = 'documentation-review'
async function remind(id: string) {
  'use server'
  const user = await requireServerAdmin()
  if ((await readManualState()).job?.id !== id) return
  const key = { userId: user.id, section }
  const sortKey = id + ':' + (Date.now() + 86400000)
  await prisma.userSortPreference.upsert({
    where: { userId_section: key },
    create: { ...key, sortKey },
    update: { sortKey },
  })
  revalidatePath('/')
}
export async function IllustrationNotice({ userId }: { userId: string }) {
  const state = await readManualState().catch(() => null)
  const job = state?.job
  if (job?.status !== 'review' || job.revision !== revision() || !job.showcase) return null
  const count = names.length - (job.unchanged?.length ?? 0)
  if (!count) return null
  const pref = await prisma.userSortPreference.findUnique({ where: { userId_section: { userId, section } } })
  const [id, until] = pref?.sortKey.split(':') ?? []
  if (id === job.id && Number(until) > Date.now()) return null
  return (
    <aside className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--ax-border)] bg-[var(--ax-primary-wash)] p-5">
      <div>
        <h3 className="font-serif text-xl font-bold">Help illustrations are ready for review</h3>
        <p>
          {count} {count === 1 ? 'new or changed image' : 'new or changed images'} · Readers still see the
          published edition.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Link
          className="rounded-lg bg-[var(--ax-primary)] px-4 py-2 font-semibold text-white"
          href="/server/manual-screenshots"
        >
          Review illustrations
        </Link>
        <form action={remind.bind(null, job.id)}>
          <button className="underline">Remind me tomorrow</button>
        </form>
      </div>
    </aside>
  )
}
