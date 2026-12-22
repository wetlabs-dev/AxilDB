'use client'

import { CatalogStatus, ModelSelect } from './TaskModels'
import { useState } from 'react'
import { Field, Select } from './ui'
import { forecast, type Cohort, type Sample } from '@/lib/wishlist-watch/forecast'

export function WatchSchedule({ rows, samples, initial }: {
  rows: Cohort[]
  samples: Sample[]
  initial: { service: string; model: string; window: string; minimumRating: number; days: number }
}) {
  const [model, setModel] = useState(initial.model)
  const [window, setWindow] = useState(initial.window)
  const [minimum, setMinimum] = useState(initial.minimumRating)
  const [days, setDays] = useState(String(initial.days))
  const sample = samples.find(x => x.model === (model === 'inherit' ? initial.service : model) && x.window === window)
  const valid = Number.isInteger(Number(days)) && Number(days) >= 1 && Number(days) <= 90
  const { selected, total, checks, estimate } = forecast(rows, minimum, valid ? Number(days) : 3, sample)
  return <>
    <ModelSelect task="watch" value={model} onChange={setModel} />
    <Select name="window" label="Completion window" value={window} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setWindow(e.target.value)}>
      <option value="8h">8 hours · discounted tokens</option>
      <option value="2h">2 hours · discounted tokens</option>
      <option value="soonest">Soonest · standard price</option>
    </Select>
    <CatalogStatus />
    <Select name="minimumRating" label="Minimum Wishlist Rating" value={minimum} required
      onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setMinimum(Number(e.target.value))}>
      <option value={0}>All ratings, including unrated</option>
      {[1,2,3,4,5].map(n => <option key={n} value={n}>{n === 5 ? '5 stars only' : `${n} ${n === 1 ? 'star' : 'stars'} or higher`}</option>)}
    </Select>
    <Field name="days" label="Revisit every (days)" type="number" required min="1" max="90"
      value={days} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDays(e.target.value)} />
    <div aria-live="polite" className="col-span-full rounded-lg bg-[var(--ax-primary-wash)] p-3 text-sm">
      <strong>{selected} of {total} eligible plants meet the rating threshold.</strong>{' '}
      {!valid ? 'Enter a revisit interval of 1–90 days.' :
        <>{Math.round(checks * 10) / 10} estimated checks per 30 days.{' '}
          {estimate === null ? 'Insufficient usage history for a cost estimate.' :
            <>Estimated cost before budget limits is {new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'}).format(estimate)}.</>}
        </>}
      <p>Includes individual revisit intervals. Estimates use completed scheduled requests with reported usage for this model and window over the last 90 days. Additional requests can increase costs. Manual checks ignore the rating threshold.</p>
    </div>
  </>
}
