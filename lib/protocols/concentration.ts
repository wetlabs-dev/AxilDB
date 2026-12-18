import { Prisma } from '@prisma/client'
import { treatmentDoseUnits } from '../treatments'

type Recipe = {
  defaultDoseAmount: number | null
  defaultDoseUnit: string | null
  defaultWaterVolumeMl: number | null
  products: { amount: number | null; unit: string | null }[]
}

export function applicationUnit(unit: string | null) {
  return unit === 'US_FL_OZ' ? 'FL_OZ' : unit === 'OZ_MASS' ? 'OZ' : unit
}

function positive(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value > 0
}

export function reviewedDose(recipe: Recipe) {
  const ingredient = recipe.products[0]
  const volume = recipe.defaultWaterVolumeMl
  const amount = recipe.defaultDoseAmount ?? ingredient?.amount
  const unit = applicationUnit(recipe.defaultDoseUnit ?? ingredient?.unit)
  if (recipe.products.length > 1 || !positive(amount) || !unit || unit === 'OTHER' ||
      !treatmentDoseUnits.some(u => u === unit) ||
      (recipe.defaultDoseAmount == null) !== (recipe.defaultDoseUnit == null) ||
      (volume !== null && !positive(volume)) ||
      (ingredient && (ingredient.amount !== amount || applicationUnit(ingredient.unit) !== unit)) ||
      (recipe.defaultDoseAmount == null && volume === null))
    throw Error('Review the documented dose, product quantity and reference volume before enrollment.')
  return { amount, unit, volume }
}

export function checkPreparation(recipe: Recipe, preparation: {
  doseAmount: number | null; doseUnit: string | null; waterVolumeMl: number | null
}) {
  const { amount, unit, volume } = reviewedDose(recipe)
  const { doseAmount, doseUnit, waterVolumeMl } = preparation
  if (unit !== doseUnit || !positive(doseAmount) ||
      (volume === null ? doseAmount !== amount || waterVolumeMl !== null :
        !positive(waterVolumeMl) || !new Prisma.Decimal(doseAmount).mul(volume).eq(new Prisma.Decimal(amount).mul(waterVolumeMl))))
    throw Error('The preparation does not match the reviewed dose or concentration.')
}
