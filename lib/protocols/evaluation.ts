import { z } from 'zod'

export const evaluationMeasurement=z.strictObject({
  value:z.number().finite(),
  unit:z.string().trim().min(1).max(20),
})

export const evaluationLink=z.strictObject({
  id:z.string().min(1).max(100),
  updatedAt:z.iso.datetime(),
})
