import type { carePreview, treatmentPreview } from './workflow-contracts'
import { fail } from './contracts'

type Target = { id: string; plantId: string }
type Care = ReturnType<typeof carePreview.parse>
type Treatment = ReturnType<typeof treatmentPreview.parse>

export function exactSelection(ids: readonly string[], plants: readonly Target[]) {
  const selected = new Set(ids)
  if (!ids.length || ids.length !== selected.size) return fail(400, 'duplicate_target')
  if (plants.length !== ids.length || plants.some((p) => !selected.delete(p.id)))
    return fail(409, 'selection_changed')
  return plants.map(({ id, plantId }) => ({ id, plantId }))
}

const units: Record<string, string> = {
  ML: 'mL',
  G: 'g',
  MG: 'mg',
  TSP: 'tsp',
  TBSP: 'tbsp',
  US_GAL: 'US gal',
  IMP_GAL: 'imp gal',
  FL_OZ: 'fl oz',
  US_FL_OZ: 'US fl oz',
  OZ_MASS: 'oz by mass',
  OZ: 'oz',
  DROPS: 'drops',
}
export function quantityEvidence(amount: number | null | undefined, unit?: string | null) {
  if (amount == null) return 'unknown'
  return String(amount) + (unit ? ' ' + (units[unit] ?? unit) : ' (unit unknown)')
}

export function targetEvidence(targets: readonly Target[]) {
  return targets.map((t) => t.plantId + ' (' + t.id + ')')
}

export const workStatement =
  'I confirm this work was physically completed for the listed plants on the dates shown, with the reported measurements.'
export function recordingSummary(
  data: Care | Treatment,
  recipeName: string | null,
  timezone: string | null
) {
  const summary: string[] = []
  if ('taskType' in data) {
    const labels = {
      WATER: 'Watering',
      FERTILIZE: 'Fertilizing',
      PRUNE: 'Pruning',
      PEST_CHECK: 'Pest inspection',
      HEALTH_CHECK: 'Health inspection',
    }
    summary.push(
      labels[data.taskType] + ' · ' + data.performedDate + ' · ' + timezone,
      data.mode === 'SCHEDULED' ? 'Complete selected scheduled tasks' : 'Record proactive care'
    )
    if (data.taskType === 'FERTILIZE') {
      const f = data.fertilizer
      summary.push(
        'Reported strength · ' + (f?.strength ?? 'unknown'),
        'Reported dose · ' + quantityEvidence(f?.dose?.amount, f?.dose?.unit),
        'Reported water volume · ' + quantityEvidence(f?.waterVolume?.amount, f?.waterVolume?.unit)
      )
    }
  } else {
    summary.push(
      'Treatment application · ' + data.appliedAt + ' · ' + data.applicationMethod,
      'Batch dose · ' + quantityEvidence(data.doseAmount, data.doseUnit),
      'Batch water volume · ' + quantityEvidence(data.waterVolumeMl, 'mL')
    )
  }
  if (recipeName) summary.push('Recipe · ' + recipeName)
  if (data.notes) summary.push('Reported notes · ' + data.notes)
  return summary
}
