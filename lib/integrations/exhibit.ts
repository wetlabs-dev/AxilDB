import { exhibitKeyAllowed, revokeExhibitKey } from '../exhibit-revocations'
import { reportPdf } from './reports'
import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { plantLabelNameLines } from '../plant-labels'
import {
  requestHash,
  liveContext,
  collectionContext,
  requireCollectionScope,
} from './mutations'
import { operations } from './registry'
import { fail } from './contracts'
import { publicBaseUrl } from './config'
import type { IntegrationContext } from './authorization'
import { share } from './media-contracts'
type DB = Prisma.TransactionClient
const operation = 'documents.share.commit'
const parameters = share.omit({ idempotencyKey: true }).extend({
  epoch: z.string().optional(),
  file: z.string().optional(),
  digest: z.string().optional(),
  tokenHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
})
async function snapshot(
  db: DB,
  q: Pick<
    ReturnType<typeof parameters.parse>,
    'collectionId' | 'plantInstanceIds' | 'hours'
  >
) {
  const plants = await db.plantInstance.findMany({
    where: {
      id: { in: q.plantInstanceIds },
      collectionId: q.collectionId,
      plantDefinition: { collectionId: q.collectionId },
    },
    include: { plantDefinition: true },
    orderBy: { id: 'asc' },
  })
  if (plants.length !== q.plantInstanceIds.length)
    return fail(404, 'selection_unavailable')
  const lines = [
    'AxilDB · exhibit',
    ...plants.map(
      (p) =>
        'Botanical name · ' + plantLabelNameLines(p.plantDefinition).join(' ')
    ),
  ]
  if (
    lines.some(
      (l) =>
        l.length > 120 || /[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(l)
    )
  )
    return fail(400, 'invalid_exhibit_text')
  return {
    lines,
    hash: requestHash([q.collectionId, q.plantInstanceIds, q.hours, lines]),
  }
}
export async function checkExhibit(
  db: DB,
  id: string,
  ctx?: IntegrationContext
) {
  const row = await db.integrationMutationPreview.findFirstOrThrow({
    where: { id, operation },
  })
  const auth = await db.integrationAuthorization.findUniqueOrThrow({
    where: { id: row.authorizationId },
    include: { user: { select: { id: true, email: true, role: true } } },
  })
  if (auth.userId !== row.userId || (ctx && ctx.authorizationId !== auth.id))
    return fail(404, 'unavailable')
  const context = await liveContext(db, {
    authorizationId: auth.id,
    clientId: auth.clientId,
    user: auth.user,
    grants: {},
    disabledOperations: [],
    maxPermissions: [],
  })
  await exhibitReviewAccess(db, context, row.collectionId)
  const q = parameters.parse(row.parameters)
  const data = await snapshot(db, q)
  // Legacy shares signed the redacted lines before PDFs were persisted.
  // Keep the historical epoch as a hash input only for already sealed files.
  const legacy = q.epoch === undefined && q.file === undefined && q.digest === undefined
  const valid = legacy
    ? row.stateHash === data.hash
    : q.file && q.digest &&
      createHash('sha256').update(Buffer.from(q.file, 'base64')).digest('hex') === q.digest &&
      row.stateHash === requestHash([data.hash, q.digest, q.epoch])
  if (
    row.collectionId !== q.collectionId ||
    !valid ||
    !(await exhibitKeyAllowed('share:' + id)) ||
    row.deniedAt ||
    row.expiresAt <= new Date()
  )
    return fail(409, 'share_unavailable')
  return { row, q, lines: data.lines }
}
export async function exhibit(
  db: DB,
  ctx: IntegrationContext,
  op: string,
  input: Record<string, unknown>
) {
  const collectionId = String(input.collectionId)
  const identity = {
    operation,
    authorizationId: ctx.authorizationId,
    userId: ctx.user.id,
    collectionId,
  }
  if (op === 'documents.share.preview') {
    const { hours, plantInstanceIds } = share.parse(input)
    const q = { collectionId, hours, plantInstanceIds }
    const { lines, hash } = await snapshot(db, q)
    const bytes = await reportPdf(lines, new Map())
    const digest = createHash('sha256').update(bytes).digest('hex')
    const generation = 'sealed-v2'
    const expiresAt = new Date(Date.now() + 600000)
    const row = await db.integrationMutationPreview.create({
      data: {
        ...identity,
        parameters: {
          ...q,
          epoch: generation,
          digest,
          file: bytes.toString('base64'),
        },
        stateHash: requestHash([hash, digest, generation]),
        expiresAt,
        review: {
          purpose: 'EXHIBIT',
          summary: lines,
          warnings: [
            'Anyone with the link can download these botanical names for ' +
              hours +
              ' hours after commitment. No photos or accession identifiers are included. Revocation cannot recall downloaded copies.',
          ],
        },
      },
    })
    return {
      previewId: row.id,
      approvalUrl: publicBaseUrl() + '/account/integrations/review/' + row.id,
      expiresAt: expiresAt.toISOString(),
    }
  }
  const id = String(input.previewId)
  await db.$queryRaw`SELECT id FROM "IntegrationMutationPreview" WHERE id=${id} FOR UPDATE`
  if (
    !(await db.integrationMutationPreview.count({ where: { id, ...identity } }))
  )
    return fail(404, 'unavailable')
  if (op === 'documents.share.revoke') {
    await revokeExhibitKey('share:' + id)
    await db.integrationMutationPreview.update({
      where: { id },
      data: { deniedAt: new Date(), approvedAt: null },
    })
  } else {
    const { row, q } = await checkExhibit(db, id, ctx)
    if (!q.tokenHash || !row.approvedAt || row.consumedAt)
      return fail(409, 'approval_required')
    await db.integrationMutationPreview.update({
      where: { id },
      data: {
        consumedAt: new Date(),
        expiresAt: new Date(Date.now() + q.hours * 3600000),
      },
    })
  }
  return { id }
}

export async function exhibitReviewAccess(db: DB, context: IntegrationContext, collectionId: string) {
  const op = operations.find((o) => o.id === operation)!
  for (const key of [operation, ...op.dependencies!])
    await requireCollectionScope(
      db,
      context,
      operations.find((o) => o.id === key)!,
      collectionId
    )
  if (
    (await collectionContext(db, context, collectionId, 'GARDENER'))
      .role !== 'MANAGER'
  )
    return fail(403, 'manager_required')
}
