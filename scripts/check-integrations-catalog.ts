import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import type { JsonSchemaType } from '@modelcontextprotocol/sdk/validation/types'
import { operations } from '../lib/integrations/registry'

// Exercise the JSON that clients receive. A successful JavaScript SDK round
// trip alone cannot catch unsupported escapes in other regex implementations.
export function checkCatalog(
  tools: { name: string; inputSchema: JsonSchemaType; outputSchema?: JsonSchemaType }[]
) {
  const names = operations
    .filter((o) => o.lifecycle === 'active' && o.mcp.enabled)
    .map((o) => o.mcp.toolName)
  assert.deepEqual(tools.map((t) => t.name).sort(), names.sort())
  const patterns: [string, string][] = []
  function visit(value: unknown, path: string) {
    if (!value || typeof value !== 'object') return
    for (const [key, child] of Object.entries(value)) {
      if (key === 'pattern' && typeof child === 'string')
        patterns.push([path, child])
      if (key === 'patternProperties' && child && typeof child === 'object') {
        for (const pattern of Object.keys(child)) patterns.push([path, pattern])
      }
      visit(child, path + '.' + key)
    }
  }
  const validator = new AjvJsonSchemaValidator()
  for (const tool of tools) {
    assert(tool.inputSchema && tool.outputSchema, tool.name)
    validator.getValidator(tool.inputSchema)
    validator.getValidator(tool.outputSchema)
    visit(tool.inputSchema, tool.name + '.input')
    visit(tool.outputSchema, tool.name + '.output')
  }
  assert(patterns.length)
  for (const [path, pattern] of patterns)
    assert.doesNotThrow(() => new RegExp(pattern, 'u'), path)
  const test = spawnSync(
    'python3',
    [
      '-I',
      '-c',
      `
import json, re, sys
for path, pattern in json.load(sys.stdin):
    try:
        re.compile(pattern)
    except re.error as error:
        sys.exit(f"{path}: {error}")
`,
    ],
    { input: JSON.stringify(patterns), encoding: 'utf8' }
  )
  if (test.error) throw test.error
  assert.equal(test.status, 0, test.stderr)
  const query = tools.find((t) => t.name === 'care_accessions_query')!
  const schema = query.inputSchema as {
    properties: Record<string, unknown>
    required: string[]
  }
  assert(schema.required.includes('genus'))
  assert.deepEqual(schema.properties.genus, {
    type: 'string',
    minLength: 1,
    maxLength: 80,
  })
  console.log(
    'MCP discovery passed for',
    tools.length,
    'tools and',
    patterns.length,
    'patterns in JavaScript and Python'
  )
}
