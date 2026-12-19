import { Prisma } from '@prisma/client'

export type Measurement = { plantInstanceId: string; individualVolumeMl?: number }

/** Unknown quantities stay unknown. Only measured solution counts toward the lower bound. */
export function checkVolumes(rows: Measurement[], preparedMl: number | null) {
  const measured = new Map<string, number>()
  let total = new Prisma.Decimal(0)
  for (const {plantInstanceId, individualVolumeMl: amount} of rows) {
    if (amount === undefined) continue
    if (measured.has(plantInstanceId) || !Number.isFinite(amount) || amount <= 0 || amount > 1000000)
      throw Error('Enter one positive measured volume per treated plant.')
    measured.set(plantInstanceId, amount)
    total = total.add(amount)
  }
  if (measured.size && (!preparedMl || !Number.isFinite(preparedMl) || total.gt(preparedMl) ||
      (measured.size < rows.length && total.eq(preparedMl))))
    throw Error('Check measured volumes against the preparation and leave room for unmeasured applications.')
  return measured
}

export function measuredVolume(snapshot: Prisma.JsonValue) {
  const amount = (snapshot as {individualVolumeMl?: unknown} | null)?.individualVolumeMl
  return typeof amount === 'number' && Number.isFinite(amount) && amount > 0 ? amount : null
}
