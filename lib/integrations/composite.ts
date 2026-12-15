import type { Prisma } from '@prisma/client'
import type { IntegrationContext } from './authorization'
import { previewState, applyCareRecords } from './workflows'
import { operations } from './registry'
import { carePreview } from './workflow-contracts'
import type { composite } from './audit-contracts'
import { fail } from './contracts'
type DB = Prisma.TransactionClient
type Group = ReturnType<typeof composite.parse>
function inputs(p: Group) {
  if (
    p.children.reduce((n, r) => n + r.plantInstanceIds.length, 0) > 50 ||
    new Set(p.children.map((c) => c.taskType)).size !== p.children.length
  )
    return fail(400, 'invalid_care_group')
  return p.children.map((row) =>
    carePreview.parse({
      ...row,
      mode: 'PROACTIVE',
      collectionId: p.collectionId,
      idempotencyKey: p.idempotencyKey,
    })
  )
}
export async function inspectGroup(db: DB, ctx: IntegrationContext, p: Group) {
  const summary: string[] = []
  const state: string[] = []
  const op = operations.find((o) => o.id === 'care.record.preview')!
  for (const child of inputs(p)) {
    const checked = await previewState(db, ctx, op, child)
    state.push(checked.hash)
    summary.push(
      child.taskType + ' · ' + child.performedDate + ' · ' + child.notes,
      ...checked.plants.map((t) => t.plantId + ' (' + t.id + ')')
    )
  }
  return { summary, state }
}
export async function recordGroup(
  db: DB,
  ctx: IntegrationContext,
  p: Group,
  previewId: string
) {
  const children = []
  const op = operations.find((o) => o.id === 'care.record.preview')!
  const rows = inputs(p)
  const plans = []
  for (const child of rows) plans.push(await previewState(db, ctx, op, child))
  for (const [index, child] of rows.entries()) {
    const result = await applyCareRecords(
      db,
      ctx,
      child,
      plans[index].actor,
      previewId
    )
    if (
      result.alreadyCompleted ||
      result.recordIds.length !== child.plantInstanceIds.length
    )
      return fail(409, 'group_already_recorded')
    children.push({ taskType: child.taskType, recordIds: result.recordIds })
  }
  return { id: previewId, children }
}
