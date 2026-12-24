import { z } from 'zod'
import { writeIdentity } from './workflow-contracts'
export const id = z.string().trim().min(1).max(100)
export const scope = z.strictObject({ collectionId: id })
export const target = z.strictObject({ id, expectedUpdatedAt: z.iso.datetime() })
export const lookup = scope.extend({ id })
export const text = z.string().trim().min(1).max(2000)
export const change = scope.extend({ ...writeIdentity, reason: text })
export const patch = change.extend(target.shape)
export const page = {
  offset: z.number().int().min(0).max(50000).default(0),
  limit: z.number().int().min(1).max(100).default(25),
}
// Registry consumers only parse values and export JSON schemas. Keeping Zod’s
// fluent builder methods out of this shared type avoids expanding hundreds
// of recursive schema types in the memory-limited production build.
export type OperationSchema = z.core.$ZodType & Pick<z.ZodType, 'parse' | 'safeParse'>
export type Spec = {
  id: string
  label: string
  input: OperationSchema
  output?: OperationSchema
  dependencies: string[]
  role: 'LOGGER' | 'GARDENER' | 'MANAGER'
  group:
    | 'care-queue-and-history'
    | 'recipes-and-scaling'
    | 'recipe-lifecycle'
    | 'collection-discovery'
    | 'activity-and-history'
    | 'record-care'
    | 'care-settings-and-schedules'
    | 'reminders'
    | 'repotting-and-substrate-history'
    | 'propagation-and-lineage'
    | 'flowering'
    | 'sports-and-cultivars'
    | 'protocol-definitions'
    | 'campaigns-and-progress'
    | 'enrollment-and-control'
    | 'evaluations-and-reports'
    | 'collection-analysis'
    | 'research-and-recommendations'
    | 'watches-and-monitoring'
    | 'inspections'
    | 'issues-and-pests'
    | 'treatment-plans'
    | 'prepare-treatments'
    | 'record-treatments'
    | 'photos-and-timelines'
    | 'captions-and-visual-evidence'
    | 'documents-and-exports'
    | 'exhibit-sharing'
  confirm?: string | ((input: Record<string, unknown>) => string | null)
}
