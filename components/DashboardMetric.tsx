import type { LucideIcon } from 'lucide-react'
import type { SemanticColor } from '@/lib/care-category-presentation'

export function DashboardMetric({ label, value, icon: Icon, color }: {
  label: string; value: number | string; icon: LucideIcon; color: SemanticColor
}) {
  return (
    <span data-semantic-color={color} className="semantic-chip flex h-full min-h-28 flex-col justify-between gap-3 rounded-lg border p-3 shadow-[var(--ax-card-shadow)] transition motion-safe:group-hover:-translate-y-0.5 sm:p-4">
      <span className="flex items-start justify-between gap-1">
        <span className="font-serif text-3xl font-semibold leading-none tabular-nums sm:text-4xl">{value}</span>
        <Icon aria-hidden="true" strokeWidth={1.5} className="h-8 w-8 shrink-0 opacity-80" />
      </span>
      <span className="text-sm font-semibold">{label}</span>
    </span>
  )
}
