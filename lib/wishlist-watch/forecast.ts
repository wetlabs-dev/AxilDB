export type Cohort = { rating: number; days: number | null; count: number }
export type Sample = { model: string; window: string; mean: number; count: number }

export function meetsRating(priority: number | null, minimum: number) {
  return minimum === 0 || (priority !== null && priority >= minimum)
}

export function forecast(rows: Cohort[], minimum: number, days: number, sample?: Sample) {
  let total = 0, selected = 0, checks = 0
  for (const row of rows) {
    total += row.count
    if (!meetsRating(row.rating, minimum)) continue
    selected += row.count
    checks += row.count * 30 / (row.days ?? days)
  }
  const estimate = selected === 0 ? 0 : sample && sample.count > 0 && sample.mean > 0
    ? checks * sample.mean / 1e6 : null
  return { total, selected, checks, estimate }
}
