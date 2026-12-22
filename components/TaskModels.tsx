'use client'
import { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react'
import { getProjectModels } from '@/app/ai-curator-actions'
import type { Catalog } from '@/lib/project-models'
import { defaultChoice, immediate, names, optionsFor, tasks, taskLabels, type Choice } from '@/lib/task-models'
import { Select } from './ui'

const Context = createContext<{ catalog: Catalog | null; refresh: () => void; service: string } | null>(null)

export function ProjectModels({ service, children }: { service: string; children: React.ReactNode }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const request = useRef(0)
  const refresh = useCallback(() => {
    const id = ++request.current
    setCatalog(null)
    getProjectModels().then(result => {
      if (id === request.current) setCatalog(result)
    }).catch(() => {
      if (id === request.current) setCatalog({ status: 'error', ids: [] })
    })
  }, [])
  useEffect(() => { refresh() }, [refresh])
  return <Context.Provider value={{ catalog, refresh, service }}>{children}</Context.Provider>
}

export function CatalogStatus() {
  const { catalog, refresh } = useContext(Context)!
  return <div className="col-span-full flex flex-wrap items-center justify-between gap-2 text-sm">
    <span role="status">{!catalog ? 'Loading available models…' :
      catalog.status === 'held' ? 'Model lookup is paused during migration.' :
      catalog.status === 'missing' ? 'Configure the server’s OpenAI API key to load models.' :
      catalog.status === 'error' ? 'Check the API key and project access, then refresh. Saved models are unchanged.' :
      !catalog.ids.length ? 'No supported models found. Check project permissions, then refresh.' :
      'Showing supported models available to this project.'}</span>
    <button type="button" className="ax-action rounded-md px-3 py-2" disabled={!catalog} onClick={refresh}>Refresh models</button>
  </div>
}

export function ModelSelect({ task, value, onChange, service }: {
  task: Choice; value: string; onChange: (value: string) => void; service?: string
}) {
  const { catalog, service: savedService } = useContext(Context)!
  const available = optionsFor(task, catalog?.ids ?? [])
  const loaded = catalog?.status === 'ready'
  const recommendation = available[0]
  const parent = service ?? savedService
  const inherited = task !== 'service' && available.includes(parent)
  const interactive = task !== 'service' && task !== 'watch' && immediate.has(task)
  const custom = value !== 'inherit' && value !== 'deployment' && !available.includes(value)
  const unavailable = loaded && (custom || (value === 'inherit' && !inherited))
  return <div className="min-w-0 space-y-1">
    <Select label={task === 'service' ? 'Curator model' : task === 'watch' ? 'OpenAI model' : taskLabels[task]}
      name={task === 'service' || task === 'watch' ? 'model' : 'task.' + task}
      value={value} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => onChange(event.target.value)}>
      {task !== 'service' && <option disabled={!inherited && value !== 'inherit'} value="inherit">Inherit service model · {names[parent] ?? parent}</option>}
      {interactive && <option value="deployment">Use deployment settings</option>}
      {custom && <option value={value}>{names[value] ?? value} · {loaded ? 'Unavailable' : 'Saved'}</option>}
      {available.map(id => <option key={id} value={id}>{names[id]}{recommendation === id ? ' · Recommended' : ''}</option>)}
    </Select>
    {unavailable && <p className="text-sm">Saved choice unavailable. {available.length ? 'Choose another model or restore access.' : 'Enable a compatible model in this project and refresh.'}</p>}
  </div>
}

export function TaskModels({ service, saved }: { service: string; saved: Record<string,string> }) {
  const [model, setModel] = useState(service)
  const [choices, setChoices] = useState(saved)
  return <fieldset id="task-models" className="col-span-full scroll-mt-32 grid min-w-0 gap-3 rounded-xl border p-4 sm:grid-cols-2 lg:grid-cols-3">
    <legend className="px-2 font-semibold">Models by task</legend>
    <CatalogStatus />
    <ModelSelect task="service" value={model} onChange={setModel} />
    <p className="text-sm self-center sm:col-span-1 lg:col-span-2">Recommendations favor the lowest priced compatible model. Tasks set to inherit follow the Curator model. Changes apply to new submissions.</p>
    {[false,true].map(now => <div key={String(now)} className="col-span-full grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <h4 className="col-span-full font-semibold">{now ? 'Interactive tools' : 'Eight-hour background research'}</h4>
      {tasks.filter(task => immediate.has(task) === now).map(task =>
        <ModelSelect key={task} task={task} service={model} value={choices[task] ?? defaultChoice(task)}
          onChange={value => setChoices(previous => ({...previous,[task]:value}))} />)}
    </div>)}
  </fieldset>
}
