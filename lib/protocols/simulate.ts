import { applicationEligibility } from './treatment-timing'
import { after, anchorDate, parameters, quantityOf, routes, validateDefinition } from './definition'

// Earliest dates assume immediate human responses. Never emit events or project a human decision as fact.
export function simulate(raw: unknown, supplied: unknown, start: Date, zone: string, minimumDays?: number | null) {
  const definition = validateDefinition(raw)
  const values = parameters(definition, supplied)
  const arrivals = new Map([[definition.stages[0].key, start]])
  const visited = new Set<string>()
  const stages = []
  while (visited.size < definition.stages.length) {
    const stage = definition.stages.filter(s => arrivals.has(s.key) && !visited.has(s.key))
      .sort((a,b) => +arrivals.get(a.key)! - +arrivals.get(b.key)!)[0]
    if (!stage) throw Error('Unreachable stage')
    visited.add(stage.key)
    const entry = arrivals.get(stage.key)!
    let last = entry
    const milestones = stage.actions.map(action => {
      let at = after(entry, action.initial, values, zone)
      const dates = [at.toISOString()]
      if (action.repeat) {
        const count = quantityOf(action.repeat.count, values)
        for (let i = 1; i < count; i++) {
          const projected = after(at, action.repeat.interval, values, zone)
          at = action.kind === 'TREAT' && minimumDays != null
            ? applicationEligibility(projected, at, minimumDays) : projected
          dates.push(at.toISOString())
        }
      }
      if (action.required && at > last) last = at
      return { key: action.key, title: action.title, dates }
    })
    const gate = after(anchorDate(stage, entry, start, last, values, zone), stage.wait, values, zone)
    const exit = gate > last ? gate : last
    for (const key of routes(stage)) {
      if (!arrivals.has(key) || arrivals.get(key)! > exit) arrivals.set(key,exit)
    }
    stages.push({ key: stage.key, title: stage.title, entry: entry.toISOString(), earliestExit: exit.toISOString(),
      milestones, care: stage.care.map(c => ({ ...c, days: c.days && quantityOf(c.days,values) })),
      branches: stage.evaluation?.answers, next: stage.next })
  }
  return { projected: true, values, stages, earliestCompletion: arrivals.get('complete')!.toISOString() }
}
