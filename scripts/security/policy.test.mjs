import { test } from 'node:test'
import assert from 'node:assert/strict'
import { consolidate, gate, freshDatabase } from './policy.mjs'
test('scanner errors cannot become a clean result', () => {
  assert.equal(gate({ failures: ['DB refresh unavailable'] }), 2)
  assert.equal(gate({ findings: [{ severity: 'MEDIUM', kev: true }] }), 1)
  assert.equal(gate({ findings: [{ severity: 'UNKNOWN' }] }), 1)
  assert.equal(gate({ findings: [{ severity: 'LOW' }] }), 0)
  assert.equal(gate({ npmAudits: [{ vulnerabilities: { example: { severity: 'high' } } }] }), 1)
  assert.equal(gate({ secrets: [{}] }), 1)
})
test('invalid, future and stale database timestamps fail closed', () => {
  const now = Date.parse('2026-12-12T12:00:00Z')
  assert.equal(freshDatabase('invalid', now), false)
  assert.equal(freshDatabase('2026-12-09T12:00:00Z', now), false)
  assert.equal(freshDatabase('2026-12-13T12:00:00Z', now), false)
  assert.equal(freshDatabase('2026-12-12T11:00:00Z', now), true)
})
test('preserves every occurrence without inflating identical package findings', () => {
  const report = { Results: [{ Target: 'image', Vulnerabilities: [{ VulnerabilityID: 'CVE-example', PkgName: 'lib', InstalledVersion: '1', Severity: 'HIGH' }] }] }
  const findings = consolidate([{ name: 'a', report }, { name: 'b', report }], [{ cveID: 'CVE-example' }])
  assert.equal(findings.length, 1)
  assert.equal(findings[0].occurrences.length, 2)
  assert.equal(findings[0].kev, true)
})
