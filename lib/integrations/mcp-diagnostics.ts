import { z } from 'zod'

// Only these protocol labels may cross the audit boundary. Never persist raw
// method names, parameters, IDs, headers, error text, tool content or data.
const methods = [
  'initialize',
  'notifications/initialized',
  'notifications/cancelled',
  'notifications/progress',
  'notifications/roots/list_changed',
  'notifications/message',
  'tools/list',
  'tools/call',
  'ping',
  'resources/list',
  'resources/read',
  'resources/templates/list',
  'resources/subscribe',
  'resources/unsubscribe',
  'prompts/list',
  'prompts/get',
  'completion/complete',
  'logging/setLevel',
  'tasks/get',
  'tasks/result',
  'tasks/list',
  'tasks/cancel',
  'batch',
  'unknown',
  'unparsed',
] as const
const method = z.enum(methods)
const version = z.union([z.iso.date(), z.literal('unrecognized')])
const failures = {
  invalid_json: 'Invalid JSON',
  invalid_input: 'Invalid request',
  invalid_origin: 'Origin rejected',
  invalid_token: 'Missing or invalid credentials',
  operation_denied: 'Permission denied',
  mcp_disabled: 'MCP disabled',
  integrations_disabled: 'Integrations disabled',
  json_required: 'JSON content type required',
  request_too_large: 'Request too large',
  request_timeout: 'Request timed out',
  rate_limited: 'Request limit reached',
  unsupported_version: 'Unsupported protocol version',
  invalid_rpc: 'Invalid JSON‑RPC message',
  invalid_request: 'Invalid protocol request',
  invalid_params: 'Invalid method parameters',
  missing_method: 'Method unavailable',
  internal_error: 'Internal error',
  protocol_error: 'Protocol error',
  tool_error: 'Tool failed',
  transport_error: 'Transport request rejected',
  method_not_allowed: 'HTTP method unsupported',
}
const diagnostic = z
  .object({
    method,
    http: z.number().int().min(100).max(599),
    requested: version.optional(),
    header: version.optional(),
    negotiated: version.optional(),
    count: z.number().int().nonnegative().optional(),
    bytes: z.number().int().nonnegative().optional(),
    code: z.number().int().min(-32768).max(-32000).optional(),
    failure: z
      .enum(
        Object.keys(failures) as [
          keyof typeof failures,
          ...(keyof typeof failures)[]
        ]
      )
      .optional(),
  })
  .strict()
type Detail = z.infer<typeof diagnostic>
function field(value: unknown, name: string): unknown {
  return value && typeof value === 'object' && Object.hasOwn(value, name)
    ? (value as Record<string, unknown>)[name]
    : undefined
}
function safeVersion(raw: unknown) {
  if (raw === undefined || raw === null) return undefined
  const parsed = version.safeParse(raw)
  return parsed.success ? parsed.data : ('unrecognized' as const)
}
export function requestDiagnostics(
  header: string | null,
  body?: unknown
): Omit<Detail, 'http'> {
  const parsed = method.safeParse(field(body, 'method'))
  const name =
    body === undefined
      ? 'unparsed'
      : Array.isArray(body)
      ? 'batch'
      : parsed.success
      ? parsed.data
      : 'unknown'
  return {
    method: name,
    header: safeVersion(header),
    requested:
      name === 'initialize'
        ? safeVersion(field(field(body, 'params'), 'protocolVersion'))
        : undefined,
  }
}
export function responseDiagnostics(
  input: Omit<Detail, 'http'>,
  http: number,
  payload?: unknown,
  bytes?: number,
  reason?: string
): Detail {
  const d: Detail = { ...input, http }
  const result = field(payload, 'result')
  if (input.method === 'initialize')
    d.negotiated = safeVersion(field(result, 'protocolVersion'))
  if (input.method === 'tools/list') {
    const tools = field(result, 'tools')
    if (Array.isArray(tools)) d.count = tools.length
    d.bytes = bytes
  }
  const messages = Array.isArray(payload) ? payload : [payload]
  const error = messages.map((m) => field(m, 'error')).find(Boolean)
  if (error) {
    const code = field(error, 'code')
    if (
      typeof code === 'number' &&
      Number.isInteger(code) &&
      code >= -32768 &&
      code <= -32000
    )
      d.code = code
    const message = field(error, 'message')
    d.failure =
      code === -32700
        ? 'invalid_rpc'
        : code === -32600
        ? 'invalid_request'
        : code === -32601
        ? 'missing_method'
        : code === -32602
        ? 'invalid_params'
        : code === -32603
        ? 'internal_error'
        : typeof message === 'string' &&
          message.startsWith('Bad Request: Unsupported protocol version')
        ? 'unsupported_version'
        : 'protocol_error'
  } else if (
    messages.some((m) => field(field(m, 'result'), 'isError') === true)
  )
    d.failure = 'tool_error'
  else if (http >= 400)
    d.failure =
      reason && Object.hasOwn(failures, reason)
        ? (reason as keyof typeof failures)
        : 'transport_error'
  return d
}

// Keep one bounded activity row per request with the same request ID, outcome,
// actor and retention. Older rows have no suffix or verifiable wire status.
const marker = '|mcp1|'
export function activityOperation(operation: string, detail: Detail) {
  const checked = diagnostic.safeParse(detail)
  return checked.success
    ? operation + marker + JSON.stringify(checked.data)
    : operation
}
export function activityFilter(operation: string) {
  return {
    OR: [
      { operation },
      { interface: 'MCP', operation: { startsWith: operation + marker } },
    ],
  }
}
export function displayActivity<
  T extends { operation: string; interface: string }
>(row: T) {
  const index = row.operation.indexOf(marker)
  if (row.interface === 'MCP' && index > 0) {
    try {
      const d = diagnostic.parse(
        JSON.parse(row.operation.slice(index + marker.length))
      )
      return {
        ...row,
        operation: row.operation.slice(0, index),
        diagnostic: {
          ...d,
          message: d.failure ? failures[d.failure] : undefined,
        },
      }
    } catch {
      return {
        ...row,
        operation: row.operation.slice(0, index),
        diagnostic: null,
      }
    }
  }
  return { ...row, diagnostic: null }
}
