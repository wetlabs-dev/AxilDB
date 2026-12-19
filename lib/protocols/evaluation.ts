import { z } from 'zod'

export const evaluationMeasurement=z.strictObject({
  value:z.number().finite(),
  unit:z.string().trim().min(1).max(20),
})
