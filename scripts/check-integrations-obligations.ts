import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'
import { editProtocol, transaction } from '../lib/protocols/store'
import { activate, previewEnrollment } from '../lib/protocols/enrollment'
import { reconcileProtocolEvent } from '../lib/protocols/events'
import { reviewCorrection, resolveCorrection } from '../lib/protocols/corrections'
import { decide, advance as clock } from '../lib/protocols/engine'

runFixture(
  async ({ prisma, plant, collectionId, user, call, draft, approve, commit, reviewed, auth, grants }) => {
    const actor = { userId: user.id, collectionId }
    const detail = 'workflows.obligations.read',
      evidence = 'workflows.evidence.read',
      advance = 'workflows.advance',
      inspect = 'workflows.inspections'
    const enroll = (stages: object[], now = new Date()) =>
      transaction(prisma, async (db) => {
        const name = 'Fixture ' + randomUUID()
        const template = await editProtocol(db, actor, randomUUID(), {
          operation: 'CREATE',
          kind: 'BOTANICAL',
          name,
          draft: {
            category: 'Observations',
            description: 'Fixture',
            outcome: 'Review',
            parameters: [],
            stages,
          },
        })
        await editProtocol(db, actor, randomUUID(), { operation: 'PUBLISH', ...template })
        const revision = await db.protocolRevision.findFirstOrThrow({ where: { protocolId: template.id } })
        const key = randomUUID()
        await previewEnrollment(
          db,
          actor,
          key,
          { revisionId: revision.id, title: name, values: {}, targets: { by: 'ACCESSION', ids: [plant.id] } },
          now
        )
        return { enrollmentId: (await activate(db, actor, randomUUID(), key, now)).enrollments[0].id }
      })
    const bloom = {
      key: 'bloom',
      kind: 'BLOOM_CHECK',
      title: 'Check flowers',
      instructions: 'Inspect flowers',
    }
    const propagation = { key: 'propagation', kind: 'PROPAGATION_CHECK', title: 'Check offsets' }
    const base = { key: 'check', title: 'Monitor', next: 'complete' }
    const enrolled = await enroll([
      {
        ...base,
        instructions: 'Look closely',
        manual: true,
        actions: [bloom, propagation],
        care: [{ dimension: 'WATERING', days: 8 }],
      },
    ])
    const report = await call(detail, enrolled)
    assert.equal(report.stage.instructions, 'Look closely')
    assert.equal(report.careSources[0].setting, '8 days')
    assert.equal(report.tasks.length, 2)
    const checks = report.tasks.map(({ taskId, kind }: { taskId: string; kind: string }) => ({
      taskId,
      kind,
      physicallyChecked: true,
    }))
    const session = { ...enrolled, version: report.version, performedAt: new Date().toISOString(), checks }
    const manual = { ...enrolled, version: report.version, taskId: checks[0].taskId, confirmManualStep: true }
    await draft(advance, manual, true)
    await draft(inspect, { ...session, performedAt: new Date(0).toISOString() }, true)
    await draft(inspect, { ...session, checks: [checks[0], checks[0]] }, true)
    await draft(inspect, { ...session, checks: [{ ...checks[0], physicallyChecked: false }] }, true)
    await draft(inspect, { ...session, checks: [{ ...checks[0], kind: 'WATER' }] }, true)
    const { previewId } = await draft(inspect, session)
    await commit(inspect, previewId, true)
    await approve(previewId)
    const set = (g: typeof grants) =>
      prisma.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(g) },
      })
    const restricted = { ...grants }
    delete restricted['care.record.commit']
    await set(restricted)
    await commit(inspect, previewId, true)
    await set(grants)
    const { results } = await commit(inspect, previewId)
    assert.equal(results.length, 2)
    assert.equal(
      await prisma.protocolReceipt.count({ where: { collectionId, requestKey: 'integration.' + previewId } }),
      1
    )
    await draft(inspect, session, true)
    assert.equal(await prisma.plantCareEvent.count({ where: { collectionId } }), 2)
    assert.equal((await call(detail, enrolled)).tasks.length, 2)
    // A failed delivery leaves the original care event intact for a worker retry.
    const unavailable = prisma.$extends({
      query: {
        protocolEvidence: {
          async create() {
            throw Error('Interrupted delivery')
          },
        },
      },
    })
    const first = await prisma.domainEvent.findFirstOrThrow({
      where: { collectionId, aggregateId: results[0].eventId },
    })
    await assert.rejects(
      reconcileProtocolEvent(unavailable as unknown as typeof prisma, first),
      /Interrupted delivery/
    )
    assert.equal((await call(detail, enrolled)).tasks.length, 2)
    for (const result of results) {
      const event = await prisma.domainEvent.findFirstOrThrow({
        where: { collectionId, aggregateId: result.eventId },
      })
      await reconcileProtocolEvent(prisma, event)
      await reconcileProtocolEvent(prisma, event)
    }
    const resolved = await call(detail, enrolled)
    assert.equal(resolved.tasks.length, 1)
    assert.equal(resolved.tasks[0].kind, 'ADVANCE')
    const links = await call(evidence, { ...enrolled, limit: 1 })
    assert.equal(links.hasMore, true)
    assert(results.some((r: { eventId: string }) => r.eventId === links.items[0].sourceId))
    const confirm = { ...manual, taskId: resolved.tasks[0].taskId, version: resolved.version }
    const pending = await draft(advance, confirm)
    await approve(pending.previewId)
    const where = { id: enrolled.enrollmentId }
    const original = await prisma.protocolEnrollment.findUniqueOrThrow({ where })
    await prisma.protocolEnrollment.update({ where, data: { context: { initiatedBy: 'revoked' } } })
    assert.equal((await call(detail, enrolled)).blockedBy, 'AUTHORITY_REVIEW')
    await commit(advance, pending.previewId, true)
    await prisma.protocolEnrollment.update({ where, data: { context: original.context as object } })
    await reviewed(advance, confirm)
    assert.equal((await call(detail, enrolled)).status, 'COMPLETED')
    const old = await call(evidence, enrolled)
    assert.equal(old.items.length, 3)
    assert(!JSON.stringify(old).includes('integration.'))
    const hidden = { ...grants }
    delete hidden['media.timeline.read']
    await set(hidden)
    await call(evidence, enrolled, true)
    await set(grants)
    const late = await enroll([
      {
        ...base,
        actions: [
          {
            key: 'manual',
            title: 'Confirm',
            kind: 'MANUAL',
            initial: { amount: 1, unit: 'HOUR' },
            repeat: { interval: { amount: 1, unit: 'DAY' }, count: 3, anchor: 'SCHEDULE', missed: 'REVIEW' },
          },
        ],
      },
    ])
    const early = await call(detail, late)
    assert(!early.tasks[0].eligible)
    assert.equal(early.tasks[0].recurrence.count, 3)
    await draft(
      advance,
      { ...late, version: early.version, taskId: early.tasks[0].taskId, confirmManualStep: true },
      true
    )
    const start = Date.now() - 4 * 3600000
    const loop = await enroll(
      [
        {
          key: 'review',
          title: 'Inspect',
          wait: { amount: 1, unit: 'HOUR' },
          evaluation: {
            reviewEvery: 1,
            question: 'Proceed?',
            photo: 'REQUIRED',
            answers: [
              { label: 'Yes', to: 'complete' },
              { label: 'Uncertain', to: 'review' },
            ],
          },
        },
      ],
      new Date(start)
    )
    const tick = (hours: number) =>
      transaction(prisma, (db) =>
        clock(db, collectionId, loop.enrollmentId, user.id, new Date(start + hours * 3600000))
      )
    await tick(1)
    const gate = await call(detail, loop)
    assert.equal(gate.stage.destinations[1].key, 'review')
    assert.equal(gate.stage.photoRequirement, 'REQUIRED')
    const observedAt = new Date(start + 5400000)
    const photo = await prisma.photo.create({
      data: {
        collectionId,
        entityType: 'PLANT_INSTANCE',
        entityId: plant.id,
        uploadedByUserId: user.id,
        filename: 'private.jpg',
        path: '/private.jpg',
        moderationStatus: 'APPROVED',
        createdAt: observedAt,
      },
    })
    await transaction(prisma, (db) =>
      decide(
        db,
        actor,
        randomUUID(),
        {
          ...loop,
          version: gate.version,
          taskId: gate.tasks[0].taskId,
          command: 'EVALUATE',
          answer: 'Uncertain',
          photoId: photo.id,
          observedAt: observedAt.toISOString(),
          notes: 'private note',
        },
        observedAt
      )
    )
    await tick(3)
    const held = await call(detail, loop)
    assert.equal(held.blockedBy, 'BLOCKED')
    assert.equal(held.tasks.length, 1)
    assert(!held.tasks[0].eligible)
    await draft(
      advance,
      { ...loop, version: held.version, taskId: held.tasks[0].taskId, confirmManualStep: true },
      true
    )
    const visible = await call(evidence, loop)
    assert.equal(visible.items[0].photoId, photo.id)
    assert(!JSON.stringify(visible).includes('private'))
    await prisma.photo.update({ where: { id: photo.id }, data: { nsfwFlagged: true } })
    assert.equal((await call(evidence, loop)).items[0].photoId, null)
    await transaction(prisma, (db) =>
      reviewCorrection(db, collectionId, user.id, 'Photo', photo.id, 'private reason', new Date())
    )
    const corrected = await call(detail, loop)
    assert.equal(corrected.correctionStatus, 'REVIEW')
    await transaction(prisma, (db) =>
      resolveCorrection(
        db,
        actor,
        randomUUID(),
        { ...loop, version: corrected.version, decision: 'RETIRE', reason: 'private dispute' },
        new Date()
      )
    )
    const retired = await call(detail, loop)
    assert.equal(retired.status, 'RETIRED')
    assert.equal(retired.correctionStatus, 'DISPUTED')
    assert(!JSON.stringify(retired).includes('private'))
    assert.equal((await call(evidence, loop)).items[0].status, 'DISPUTED')

    // Refuse to direct an ambiguous event at one of two current enrollments.
    const overlap = await enroll([{ ...base, actions: [bloom] }])
    await enroll([{ ...base, actions: [bloom] }])
    const competing = await call(detail, overlap)
    await draft(
      inspect,
      {
        ...overlap,
        version: competing.version,
        performedAt: new Date().toISOString(),
        checks: [{ kind: bloom.kind, taskId: competing.tasks[0].taskId, physicallyChecked: true }],
      },
      true
    )
    assert.equal(await prisma.plantCareEvent.count({ where: { collectionId } }), 2)

    const context = 'workflows.context'
    const subject = await enroll(
      [
        {
          key: 'observe',
          title: 'Review',
          evaluation: {
            question: 'Ready?',
            answers: [
              { label: 'Yes', to: 'complete' },
              { label: 'Uncertain', to: 'complete' },
            ],
          },
        },
      ],
      new Date(Date.now() - 20000)
    )
    const opened = await call(detail, subject)
    const reported = { ...subject, version: opened.version, taskId: opened.tasks[0].taskId, answer: 'Yes' }
    const ref = (row: { id: string; updatedAt: Date }) => ({
      id: row.id,
      updatedAt: row.updatedAt.toISOString(),
    })
    const note = await prisma.note.create({
      data: { collectionId, entityType: 'PLANT_INSTANCE', entityId: plant.id, note: 'private note' },
    })
    const quarantine = await prisma.plantQuarantine.create({
      data: {
        collectionId,
        plantInstanceId: plant.id,
        createdByUserId: user.id,
        reason: 'private quarantine',
        targetReleaseDate: new Date(Date.now() + 86400000),
      },
    })
    const linked = {
      ...reported,
      noteLink: ref(note),
      quarantineLink: ref(quarantine),
      observedAt: new Date().toISOString(),
    }
    await draft(context, { ...reported, observedAt: linked.observedAt }, true)
    await draft(context, { ...linked, observedAt: new Date(Date.now() - 10000).toISOString() }, true)
    await draft(context, { ...linked, noteLink: { ...ref(note), id: 'foreign' } }, true)
    await draft(context, { ...linked, photoId: photo.id }, true)
    const stale = await draft(context, linked)
    await approve(stale.previewId)
    for (const key of ['collection.notes.read', 'health.quarantines.read']) {
      const subset = { ...grants }
      delete subset[key]
      await set(subset)
      await commit(context, stale.previewId, true)
    }
    await set(grants)
    const edited = await prisma.note.update({ where: { id: note.id }, data: { note: 'private edit' } })
    await commit(context, stale.previewId, true)
    const change = { ...linked, noteLink: ref(edited), observedAt: new Date().toISOString() }
    await reviewed(context, change)
    const result = await prisma.protocolEvidence.findFirstOrThrow({
      where: { collectionId, obligationId: reported.taskId },
    })
    const snapshot = result.snapshot as {
      contextRecords: { note: { id: string }; quarantine: { id: string } }
    }
    assert.equal(snapshot.contextRecords.note.id, note.id)
    assert.equal(snapshot.contextRecords.quarantine.id, quarantine.id)
    assert(!JSON.stringify(snapshot).includes('private'))
    assert.equal((await call(detail, subject)).status, 'COMPLETED')
    const safe = JSON.stringify(await call(evidence, subject))
    assert(!safe.includes(note.id) && !safe.includes(quarantine.id) && !safe.includes('private'))
  }
)
