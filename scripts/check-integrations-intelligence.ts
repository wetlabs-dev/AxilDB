import { ensureStarterSubstrates } from '../lib/substrates'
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
    const plants: import('@prisma/client').PlantInstance[] = []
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
      const base = kind.includes('/')
        ? kind
        : ['schedule', 'reminders', 'repot', 'plans'].includes(kind)
        ? 'care/' + kind
        : 'intelligence/' + kind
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
      if (
        process.env.TEST_APPROVAL_BROWSER === '1' &&
        ['repot', 'cadences', 'schedule', 'care/group', 'care/plans/control', 'care/reminders/control', 'care/watering/correction'].includes(kind)
      ) {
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
          if (kind === 'repot' || kind === 'care/group')
            await page.locator('[name=attested]').check({ timeout: 8000 })
          await page.locator('[name=completed]').check({ timeout: 8000 })
          await page.locator('[name=warnings]').check()
          await page.getByRole('button', { name: 'Approve changes' }).click()
          await page
            .getByText(
              'Approved. Return to the integration to commit before expiry.'
            )
            .waitFor({ timeout: 8000 })
          console.log('Browser approval passed', kind)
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
    const watering = {
      target: 'ACCESSION',
      targetId: plants[0].id,
      activity: 'WATERING',
    }
    const family = {
      ...watering,
      target: 'DEFINITION',
      targetId: definition.id,
    }
    const events = await prisma.plantCareEvent.count({
      where: { collectionId },
    })
    await change('schedule', {
      ...watering,
      change: 'SET',
      interval: 4,
      unit: 'DAY',
    })
    const read = () => check('care/schedule/read', { collectionId, ...family })
    const first = (await read()).items.find(
      (r: { id: string }) => r.id === watering.targetId
    )
    assert.equal(first.effective.interval, 4)
    assert.ok(first.effective.dueDate)
    await change('schedule', {
      ...family,
      change: 'SET',
      interval: 7,
      unit: 'DAY',
    })
    assert.deepEqual(
      (await read()).items
        .map((r: { effective: { interval: number } }) => r.effective.interval)
        .sort(),
      [4, 7, 7]
    )
    await change('schedule', { ...watering, change: 'CLEAR' })
    assert.ok(
      (await read()).items.every(
        (r: { effective: { interval: number } }) => r.effective.interval === 7
      )
    )
    const q = { collectionId, locationId: source.id, genus: 'Hoya' }
    const queryGenus = (genus: string) =>
      sdk.callTool({ name: 'care_accessions_query', arguments: { ...q, genus } })
    for (const genus of ['Érable', '蘭', 'A-B C', 'A'.repeat(80)]) {
      assert(!(await queryGenus(genus)).isError)
      await check('care/accessions/query', { ...q, genus })
    }
    for (const genus of ['Hoya1', 'Hoya!', ' ', 'A'.repeat(81)]) {
      assert((await queryGenus(genus)).isError)
      await check('care/accessions/query', { ...q, genus }, 400)
    }
    const list = await check('care/accessions/query', q)
    assert.equal(list.total, 3)
    const history = { from: '2000-01-01T00:00:00Z', until: '2000-01-02T00:00:00Z', event: 'WATERED', match: 'ANY' }
    assert.equal((await check('care/accessions/query', { ...q, history })).total, 0)
    assert.equal((await check('care/accessions/query', { ...q, history: { ...history, match: 'NONE' } })).total, 3)
    await check('care/accessions/query', { ...q, history: { ...history, until: history.from } }, 400)
    const withIssues = await check('care/accessions/query', { ...q, openIssues: true })
    const withoutIssues = await check('care/accessions/query', { ...q, openIssues: false })
    assert.equal(withIssues.total + withoutIssues.total, 3)
    assert.equal(list.items[0].watering.interval, 7)
    assert(
      !(await sdk.callTool({ name: 'care_accessions_query', arguments: q }))
        .isError
    )
    await setGrants({ ...grants, 'care.issues.read': [] })
    await check('care/accessions/query', q, 403)
    await setGrants(grants)
    await change('schedule', { ...family, change: 'CLEAR' })
    const dueAt = new Date(Date.now() + 86400000).toISOString()
    const reminderId = await change('reminders', {
      reminderAction: 'CREATE',
      title: 'Review the greenhouse',
      dueAt,
    })
    const later = new Date(Date.now() + 172800000).toISOString()
    await change('reminders', {
      reminderAction: 'RESCHEDULE',
      reminderId,
      dueAt: later,
    })
    assert.equal(
      (await check('care/reminders/list', { collectionId })).items[0].dueAt,
      later
    )
    const treatment = await prisma.treatmentDefinition.create({
      data: {
        collectionId,
        name: 'Fixture',
        slug: 'fixture',
        category: 'OTHER',
        minimumIntervalDays: 5,
        maximumApplications: 3,
      },
    })
    const draft = {
      plantInstanceId: plants[1].id,
      treatmentDefinitionId: treatment.id,
      revisionId: randomUUID(),
      startDate: dueAt.slice(0, 10),
      repeatCount: 2,
      repeatIntervalDays: 7,
      followUpDays: 3,
    }
    await check(
      'care/plans/preview',
      {
        ...draft,
        collectionId,
        repeatIntervalDays: 2,
        idempotencyKey: randomUUID(),
      },
      400
    )
    // Exercise controls for records that predate protocol enrollment.
    // New plan creation is covered by check-protocols-api against a published revision.
    const {id:planId}=await prisma.treatmentPlan.create({data:{collectionId,plantInstanceId:draft.plantInstanceId,
      title:'Historical fixture',steps:{create:Array.from({length:4},(_,sortOrder)=>({
        collectionId,sortOrder,treatmentDefinitionId:treatment.id,scheduledAt:new Date(dueAt),
        title:'Legacy step',stepType:sortOrder===3?'FOLLOW_UP':'APPLICATION'
      }))}}})
    const plan = await check('care/plans/read', { collectionId, planId })
    assert.equal(plan.steps.length, 4)
    assert.equal(
      await prisma.treatmentApplication.count({ where: { collectionId } }),
      0
    )
    const tasks = await check('care/tasks/read', { collectionId })
    assert.ok(tasks.items.some((t: { planId: string }) => t.planId === planId))
    assert.ok(
      tasks.items.some(
        (t: { reminderId: string }) => t.reminderId === reminderId
      )
    )
    const controls = 'care/reminders/control'
    await change(controls, { control: 'PAUSE', reminderId })
    const reminder = () => prisma.reminder.findUniqueOrThrow({ where: { collectionId, id: reminderId } })
    assert.equal((await reminder()).nextSendAt, null)
    await check(controls + '/preview', { collectionId, control: 'PAUSE', reminderId, idempotencyKey: randomUUID() }, 409)
    await change(controls, { control: 'RESUME', reminderId })
    assert.equal((await reminder()).nextSendAt?.toISOString(), later)
    await change(controls, { control: 'COMPLETE', reminderId })
    assert.ok((await reminder()).completedAt)
    assert.equal((await reminder()).nextSendAt, null)
    const required = { planId, reason: 'Revised treatment schedule' }
    const controlPlan = 'care/plans/control'
    await check(controlPlan + '/preview', { ...required, collectionId, planAction: 'FINISH',
      outcome: 'IMPROVED', effectiveness: 'HIGH', idempotencyKey: randomUUID() }, 409)
    await change(controlPlan, { ...required, planAction: 'SKIP', stepId: plan.steps[0].id })
    assert.equal((await check('care/plans/read', { collectionId, planId })).steps[0].status, 'SKIPPED')
    await change(controlPlan, { ...required, planAction: 'CANCEL' })
    assert.equal((await check('care/plans/read', { collectionId, planId })).status, 'CANCELLED')
    assert.equal(await prisma.treatmentApplication.count({ where: { collectionId } }), 0)
    console.log('History filters, reminder delivery controls, plan safeguards and cancellation passed')
    await ensureStarterSubstrates(prisma, collectionId, user.id)
    const mixes = await check('substrates/list', { collectionId })
    const mix = await check('substrates/scale', {
      collectionId,
      versionId: mixes.items[0].versionId,
      volume: 4,
      unit: 'L',
    })
    assert.equal(
      mix.components.reduce(
        (n: number, r: { milliliters: number }) => n + r.milliliters,
        0
      ),
      4000
    )
    console.log('Scoped query, reminders and substrate scaling passed')
    assert.equal(
      await prisma.plantCareEvent.count({ where: { collectionId } }),
      events
    )
    console.log(
      'Cadence approval, inheritance, dates and no physical events passed'
    )
    const repot = {
      plantInstanceId: plants[1].id,
      substrateRecipeVersionId: mixes.items[0].versionId,
      physicallyCompleted: true,
      performedDate: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
    }
    await check(
      'care/repot/preview',
      {
        ...repot,
        collectionId,
        physicallyCompleted: false,
        idempotencyKey: randomUUID(),
      },
      400
    )
    const eventId = await change('repot', repot)
    const record = await check('substrates/history/read', {
      collectionId,
      plantInstanceId: plants[1].id,
    })
    assert.equal(record.current.versionId, repot.substrateRecipeVersionId)
    assert.equal(record.history[0].eventId, eventId)
    await check(
      'care/repot/preview',
      { ...repot, collectionId, idempotencyKey: randomUUID() },
      409
    )
    console.log(
      'Reported repotting, exact substrate history and duplicate prevention passed'
    )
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
          data: { enabled: true, deferredCurator: true, model: 'gpt-6-luna', concurrency: 1 },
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
    const provisionalId = await change('botany/provisional', {
      provisionalTaxon: 'Begonia sp. greenhouse',
    })
    await change('botany/wishlist', {
      definitionId: provisionalId,
      wishlistStatus: 'WISHLIST',
    })
    assert.ok(
      (await check('botany/wishlist/list', { collectionId })).items.some(
        (r: { id: string }) => r.id === provisionalId
      )
    )
    const locationId = await change('locations/create', {
      locationTypeId: type.id,
      name: 'Greenhouse',
      parentLocationId: source.id,
    })
    const acquisitionId = await change('botany/acquisition', {
      definitionId: provisionalId,
      locationId,
      quantity: 2,
      instanceType: 'MOTHER',
      acquiredDate: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
    })
    assert.equal(
      await prisma.plantAcquisitionRecordInstance.count({
        where: { acquisitionRecordId: acquisitionId },
      }),
      2
    )
    console.log(
      'Provisional definition, wishlist, location and acquisition retries passed'
    )
    const children = ['WATER', 'PRUNE'].map((taskType) => ({
      taskType,
      performedDate: repot.performedDate,
      plantInstanceIds: [plants[0].id],
    }))
    const groupInput = {
      collectionId,
      physicallyCompleted: true,
      children,
      idempotencyKey: randomUUID(),
    }
    const pending = await check('care/group/preview', groupInput)
    await prisma.integrationMutationPreview.update({
      where: { id: pending.previewId },
      data: { approvedAt: new Date() },
    })
    await setGrants({ ...grants, 'care.record.commit': [] })
    await check(
      'care/group/commit',
      {
        collectionId,
        previewId: pending.previewId,
        idempotencyKey: randomUUID(),
      },
      403
    )
    await setGrants(grants)
    await change('care/group', { physicallyCompleted: true, children })
    assert.equal(
      await prisma.plantCareEvent.count({
        where: { plantInstanceId: plants[0].id },
      }),
      2
    )
    await check(
      'care/group/commit',
      {
        collectionId,
        previewId: pending.previewId,
        idempotencyKey: randomUUID(),
      },
      409
    )
    console.log('Consolidated approval, receipt replay and event count passed')
    const original = await prisma.plantCareEvent.findFirstOrThrow({
      where: { collectionId, plantInstanceId: plants[0].id, eventType: 'WATERED' },
    })
    const correctedDate = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10)
    const correction = { wateringEventId: original.id, plantInstanceId: original.plantInstanceId,
      correctedDate, reason: 'Correct the recorded day' }
    await change('schedule', { ...watering, targetId: original.plantInstanceId, change: 'SET', interval: 4, unit: 'DAY' })
    const correctionPath = 'care/watering/correction'
    await check(correctionPath + '/preview', { ...correction, correctedDate: '2099-12-01', collectionId, idempotencyKey: randomUUID() }, 400)
    assert.equal(await change(correctionPath, correction), original.id)
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { collectionId, entityId: original.id, action: 'CORRECT_WATERING_DATE' },
    })
    assert.equal(JSON.parse(log.metadata!).original, original.performedAt.toISOString())
    const updatedSchedule = await check('care/schedule/read', { collectionId, ...watering, targetId: original.plantInstanceId })
    assert.equal(updatedSchedule.items[0].effective.dueDate, new Date(Date.parse(correctedDate) + 4 * 86400000).toISOString().slice(0, 10))
    console.log('Watering correction retained the original date and recalculated the due date')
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
