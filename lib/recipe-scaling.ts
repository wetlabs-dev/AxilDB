import { Prisma } from '@prisma/client'

/** Explicit units: a bare gallon or ounce is deliberately ambiguous. No density inference. */
export const waterUnits = ['ML', 'L', 'US_GAL', 'IMP_GAL'] as const
export const ingredientUnits = ['ML', 'L', 'MG', 'G', 'TSP', 'TBSP', 'US_FL_OZ', 'OZ_MASS', 'DROPS'] as const
const milliliters = { ML: '1', L: '1000', US_GAL: '3785.411784', IMP_GAL: '4546.09' }
export type WaterQuantity = { amount: number; unit: typeof waterUnits[number] }
export function waterMl(value: WaterQuantity) { return new Prisma.Decimal(value.amount).mul(milliliters[value.unit]) }
export function scaleIngredients(reference: WaterQuantity, target: WaterQuantity, ingredients: { productId: string; amount: number; unit: string }[]) {
  if (![reference.amount,target.amount].every(n => Number.isFinite(n) && n > 0 && n <= 1000000) || !milliliters[reference.unit] || !milliliters[target.unit]) throw new Error('Invalid reference or target water volume')
  const factor = waterMl(target).div(waterMl(reference))
  return ingredients.map(item => {
    if (!Number.isFinite(item.amount) || item.amount <= 0 || !(ingredientUnits as readonly string[]).includes(item.unit)) throw new Error('Missing or ambiguous ingredient quantity')
    const amount=new Prisma.Decimal(item.amount).mul(factor).toDecimalPlaces(8)
    if(amount.isZero())throw new Error('Scaled amount is below supported precision')
    return { ...item, amount: amount.toString() }
  })
}
