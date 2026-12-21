import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runFixture } from './check-integrations-care-fixture'
import { addCalendarDays, dateInputValue, startOfDayInTimeZone, endOfDayInTimeZone } from '../lib/time'
import { isPublishedExhibitVisible } from '../lib/exhibits'
import { exhibitKeyAllowed, publicationKey } from '../lib/exhibit-revocations'

runFixture(
  async ({
    prisma,
    user,
    collectionId,
    plant,
    def,
    call,
    draft,
    approve,
    commit,
    reviewed,
    grants,
    auth,
    target,
    exercised,
  }) => {
    const original = process.cwd()
    const root = await mkdtemp(join(tmpdir(), 'axil-handoffs-'))
    try {
      await mkdir(join(root, 'public', 'uploads'), { recursive: true })
      process.chdir(root)
      const timezone = 'Pacific/Kiritimati'
      await prisma.emailPreference.create({ data: { userId: user.id, timezone } })
      const now = startOfDayInTimeZone(new Date(), timezone)
      const at = (n: number) => addCalendarDays(now, n, timezone)
      const day = (n: number) => dateInputValue(at(n), timezone)
      const member = await prisma.collectionMembership.findFirstOrThrow({
        where: { collectionId, userId: user.id },
      })
      const role = (role: string) =>
        prisma.collectionMembership.update({ where: { id: member.id }, data: { role } })
      const omit = async (id?: string) => {
        const reduced = { ...grants }
        if (id) delete reduced[id]
        await prisma.integrationAuthorization.update({
          where: { id: auth.id },
          data: { grantsJson: JSON.stringify(reduced) },
        })
      }
      const plantInstanceId = plant.id
      const second = await prisma.plantInstance.create({
        data: { collectionId, plantDefinitionId: def.id, plantId: randomUUID(), instanceType: 'MOTHER' },
      })
      await prisma.plantDefinitionCareCadence.create({
        data: { plantDefinitionId: def.id, activity: 'WATERING', interval: 3, unit: 'DAY' },
      })
      for (const row of [plant, second])
        await prisma.plantCareEvent.create({
          data: { collectionId, plantInstanceId: row.id, eventType: 'WATERED', performedAt: at(-3) },
        })
      const count = () => prisma.plantCareEvent.count({ where: { collectionId } })
      const base = { plantInstanceIds: [plantInstanceId], title: 'Private instructions' }
      const create = 'documents.checklists.create',
        sheets = 'documents.checklists.read',
        revoke = 'documents.checklists.revoke'
      const plan = {
        ...base,
        mode: 'WEEKLY_CHECKLIST',
        sections: ['summary', 'watering'],
        instructions: 'Check soil first',
        from: day(0),
        through: day(0),
        taskTypes: ['WATER'],
        onlyKeys: ['WATER:' + plantInstanceId],
        customTasks: [{ plantInstanceId, title: 'Check the lamp' }],
      }
      for (const extra of [
        { from: day(-1) },
        { through: day(21) },
        { onlyKeys: ['WATER:' + second.id] },
        { customTasks: [{ plantInstanceId: second.id, title: 'Other' }] },
        { emergencyContact: 'private' },
        { mode: 'SITTER_SESSION' },
        { sections: ['secret'] },
        { taskTypes: [], onlyKeys: undefined, customTasks: [] },
      ]) {
        await draft(create, { ...plan, ...extra }, true)
      }
      const pending = await draft(create, plan)
      await commit(create, pending.previewId, true)
      await approve(pending.previewId)
      await omit('care.guidance.read')
      await commit(create, pending.previewId, true)
      await omit('locations.read')
      await commit(create, pending.previewId, true)
      await call(sheets, {}, true)
      await omit()
      assert.equal(await prisma.careSheet.count({ where: { collectionId } }), 0)
      const receipt = await commit(create, pending.previewId)
      const sheet = await prisma.careSheet.findUniqueOrThrow({
        where: { id: receipt.id },
        include: { tasks: true },
      })
      assert.equal(sheet.publicTokenHash, null)
      assert.deepEqual(sheet.sections, plan.sections)
      assert.equal(sheet.startsAt?.getTime(), now.getTime())
      assert.equal(sheet.expiresAt?.getTime(), endOfDayInTimeZone(now, timezone).getTime())
      assert.equal(sheet.tasks.length, 2)
      assert(sheet.tasks.every((t) => t.plantInstanceId === plantInstanceId && t.status === 'PENDING'))
      assert(sheet.tasks.some((t) => t.taskType === 'CUSTOM' && t.dueAt === null))
      const status = (await call(sheets, { id: sheet.id })).items[0]
      assert.equal(status.linkActive, false)
      assert.equal(status.pending, 2)
      assert(!JSON.stringify(status).includes('Check soil first'))
      const guide = await reviewed(create, { ...base, mode: 'CARE_SHEET', sections: ['summary'] })
      assert.equal((await call(sheets, { id: guide.id })).items[0].status, 'DRAFT')
      assert.equal((await call(sheets, { limit: 1 })).hasMore, true)
      const secret = randomUUID()
      const sitter = await prisma.careSheet.create({
        data: {
          collectionId,
          mode: 'SITTER_SESSION',
          title: secret,
          status: 'ACTIVE',
          publicTokenHash: secret,
          expiresAt: at(-1),
          settings: { emergencyContact: secret },
          sections: ['summary'],
        },
      })
      const expired = (await call(sheets, { id: sitter.id })).items[0]
      assert(!JSON.stringify(expired).includes(secret))
      assert.equal(expired.linkActive, false)
      const revokeReview = await draft(revoke, target(sitter))
      assert(!JSON.stringify(revokeReview).includes(secret))
      await approve(revokeReview.previewId)
      await role('GARDENER')
      await commit(revoke, revokeReview.previewId, true)
      await role('MANAGER')
      await commit(revoke, revokeReview.previewId)
      assert.equal((await call(sheets, { id: sitter.id })).items[0].status, 'REVOKED')
      assert.equal(await count(), 2)
      const exhibits = 'documents.exhibits.read',
        make = 'documents.exhibits.draft',
        withdraw = 'documents.exhibits.withdraw'
      const fields = { ...base, plantInstanceIds: [second.id, plantInstanceId] }
      await draft(make, { ...fields, accessMode: 'PUBLIC' }, true)
      await draft(make, { ...fields, settingsJson: { notes: true } }, true)
      await draft(make, { ...fields, plantInstanceIds: [plantInstanceId, plantInstanceId] }, true)
      await omit('plants.definitions.read')
      await draft(make, fields, true)
      await omit()
      const stale = await draft(make, fields)
      await approve(stale.previewId)
      await prisma.plantInstance.update({
        where: { id: plantInstanceId },
        data: { plantId: randomUUID() },
      })
      await commit(make, stale.previewId, true)
      const { id } = await reviewed(make, fields)
      const get = () =>
        prisma.collectionExhibit.findUniqueOrThrow({
          where: { id },
          include: { plants: { orderBy: { sortOrder: 'asc' } } },
        })
      const originalDraft = await get()
      assert.equal(originalDraft.status, 'DRAFT')
      assert.equal(originalDraft.token, null)
      assert.deepEqual(
        originalDraft.plants.map((p) => p.plantInstanceId),
        fields.plantInstanceIds
      )
      assert(!Object.values(originalDraft.settingsJson as object).includes(true))
      await draft(withdraw, target(originalDraft), true)
      const publishedAt = new Date()
      const live = await prisma.collectionExhibit.update({
        where: { id },
        data: { status: 'PUBLISHED', token: secret, publishedAt },
      })
      const exposure = async () => (await call(exhibits, { id })).items[0]
      assert(!JSON.stringify(await exposure()).includes(secret))
      assert.equal((await exposure()).linkActive, true)
      const rotation = await draft(withdraw, target(live))
      await approve(rotation.previewId)
      const rotated = await prisma.collectionExhibit.update({
        where: { id },
        data: { token: randomUUID(), updatedAt: live.updatedAt },
      })
      await commit(withdraw, rotation.previewId, true)
      assert(await isPublishedExhibitVisible(rotated, rotated.token))
      const visibility = await draft(withdraw, target(rotated))
      await approve(visibility.previewId)
      const visible = await prisma.collectionExhibit.update({
        where: { id },
        data: { accessMode: 'PUBLIC', updatedAt: live.updatedAt },
      })
      await commit(withdraw, visibility.previewId, true)
      await role('GARDENER')
      await draft(withdraw, target(visible), true)
      await role('MANAGER')
      assert(await exhibitKeyAllowed(publicationKey(visible)))
      await reviewed(withdraw, target(visible))
      assert.equal((await get()).status, 'UNPUBLISHED')
      assert.equal(await exhibitKeyAllowed(publicationKey(visible)), false)
      assert.equal(await exhibitKeyAllowed('share:' + id), true)
      // Restore only the fixture row. The local journal must still block the old publication.
      await prisma.collectionExhibit.update({
        where: { id },
        data: { status: 'PUBLISHED', revokedAt: null },
      })
      assert.equal((await exposure()).linkActive, false)
      assert.equal(await isPublishedExhibitVisible(await get()), false)
      assert.equal(
        await prisma.domainEvent.count({
          where: {
            collectionId,
            aggregateId: id,
            eventType: { in: ['exhibit.created', 'exhibit.unpublished'] },
          },
        }),
        2
      )
      assert.equal(exercised.size, 10)
      assert.equal(await count(), 2)
    } finally {
      process.chdir(original)
      await rm(root, { recursive: true, force: true })
    }
  }
)
