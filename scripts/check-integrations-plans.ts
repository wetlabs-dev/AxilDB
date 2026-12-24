import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { review, supported } from '../lib/integrations/plan-contracts'
import { operations } from '../lib/integrations/registry'
import { runFixture } from './check-integrations-care-fixture'

runFixture(
  async ({ prisma: db, user, auth, grants, plant, collectionId, target, call, draft, commit, approve }) => {
    const plan = 'operations.plan'
    for (const id of supported.options) {
      const op = operations.find((o) => o.id === id)
      assert(op, id)
      if (id.endsWith('.preview')) {
        assert.equal(op.introduced, 'v4', id)
        assert.equal(op.confirmation, 'axildb', id)
        assert(
          operations.some((o) => o.id === id.replace(/\.preview$/, '.commit')),
          id
        )
      }
    }
    const note = {
      operation: 'collection.notes.add.preview',
      input: { ...target(plant), note: 'Reviewed the care history', reason: 'Record context' },
    }
    const care = {
      operation: 'care.group.preview',
      input: {
        physicallyCompleted: true,
        children: ['WATER', 'PRUNE'].map((taskType) => ({
          taskType,
          performedDate: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
          plantInstanceIds: [plant.id],
        })),
      },
    }
    const steps = [note, care]
    const lookup = (previewId: string, denied = false) => call(plan + '.receipt', { previewId }, denied)
    const explain = () =>
      call('account.permissions.explain', {
        operation: plan + '.preview',
        planOperations: steps.map((s) => s.operation),
      })
    const approvals = db.integrationMutationPreview
    const allow = async (id: string, missing = false) => {
      const row = await approvals.findUniqueOrThrow({ where: { id } })
      const rev = review.parse(row.review)
      await approve(id)
      await db.auditLog.create({
        data: {
          userId: user.id,
          userRole: user.role,
          collectionId,
          action: 'APPROVE',
          entityType: 'INTEGRATION_PREVIEW',
          entityId: id,
          summary: 'Approved exact plan',
          metadata: JSON.stringify({
            stateHash: row.stateHash,
            steps: rev.steps.map((s) => ({
              operation: s.operation,
              attestation: missing ? null : s.attestation ?? null,
            })),
          }),
        },
      })
    }
    for (const bad of [
      [care],
      [note, note],
      [note, { ...note, input: { ...note.input, reason: 'Changed reason' } }],
      [note, { ...care, input: { ...care.input, collectionId } }],
      [note, { operation: 'operations.plan.preview', input: { steps } }],
      [note, { ...care, from: { step: 1, accession: 1 } }],
      Array(13).fill(note),
    ]) {
      await draft(plan, { steps: bad }, true)
    }
    const needed = (await explain()).requirements.map((s: { permission: string }) => s.permission)
    for (const key of ['operations.plan.commit', 'care.record.commit', 'collection.notes.add.commit'])
      assert(needed.includes(key), key)
    const idempotencyKey = randomUUID()
    const proposal = await draft(plan, { steps, idempotencyKey })
    const { previewId } = proposal
    assert(proposal.steps[1].attestation)
    assert.equal((await lookup(previewId)).status, 'pending')
    assert.deepEqual(await draft(plan, { steps, idempotencyKey }), proposal)
    await draft(plan, { steps: [care, note], idempotencyKey }, true)
    await commit(plan, previewId, true)
    await allow(previewId, true)
    await commit(plan, previewId, true)
    for (const status of ['denied', 'expired', 'invalidated']) {
      const { previewId: id } = await draft(plan, { steps })
      await approvals.update({
        where: { id },
        data:
          status === 'denied'
            ? { deniedAt: new Date() }
            : status === 'expired'
            ? { expiresAt: new Date(0) }
            : { stateHash: '0'.repeat(64) },
      })
      assert.equal((await lookup(id)).status, status)
      await commit(plan, id, true)
    }
    const { previewId: id } = await draft(plan, { steps })
    await allow(id)
    assert.equal((await lookup(id)).status, 'approved')
    const save = () => call(plan + '.commit', { previewId: id, idempotencyKey: id })
    const revoke = (key?: string) =>
      db.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(key ? { ...grants, [key]: undefined } : grants) },
      })
    await revoke('care.record.commit')
    assert((await explain()).missing.includes('care.record.commit'))
    await lookup(id, true)
    await commit(plan, id, true)
    await revoke()
    const [first, retry] = await Promise.all([save(), save()])
    assert.deepEqual(first, retry)
    assert.equal(first.steps[1].children.length, 2)
    assert.deepEqual((await lookup(id)).receipt, first)
    await commit(plan, id, true)
    assert.equal(await db.auditLog.count({ where: { collectionId, entityType: 'INTEGRATION_PLAN_STEP' } }), 2)
    await revoke('collection.notes.add.preview')
    await lookup(id, true)
    await call(plan + '.commit', { previewId: id, idempotencyKey: id }, true)
    console.log(
      'Plan approval proof, grants, concurrent replay, terminal states, compound care, receipt and step audits passed.'
    )
  }
)
