import Link from 'next/link'
import { BookOpen } from 'lucide-react'
import { getCollectionContext } from '@/lib/collections'
import { ChangeBrowser } from './change-browser'

export default async function ChangeLog() {
  await getCollectionContext()
  return (
    <div className="min-w-0 space-y-5">
      <Link
        className="inline-flex items-center gap-2 font-semibold text-[var(--ax-primary)] hover:underline"
        href="/help"
      >
        <BookOpen size={18} aria-hidden />
        User manual
      </Link>
      <h1 className="font-serif text-4xl font-semibold">Change log</h1>
      <ChangeBrowser />
    </div>
  )
}
