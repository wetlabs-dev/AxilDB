import { requestHash } from '../lib/integrations/mutations'
import { publicationKey, revokeExhibitKey } from '../lib/exhibit-revocations'
import { isPublishedExhibitVisible, publicExhibitPath } from '../lib/exhibits'
import { drainDocument } from '../lib/integrations/artifacts'
import { POST } from '../app/shared-exhibit/download/route'
import { createHash, randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { mkdir, unlink } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { prisma } from '../lib/prisma'
import { hashToken } from '../lib/auth'
import { operations } from '../lib/integrations/registry'
import { restRequest, mcpRequest } from './check-integrations-wire'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const url = new URL(process.env.DATABASE_URL || '')
assert(
  ['localhost', '127.0.0.1'].includes(url.hostname) &&
    url.port === '55445' &&
    url.pathname === '/axildb_integrations',
  'Disposable test database required'
)
process.env.NEXT_PUBLIC_APP_URL = 'https://axildb.example.test'
for (const key of [
  'AXILDB_INTEGRATION_RATE_LIMIT',
  'AXILDB_INTEGRATION_USER_RATE_LIMIT',
  'AXILDB_INTEGRATION_CLIENT_RATE_LIMIT',
  'AXILDB_INTEGRATION_INCOMING_RATE_LIMIT',
])
  process.env[key] = '10000'
const base = process.env.NEXT_PUBLIC_APP_URL
async function main() {
  const suffix = randomUUID(),
    token = `axil_${randomUUID()}`
  const user = await prisma.user.create({
    data: {
      email: `workflow-${suffix}@example.test`,
      passwordHash: 'not-a-password',
      twoFactor: {
        create: { secretCiphertext: 'test-only', enabledAt: new Date() },
      },
      emailPreference: { create: { timezone: 'America/New_York' } },
    },
  })
  const collection = await prisma.collection.create({
    data: {
      name: 'Workflow test',
      slug: `workflow-${suffix}`,
      visibility: 'PRIVATE',
      memberships: {
        create: { userId: user.id, role: 'MANAGER', status: 'ACTIVE' },
      },
    },
  })
  const other = await prisma.collection.create({
    data: { name: 'Denied', slug: `denied-${suffix}`, visibility: 'PRIVATE' },
  })
  const client = await prisma.integrationClient.create({
    data: {
      name: 'Workflow fixture',
      type: 'PERSONAL',
      maxPermissions: JSON.stringify(operations.map((o) => o.id)),
    },
  })
  const grants = Object.fromEntries(
    operations.map((o) => [
      o.id,
      [
        o.supportedScopes.includes('collection')
          ? { type: 'collection', ids: [collection.id] }
          : { type: 'self' },
      ],
    ])
  )
  const auth = await prisma.integrationAuthorization.create({
    data: {
      userId: user.id,
      clientId: client.id,
      tokenHash: hashToken(token),
      grantsJson: JSON.stringify(grants),
      expiresAt: new Date(Date.now() + 86400000),
    },
  })
  const call = async (
    path: string,
    body?: unknown,
    bearer: string | null = token
  ) => {
    const res = await restRequest(
      new Request(`${base}/api/v1/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
          'Content-Type': 'application/json',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      path.split('?')[0].split('/')
    )
    return { status: res.status, data: await res.json() }
  }
  const check = async (path: string, body: unknown, status = 200) => {
    const result = await call(path, body)
    assert.equal(result.status, status, JSON.stringify(result))
    return result.data
  }
  const setGrants = async (value: unknown) =>
    prisma.integrationAuthorization.update({
      where: { id: auth.id },
      data: { grantsJson: JSON.stringify(value) },
    })
  try {
    await prisma.integrationPolicy.upsert({
      where: { id: 'default' },
      create: { enabled: true },
      update: { enabled: true, disabledOperations: '[]' },
    })
    const type = await prisma.locationType.create({
      data: { collectionId: collection.id, name: 'Room', abbreviation: 'RM' },
    })
    const source = await prisma.location.create({
      data: {
        collectionId: collection.id,
        locationTypeId: type.id,
        name: 'Source',
        code: 'SOURCE',
      },
    })
    const definition = await prisma.plantDefinition.create({
      data: { collectionId: collection.id, genus: 'Hoya', species: 'test' },
    })
    const plants = []
    for (let i = 0; i < 3; i++)
      plants.push(
        await prisma.plantInstance.create({
          data: {
            collectionId: collection.id,
            plantId: `REL-${i}`,
            plantDefinitionId: definition.id,
            currentLocationId: source.id,
            instanceType: 'ACQUIRED',
            status: 'ACTIVE',
          },
        })
      )
    const sdk = new Client({ name: 'relational-tests', version: '1' }),
      transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
        fetch: async (input, init) => mcpRequest(new Request(input, init)),
      })
    await sdk.connect(transport)

    const collectionId = collection.id

    async function status(id:string,expected:string){
      const info=await check('mutations/previews/'+id,undefined)
      assert.equal(info.status,expected)
      const reply=await sdk.callTool({name:'mutations_preview_read',arguments:{id}})
      assert.deepEqual(reply.structuredContent,info)
      assert.deepEqual(Object.keys(info).sort(),['approvalUrl','expiresAt','operation','previewId','status'])
    }
    async function terminalStates(route:string,body:object){
      for(const state of ['denied','expired','invalidated'] as const){
        const {previewId}=await check(route,{...body,idempotencyKey:randomUUID()})
        const data=state==='denied'?{deniedAt:new Date()}:state==='expired'?{expiresAt:new Date(0)}:{stateHash:'stale'}
        await prisma.integrationMutationPreview.update({where:{id:previewId},data})
        await status(previewId,state)
      }
    }
    const target = { collectionId, plantInstanceId: plants[0].id }
    const filename = randomUUID() + '.jpg'
    await mkdir('public/uploads', { recursive: true })
    await sharp({
      create: { width: 310, height: 400, channels: 3, background: 'green' },
    })
      .jpeg()
      .withMetadata()
      .toFile('public/uploads/' + filename)
    try {
      const photo = await prisma.photo.create({
        data: {
          collectionId,
          entityId: plants[0].id,
          entityType: 'PLANT_INSTANCE',
          uploadedByUserId: user.id,
          filename,
          path: '/uploads/' + filename,
        },
      })
      const image = { ...target, photoId: photo.id }
      await check('media/image/read', image, 404)
      await prisma.photo.update({
        where: { id: photo.id },
        data: { moderationStatus: 'APPROVED' },
      })
      await check(
        'media/timeline/read',
        { ...target, collectionId: other.id },
        404
      )
      const timeline = await check('media/timeline/read', target)
      assert.equal(timeline.items[0].id, photo.id)
      assert(!JSON.stringify(timeline).includes(filename))
      const issue = await prisma.plantIssue.create({
        data: {
          plantInstanceId: target.plantInstanceId,
          title: 'Photo fixture',
          category: 'Other',
        },
      })
      const event = { kind: 'issue', id: issue.id }
      const edits = {
        ...target,
        idempotencyKey: randomUUID(),
        edits: [
          {
            photoId: photo.id,
            cover: true,
            source: 'Owner',
            details: { capturedAt: '2025-01-01T12:00:00.000Z', event },
            caption: 'First bloom',
          },
        ],
      }
      await terminalStates('media/metadata/preview',edits)
      const pending = await check('media/metadata/preview', edits)
      await status(pending.previewId,'pending')
      const apply = {
        collectionId,
        previewId: pending.previewId,
        idempotencyKey: randomUUID(),
      }
      await check('media/metadata/commit', apply, 409)
      await prisma.integrationMutationPreview.update({
        where: { id: pending.previewId },
        data: { approvedAt: new Date() },
      })
      await status(pending.previewId,'approved')
      const completed=await check('media/metadata/commit', apply)
      await status(pending.previewId,'committed')
      assert.deepEqual(await check('media/metadata/commit',apply),completed)
      assert.equal(
        (await prisma.photo.findUniqueOrThrow({ where: { collectionId, id: photo.id } }))
          .isCover,
        true
      )
      assert.equal(
        (await check('media/events/read', { ...target, event })).items[0].id,
        photo.id
      )
      assert.equal(
        (await check('media/details/read', image)).captureSource,
        'reviewed'
      )
      assert.equal(
        (await check('media/search', { collectionId })).items.length,
        1
      )
      const stale = await check('media/metadata/preview', {
        ...edits,
        idempotencyKey: randomUUID(),
      })
      await prisma.integrationMutationPreview.update({
        where: { id: stale.previewId },
        data: { approvedAt: new Date() },
      })
      await check('media/caption/update', {
        ...image,
        expectedCaption: 'First bloom',
        caption: 'Changed',
        idempotencyKey: randomUUID(),
      })
      await check(
        'media/metadata/commit',
        {
          collectionId,
          previewId: stale.previewId,
          idempotencyKey: randomUUID(),
        },
        409
      )
      await status(stale.previewId,'invalidated')
      const actual = await sdk.callTool({
        name: 'media_image_read',
        arguments: image,
      })
      assert.deepEqual(actual.structuredContent, await check('media/image/read', image))
      assert.equal(
        (actual.content as { type: string }[])[1]?.type,
        'image',
        JSON.stringify(actual).slice(0, 300)
      )
      const second = await prisma.photo.create({
        data: {
          collectionId,
          entityType: 'PLANT_INSTANCE',
          entityId: plants[0].id,
          filename,
          path: '/uploads/' + filename,
          moderationStatus: 'APPROVED',
        },
      })
      await check('media/compare/read', {
        ...target,
        photoIds: [second.id, photo.id],
      })
      await check(
        'media/compare/read',
        { ...target, photoIds: [photo.id, photo.id] },
        404
      )
      const meta = await sharp(
        Buffer.from(
          (actual.structuredContent as { data: string }).data,
          'base64'
        )
      ).metadata()
      assert(!meta.exif)
      const note = {
        ...target,
        idempotencyKey: randomUUID(),
        finding: 'Pale edge',
        recommendation: 'Check again',
        uncertainty: 'Lighting unknown',
        photoIds: [photo.id],
      }
      const saved = await check('media/suggestions/create', note)
      assert.deepEqual(await check('media/suggestions/create', note), saved)
      assert.equal(
        (await check('media/suggestions/read', target)).items[0].id,
        saved.id
      )
      assert.equal(
        (await check('media/audit/read', { collectionId, missingOnly: true }))
          .items.length,
        2
      )
      for (const kind of [
        'sitter',
        'labels',
        'inventory',
        'exhibit',
        'lineage',
        'health',
        'care',
        'dossier',
        'propagation',
      ]) {
        const args:Record<string,unknown> = {
          collectionId,
          plantInstanceIds: [plants[0].id],
          kind,
          includePhotos: kind === 'dossier',
          ...(kind === 'sitter'
            ? {
                from: new Date(Date.now() + 86400000)
                  .toISOString()
                  .slice(0, 10),
                through: new Date(Date.now() + 86400000)
                  .toISOString()
                  .slice(0, 10),
                locationIds: [source.id],
              }
            : {}),
        }
        const { previewHash } = await check('documents/report/preview', args)
        await check(
          'documents/report/generate',
          { ...args, previewHash: '0'.repeat(64) },
          409
        )
        if (kind === 'labels') {
          const queue:Record<string,unknown> = { ...args, previewHash, idempotencyKey: randomUUID() }
          const { id } = await check('documents/artifacts/queue', queue)
          assert.equal((await check('documents/artifacts/queue', queue)).id, id)
          const item = { collectionId, artifactId: id }
          await check('documents/artifacts/download', item, 409)
          await drainDocument()
          const status = await check('documents/artifacts/read', item)
          assert.equal(status.status, 'completed')
          assert.equal(
            (await check('documents/artifacts/download', item)).sha256,
            status.sha256
          )
          await setGrants({
            'documents.report.preview': [
              { type: 'resource', ids: [plants[0].id] },
            ],
            'plants.instances.read': [
              { type: 'resource', ids: [plants[0].id] },
            ],
          })
          await check('documents/artifacts/download', item,403)
          await check('documents/report/preview', args)
          await check(
            'documents/report/preview',
            { ...args, plantInstanceIds: [plants[1].id] },
            404
          )
          await setGrants(grants)
        }
        const file = await check('documents/report/generate', {
          ...args,
          previewHash,
        })
        assert(
          Buffer.from(file.data, 'base64')
            .toString()
            .startsWith(kind === 'inventory' ? 'Accession' : '%PDF')
        )
      }
      const published = { id: randomUUID(), publishedAt: new Date(), expiresAt: null,
        revokedAt: null, status: 'PUBLISHED' as const, accessMode: 'UNLISTED' as const,
        slug: 'historic', token: randomUUID() }
      const qr = publicExhibitPath(published)
      assert.equal(await isPublishedExhibitVisible(published, published.token), true)
      assert.equal(await isPublishedExhibitVisible(published, 'wrong'), false)
      await revokeExhibitKey(publicationKey(published))
      assert.equal(publicExhibitPath(published), qr)
      assert.equal(await isPublishedExhibitVisible(published, published.token), false)
      assert.equal(await isPublishedExhibitVisible({ ...published, accessMode: 'PUBLIC' }), false)
      const withoutSharing = Object.fromEntries(Object.entries(grants).filter(([id]) => !id.startsWith('documents.share.')))
      await setGrants(withoutSharing)
      await check('documents/share/preview', { collectionId, idempotencyKey: randomUUID(), plantInstanceIds: [plants[0].id], hours: 1 }, 403)
      await setGrants(grants)
      await terminalStates('documents/share/preview',{collectionId,plantInstanceIds:[plants[0].id],hours:1})
      const { previewId } = await check('documents/share/preview', {
        collectionId,
        idempotencyKey: randomUUID(),
        plantInstanceIds: [plants[0].id],
        hours: 1,
      })
      await status(previewId,'pending')
      await setGrants(withoutSharing)
      await check('mutations/previews/'+previewId,undefined,403)
      await setGrants(grants)
      const decision = { collectionId, previewId, idempotencyKey: randomUUID() }
      await check('documents/share/commit', decision, 409)
      let key = randomBytes(32).toString('hex')
      const download = () =>
        POST(
          new Request(base + '/shared-exhibit/download', {
            method: 'POST',
            headers: { authorization: 'Bearer ' + previewId + '.' + key },
          })
        )
      if (process.env.MEDIA_BROWSER === '1') {
        const { chromium } = await import('@playwright/test')
        const browser = await chromium.launch({ channel: 'chrome' })
        try {
          const origin = 'http://127.0.0.1:3105'
          const page = await browser.newPage({
            viewport: { width: 390, height: 844 },
            colorScheme: 'dark',
          })
          page.setDefaultTimeout(12000)
          const session = randomBytes(32).toString('hex')
          await prisma.session.create({
            data: {
              userId: user.id,
              tokenHash: hashToken(session),
              expiresAt: new Date(Date.now() + 3600000),
              twoFactorVerifiedAt: new Date(),
            },
          })
          await page
            .context()
            .addCookies([
              { name: 'axildb_session', value: session, url: origin },
            ])
          await page.goto(origin + '/account/integrations/review/' + previewId)
          await page.getByText('Create private link for approval').click()
          const link = await page.locator('textarea[readonly]').inputValue()
          key = link.split('.').pop()!
          assert.match(key, /^[a-f0-9]{64}$/)
          for (const box of await page.getByRole('checkbox').all())
            await box.check()
          assert(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth
            )
          )
          await page.getByRole('button', { name: 'Approve changes' }).click()
          await page
            .getByText(
              'Approved. Return to the integration to commit before expiry.'
            )
            .waitFor()
        } finally {
          await browser.close()
        }
      } else {
        const row = await prisma.integrationMutationPreview.findUniqueOrThrow({
          where: { id: previewId },
        })
        await prisma.integrationMutationPreview.update({
          where: { id: previewId },
          data: {
            approvedAt: new Date(),
            parameters: {
              ...(row.parameters as object),
              tokenHash: createHash('sha256').update(key).digest('hex'),
            },
          },
        })
      }
      assert.equal((await download()).status, 404)
      await status(previewId,'approved')
      const shared=await check('documents/share/commit', decision)
      await status(previewId,'committed')
      assert.deepEqual(await check('documents/share/commit',decision),shared)
      assert.equal((await download()).status, 200)
      if (process.env.MEDIA_BROWSER === '1') {
        const { chromium } = await import('@playwright/test')
        const recipient = await chromium.launch({ channel: 'chrome' })
        try {
          const page = await recipient.newPage()
          page.setDefaultTimeout(10000)
          await page.goto(
            'http://127.0.0.1:3105/shared-exhibit#' + previewId + '.' + key
          )
          const download = page.waitForEvent('download')
          await page.getByRole('button', { name: 'Download PDF' }).click()
          assert.equal((await download).suggestedFilename(), 'exhibit.pdf')
        } finally {
          await recipient.close()
        }
      }
      await prisma.integrationMutationPreview.update({
        where: { id: previewId },
        data: { expiresAt: new Date(0) },
      })
      assert.equal((await download()).status, 404)
      await prisma.integrationMutationPreview.update({
        where: { id: previewId },
        data: { expiresAt: new Date(Date.now() + 60000) },
      })
      const where = { id: previewId }
      const shareSnapshot = await prisma.integrationMutationPreview.findUniqueOrThrow({ where })
      const { epoch, file, digest, ...legacy } = shareSnapshot.parameters as {epoch:string,file:string,digest:string,plantInstanceIds:string[],hours:number,collectionId:string,tokenHash:string}
      const lines = (shareSnapshot.review as {summary: string[]}).summary
      const hash = requestHash([collectionId, legacy.plantInstanceIds, legacy.hours, lines])
      assert.equal(shareSnapshot.stateHash, requestHash([hash, digest, epoch]))
      await prisma.integrationMutationPreview.update({ where, data: {
        parameters: { ...legacy, file, digest, epoch: 'previous-start/123' },
        stateHash: requestHash([hash, digest, 'previous-start/123'])
      } })
      assert.equal((await download()).status, 200)
      await prisma.integrationMutationPreview.update({ where, data: {
        parameters: legacy, stateHash: hash
      } })
      assert.equal((await download()).status, 200)
      await check('documents/share/revoke', {
        ...decision,
        idempotencyKey: randomUUID(),
      })
      assert.equal((await download()).status, 404)
      // Restore the active pre-revocation database values. The URL must stay dead.
      await prisma.integrationMutationPreview.update({ where, data: {
        deniedAt: null, approvedAt: shareSnapshot.approvedAt
      } })
      assert.equal((await download()).status, 404)
      await setGrants({
        ...grants,
        'media.timeline.read': [{ type: 'collection', ids: [other.id] }],
      })
      await check('media/image/read', image, 404)
      await sdk.close()
      console.log('Visual records passed')
    } finally {
      await unlink('public/uploads/' + filename)
    }
  } finally {
    await prisma.integrationMutationReceipt.deleteMany({
      where: { authorizationId: auth.id },
    })
    await prisma.integrationMutationPreview.deleteMany({
      where: { authorizationId: auth.id },
    })
    await prisma.integrationClient.delete({ where: { id: client.id } })
    await prisma.user.update({
      where: { id: user.id },
      data: { disabledAt: new Date() },
    })
  }
}
main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
