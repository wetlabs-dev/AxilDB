import { providerFetch } from './ai-credits'
import { migrationOutboundHeld } from './migration-hold'
import { compatible, defaultChoice, immediate, names, parseModels, tasks } from './task-models'
import { z } from 'zod'

export type Catalog = { status: 'ready' | 'missing' | 'held' | 'error'; ids: string[] }
export async function listModels(key = process.env.OPENAI_API_KEY, request = providerFetch): Promise<Catalog> {
  if (!key) return { status: 'missing', ids: [] }
  try {
    if (await migrationOutboundHeld()) return { status: 'held', ids: [] }
    const response = await request('https://api.openai.com/v1/models', {
      method: 'GET', headers: { Authorization: 'Bearer ' + key },
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) throw Error()
    const { data } = z.object({data:z.array(z.object({id:z.string()}))}).parse(await response.json())
    const ids = Object.keys(names).filter(id => data.some(row => row.id === id))
    return { status: 'ready', ids }
  } catch {
    return { status: 'error', ids: [] }
  }
}

export async function validateChanges(current: {model:string; taskModels?:unknown}, form: FormData, load = listModels) {
  const saved = parseModels(current.taskModels)
  const model = String(form.get('model') ?? current.model)
  const changed = new Set<string>()
  if (model !== current.model) {
    if (!compatible('service').includes(model)) throw Error('Unsupported service model.')
    changed.add(model)
  }
  for (const task of tasks) {
    const value = form.get('task.' + task)
    if (value === null || value === (saved[task] ?? defaultChoice(task))) continue
    if (typeof value !== 'string') throw Error('Invalid model.')
    if (value !== 'deployment' || !immediate.has(task)) {
      const resolved = value === 'inherit' ? model : value
      if (!compatible(task).includes(resolved)) throw Error('Unsupported task model.')
      changed.add(resolved)
    }
    saved[task] = value
  }
  if (changed.size) {
    const catalog = await load()
    for (const id of changed) if (!catalog.ids.includes(id))
      throw Error('Model access changed. Refresh the model list before saving.')
  }
  return { model, taskModels: saved }
}
