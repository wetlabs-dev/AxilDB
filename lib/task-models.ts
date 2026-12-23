import { AI_MODEL_PRICING } from './ai-pricing'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'

export const deferredIds = ['gpt-6-luna', 'gpt-6.1-terra'] as const
export const taskLabels = {
  definition: 'Plant definition research',
  cadence: 'Care cadence research',
  calibration: 'Cadence calibration',
  fertilizer: 'Fertilizer research',
  draft: 'Wishlist drafts',
  stewardship: 'Collection review',
  briefing: 'Daily collection briefings',
  image: 'Plant checks and captions',
  description: 'Plant descriptions',
  identification: 'Plant identification',
  definitionFill: 'Plant definition fill',
  husbandryFill: 'Husbandry fill',
  productFill: 'Fertilizer product fill',
  assistant: 'Green Thumb',
  briefingNow: 'On-demand briefings',
} as const
export type Task = keyof typeof taskLabels
export const tasks = Object.keys(taskLabels) as Task[]
export const immediate = new Set<Task>(['description','identification','definitionFill','husbandryFill','productFill','assistant','briefingNow'])
export type Choice = Task | 'service' | 'watch'
export const names: Record<string,string> = {
  'gpt-6-luna': 'GPT-6 Luna', 'gpt-6.1-terra': 'GPT-6.1 Terra', 'gpt-5.4-mini': 'GPT-5.4 mini',
}
type Capability = 'text' | 'image' | 'json' | 'schema' | 'search' | 'preview' | '8h' | '2h'
const deferred: Capability[] = ['text','image','json','schema','search','preview','8h','2h']
const capabilities: Record<string, readonly Capability[]> = {
  'gpt-6-luna': deferred,
  'gpt-6.1-terra': deferred,
  'gpt-5.4-mini': ['text','image','json','schema','search','preview'],
}
const curator: Capability[] = ['text','json','8h']
export const needs: Record<Choice, readonly Capability[]> = {
  service: [...curator,'image','search','schema','2h','preview'],
  definition: curator, cadence: curator, calibration: curator, fertilizer: curator, stewardship: curator,
  draft: [...curator,'search'], watch: ['text','schema','search','2h','8h'],
  image: [...curator,'image'], briefing: ['text','8h'],
  identification: ['text','image'], assistant: ['text','image'],
  description: ['text'], husbandryFill: ['text'], briefingNow: ['text'],
  definitionFill: ['text','preview'], productFill: ['text','preview'],
}
export function compatible(task: Choice): readonly string[] {
  return Object.keys(capabilities).filter(id =>
    needs[task].every(feature => capabilities[id].includes(feature))
  ).sort((a,b) => {
    const rate = (id: string) => AI_MODEL_PRICING[id].inputPerMillion + AI_MODEL_PRICING[id].outputPerMillion
    return rate(a) - rate(b)
  })
}
export function optionsFor(task: Choice, available: string[]) {
  return compatible(task).filter(id => available.includes(id))
}
export function defaultChoice(task: Task) {
  if (immediate.has(task)) return 'deployment'
  if (task === 'image' || task === 'briefing') return 'gpt-6-luna'
  return 'inherit'
}
export function parseModels(raw: unknown) {
  return z.record(z.string().refine(key => tasks.includes(key as Task)), z.string()).parse(raw ?? {})
}
type Settings = { model: string; taskModels?: unknown }
export function resolveModel(settings: Settings, task: Task, deployment?: string) {
  const value = parseModels(settings.taskModels)[task] ?? defaultChoice(task)
  if (value === 'deployment' && deployment && immediate.has(task)) return deployment
  const model = value === 'inherit' ? settings.model : value
  if (!compatible(task).includes(model)) throw Error('Review the model selected for ' + taskLabels[task] + '.')
  return model
}
export async function modelFor(db: Prisma.TransactionClient, task: Task, deployment?: string) {
  const settings = await db.aiCuratorSettings.findUnique({
    where: { id: 'global' }, select: { model: true, taskModels: true },
  })
  return resolveModel(settings ?? { model: deferredIds[0] }, task, deployment)
}
export function curatorTask(job: {jobType: string; targetField?: string | null}): Task {
  if (job.jobType === 'CADENCE_CALIBRATION') return 'calibration'
  if (job.jobType.startsWith('CADENCE_') || job.targetField === 'careCadences') return 'cadence'
  if (job.jobType === 'WISHLIST_RESEARCH') return 'draft'
  if (job.jobType === 'COLLECTION_STEWARDSHIP_REVIEW') return 'stewardship'
  if (job.targetField === 'fertilizer' || job.jobType === 'ENRICH_FERTILIZER') return 'fertilizer'
  return 'definition'
}
