import { ChangeList } from './ChangeList'
import { ArrowRight, Sprout, X } from 'lucide-react'
import Link from 'next/link'
import { revalidatePath } from 'next/cache'
import { requireUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { dismissalSection, latest } from '@/lib/change-log'

async function dismiss(id: string) {
  'use server'
  const user = await requireUser()
  if (id !== latest.id) return
  const key = { userId: user.id, section: dismissalSection(id) }
  await prisma.userSortPreference.upsert({
    where: { userId_section: key },
    create: { ...key, sortKey: 'dismissed' },
    update: { sortKey: 'dismissed' },
  })
  revalidatePath('/')
}

export async function UpdateBanner({ userId }: { userId: string }) {
  const hidden = await prisma.userSortPreference.findUnique({
    where: { userId_section: { userId, section: dismissalSection(latest.id) } },
    select: { sortKey: true },
  })
  if (hidden?.sortKey === 'dismissed') return null
  return (
    <aside
      aria-label="What’s new"
      className="flex items-start gap-3 rounded-2xl border border-[var(--ax-border)] bg-[var(--ax-primary-wash)] p-4 sm:gap-5 sm:p-5"
    >
      <span className="hidden rounded-full bg-[var(--ax-surface)] p-3 text-[var(--ax-primary)] sm:block">
        <Sprout aria-hidden size={29} />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="font-serif text-2xl font-semibold">Here’s what’s new</h2>
        <ChangeList notes={latest.notes} compact />
        <Link
          className="mt-2 inline-flex items-center gap-2 font-semibold text-[var(--ax-primary)] hover:underline"
          href={'/help/changes?release=' + latest.id}
        >
          Read the change log <ArrowRight size={17} aria-hidden />
        </Link>
      </div>
      <form action={dismiss.bind(null, latest.id)}>
        <button
          className="rounded-full p-2 hover:bg-[var(--ax-surface)]"
          aria-label="Dismiss this update"
          title="Dismiss this update"
        >
          <X aria-hidden size={20} />
        </button>
      </form>
    </aside>
  )
}
