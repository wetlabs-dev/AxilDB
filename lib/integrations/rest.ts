import { randomUUID } from 'node:crypto'
import { authenticate, enforceLimits, privateHeaders, problem, recordActivity } from './security'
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
    if (segments.join('/') === 'openapi.json') return Response.json(openApiDocument(), { headers: { ...privateHeaders, 'X-Request-ID': requestId } })
    const op = operations.find(entry => {
      const pattern = entry.path.slice('/api/v1/'.length).split('/')
      return pattern.length === segments.length && pattern.every((piece, index) => piece === '{id}' || piece === segments[index])
    })
    if (!op) return fail(404, 'operation_not_found')
    operation = op.id
    const params = new URL(request.url).searchParams
    const input: Record<string, string> = {}
    for (const [key, value] of params) {
      if (Object.hasOwn(input, key)) return fail(400, 'duplicate_parameter')
      input[key] = value
    }
    if (op.path.endsWith('/{id}') && Object.hasOwn(input, 'id')) return fail(400, 'duplicate_parameter')
    if (op.path.endsWith('/{id}')) input.id = segments[segments.length - 1]
    const result = await executeOperation(context, op, input)
    await recordActivity(context, requestId, operation, 'REST', 200, start)
    return Response.json(result, { headers: { ...privateHeaders, 'X-Request-ID': requestId } })
  } catch (error) {
    const response = problem(error, requestId)
    try { await recordActivity(context, requestId, operation, 'REST', response.status, start) } catch { /* A failing database must not leak details. */ }
    return response
  }
}
