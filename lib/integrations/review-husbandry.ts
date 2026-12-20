import type { DB, Context } from './record-contracts'
import type { Proposal } from './record-review'
import { impactRead } from './review-impact'
import { personalRead, personalReview } from './review-personal'
import { guideRead, guideReview } from './review-guidance'
import { windowRead, repotReview } from './review-potting'
export async function read(db: DB, ctx: Context, op: string, input: unknown): Promise<unknown> {
  if (op === 'care.cadence.impact') return impactRead(db, ctx, input)
  if (op === 'care.guidance.read') return guideRead(db, input)
  if (op === 'care.repot.windows') return windowRead(db, input)
  return personalRead(db, ctx, op, input)
}
export async function review(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  if (/^care\.(personal|notifications)\./.test(op)) return personalReview(db, ctx, op, input)
  if (/^care\.(repot|substrate)\./.test(op)) return repotReview(db, ctx, op, input)
  return guideReview(db, ctx, op, input)
}
