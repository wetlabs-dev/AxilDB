// Offline by default. No dependency on the database, SMTP, worker queue or a user's wishlist.
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, open, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { assertMigrationOutboundReleased } from '../lib/migration-hold'
import {
  consistentEvidence,
  hash,
  listingUrl,
  observation,
  validObservation,
} from '../lib/wishlist-watch/domain'
import { openAI, parseResponse, requestBody, type Plan, type Search } from '../lib/wishlist-watch/provider'

const plan: Plan = {
  model: 'gpt-6-luna',
  window: '8h',
  calls: 4,
  region: 'US',
  target: 'public-hoya-fixture',
  broad: true,
  leads: [],
  revision: '2026-12-21',
}
const search: Search = {
  name: 'Hoya carnosa',
  aliases: [],
  size: null,
  form: 'ESTABLISHED',
  preferred: [],
  known: [],
  previousIncomplete: false,
}
const body = requestBody(plan, search)
const ceiling = 500_000
const reserve = openAI.reserve(plan)
const api = 'https://api.openai.com/v1/responses'
const receipt = z.strictObject({ id: z.string().regex(/^resp_[a-zA-Z0-9_-]{1,180}$/), binding: z.string() })
const scope = z.strictObject({
  project: z.string().regex(/^proj_[a-zA-Z0-9_-]{3,120}$/),
  key: z.string().regex(/^sk-proj-[a-zA-Z0-9_-]{16,}$/),
  limit: z.literal('0.50'),
  confirmation: z.literal('dedicated project, enforced, unused, one submission'),
})
type Scope = z.infer<typeof scope>

// Never replace the attempt file. Losing a POST acknowledgement consumes this authorization.
async function persist(path: string, value: unknown) {
  const file = await open(path, 'wx', 0o600)
  try {
    await file.writeFile(JSON.stringify(value) + '\n')
    await file.sync()
  } finally {
    await file.close()
  }
}

async function probe(dir: string, config: Scope, submit: boolean, transport: typeof fetch) {
  assert(reserve > 0 && reserve < ceiling)
  assert.equal(body.max_tool_calls, 4)
  assert.equal(body.max_output_tokens, 6000)
  assert.equal(body.background_options.completion_window, '8h')
  assert.equal(body.service_tier, 'default')
  assert(body.background && !body.store && !body.stream)
  const binding = hash([config.project, body, ceiling])
  const saved = join(dir, 'response.json')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const info = await stat(dir)
  assert(info.isDirectory() && !(info.mode & 0o077))
  await assertMigrationOutboundReleased()
  let url = api
  if (submit) {
    await persist(join(dir, 'attempt.json'), { binding, reserve, ceiling, at: new Date() })
    const folder = await open(dir, 'r')
    try {
      await folder.sync()
    } finally {
      await folder.close()
    }
  } else {
    const prior = receipt.parse(JSON.parse(await readFile(saved, 'utf8')))
    assert.equal(prior.binding, binding)
    url += '/' + prior.id
  }
  const response = await transport(url, {
    method: submit ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + config.key,
      'OpenAI-Project': config.project,
      'Content-Type': 'application/json',
    },
    body: submit ? JSON.stringify(body) : undefined,
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw Error('HTTP ' + response.status)
  const reader = response.body!.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    total += value.length
    if (total > 2_000_000) {
      await reader.cancel()
      throw Error('Response exceeds cap')
    }
    chunks.push(value)
  }
  const raw = JSON.parse(Buffer.concat(chunks).toString())
  const ref = receipt.parse({ id: raw.id, binding })
  if (submit) await persist(saved, ref)
  else assert.equal(url, api + '/' + ref.id)
  const result = parseResponse(raw, plan)
  const linked = result.data?.target === plan.target
  const evidence = linked
    ? result.data!.listings.flatMap((row) => {
        const x = observation.safeParse(row)
        if (
          !x.success ||
          !validObservation(x.data) ||
          !consistentEvidence(x.data) ||
          x.data.evidence !== 'PRODUCT' ||
          !result.opened.includes(listingUrl(x.data.url))
        )
          return []
        return [new URL(x.data.url).hostname]
      })
    : []
  const report = {
    state: result.state,
    requestedModel: plan.model,
    modelMatched:
      raw.model === plan.model || (typeof raw.model === 'string' && raw.model.startsWith(plan.model + '-')),
    standardEcho: raw.service_tier === 'default',
    windowEcho: raw.background_options?.completion_window === plan.window,
    linked,
    search: !!result.data?.broadPerformed,
    directEvidenceHosts: [...new Set(evidence)],
    usage: result.usage,
    estimatedMicros: result.cost,
    confirmedBilling: false,
  }
  if (result.state !== 'pending') await persist(join(dir, 'result.json'), report)
  return report
}

async function offline() {
  const root = await mkdtemp(join(tmpdir(), 'watch-probe-'))
  const config = scope.parse({
    project: 'proj_offline',
    key: 'sk-proj-' + 'x'.repeat(20),
    limit: '0.50',
    confirmation: 'dedicated project, enforced, unused, one submission',
  })
  const methods: string[] = []
  const stub: typeof fetch = async (url, options) => {
    const post = options?.method === 'POST'
    assert.equal(url, post ? api : api + '/resp_test')
    assert.equal(options?.body, post ? JSON.stringify(body) : undefined)
    methods.push(options!.method!)
    return Response.json({
      id: 'resp_test',
      status: post ? 'queued' : 'completed',
      model: plan.model,
      service_tier: 'default',
      background_options: { completion_window: '8h' },
      usage: { input_tokens: 1000, output_tokens: 100 },
      output: post
        ? []
        : [
            { type: 'web_search_call', status: 'completed', action: { type: 'search', sources: [] } },
            {
              type: 'message',
              content: [
                {
                  type: 'output_text',
                  text: JSON.stringify({
                    target: plan.target,
                    broadPerformed: true,
                    complete: true,
                    listings: [],
                  }),
                },
              ],
            },
          ],
    })
  }
  try {
    assert.equal((await probe(root, config, true, stub)).state, 'pending')
    await assert.rejects(probe(root, config, true, stub), { code: 'EEXIST' })
    await assert.rejects(probe(root, { ...config, project: 'proj_other' }, false, stub))
    const result = await probe(root, config, false, stub)
    assert(
      result.search && result.linked && result.windowEcho && result.standardEcho && !result.confirmedBilling
    )
    assert.equal(result.usage?.webSearchCalls, 1)
    const lost = join(root, 'lost')
    await assert.rejects(
      probe(lost, config, true, async () => {
        throw Error('lost acknowledgement')
      }),
      /lost acknowledgement/
    )
    await assert.rejects(probe(lost, config, true, stub), { code: 'EEXIST' })
    assert.deepEqual(methods, ['POST', 'GET'])
    console.log(
      'Offline only. Verified bounded request, polling, project binding, usage and no second submission. Estimated reservation in USD micros',
      reserve
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

async function main() {
  const args = process.argv.slice(2)
  if (!args.length) return offline()
  if (args.length !== 1 || !['--submit', '--poll', '--preflight'].includes(args[0]))
    throw Error('Unknown option')
  const config = scope.safeParse({
    key: process.env.AXILDB_WATCH_TEST_API_KEY,
    project: process.env.AXILDB_WATCH_TEST_PROJECT,
    limit: process.env.AXILDB_WATCH_TEST_HARD_LIMIT_USD,
    confirmation: process.env.AXILDB_WATCH_TEST_CONFIRMATION,
  })
  if (!config.success) {
    console.log(
      'Blocked. Dedicated test project, key and owner confirmation of the enforced USD 0.50 ceiling are required.'
    )
    process.exitCode = 2
    return
  }
  if (args[0] === '--preflight') {
    console.log(
      'Local settings present. Verify the enforced provider limit and unused allowance before submission.'
    )
    return
  }
  const dir = join(__dirname, '..', 'security-artifacts', 'watch', 'single-provider-test')
  console.log(JSON.stringify(await probe(dir, config.data, args[0] === '--submit', fetch)))
}

main().catch(() => {
  console.error('Probe stopped. Check the local receipt and project usage. Do not resubmit.')
  process.exitCode = 1
})
