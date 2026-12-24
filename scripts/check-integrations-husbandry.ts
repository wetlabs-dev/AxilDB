import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runFixture } from './check-integrations-care-fixture'

runFixture(
  async ({
    prisma,
    auth,
    grants,
    collectionId,
    def,
    plant,
    call,
    draft,
    approve,
    commit,
    reviewed,
    target,
  }) => {
    const plantInstanceId = plant.id
    const definitionId = def.id
    const currentDefinition = async () =>
      target(
        await prisma.plantDefinition.findUniqueOrThrow({
          where: { collectionId, id: definitionId },
        })
      )
    const currentPlant = async () =>
      target(
        await prisma.plantInstance.findUniqueOrThrow({
          where: { collectionId, id: plantInstanceId },
        })
      )
    const guidance = () => call('care.guidance.read', { plantInstanceId, definitionId })
    const foreign = await prisma.collection.create({
      data: {
        name: 'Other collection',
        visibility: 'PRIVATE',
        slug: randomUUID(),
      },
    })
    const outside = await prisma.plantDefinition.create({
      data: { collectionId: foreign.id, genus: 'Hoya', species: 'bella' },
    })
    const excluded = await prisma.plantInstance.create({
      data: {
        collectionId: foreign.id,
        plantDefinitionId: outside.id,
        plantId: randomUUID(),
        instanceType: 'MOTHER',
      },
    })
    const edits = [
      { field: 'summaryCare', value: 'Check leaves weekly' },
      { field: 'environmentAvoidDrafts', value: false },
      { field: 'environmentHumidityMinPercent', value: 0 },
    ]
    await draft(
      'care.guidance.edit',
      {
        ...target(def),
        edits: [{ field: 'environmentHumidityMinPercent', value: -1 }],
      },
      true
    )
    await reviewed('care.guidance.edit', { ...target(def), edits })
    const field = (values: { field: string; value: unknown }[], key: string) =>
      values.find((v) => v.field === key)?.value
    const local = (await guidance()).local
    assert.equal(field(local.values, 'environmentAvoidDrafts'), false)
    assert.equal(field(local.values, 'environmentHumidityMinPercent'), 0)
    await reviewed('care.guidance.override', {
      ...(await currentPlant()),
      edits: [{ field: 'summaryCare', value: 'Accession guidance' }],
    })
    assert.equal(field((await guidance()).override.values, 'summaryCare'), 'Accession guidance')
    await reviewed('care.guidance.override', {
      ...(await currentPlant()),
      edits: [{ field: 'summaryCare', value: null }],
    })
    await reviewed('care.guidance.retire', await currentPlant())
    assert.equal((await guidance()).override, null)
    const source = await prisma.plantDefinition.create({
      data: { collectionId, genus: 'Hoya', species: 'australis' },
    })
    await reviewed('care.guidance.edit', {
      ...target(source),
      edits: [{ field: 'summaryCare', value: 'Source guidance' }],
    })
    await draft('care.guidance.link', { ...(await currentDefinition()), sourceId: outside.id }, true)
    const stale = await draft('care.guidance.link', {
      ...(await currentDefinition()),
      sourceId: source.id,
    })
    await approve(stale.previewId)
    await prisma.plantHusbandryGuide.update({
      where: { plantDefinitionId: source.id },
      data: { summaryCare: 'Changed source' },
    })
    await commit('care.guidance.link', stale.previewId, true)
    const link = async () =>
      reviewed('care.guidance.link', {
        ...(await currentDefinition()),
        sourceId: source.id,
      })
    await link()
    assert.equal((await guidance()).sourceId, source.id)
    await draft('care.guidance.edit', { ...(await currentDefinition()), edits }, true)
    await reviewed('care.guidance.restore', await currentDefinition())
    assert.equal(field((await guidance()).local.values, 'summaryCare'), 'Check leaves weekly')
    await link()
    await reviewed('care.guidance.fork', await currentDefinition())
    assert.equal((await guidance()).sourceId, null)
    assert.equal(field((await guidance()).local.values, 'summaryCare'), 'Changed source')
    const recipe = await prisma.fertilizerRecipe.create({
      data: { collectionId, name: 'Fixture fertilizer', frequencyDays: 12 },
    })
    const assignment = async (recipeId: string | null) =>
      reviewed('care.fertilizer.default', {
        ...(await currentDefinition()),
        recipeId,
      })
    await assignment(recipe.id)
    assert.equal((await guidance()).assignment.recipeId, recipe.id)
    await prisma.plantHusbandryGuide.update({
      where: { plantDefinitionId: definitionId },
      data: { fertilizationCadenceDays: 18 },
    })
    for (const paused of [true, false]) {
      await reviewed('care.fertilizer.shared', {
        ...(await currentDefinition()),
        paused,
        clearLegacyInterval: !paused,
      })
      assert.equal((await guidance()).local.cadenceDays, paused ? 18 : null)
      assert.equal((await guidance()).local.paused, paused)
    }
    for (const paused of [true, false]) {
      await reviewed('care.fertilizer.pause', {
        ...(await currentPlant()),
        paused,
      })
      assert.equal((await guidance()).assignment.paused, paused)
    }
    await assignment(null)
    assert.equal((await guidance()).assignment.recipeId, null)
    await prisma.fertilizerRecipe.update({
      where: { id: recipe.id },
      data: { active: false },
    })
    await draft('care.fertilizer.default', { ...(await currentDefinition()), recipeId: recipe.id }, true)

    const dueAt = new Date(Date.now() + 86400000 * 7).toISOString()
    const reminder = {
      plantInstanceId,
      title: 'Review roots',
      category: 'PLANT_CHECK_IN',
      dueAt,
      rrule: 'FREQ=WEEKLY',
    }
    const other = await prisma.user.create({
      data: { email: randomUUID() + '@example.test', passwordHash: 'disabled' },
    })
    const privateReminder = await prisma.reminder.create({
      data: { collectionId, title: 'Private', userId: other.id, dueAt },
    })
    await call('care.personal.history', { id: privateReminder.id }, true)
    await draft('care.personal.control', { ...target(privateReminder), action: 'CANCEL' }, true)
    await draft('care.personal.create', { ...reminder, plantInstanceId: excluded.id }, true)
    const { id } = await reviewed('care.personal.create', reminder)
    const reminders = await call('care.personal.read', {})
    assert.deepEqual(
      reminders.items.map((row: { id: string }) => row.id),
      [id]
    )
    assert.equal((await call('care.personal.history', { id })).items.length, 0)
    const own = () => prisma.reminder.findUniqueOrThrow({ where: { collectionId, id } })
    const control = async (action: string) =>
      reviewed('care.personal.control', { ...target(await own()), action })
    await control('PAUSE')
    assert((await own()).pausedAt)
    await control('RESUME')
    assert.equal((await own()).pausedAt, null)
    await control('CANCEL')
    assert.equal((await own()).completedAt, null)
    assert.equal((await own()).nextSendAt, null)
    assert.equal((await call('care.personal.read', { id })).items[0].status, 'CANCELLED')
    await draft('care.personal.control', { ...target(await own()), action: 'RESUME' }, true)
    const once = await reviewed('care.personal.create', {
      title: 'General',
      category: 'GENERAL',
      dueAt,
    })
    await reviewed('care.personal.control', {
      ...target(await prisma.reminder.findUniqueOrThrow({ where: { collectionId, id: once.id } })),
      action: 'COMPLETE',
    })
    assert((await prisma.reminder.findUniqueOrThrow({ where: { collectionId, id: once.id } })).completedAt)
    await draft('care.notifications.edit', { settings: { quietHoursStart: '22:15' } }, true)
    await reviewed('care.notifications.edit', {
      settings: {
        generalReminders: false,
        plantCheckInReminders: true,
        quietHoursStart: '22:15',
        quietHoursEnd: '07:00',
      },
    })
    const preferences = () => call('care.notifications.read', { plantInstanceId })
    assert.equal((await preferences()).settings.generalReminders, false)
    await draft('care.notifications.follow', { plantInstanceId: excluded.id, following: true }, true)
    for (const following of [true, false]) {
      await reviewed('care.notifications.follow', {
        plantInstanceId,
        following,
      })
      assert.equal((await preferences()).following, following)
    }

    const window = (startMonth: number, isActive = true) =>
      prisma.repottingWindow.create({
        data: {
          name: randomUUID(),
          isActive,
          startMonth,
          startDay: 1,
          endMonth: startMonth,
          endDay: 25,
        },
      })
    const first = await window(2),
      second = await window(4),
      inactive = await window(7, false)
    const year = new Date().getUTCFullYear() + 1
    await draft(
      'care.repot.defaults',
      { ...(await currentDefinition()), primary: inactive.id, alternate: null },
      true
    )
    await reviewed('care.repot.defaults', {
      ...(await currentDefinition()),
      primary: first.id,
      alternate: second.id,
    })
    const windows = () => call('care.repot.windows', { id: plantInstanceId })
    assert.equal((await windows()).alternate, second.id)
    const enqueue = async () =>
      reviewed('care.repot.queue', {
        ...(await currentPlant()),
        action: 'QUEUE',
        windowId: first.id,
        year,
      })
    await enqueue()
    const queued = () =>
      prisma.repottingQueueItem.findFirstOrThrow({
        where: { plantInstanceId, status: 'QUEUED' },
      })
    await reviewed('care.repot.queue', {
      ...(await currentPlant()),
      action: 'RESCHEDULE',
      windowId: second.id,
      year,
      queueItem: target(await queued()),
    })
    assert.equal((await queued()).repottingWindowId, second.id)
    await reviewed('care.repot.queue', {
      ...(await currentPlant()),
      action: 'CANCEL',
      queueItem: target(await queued()),
    })
    assert.equal((await windows()).queue.length, 0)
    const mode = (mode: string, effectiveDate: string) => ({
      mode,
      effectiveDate,
    })
    await draft('care.substrate.assign', { ...target(excluded), ...mode('UNKNOWN', '2024-01-01') }, true)
    await draft('care.substrate.assign', { ...(await currentPlant()), ...mode('RECIPE', '2024-01-01') }, true)
    await reviewed('care.substrate.assign', {
      ...(await currentPlant()),
      ...mode('UNKNOWN', '2024-01-01'),
    })
    await reviewed('care.substrate.assign', {
      ...(await currentPlant()),
      ...mode('NO_SUBSTRATE', '2024-01-02'),
    })
    const where = { collectionId, plantInstanceId }
    const history = await prisma.plantSubstrateHistory.findMany({
      where,
      orderBy: { changedAt: 'asc' },
    })
    assert.deepEqual(
      history.map((row) => row.newMode),
      ['UNKNOWN', 'NO_SUBSTRATE']
    )
    assert(history.every((row) => !row.repottingCareEventId))
    assert.equal(await prisma.plantCareEvent.count({ where: { collectionId } }), 0)
    const component = await prisma.substrateComponent.create({
      data: { collectionId, name: 'Bark', slug: randomUUID() },
    })
    const mix = await prisma.substrateRecipe.create({
      data: { collectionId, name: 'Bark mix', slug: randomUUID() },
    })
    const version = await prisma.substrateRecipeVersion.create({
      data: {
        collectionId,
        versionNumber: 1,
        substrateRecipeId: mix.id,
        status: 'ACTIVE',
        totalPercent: 100,
      },
    })
    await prisma.substrateRecipeComponent.create({
      data: {
        collectionId,
        substrateComponentId: component.id,
        substrateRecipeVersionId: version.id,
        percentByVolume: 100,
      },
    })
    const recipeAssignment = {
      ...(await currentPlant()),
      ...mode('RECIPE', '2024-01-04'),
      recipeVersionId: version.id,
    }
    await draft('care.substrate.assign', recipeAssignment, true)
    await prisma.substrateRecipe.update({
      where: { id: mix.id },
      data: { activeVersionId: version.id },
    })
    await reviewed('care.substrate.assign', recipeAssignment)
    const received = await reviewed('care.substrate.assign', {
      ...(await currentPlant()),
      ...mode('RECEIVED_SUBSTRATE', '2024-01-05'),
      description: 'Original medium',
    })
    assert.equal(
      (
        await prisma.plantSubstrateHistory.findUniqueOrThrow({
          where: { id: received.id },
        })
      ).previousRecipeVersionId,
      version.id
    )
    const companion = await prisma.plantInstance.create({
      data: {
        collectionId,
        plantDefinitionId: definitionId,
        plantId: randomUUID(),
        instanceType: 'MOTHER',
      },
    })
    const report = {
      mode: 'CUSTOM_UNKNOWN',
      description: 'Bark and moss',
      performedDate: '2024-02-05',
      plants: [await currentPlant(), target(companion)],
    }
    await draft('care.repot.report', { ...report, plants: [await currentPlant(), target(excluded)] }, true)
    await prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: {
        grantsJson: JSON.stringify({
          ...grants,
          'plants.instances.read': [{ type: 'resource', ids: [plantInstanceId] }],
        }),
      },
    })
    await draft('care.repot.report', report, true)
    await prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(grants) },
    })
    const confirmation = await draft('care.repot.report', report)
    await approve(confirmation.previewId)
    await enqueue()
    await commit('care.repot.report', confirmation.previewId, true)
    assert.equal(await prisma.plantCareEvent.count({ where: { collectionId } }), 0)
    await reviewed('care.repot.report', report)
    assert.equal(
      await prisma.plantCareEvent.count({
        where: { collectionId, eventType: 'REPOTTED' },
      }),
      2
    )
    assert.equal(
      await prisma.plantSubstrateHistory.count({
        where: { collectionId, repottingCareEventId: { not: null } },
      }),
      2
    )
    assert.equal((await windows()).queue.length, 0)
    await draft('care.repot.report', report, true)
  }
)
