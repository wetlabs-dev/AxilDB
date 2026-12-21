import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { reviewDigest } from '../protocols/store'
import { fail } from './contracts'
import type { IntegrationContext } from './authorization'
import type { Operation } from './registry'
import type { historyQuery } from './workflow-contracts'

const position = z.tuple([
  z.string().min(1).max(100),
  z.iso.datetime(),
  z.number().int().positive(),
  z.string().length(64),
])
type Key = { id: string; at: Date }
export async function historyPage(
  db: Prisma.TransactionClient,
  context: IntegrationContext,
  op: Operation,
  data: z.infer<typeof historyQuery>
) {
  const { cursor, collectionId, plantInstanceId, limit } = data
  let offset = data.offset
  const binding = cursor
    ? await reviewDigest(db, [
        'history-v1',
        context.authorizationId,
        context.user.id,
        op.id,
        context.grants[op.permission],
        collectionId,
        plantInstanceId,
        limit,
      ])
    : ''
  let after: Key | undefined
  if (cursor && offset !== 0) return fail(400, 'cursor_with_offset')
  const seal = (id: string, date: string, n: number) => reviewDigest(db, [binding, id, date, n])
  if (cursor && cursor !== 'start') {
    let value: unknown
    try {
      value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    } catch {
      return fail(400, 'invalid_cursor')
    }
    const parts = position.safeParse(value)
    if (!parts.success || Buffer.from(JSON.stringify(parts.data)).toString('base64url') !== cursor)
      return fail(400, 'invalid_cursor')
    const [id, date, n, check] = parts.data
    if ((await seal(id, date, n)) !== check) return fail(409, 'cursor_changed')
    offset = n
    after = { id, at: new Date(date) }
  }
  return {
    after,
    paging: { take: limit + 1, skip: cursor ? 0 : offset },
    async result<T extends { id: string }>(items: T[], hasMore: boolean, at: (row: T) => string) {
      const legacy = { items, offset, limit, hasMore }
      if (!cursor) return legacy
      const row = items[items.length - 1]
      let nextCursor: string | null = null
      if (hasMore && row) {
        const date = at(row),
          n = offset + items.length
        nextCursor = Buffer.from(JSON.stringify([row.id, date, n, await seal(row.id, date, n)])).toString(
          'base64url'
        )
      }
      return { ...legacy, continuation: { kind: 'history-v1' as const, nextCursor } }
    },
  }
}
