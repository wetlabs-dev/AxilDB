import { z } from 'zod'
const amount = z.number().positive().max(1000000)
export const fertilizer = z.strictObject({
  strength: z.string().trim().min(1).max(100).optional(),
  dose: z
    .strictObject({
      amount,
      unit: z.enum(['mL', 'L', 'g', 'mg', 'oz', 'fl oz', 'tsp', 'tbsp']),
    })
    .optional(),
  waterVolume: z
    .strictObject({
      amount,
      unit: z.enum(['mL', 'L', 'US gal', 'imp gal', 'fl oz']),
    })
    .optional(),
})

// These are reported values for a single plant. Never populate them from recipe defaults.
export function measuredFields(form: FormData, f?: z.infer<typeof fertilizer>) {
  if (f?.strength) form.set('fertilizerStrength', f.strength)
  if (f?.dose) form.set('fertilizerDose', f.dose.amount + ' ' + f.dose.unit)
  if (f?.waterVolume)
    form.set(
      'fertilizerWaterVolume',
      f.waterVolume.amount + ' ' + f.waterVolume.unit
    )
}
