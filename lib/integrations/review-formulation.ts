import { readPreferences, reviewPreferences } from './substrate-preferences'
import { readEvidence } from './formulation-evidence'
import { readFormula, reviewFormula } from './formula-records'
import { readTreatmentFormula, reviewTreatmentFormula } from './treatment-formulas'
import { readMix, reviewMix } from './mix-records'
import type { DB, Context } from './record-contracts'
import type { Proposal } from './record-review'

export function read(db: DB, ctx: Context, op: string, input: Record<string, unknown>) {
  if (op.startsWith('recipes.mix.')) return readMix(db, ctx, op, input)
  if (op.startsWith('recipes.safety.')) return readTreatmentFormula(db, ctx, op, input)
  if (op === 'recipes.preferences.read') return readPreferences(db, input)
  if (op === 'recipes.formula.history') return readEvidence(db, input)
  return readFormula(db, ctx, op, input)
}
export function review(db: DB, ctx: Context, op: string, input: Record<string, unknown>): Promise<Proposal> {
  if (op.startsWith('recipes.mix.')) return reviewMix(db, ctx, op, input)
  if (op.startsWith('recipes.safety.')) return reviewTreatmentFormula(db, ctx, op, input)
  if (op.startsWith('recipes.preferences.')) return reviewPreferences(db, ctx, op, input)
  return reviewFormula(db, ctx, op, input)
}
