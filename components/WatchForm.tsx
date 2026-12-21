'use client'
import { useActionState } from 'react'
import { watchAction } from '@/app/watch-actions'
export function WatchForm({
  children,
  action,
  slug,
  plant,
  className = '',
}: {
  children: React.ReactNode
  action: string
  slug?: string
  plant?: string
  className?: string
}) {
  const [message, submit, busy] = useActionState(watchAction, '')
  return (
    <form action={submit} className={className} aria-busy={busy}>
      <input type="hidden" name="action" value={action} />
      {slug && <input type="hidden" name="slug" value={slug} />}
      {plant && <input type="hidden" name="plant" value={plant} />}
      {children}
      <span role="status" className="text-sm font-semibold empty:hidden">
        {busy ? 'Saving…' : message}
      </span>
    </form>
  )
}
