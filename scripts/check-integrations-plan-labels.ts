import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { drainDocument } from '../lib/integrations/artifacts'
import { runFixture } from './check-integrations-care-fixture'

runFixture(
  async ({
    user,
    collectionId,
    auth,
    grants,
    plant,
    def,
    prisma: db,
    target,
    draft,
    call,
    commit,
    approve,
    reviewed,
  }) => {
    const plan = 'operations.plan'
    const operation = 'documents.artifacts.queue'
    const reason = 'Review coordinated labels'
    const note = {
      operation: 'collection.notes.add.preview',
      input: { ...target(plant), note: 'New labels', reason },
    }
    const labels = { operation, input: { kind: 'labels', plantInstanceIds: [plant.id] } }
    const approvals = db.integrationMutationPreview
    const jobs = () => approvals.count({ where: { operation, collectionId, expiresAt: { gt: new Date() } } })
    const allow = async (id: string) => {
      const row = await approvals.findUniqueOrThrow({ where: { id } })
      const evidence = row.review as { steps: { operation: string; attestation?: string }[] }
      await approve(id)
      await db.auditLog.create({
        data: {
          userId: user.id,
          collectionId,
          userRole: user.role,
          action: 'APPROVE',
          entityType: 'INTEGRATION_PREVIEW',
          entityId: id,
          summary: 'Approved exact plan',
          metadata: JSON.stringify({
            stateHash: row.stateHash,
            steps: evidence.steps.map((s) => ({
              operation: s.operation,
              attestation: s.attestation ?? null,
            })),
          }),
        },
      })
      return evidence
    }
    const restrict = (key: string) =>
      db.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify({ ...grants, [key]: undefined }) },
      })
    const verify = async (artifactId: string, expectedId: string) => {
      for (let i = 0; i < 10; i++) {
        if ((await approvals.findUniqueOrThrow({ where: { id: artifactId } })).consumedAt) break
        await drainDocument()
      }
      const result = await call('documents.artifacts.read', { artifactId })
      assert.equal(result.status, 'completed')
      assert.deepEqual(result.plantInstanceIds, [expectedId])
      assert.deepEqual(result.manifest, [{ kind: 'plant', sourceId: expectedId }])
      const file = await call('documents.artifacts.download', { artifactId })
      assert.equal(file.mimeType, 'application/pdf')
      assert.equal(file.sha256, result.sha256)
    }

    for (const input of [
      { ...labels.input, kind: 'inventory' },
      { ...labels.input, previewHash: '0'.repeat(64) },
      { ...labels.input, includePhotos: true },
      { ...labels.input, plantInstanceIds: [plant.id, plant.id] },
      { ...labels.input, plantInstanceIds: [randomUUID()] },
      { kind: 'labels' },
    ])
      await draft(plan, { steps: [note, { operation, input }] }, true)

    const steps = [note, labels]
    const stale = await draft(plan, { steps })
    await allow(stale.previewId)
    await db.plantDefinition.update({ where: { id: def.id }, data: { species: 'bella' } })
    await commit(plan, stale.previewId, true)
    assert.equal(await jobs(), 0)
    assert.equal((await call('collection.notes.read', { id: plant.id })).items.length, 0)
    // Exhaust the private document quota after approval. This fails in the
    // final step and must roll back the earlier note and its effects.
    const full = await draft(plan, { steps })
    await allow(full.previewId)
    const ids = Array.from({ length: 30 }, () => randomUUID())
    await approvals.createMany({
      data: ids.map((id) => ({
        id,
        userId: user.id,
        operation,
        collectionId,
        authorizationId: auth.id,
        stateHash: '0'.repeat(64),
        parameters: {},
        review: { status: 'cancelled' },
        deniedAt: new Date(),
        expiresAt: new Date(Date.now() + 60000),
      })),
    })
    await commit(plan, full.previewId, true)
    assert.equal(await jobs(), 30)
    assert.equal((await call('collection.notes.read', { id: plant.id })).items.length, 0)
    assert.equal((await approvals.findUniqueOrThrow({ where: { id: full.previewId } })).consumedAt, null)
    await approvals.updateMany({
      where: { collectionId, id: { in: ids } },
      data: { expiresAt: new Date(0) },
    })
    const fresh = await draft(plan, { steps })
    const review = await allow(fresh.previewId)
    assert(JSON.stringify(review.steps[1]).includes(plant.plantId))
    assert.equal(await jobs(), 0)
    for (const key of [
      operation,
      'documents.report.preview',
      'documents.report.generate',
      'documents.artifacts.read',
      'plants.instances.read',
    ]) {
      await restrict(key)
      await commit(plan, fresh.previewId, true)
      assert.equal(await jobs(), 0)
    }
    await restrict('')
    const input = { previewId: fresh.previewId, idempotencyKey: randomUUID() }
    const receipt = await call(plan + '.commit', input)
    assert.equal(receipt.steps[1].status, 'queued')
    await verify(receipt.steps[1].id, plant.id)
    await restrict('documents.report.generate')
    await call(plan + '.commit', input, true)
    await restrict('')
    assert.deepEqual(await call(plan + '.commit', input), receipt)
    assert.equal(await jobs(), 1)

    const seller = await reviewed('botany.directory.edit', {
      entry: { kind: 'SELLER', partyKind: 'ORGANIZATION', name: 'Label fixture' },
    })
    const purchase = {
      operation: 'botany.purchases.orders.create.preview',
      input: {
        reason,
        acquiredDate: '2025-03-09',
        acquisitionConfirmed: true,
        currency: 'USD',
        sellerId: seller.id,
        orderNumber: 'Labels 17',
        subtotal: '20',
        shippingCost: '0',
        tax: '0',
        totalCost: '20',
        documents: [],
        lines: [
          {
            definitionId: def.id,
            locationId: null,
            quantity: 2,
            instanceType: 'MOTHER',
            substrate: { mode: 'RECEIVED_SUBSTRATE' },
            potSize: '4 in',
            sources: [],
            unitPrice: '10',
            fulfillmentChoice: 'KEEP_ACTIVE',
          },
        ],
      },
    }
    const dependent = {
      operation,
      input: { kind: 'labels', format: 'sheet' },
      from: { step: 1, accession: 2 },
    }
    await draft(plan, { steps: [purchase, { ...dependent, input: labels.input }] }, true)
    await draft(plan, { steps: [purchase, { ...dependent, from: { step: 1, accession: 3 } }] }, true)
    const order = await draft(plan, { steps: [purchase, dependent] })
    const projected = await allow(order.previewId)
    const saved = await commit(plan, order.previewId)
    const selected = saved.steps[0].accessions[1]
    assert(JSON.stringify(projected.steps[1]).includes(selected.plantId))
    await verify(saved.steps[1].id, selected.id)
    assert.equal(await jobs(), 2)
    console.log(
      'Coordinated labels passed for selected and newly acquired accessions, replay, stale data and lost grants.'
    )
  }
)
