import { PrismaClient } from '@prisma/client'
import {
  ensureAiCuratorSettings,
  processAiCuratorWake,
} from '../lib/ai-curator'
import { configureWatch, watchCycle, savedWatch } from '../lib/collection-watch'
import { approveCadenceProposal } from '../lib/cadence-research'
import { decide } from '../lib/collection-intelligence'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { prisma } from '../lib/prisma'
import { hashToken } from '../lib/auth'
import { operations } from '../lib/integrations/registry'
import { restRequest } from '../lib/integrations/rest'
import { mcpRequest } from '../lib/integrations/mcp'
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
  process.env[key] = '100000'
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
    const query = '?collectionId=' + collectionId
    const start = performance.now()
    for (const name of [
      'summary',
      'patterns',
      'inspections',
      'history',
      'attention',
      'workload',
      'environment',
      'acquisitions',
      'curator',
      'recommendations',
    ]) {
      const route = 'intelligence/' + name + '/read'
      const data = await check(route + query, undefined)
      if (name === 'summary') assert.equal(data.metrics[0].count, 3)
      if (name === 'attention') assert.equal(data.metrics[0].count, 3)
      await check(route + '?collectionId=' + other.id, undefined, 404)
    }
    console.log(
      'Ten reports and scope checks in ms',
      Math.round(performance.now() - start)
    )
    const result = await sdk.callTool({
      name: 'intelligence_summary_read',
      arguments: { collectionId },
    })
    assert(!result.isError, JSON.stringify(result))
    const change = async (kind: string, params: Record<string, unknown>) => {
      const base = 'intelligence/' + kind
      const preview = await check(base + '/preview', {
        collectionId,
        ...params,
        idempotencyKey: randomUUID(),
      })
      const payload = {
        collectionId,
        previewId: preview.previewId,
        idempotencyKey: randomUUID(),
      }
      await check(base + '/commit', payload, 409)
      if (process.env.TEST_APPROVAL_BROWSER === '1' && kind === 'cadences') {
        const { chromium } = await import('@playwright/test')
        const browser = await chromium.launch({ channel: 'chrome' })
        const session = randomUUID()
        const url = 'http://127.0.0.1:3105'
        try {
          await prisma.session.create({
            data: {
              userId: user.id,
              tokenHash: hashToken(session),
              expiresAt: new Date(Date.now() + 60000),
              twoFactorVerifiedAt: new Date(),
            },
          })
          const page = await browser.newPage()
          await page
            .context()
            .addCookies([{ name: 'axildb_session', value: session, url }])
          await page.goto(
            url + '/account/integrations/review/' + preview.previewId
          )
          await page.locator('[name=completed]').check({ timeout: 8000 })
          await page.locator('[name=warnings]').check()
          await page.getByRole('button', { name: 'Approve changes' }).click()
          await page
            .getByText(
              'Approved. Return to the integration to commit before expiry.'
            )
            .waitFor({ timeout: 8000 })
          console.log('Browser approval of exact research preview passed')
        } finally {
          await browser.close()
        }
      } else
        await prisma.integrationMutationPreview.update({
          where: { id: preview.previewId },
          data: { approvedAt: new Date() },
        })
      const receipt = await check(base + '/commit', payload)
      assert.deepEqual(receipt, await check(base + '/commit', payload))
      return receipt.id as string
    }
    const profileId = await change('profiles', {
      name: 'Weekly review',
      health: 7,
      healthUnit: 'DAY',
      pest: 7,
      pestUnit: 'DAY',
      coordinate: true,
      archived: false,
    })
    await change('overrides', {
      plantInstanceId: plants[0].id,
      activity: 'PEST_INSPECTION',
      change: 'SET',
      unit: 'DAY',
      interval: 5,
    })
    const assignment = await check('care/inspections/assign/preview', {
      collectionId,
      plantInstanceIds: [plants[0].id],
      profileId,
      overridePolicy: 'CLEAR',
      idempotencyKey: randomUUID(),
    })
    await prisma.integrationMutationPreview.update({
      where: { id: assignment.previewId },
      data: { approvedAt: new Date() },
    })
    await check('care/inspections/assign/commit', {
      previewId: assignment.previewId,
      idempotencyKey: randomUUID(),
    })
    assert.equal(
      await prisma.plantInstanceCareCadenceOverride.count({
        where: { plantInstanceId: plants[0].id },
      }),
      0
    )
    await change('locations', {
      locationId: source.id,
      dimension: 'humidity',
      min: 30,
      max: 40,
      evidence: 'Fixture measurements',
    })
    await change('guides', {
      definitionId: definition.id,
      dimension: 'humidity',
      min: 60,
      max: 80,
      evidence: 'Fixture ranges',
    })
    const report = await check(
      'intelligence/environment/read' + query,
      undefined
    )
    const detail =
      'intelligence/details/read' +
      query +
      '&metric=humidity&result=affected&limit=2&fingerprint=' +
      report.fingerprint
    const found = await check(detail, undefined)
    assert.equal(found.total, 3)
    assert.equal(found.hasMore, true)
    assert.deepEqual(found.items[0].observed, [30, 40])
    await check('intelligence/pests/record', {
      collectionId,
      locationId: source.id,
      pest: 'Fungus gnats',
      evidence: 'Seen in this area',
      observedAt: new Date().toISOString(),
      observed: true,
      idempotencyKey: randomUUID(),
    })
    assert.equal(
      (
        await check(
          'intelligence/pests/read' + query + '&locationId=' + source.id,
          undefined
        )
      ).items.length,
      1
    )
    assert.equal(
      await prisma.plantIssue.count({ where: { plant: { collectionId } } }),
      0
    )
    await prisma.$transaction((tx) =>
      configureWatch(tx, collectionId, user.id, 'WEEKLY')
    )
    const now = Date.now()
    for (const [index, missing] of [0, 0, 1, -1].entries()) {
      await prisma.plantInstance.updateMany({
        where: { collectionId },
        data: { currentLocationId: source.id },
      })
      if (missing >= 0)
        await prisma.plantInstance.update({
          where: { id: plants[missing].id },
          data: { currentLocationId: null },
        })
      await prisma.$transaction((tx) =>
        watchCycle(tx, new Date(now + index * 8 * 86400000))
      )
      assert.equal(
        (await savedWatch(prisma, collectionId, user.id))?.revision,
        [1, 1, 2, 3][index]
      )
      if (!index) await check(detail, undefined, 409)
    }
    assert.equal(
      await prisma.plantCareEvent.count({
        where: { plantInstanceId: plants[0].id },
      }),
      0
    )
    const body = {
      collectionId,
      definitionId: definition.id,
      topic: 'CARE',
      title: 'Check light',
      reason: 'Check actual light',
      evidence: 'Observed shade',
      confidence: 0.6,
      idempotencyKey: randomUUID(),
    }
    const submit = 'intelligence/recommendations/submit'
    const advice = await check(submit, body)
    assert.equal(advice.status, 'REVIEW')
    assert.deepEqual(await check(submit, body), advice)
    await check(submit, { ...body, reason: 'Changed reason' }, 409)
    assert.equal(
      (await check(submit, { ...body, idempotencyKey: randomUUID() }))
        .duplicate,
      true
    )
    assert.equal(
      (
        await check(submit, {
          ...body,
          idempotencyKey: randomUUID(),
          reason: 'Different assessment',
        })
      ).possibleConflict,
      true
    )
    await check(submit, { ...body, source: 'javascript:bad' }, 400)
    const item = (
      await check('intelligence/recommendations/read' + query, undefined)
    ).items.find((x: { id: string }) => x.id === advice.id)
    await prisma.$transaction((tx) =>
      decide(tx, collectionId, user.id, item.id, item.updatedAt, 'ACCEPTED')
    )
    await assert.rejects(
      prisma.$transaction((tx) =>
        decide(tx, collectionId, user.id, item.id, item.updatedAt, 'DISMISSED')
      )
    )
    const cadence = { activity: 'GENERAL_INSPECTION', interval: 7, unit: 'DAY' }
    const proposed = await check(submit, {
      ...body,
      cadence,
      idempotencyKey: randomUUID(),
    })
    const duplicate = await check(submit, {
      ...body,
      cadence,
      title: 'Equivalent',
      evidence: 'Second observation',
      idempotencyKey: randomUUID(),
    })
    assert.equal(proposed.id, duplicate.id)
    const find = async () =>
      (
        await check('intelligence/recommendations/read' + query, undefined)
      ).items.find((x: { id: string }) => x.id === proposed.id)
    assert.deepEqual((await find()).corroboration, ['Second observation'])
    for (const decision of ['ACCEPTED', 'PREPARE']) {
      const current = await find()
      await prisma.$transaction((tx) =>
        decide(
          tx,
          collectionId,
          user.id,
          current.id,
          current.updatedAt,
          decision
        )
      )
    }
    const proposal = await prisma.careCadenceProposal.findUniqueOrThrow({
      where: { recoveryKey: 'advice:' + proposed.id },
    })
    assert.equal(proposal.status, 'PENDING')
    assert.equal(
      await prisma.plantDefinitionCareCadence.count({
        where: { plantDefinitionId: definition.id },
      }),
      0
    )
    assert.equal(
      await approveCadenceProposal(prisma, proposal.id, user.id),
      'APPROVED'
    )
    assert.equal((await find()).implementation, 'APPROVED')
    assert.equal(
      (await check('intelligence/inspections/read' + query, undefined))
        .metrics[0].count,
      3
    )
    const request = {
      collectionId,
      definitionId: definition.id,
      question: 'IDENTITY',
      evidence: 'Local label',
      idempotencyKey: randomUUID(),
    }
    await check('intelligence/research/request', request)
    assert.equal(
      await prisma.aiCuratorJob.count({ where: { collectionId } }),
      0
    )
    await check('intelligence/monitor/configure', {
      collectionId,
      threshold: 1,
      enabled: true,
      idempotencyKey: randomUUID(),
    })
    for (const changed of [true, false])
      assert.equal(
        (
          await check('intelligence/monitor/run', {
            collectionId,
            idempotencyKey: randomUUID(),
          })
        ).changed,
        changed
      )
    if (process.env.INTELLIGENCE_RESTRICTED) {
      const workerUrl = new URL(process.env.DATABASE_URL!)
      workerUrl.username = 'axil_worker'
      const worker = new PrismaClient({ datasourceUrl: workerUrl.href })
      const old = globalThis.fetch
      const originalKey = process.env.OPENAI_API_KEY
      try {
        await ensureAiCuratorSettings(prisma)
        await prisma.aiCuratorSettings.update({
          where: { id: 'global' },
          data: { enabled: true, concurrency: 1 },
        })
        await prisma.collection.update({
          where: { id: collectionId },
          data: { aiCuratorEnabled: true, aiFeaturesEnabled: true },
        })
        const jobId = await change('cadences', {
          definitionId: definition.id,
          kind: 'MISSING_CADENCES',
        })
        await prisma.aiCuratorJob.update({
          where: { id: jobId },
          data: { priority: 100000 },
        })
        await worker.$transaction((tx) =>
          watchCycle(tx, new Date(Date.now() + 40 * 86400000))
        )
        process.env.OPENAI_API_KEY = 'fixture'
        let calls = 0
        globalThis.fetch = async () => {
          calls++
          const careCadenceRecommendations = [
            'WATERING',
            'FERTILIZING',
            'REPOTTING',
            'PEST_INSPECTION',
            'GENERAL_INSPECTION',
            'PRUNING',
          ].map((activity) => ({
            activity,
            confidence: 'LOW',
            rationale: 'Limited fixture evidence for an initial review.',
            applicability:
              activity === 'PEST_INSPECTION'
                ? 'RECOMMENDED'
                : 'INSUFFICIENT_INFORMATION',
            recommendedInterval: activity === 'PEST_INSPECTION' ? 7 : null,
            recommendedUnit: activity === 'PEST_INSPECTION' ? 'DAY' : null,
            sourceReferences: [
              { title: 'Example', url: 'https://example.org/reference' },
            ],
          }))
          return new Response(
            JSON.stringify({
              status: 'completed',
              output_text: JSON.stringify({
                suggestedValue: { careCadenceRecommendations },
                confidence: 0.5,
                reasoning: 'Review evidence.',
              }),
              usage: { input_tokens: 100, output_tokens: 500 },
            })
          )
        }
        console.log((await processAiCuratorWake(worker)).summary)
        const job = await prisma.aiCuratorJob.findUniqueOrThrow({
          where: { id: jobId },
        })
        assert.equal(
          job.status,
          'COMPLETED',
          job.blockingReason ?? 'Job incomplete'
        )
        assert.equal(calls, 1)
        globalThis.fetch = old
        const status = await check(
          'intelligence/curator/read' + query,
          undefined
        )
        assert(
          status.jobs.find((j: { id: string }) => j.id === jobId).proposals
            .length > 0
        )
        console.log(
          'Restricted worker schedule, provider execution and result retrieval passed'
        )
      } finally {
        globalThis.fetch = old
        if (originalKey === undefined) delete process.env.OPENAI_API_KEY
        else process.env.OPENAI_API_KEY = originalKey
        await worker.$disconnect()
      }
    }
    await setGrants({ ...grants, 'care.issues.read': [] })
    await check('intelligence/attention/read' + query, undefined, 403)
    await sdk.close()
    console.log('Intelligence checks passed')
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
