import Link from 'next/link'
import { ArrowUpRight, CircleCheck, MapPin } from 'lucide-react'
import { careCategoryPresentation, careCategoryPresentations } from '@/lib/care-category-presentation'
import type { CareQueueLocationSection } from '@/lib/care-queue-locations'
import { formatTypography } from '@/lib/typography'

export function DashboardCare({ sections, href }: { sections: CareQueueLocationSection[]; href: string }) {
  if (!sections.length) return (
    <p className="flex items-center gap-3 py-4 font-medium text-[var(--ax-primary)]">
      <CircleCheck aria-hidden="true" /> No tasks due today
    </p>
  )
  const largest = Math.max(...sections.map(section => section.items.length))
  const remaining = sections.slice(4)
  const remainingTasks = remaining.reduce((total, section) => total + section.items.length, 0)
  function row(section: CareQueueLocationSection) {
    const counts = new Map<string, number>()
    for (const task of section.items) counts.set(task.taskType, (counts.get(task.taskType) ?? 0) + 1)
    const parts = Object.keys(careCategoryPresentations).filter(type => counts.has(type)).map(type => ({
      ...careCategoryPresentation(type), count: counts.get(type)!,
    }))
    const content = <>
      <span className="flex items-center gap-2 text-sm font-semibold">
        <MapPin aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--ax-muted)]" />
        <span className="group-hover:underline">{formatTypography(section.label)}</span>
        <span className="ml-auto tabular-nums">{section.items.length}</span>
        {section.locationId && <ArrowUpRight aria-hidden="true" className="h-4 w-4" />}
      </span>
      <span aria-hidden="true" className="flex h-3 overflow-hidden rounded-full bg-[var(--ax-surface-muted)]">
        {parts.map(part => <span key={part.category} style={{
          width: `${100 * part.count / largest}%`, backgroundColor: `var(--palette-${part.color}-swatch)`,
        }} />)}
      </span>
      <span className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {parts.map(part => <span key={part.category} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="h-2 w-2 rounded-sm" style={{ backgroundColor: `var(--palette-${part.color}-swatch)` }} />
          {part.label} {part.count}
        </span>)}
      </span>
    </>
    const style = 'grid min-w-0 gap-2 py-2'
    return section.locationId
      ? <Link key={section.id} className={`group ${style}`} href={`${href}?filter=today&grouping=parent&location=${encodeURIComponent(section.locationId)}`}>{content}</Link>
      : <div key={section.id} className={style}>{content}</div>
  }
  return <section aria-label="Tasks by location" className="min-w-0">
    <h4 className="mb-1 font-semibold">Tasks by location</h4>
    <div className="grid gap-x-8 gap-y-1 md:grid-cols-2">{sections.slice(0, 4).map(row)}</div>
    {sections.length > 4 && <details className="mt-1">
      <summary className="cursor-pointer py-3 text-sm font-medium underline">{remaining.length} more location{remaining.length === 1 ? '' : 's'} · {remainingTasks} task{remainingTasks === 1 ? '' : 's'}</summary>
      <div className="grid gap-x-8 md:grid-cols-2">{remaining.map(row)}</div>
    </details>}
  </section>
}
