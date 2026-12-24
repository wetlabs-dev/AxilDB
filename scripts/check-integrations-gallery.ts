import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, unlink } from 'node:fs/promises'
import sharp from 'sharp'
import { runFixture } from './check-integrations-care-fixture'

runFixture(
  async ({
    prisma,
    plant,
    def,
    user,
    collectionId,
    auth,
    grants,
    call,
    draft,
    commit,
    approve,
    reviewed,
  }) => {
    const now = new Date()
    const plantInstanceId = plant.id
    const bloom = await prisma.bloomEvent.create({
      data: { collectionId, plantInstanceId, bloomStartDate: now },
    })
    const filename = randomUUID() + '.jpg'
    const file = 'public/uploads/' + filename
    await mkdir('public/uploads', { recursive: true })
    await sharp({ create: { width: 32, height: 30, channels: 3, background: 'green' } })
      .jpeg()
      .toFile(file)
    try {
      const specimen = { entityType: 'PLANT_INSTANCE', entityId: plant.id }
      const make = (entityType: string, entityId: string, own = true) =>
        prisma.photo.create({
          data: {
            entityType,
            entityId,
            collectionId,
            uploadedByUserId: own ? user.id : null,
            filename,
            path: '/uploads/' + filename,
            moderationStatus: 'APPROVED',
            createdAt: now,
            source: 'Greenhouse',
          },
        })
      const a = await make(specimen.entityType, plant.id)
      const b = await make('PLANT_DEFINITION', def.id)
      const c = await make('BLOOM_EVENT', bloom.id)
      const target = { ...specimen, photoId: a.id }
      await make(specimen.entityType, randomUUID())
      const denied = await make(specimen.entityType, plant.id)
      await prisma.photo.update({ where: { id: denied.id }, data: { nsfwFlagged: true } })
      const search = 'gallery.search',
        img = 'gallery.image.read',
        hist = 'gallery.history.read',
        proof = 'gallery.evidence.read'
      const frame = 'gallery.framing.edit',
        type = 'gallery.type.choose'
      const gallery = await call(search, { order: 'accession' })
      assert.equal(gallery.items.length, 3)
      assert.equal(gallery.items[2].photoId, b.id)
      assert.equal(gallery.items[0].plantId, plant.plantId)
      const ids = []
      let cursor = null
      do {
        const page = await call(search, { limit: 1, ...(cursor ? { cursor } : {}) })
        ids.push(page.items[0].photoId)
        cursor = page.nextCursor
      } while (cursor)
      assert.deepEqual(ids, [a.id, b.id, c.id].sort().reverse())
      const first = await call(search, { limit: 1 })
      await call(search, { cursor: first.nextCursor, order: 'oldest' }, true)
      await call(search, { cursor: 'fake' }, true)
      assert.equal((await call(search, { plantInstanceId })).items.length, 2)
      assert.equal((await call(search, { ...specimen })).items.length, 1)
      await call(search, { entityId: plant.id }, true)
      const get = async () => (await call(search, specimen)).items[0]
      const own = await get()
      assert.equal(own.source, 'Greenhouse')
      assert.equal(
        (await call(img, { entityType: 'PLANT_DEFINITION', entityId: def.id, photoId: b.id })).mimeType,
        'image/jpeg'
      )
      await call(img, { ...target, photoId: c.id }, true)
      await call(img, { ...target, photoId: denied.id }, true)
      const framing = { cropX: null, cropY: null, cropWidth: null, cropHeight: null, focalX: 0, focalY: 0 }
      const proposal = { ...target, expectedVersion: own.version, framing }
      await draft(frame, { ...proposal, framing: { ...framing, cropWidth: 20 } }, true)
      const preview = await draft(frame, proposal)
      await commit(frame, preview.previewId, true)
      await approve(preview.previewId)
      await commit(frame, preview.previewId)
      assert.deepEqual((await get()).framing, framing)
      await draft(frame, proposal, true)

      const idempotencyKey = randomUUID()
      const caption = {
        plantInstanceId,
        photoId: a.id,
        caption: 'Botanical',
        expectedCaption: null,
        idempotencyKey,
        reason: 'Identify specimen',
      }
      await call('media.caption.update', caption)
      const log = await call(hist, target)
      assert.equal(log.items.length, 2)
      assert.equal(log.items[0].before.caption, null)
      assert.equal(log.items[0].after.caption, 'Botanical')
      assert.equal(log.items[0].byCurrentUser, true)
      assert.equal(log.items[0].reason, caption.reason)
      const latest = await call(hist, { ...target, limit: 1 })
      assert.equal(
        (await call(hist, { ...target, beforeId: latest.nextBeforeId })).items[0].action,
        'FRAMING'
      )

      const edit = (details: object) => ({ plantInstanceId, edits: [{ photoId: a.id, details }] })
      const metadata = 'media.metadata'
      await reviewed(metadata, edit({ archived: true, alt: 'Leaves' }))
      assert.equal((await call(search, { archive: 'archived' })).items[0].photoId, a.id)
      await call(img, target, true)
      await reviewed(metadata, edit({ archived: false }))
      assert.equal((await get()).archived, false)
      const restored = (await call(hist, target)).items[0]
      assert.deepEqual(restored.after.details, { archived: false, alt: 'Leaves' })
      assert.equal(restored.before.details.archived, true)

      const application = await prisma.treatmentApplication.create({
        data: { plantInstanceId, collectionId, treatmentNameSnapshot: 'Mock' },
      })
      const event = { kind: 'treatment', id: application.id }
      await reviewed(metadata, edit({ event }))
      const stale = await draft(metadata, edit({ alt: null }))
      await approve(stale.previewId)
      await prisma.treatmentApplication.update({
        where: { id: application.id },
        data: { voidedAt: new Date(), voidedByUserId: user.id, voidReason: 'Fixture correction' },
      })
      await commit(metadata, stale.previewId, true)
      await call('media.events.read', { plantInstanceId, event }, true)
      const evidence = (source: string) => call(proof, { plantInstanceId, source })
      assert.equal((await evidence('EXPLICIT')).items[0].validity, 'VOIDED')
      assert.equal((await evidence('BLOOM_UPLOAD')).items[0].photoId, c.id)
      await reviewed(metadata, edit({ event: null }))
      assert.equal((await evidence('EXPLICIT')).items.length, 0)
      assert.deepEqual((await call(hist, target)).items[0].before.details.event, event)
      assert(
        (await prisma.treatmentApplication.findUniqueOrThrow({ where: { id: application.id } })).voidedAt
      )

      const issue = await prisma.plantIssue.create({
        data: { plantInstanceId, title: 'Fixture', category: 'Other' },
      })
      const issueLink = { kind: 'issue', id: issue.id }
      await reviewed(metadata, edit({ event: issueLink }))
      const observation = {
        issueId: issue.id,
        userId: user.id,
        observedAt: now,
        status: 'Open',
        severity: 'Minor',
        certainty: 'Unknown',
        trend: 'Stable',
        eventIds: [],
      }
      await prisma.issueObservation.create({ data: { ...observation, photoId: a.id } })
      await prisma.issueObservation.create({ data: { ...observation, photoId: randomUUID() } })
      const obs = await call(proof, { plantInstanceId, source: 'ISSUE_OBSERVATION', limit: 1 })
      assert.equal(obs.items[0].photoId, a.id)
      assert.equal(obs.truncated, true)
      assert.equal(
        (
          await call(proof, {
            plantInstanceId,
            source: 'ISSUE_OBSERVATION',
            limit: 1,
            offset: obs.nextOffset,
          })
        ).items[0].photoId,
        null
      )
      assert.equal((await evidence('EXPLICIT')).items[0].photoId, a.id)
      await call('media.suggestions.create', {
        plantInstanceId,
        photoIds: [a.id],
        finding: 'Possible change',
        uncertainty: 'Uncertain',
        recommendation: 'Observe',
        idempotencyKey: randomUUID(),
      })
      assert.equal((await evidence('SUGGESTION')).items[0].validity, 'UNCONFIRMED')
      assert.equal((await evidence('WORKFLOW')).items.length, 0)
      assert.equal((await call('media.audit.read', { missingOnly: true })).items.length, 0)

      const choice = { plantInstanceId, photoId: a.id, expectedVersion: (await get()).version }
      const old = await draft(type, choice)
      await approve(old.previewId)
      const sibling = await prisma.plantInstance.create({
        data: { collectionId, plantDefinitionId: def.id, plantId: randomUUID(), instanceType: 'MOTHER' },
      })
      const previous = await make('PLANT_INSTANCE', sibling.id, false)
      await prisma.photo.update({ where: { id: previous.id }, data: { isType: true, isCover: true } })
      await commit(type, old.previewId, true)
      await reviewed(type, choice)
      assert.equal((await get()).isType, true)
      const siblingPhoto = await prisma.photo.findUniqueOrThrow({ where: { collectionId, id: previous.id } })
      assert.equal(siblingPhoto.isType, false)
      assert.equal(siblingPhoto.isCover, true)
      await call(
        'media.caption.update',
        { ...caption, idempotencyKey: randomUUID(), plantInstanceId: sibling.id, photoId: previous.id },
        true
      )
      const second = await make(specimen.entityType, plant.id)
      const third = await make(specimen.entityType, plant.id)
      await prisma.photo.updateMany({ where: { id: { in: [second.id, third.id] } }, data: { isCover: true } })
      const selectCover = { photoId: a.id, cover: true }
      await draft(metadata, { plantInstanceId, edits: [selectCover] }, true)
      await reviewed(metadata, {
        plantInstanceId,
        edits: [selectCover, { photoId: second.id, caption: null }, { photoId: third.id, caption: null }],
      })
      assert.equal(await prisma.photo.count({ where: { collectionId, ...specimen, isCover: true } }), 1)
      assert.equal((await call(hist, { ...specimen, photoId: second.id })).items[0].after.isCover, false)
      await draft(metadata, edit({ archived: true }), true)
      const withoutObservations = { ...grants }
      delete withoutObservations['health.observations.read']
      await prisma.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(withoutObservations) },
      })
      await call(proof, { plantInstanceId, source: 'ISSUE_OBSERVATION' }, true)
      const restricted = { ...grants }
      delete restricted['plants.definitions.read']
      await prisma.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify(restricted) },
      })
      await call(search, {}, true)
      await call(img, target, true)
      await call(proof, { plantInstanceId, source: 'EXPLICIT' }, true)
    } finally {
      await unlink(file)
    }
  }
)
