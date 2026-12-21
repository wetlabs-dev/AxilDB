import { randomUUID } from 'node:crypto'
import { authenticate, enforceLimits, privateHeaders, problem, recordActivity, readBoundedJson } from './security'
import { operations } from './registry'
import { executeOperation } from './service'
import { fail } from './contracts'
import { openApiDocument } from './openapi'
import type { IntegrationContext } from './authorization'

export async function restRequest(request: Request, segments: string[]) {
  const requestId = randomUUID(), start = Date.now()
  let context: IntegrationContext | undefined
  let operation = 'rest.unknown'
  try {
    context = await authenticate(request)
    await enforceLimits(context)
    if (request.method === 'GET' && segments.join('/') === 'openapi.json') return Response.json(openApiDocument(), { headers: { ...privateHeaders, 'X-Request-ID': requestId } })
    const op = operations.find(entry => {
      const pattern = entry.path.slice('/api/v1/'.length).split('/')
      return entry.method === request.method && pattern.length === segments.length && pattern.every((piece, index) => piece === '{id}' || piece === segments[index])
    })
    if (!op) return fail(404, 'operation_not_found')
    operation = op.id
    const params = new URL(request.url).searchParams
    const input: Record<string, unknown> = request.method === 'GET' ? {} : await readBoundedJson(request) as Record<string, unknown>
    if (!input || Array.isArray(input) || typeof input !== 'object') return fail(400, 'invalid_input')
    for (const [key, value] of params) {
      if (Object.hasOwn(input, key)) return fail(400, 'duplicate_parameter')
      Object.defineProperty(input, key, { value, enumerable: true, writable: true, configurable: true })
    }
    const pattern = op.path.slice('/api/v1/'.length).split('/')
    const idIndex = pattern.indexOf('{id}')
    if (idIndex >= 0) { if (Object.hasOwn(input, 'id')) return fail(400,'duplicate_parameter'); input.id = segments[idIndex] }
    const key = request.headers.get('Idempotency-Key')
    if (key !== null) { if (Object.hasOwn(input, 'idempotencyKey') && input.idempotencyKey !== key) return fail(400,'idempotency_key_mismatch'); input.idempotencyKey = key }
    const result = await executeOperation({...context,requestId}, op, input)
    await recordActivity(context, requestId, operation, 'REST', 200, start)
    return Response.json(result, { headers: { ...privateHeaders, 'X-Request-ID': requestId } })
  } catch (error) {
    const response = problem(error, requestId)
    try { await recordActivity(context, requestId, operation, 'REST', response.status, start) } catch { /* A failing database must not leak details. */ }
    return response
  }
}
