import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'
import { addCalendarDays } from '../lib/time'
import { specs } from '../lib/integrations/review-lifecycle-contracts'

runFixture(
  async ({
    collectionId,
    auth,
    grants,
    plant,
    def,
    user,
    prisma,
    call,
    draft,
    approve,
    commit,
    reviewed,
    target,
    exercised,
  }) => {
    const timezone = 'Pacific/Auckland'
    await prisma.emailPreference.create({ data: { userId: user.id, timezone } })
    const access = { plantInstanceId: plant.id }
    const reportedByUser = true,
      occurredAt = addCalendarDays(new Date(), -14, timezone).toISOString()
    const base = {
      ...access,
      reportedByUser,
      occurredAt,
      method: 'CUTTING',
      childCount: 1,
      childDefinitionId: def.id,
      childInstanceType: 'PROPAGATION',
      successStatus: 'SUCCESS',
      notes: 'First cutting',
    }
    const make = 'lifecycle.propagate',
      correct = 'lifecycle.propagation.correct',
      establish = 'lifecycle.establish'
    await draft(make, { ...base, childInstanceType: 'SEED' }, true)
    await draft(make, { ...base, reportedByUser: false }, true)
    const limited = { ...grants }
    delete limited['locations.read']
    await prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(limited) },
    })
    await draft(make, base, true)
    await prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(grants) },
    })
    const created = await reviewed(make, base)
    const id = created.accessions[0].id
    assert.equal(created.accessions.length, 1)
    const event = await prisma.propagationEvent.findUniqueOrThrow({ where: { collectionId, id: created.id } })
    assert.equal(event.notes, base.notes)
    const edit = { ...access, ...target(event), reportedByUser }
    await draft(correct, { ...edit, method: 'SEED' }, true)
    await draft(correct, { ...edit, occurredAt: new Date().toISOString() }, true)
    const stale = await draft(correct, { ...edit, successStatus: 'FAILED' })
    await approve(stale.previewId)
    await reviewed(correct, { ...edit, method: 'DIVISION', successStatus: 'PARTIAL', notes: 'Corrected' })
    await commit(correct, stale.previewId, true)
    const history = await call('lifecycle.corrections.read', { ...access, eventId: created.id })
    assert.equal(history.items[0].before.notes, base.notes)
    assert.equal(history.items[0].after.successStatus, 'PARTIAL')
    const seed = { ...base, method: 'SEED', childInstanceType: 'SEED', successStatus: 'PENDING' }
    await draft(make, { ...seed, pollenParentId: plant.id }, true)
    const self = await reviewed(make, { ...seed, pollenParentId: plant.id, selfPollination: true })
    const unknown = await reviewed(make, { ...seed, unknownPollen: true })
    const lineage = 'lifecycle.lineage.read'
    const start = await call(lineage, { ...access, limit: 1, direction: 'descendants' })
    assert(start.nextAfter)
    const next = await call(lineage, { ...access, after: start.nextAfter, direction: 'descendants' })
    const events = [...start.items, ...next.items]
    assert.equal(events.length, 3)
    assert.equal(events.find((e) => e.id === self.id).parents.length, 2)
    assert.equal(events.find((e) => e.id === unknown.id).parents.length, 1)
    const ancestor = await call(lineage, { plantInstanceId: id, direction: 'ancestors' })
    assert.equal(ancestor.items[0].id, event.id)
    await draft(
      'botany.parentage',
      {
        eventId: event.id,
        linkId: ancestor.items[0].parents[0].id,
        originalParentId: plant.id,
        replacementParentId: id,
      },
      true
    )
    const child = await prisma.plantInstance.findUniqueOrThrow({ where: { collectionId, id } })
    assert.equal(child.instanceType, 'PROPAGATION')
    await prisma.plantCareAdjustment.create({
      data: { collectionId, plantInstanceId: id, taskType: 'PROPAGATION_CHECK', snoozedUntil: new Date() },
    })
    await reviewed(establish, { ...target(child), reportedByUser })
    assert((await prisma.plantCareAdjustment.findFirstOrThrow({ where: { plantInstanceId: id } })).disabled)
    const tooEarly = await prisma.plantInstance.create({
      data: {
        collectionId,
        plantDefinitionId: def.id,
        plantId: randomUUID(),
        instanceType: 'ACQUIRED_PROPAGATION',
        acquisitionDate: addCalendarDays(new Date(), -13, timezone),
      },
    })
    await draft(establish, { ...target(tooEarly), reportedByUser }, true)

    const dates = 'lifecycle.milestones.correct'
    const activeSeed = await prisma.plantInstance.update({
      where: { id: self.accessions[0].id },
      data: { germinatedAt: addCalendarDays(new Date(), -7, timezone) },
    })
    const fixSeed = { ...target(activeSeed), reportedByUser }
    const corrected = addCalendarDays(new Date(), -6, timezone).toISOString()
    await draft(dates, { ...fixSeed, fields: { sownAt: corrected } }, true)
    await draft(dates, { ...fixSeed, fields: { establishedAt: corrected } }, true)
    const earlier = await draft(dates, {
      ...fixSeed,
      fields: { germinatedAt: addCalendarDays(new Date(), -5, timezone).toISOString() },
    })
    await approve(earlier.previewId)
    await reviewed(dates, { ...fixSeed, fields: { germinatedAt: corrected } })
    await commit(dates, earlier.previewId, true)
    const revisions = await call('lifecycle.milestones.history', { plantInstanceId: activeSeed.id })
    assert.equal(revisions.items[0].before.germinatedAt, activeSeed.germinatedAt!.toISOString())
    assert.equal(revisions.items[0].after.germinatedAt, corrected)
    assert.equal(revisions.items[0].reason, 'Reviewed fixture record')
    const established = await prisma.plantInstance.findUniqueOrThrow({ where: { collectionId, id } })
    await draft(
      dates,
      { ...target(established), reportedByUser, fields: { propagationEstablishedAt: corrected } },
      true
    )
    const write = (op: string, input: object) =>
      call(op, { ...access, reportedByUser, idempotencyKey: randomUUID(), ...input })
    const first = await write('botany.blooms.start', {
      occurredAt,
      firstBloom: true,
      notes: 'Open',
      flowerCount: 0,
    })
    await write('botany.blooms.start', { occurredAt })
    await write('botany.blooms.update', {
      occurredAt,
      stage: 'PEAK',
      bloomId: first.id,
      expectedUpdatedAt: first.updatedAt,
      notes: 'Peak',
    })
    const blooms: { items: { firstBloom: boolean; flowerCount: number | null; notes: string | null }[] } =
      await call('lifecycle.blooms.read', access)
    assert.equal(blooms.items.length, 2)
    assert.equal(blooms.items.find((b) => b.firstBloom)!.flowerCount, 0)
    assert.equal(blooms.items.find((b) => b.firstBloom)!.notes, 'Open\nPeak')
    assert.equal(blooms.items.find((b) => !b.firstBloom)!.flowerCount, null)
    const candidate = await prisma.plantInstance.update({
      where: { id: plant.id },
      data: { isSportCandidate: true, sportStatus: 'CANDIDATE' },
    })
    await write('botany.sports.observe', {
      propagationEventId: event.id,
      propagatedTrue: true,
      generationNumber: 3,
      notes: 'Recorded',
    })
    const latest = await prisma.propagationEvent.findUniqueOrThrow({ where: { collectionId, id: event.id } })
    await draft(correct, { ...access, ...target(latest), reportedByUser, successStatus: 'FAILED' }, true)
    assert.equal((await call('lifecycle.sports.read', access)).items[0].notes, 'Recorded')
    const input = {
      ...access,
      expectedUpdatedAt: candidate.updatedAt.toISOString(),
      assessed: true,
      cultivarName: 'Fixture',
      description: 'Local candidate',
      authority: 'Author',
      cultivarRegistrationNumber: 'Local',
    }
    const promote = 'lifecycle.promote'
    const shared = await prisma.taxonomicAuthority.create({ data: { name: randomUUID() } })
    await draft(promote, { ...input, taxonomicAuthorityId: shared.id }, true)
    const local = await prisma.taxonomicAuthority.create({ data: { name: randomUUID(), collectionId } })
    const proposed = await draft(promote, input)
    await approve(proposed.previewId)
    const parent = await prisma.parentageLink.findFirstOrThrow({ where: { propagationEventId: event.id } })
    await prisma.parentageLink.update({ where: { id: parent.id }, data: { parentPlantInstanceId: id } })
    await commit(promote, proposed.previewId, true)
    await prisma.parentageLink.update({ where: { id: parent.id }, data: { parentPlantInstanceId: plant.id } })
    const promoted = await reviewed(promote, { ...input, taxonomicAuthorityId: local.id })
    const cultivar = await prisma.plantDefinition.findUniqueOrThrow({ where: { collectionId, id: promoted.id } })
    assert.equal(cultivar.taxonomicAuthorityId, local.id)
    assert.equal(cultivar.cultivarRegistrationNumber, 'Local')
    assert.notEqual(cultivar.registrationStatus, 'REGISTERED')
    const other = await prisma.plantInstance.update({
      where: { id: tooEarly.id },
      data: { isSportCandidate: true, sportStatus: 'CANDIDATE' },
    })
    const second = await reviewed(make, { ...base, plantInstanceId: other.id })
    const data = { plantInstanceId: other.id, propagationEventId: second.id, generationNumber: 3 }
    await write('botany.sports.observe', { ...data, propagatedTrue: true })
    const otherInput = { ...input, plantInstanceId: other.id, expectedUpdatedAt: other.updatedAt.toISOString() }
    await draft(promote, otherInput, true)
    await write('botany.sports.observe', { ...data, propagatedTrue: false })
    await draft(promote, { ...otherInput, cultivarName: 'Another fixture' }, true)
    await reviewed('lifecycle.revert', { ...target(other), reportedByUser, observation: 'Reverted leaf' })
    const after = await call('lifecycle.sports.read', { plantInstanceId: other.id })
    assert.equal(after.items.length, 2)
    assert.equal(after.sportStatus, 'REVERTED')
    for (const spec of specs) {
      if (spec.output) assert(exercised.has(spec.id))
      else for (const suffix of ['.preview', '.commit']) assert(exercised.has(spec.id + suffix))
    }
  }
)
