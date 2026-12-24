import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { hashToken } from '../lib/auth'
import { operations } from '../lib/integrations/registry'
import { runFixture } from './check-integrations-care-fixture'
runFixture(
  async ({
    user,
    collectionId,
    def,
    plant,
    auth,
    grants,
    prisma: db,
    call,
    draft,
    approve,
    commit,
    reviewed,
    target,
    exercised,
  }) => {
    const prefix = 'plants.identity.',
      profile = prefix + 'profile',
      evidence = prefix + 'registration',
      linked = prefix + 'reidentify',
      details = prefix + 'details.read'
    const change = (permission: string) =>
      db.integrationAuthorization.update({
        where: { id: auth.id },
        data: { grantsJson: JSON.stringify({ ...grants, [permission]: undefined }) },
      })
    const authority = await db.taxonomicAuthority.create({
      data: {
        collectionId,
        name: 'Local body',
        scopeRules: { create: { rank: 'FAMILY', taxonName: 'Apocynaceae' } },
      },
    })
    const fields = {
      genus: 'Hoya',
      species: 'PUBICALYX',
      cultivarName: 'Example',
      placement: { family: 'Apocynaceae', order: 'Gentianales' },
      aliases: [
        { name: 'Wax sample', aliasType: 'COMMON_NAME', confidence: 'PROBABLE', source: 'Catalogue' },
      ],
      powoUrl: 'https://example.org/ref',
    }
    await draft(profile, { fields: { ...fields, powoUrl: 'javascript:alert(1)' } }, true)
    await draft(
      profile,
      { fields: { ...fields, provisionalTaxon: 'Unclear', confidence: 'CONFIRMED' } },
      true
    )
    const { previewId } = await draft(profile, { fields })
    await commit(profile, previewId, true)
    if (process.env.VIB_BROWSER === '1') {
      const { chromium } = await import('@playwright/test')
      const secret = randomUUID()
      await db.session.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(secret),
          expiresAt: new Date(Date.now() + 3600000),
          twoFactorVerifiedAt: new Date(),
        },
      })
      const browser = await chromium.launch({ channel: 'chrome', headless: true })
      try {
        const context = await browser.newContext()
        const origin = 'http://localhost:3105'
        await context.addCookies([{ name: 'axildb_session', value: secret, url: origin }])
        const page = await context.newPage()
        await page.goto(origin + '/account/integrations/review/' + previewId)
        assert((await page.locator('body').innerText()).includes('Apocynaceae'))
        await page.check('[name=completed]')
        await page.check('[name=warnings]')
        const button = page.getByRole('button', { name: 'Approve changes' })
        await button.click()
        await page.waitForURL(/approved=1/)
      } finally {
        await browser.close()
      }
    } else await approve(previewId)
    const { id } = await commit(profile, previewId)
    const read = () => call(details, { id })
    const current = () => db.plantDefinition.findUniqueOrThrow({ where: { id } })
    const stamp = async () => target(await current())
    const first = await read()
    assert.equal(first.authorityId, authority.id)
    assert.equal(first.placement.family, 'Apocynaceae')
    assert.equal((await current()).species, 'pubicalyx')
    const alias = first.aliases[0]
    await draft(
      profile,
      { target: target(def), fields: { aliases: [{ ...fields.aliases[0], name: 'wax sample' }] } },
      true
    )
    const update = {
      target: await stamp(),
      fields: {
        placement: { family: null },
        retireAliases: [{ id: alias.id, expectedUpdatedAt: alias.updatedAt, name: alias.name }],
        confidence: 'PROBABLE',
        powoUrl: null,
      },
    }
    const stale = await draft(profile, update)
    await approve(stale.previewId)
    await db.plantAlias.update({ where: { id: alias.id }, data: { source: 'New evidence' } })
    await commit(profile, stale.previewId, true)
    assert.equal((await read()).aliases.length, 1)
    update.fields.retireAliases[0].expectedUpdatedAt = (await read()).aliases[0].updatedAt
    await reviewed(profile, update)
    assert.equal((await read()).aliases.length, 0)
    assert.equal((await read()).placement.order, 'Gentianales')
    assert.equal((await read()).automaticAuthorityId, null)
    assert.equal((await current()).powoUrl, null)
    assert.equal((await current()).confidence, 'PROBABLE')
    await draft(profile, update, true)
    const record = {
      registrationRequired: true,
      registrationStatus: 'REPORTED_REGISTRATION',
      registrationDate: '2025-06-15',
      registrationApplicationDate: '2025-05-05',
      cultivarAccepted: true,
      officialCultivarName: 'Example',
      registrationPublicationReference: 'Local bulletin 5',
      cultivarRegistrationNumber: 'TEST-01',
    }
    await draft(
      evidence,
      { ...(await stamp()), evidence: { ...record, registrationDate: '2025-01-01' } },
      true
    )
    await draft(
      evidence,
      { ...(await stamp()), evidence: { ...record, registrationPublicationReference: null } },
      true
    )
    await draft(
      evidence,
      {
        ...(await stamp()),
        evidence: { ...record, registrationPublicationReference: 'javascript:alert(1)' },
      },
      true
    )
    await reviewed(evidence, { ...(await stamp()), evidence: record })
    assert.deepEqual((await read()).evidence, record)
    await draft(profile, { target: await stamp(), fields: { species: 'different' } }, true)
    await reviewed(evidence, { ...(await stamp()), evidence: first.evidence })
    assert.deepEqual((await read()).evidence, first.evidence)
    await db.plantDefinition.update({ where: { id }, data: { registrationStatus: 'REGISTERED' } })
    await draft(evidence, { ...(await stamp()), evidence: first.evidence }, true)
    const protectedDef = await db.plantDefinition.create({ data: { genus: 'Sealed', isValidated: true } })
    await call(details, { id: protectedDef.id }, true)
    await draft(profile, { target: target(protectedDef), fields: { confidence: 'CONFIRMED' } }, true)
    const manual = await db.plantDefinition.update({
      where: { id: def.id },
      data: {
        taxonomicAuthoritySource: 'MANUAL',
        taxonomicAuthorityId: authority.id,
        taxonomicPlacementJson: { FAMILY: 'Old', subtribe: 'Preserve' },
      },
    })
    await reviewed(profile, { target: target(manual), fields: { placement: { family: 'New' } } })
    const refreshed = await db.plantDefinition.findUniqueOrThrow({ where: { id: def.id } })
    assert.equal(refreshed.taxonomicAuthorityId, authority.id)
    assert.deepEqual(refreshed.taxonomicPlacementJson, { family: 'New', subtribe: 'Preserve' })
    const event = await db.propagationEvent.create({
      data: {
        collectionId,
        method: 'CUTTING',
        date: new Date(),
        parents: { create: { parentPlantInstanceId: plant.id, parentRole: 'MOTHER' } },
      },
    })
    const child = await db.plantInstance.create({
      data: { collectionId, plantDefinitionId: def.id, plantId: randomUUID(), instanceType: 'CUTTING' },
    })
    const link = { propagationEventId: event.id, childPlantInstanceId: child.id }
    const identity = { ...target(plant), previousDefinitionId: def.id, definitionId: id }
    await draft('plants.identity', identity, true)
    const before = await draft(linked, identity)
    await approve(before.previewId)
    await db.propagationChild.create({ data: link })
    await commit(linked, before.previewId, true)
    const cycle = await db.propagationChild.create({ data: { ...link, childPlantInstanceId: plant.id } })
    await draft(linked, identity, true)
    await db.propagationChild.delete({ where: { id: cycle.id } })
    const historical = await db.plantInstance.create({
      data: {
        collectionId,
        plantDefinitionId: def.id,
        plantId: randomUUID(),
        instanceType: 'MOTHER',
        status: 'HISTORICAL_CONSTITUENT',
      },
    })
    await db.plantInstanceMerge.create({
      data: {
        collectionId,
        survivingPlantInstanceId: plant.id,
        mergeDate: new Date(),
        reason: 'Test history',
        constituents: {
          create: {
            plantInstanceId: historical.id,
            originalSnapshotJson: { plantId: historical.plantId },
            originalPlantId: historical.plantId,
          },
        },
      },
    })
    await draft(linked, { ...identity, ...target(historical) }, true)
    const revoked = await draft(linked, identity)
    await approve(revoked.previewId)
    await change('protocols.progress.read')
    await commit(linked, revoked.previewId, true)
    await change('')
    assert.equal(
      (await db.plantInstance.findUniqueOrThrow({ where: { id: plant.id } })).plantDefinitionId,
      def.id
    )
    await reviewed(linked, identity)
    const after = await db.plantInstance.findUniqueOrThrow({ where: { id: plant.id } })
    assert.deepEqual(await db.plantInstance.findUnique({ where: { id: historical.id } }), historical)
    assert.equal(after.plantId, plant.plantId)
    assert.equal(after.plantDefinitionId, id)
    assert.equal(
      (await db.plantInstance.findUniqueOrThrow({ where: { id: child.id } })).plantDefinitionId,
      def.id
    )
    const history = await db.auditLog.findFirstOrThrow({
      where: { collectionId, entityType: 'PLANT_INSTANCE', entityId: plant.id, summary: linked },
    })
    assert.equal(JSON.parse(history.metadata!).identification.previous, 'Hoya carnosa')
    assert.equal(JSON.parse(history.metadata!).before.definitionId, def.id)
    assert.equal(JSON.parse(history.metadata!).after.definitionId, id)
    await change('collection.authorities.read')
    await call(details, { id }, true)
    const expected = operations
      .filter((o) => o.id.startsWith(prefix) && o.id.split('.').length === 4)
      .map((o) => o.id)
    assert.deepEqual([...exercised].sort(), expected.sort())
  }
)
