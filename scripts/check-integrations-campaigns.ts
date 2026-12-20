import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'

runFixture(
  async ({
    prisma,
    collectionId,
    plant,
    def,
    user,
    call,
    draft,
    approve,
    commit,
    reviewed,
    auth,
    grants,
  }) => {
    const prefix = 'workflows.campaigns.'
    const enroll = prefix + 'enroll',
      assign = prefix + 'assign',
      pause = prefix + 'pause',
      cancel = prefix + 'cancel'
    const picker = 'workflows.members.read'
    const original = async (op: string, payload: object) => {
      const { previewId } = await call(op + '.preview', { idempotencyKey: randomUUID(), ...payload })
      await approve(previewId)
      return commit(op, previewId)
    }
    const { id, version } = await original('protocols.edit', {
      protocolEdit: { operation: 'STARTER', index: 0 },
    })
    await original('protocols.publish', { protocolPublish: { id, version } })
    const revisionId = (
      await prisma.protocolRevision.findFirstOrThrow({ where: { collectionId, protocolId: id } })
    ).id
    const definition = { by: 'DEFINITION', id: def.id }
    const params = { revisionId, title: 'Tissue culture review', values: [], targets: definition }
    const request = await draft(enroll, params)
    const add = (n: number) =>
      prisma.plantInstance.createMany({
        data: Array.from({ length: n }, () => ({
          collectionId,
          plantDefinitionId: def.id,
          plantId: randomUUID(),
          instanceType: 'MOTHER',
        })),
      })
    await add(22)
    await approve(request.previewId)
    await commit(enroll, request.previewId, true)
    assert.equal(await prisma.protocolCampaign.count({ where: { collectionId } }), 0)
    const tag = await prisma.plantTag.create({ data: { collectionId, name: 'Group', slug: 'group' } })
    await prisma.plantDefinitionTag.create({
      data: { collectionId, plantTagId: tag.id, plantDefinitionId: def.id },
    })
    const group = { ...params, exclude: [plant.id], targets: { by: 'TAG', id: tag.id } }
    const reduced = { ...grants }
    delete reduced['collection.tags.read']
    await prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(reduced) },
    })
    await draft(enroll, group, true)
    await prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(grants) },
    })
    const { id: campaignId } = await reviewed(enroll, group)
    const [card] = (await call(prefix + 'read', { protocolId: id })).items
    assert.equal(card.enrolled, 22)
    assert.equal(card.campaignId, campaignId)
    assert(card.values.length)
    await draft(enroll, params, true)
    const extra = {
      ...params,
      campaignId,
      values: card.values,
      targets: { by: 'ACCESSION', ids: [plant.id] },
    }
    await draft(enroll, { ...extra, title: 'Changed' }, true)
    await reviewed(enroll, extra)
    await draft(enroll, extra, true)
    const members = () => call(prefix + 'members', { campaignId })
    assert.equal((await call(prefix + 'members', { campaignId, offset: 21, limit: 1 })).hasMore, true)
    type Target = { id: string; version: number }
    const targets = async () =>
      ((await members()).items as Target[]).map(({ id, version }) => ({ id, version }))
    const first = await targets()
    assert.equal(first.length, 23)
    const [{ membershipId }] = (await call(picker, {})).items
    await draft(pause, { campaignId, targets: [first[0], first[0]] }, true)
    await draft(assign, { campaignId, targets: first, membershipId: 'missing' }, true)
    await draft(cancel, { campaignId: 'missing', targets: first }, true)
    const stale = await draft(cancel, { campaignId, targets: first })
    await approve(stale.previewId)
    await reviewed(assign, { campaignId, targets: [first[21]], membershipId })
    await commit(cancel, stale.previewId, true)
    assert.equal(await prisma.protocolEnrollment.count({ where: { campaignId, status: 'ACTIVE' } }), 23)
    assert.equal((await members()).items[21].membershipId, membershipId)
    await reviewed(assign, { campaignId, targets: await targets(), membershipId: null })
    assert.equal((await members()).items[21].assignment, 'unassigned')
    const history = await prisma.protocolHistory.findMany({
      where: { collectionId, enrollmentId: first[21].id, kind: 'ASSIGN' },
    })
    assert(history.some((h) => (h.details as { previousAssigneeId: string }).previousAssigneeId === user.id))
    const member = await prisma.user.create({
      data: { email: randomUUID() + '@example.test', passwordHash: 'fixture' },
    })
    const next = await prisma.collectionMembership.create({
      data: { collectionId, userId: member.id, role: 'GARDENER', status: 'ACTIVE' },
    })
    const assignment = await draft(assign, { campaignId, targets: await targets(), membershipId: next.id })
    await approve(assignment.previewId)
    await prisma.collectionMembership.update({ where: { id: next.id }, data: { status: 'REMOVED' } })
    await commit(assign, assignment.previewId, true)
    const pending = await draft(cancel, { campaignId, targets: await targets() })
    await approve(pending.previewId)
    await prisma.collectionMembership.update({ where: { id: membershipId }, data: { role: 'GARDENER' } })
    await commit(cancel, pending.previewId, true)
    await call(picker, {}, true)
    await reviewed(pause, { campaignId, targets: await targets() })
    assert.equal(await prisma.protocolEnrollment.count({ where: { campaignId, status: 'PAUSED' } }), 23)
    await prisma.collectionMembership.update({ where: { id: membershipId }, data: { role: 'MANAGER' } })
    await reviewed(cancel, { campaignId, targets: await targets() })
    assert.equal(await prisma.protocolEnrollment.count({ where: { campaignId, status: 'CANCELLED' } }), 23)
    // Re-enrollment after cancellation preserves the previous visits.
    const type = await prisma.locationType.create({
      data: { collectionId, name: 'Shelf', abbreviation: 'SH' },
    })
    const place = (code: string, parentLocationId?: string) =>
      prisma.location.create({
        data: { collectionId, locationTypeId: type.id, code, name: code, parentLocationId },
      })
    const room = await place('Room')
    const shelf = await place('Shelf', room.id)
    await add(77)
    await prisma.plantInstance.updateMany({ where: { collectionId }, data: { currentLocationId: shelf.id } })
    const location = { ...params, targets: { by: 'LOCATION', id: room.id, descendants: true } }
    await draft(enroll, { ...location, targets: { ...location.targets, descendants: false } }, true)
    const large = await reviewed(enroll, location)
    assert.equal(await prisma.protocolEnrollment.count({ where: { campaignId: large.id } }), 100)
    assert.equal(await prisma.protocolEnrollment.count({ where: { campaignId, status: 'CANCELLED' } }), 23)
    await add(1)
    await draft(enroll, params, true)
  }
)
