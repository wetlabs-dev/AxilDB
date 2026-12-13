import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { consolidate, gate, freshDatabase, reviewExceptions } from './policy.mjs'

const args = process.argv.slice(2), images = []
let out = resolve('security-artifacts'), tools = resolve('.security-tools')
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--output' && args[i + 1]) out = resolve(args[++i])
  else if (args[i] === '--tools' && args[i + 1]) tools = resolve(args[++i])
  else if (args[i] === '--image' && args[i + 1] && !args[i + 1].startsWith('-')) images.push(args[++i])
  else throw new Error(`Unsupported or incomplete argument: ${args[i]}`)
}
mkdirSync(out, { recursive: true })
if (existsSync(join(out, 'assessment.json'))) throw new Error('Use a new output directory to preserve the previous assessment.')
const failures = [], runs = [], reports = [], npmAudits = []
const save = (name, value) => writeFileSync(join(out, name), JSON.stringify(value, null, 2) + '\n')
const run = (name, cmd, argv, allowed = [0]) => {
  const start = new Date().toISOString()
  const r = spawnSync(cmd, argv, { encoding: 'utf8', timeout: 900000, maxBuffer: 128 * 1024 * 1024 })
  writeFileSync(join(out, `${name}.stdout`), r.stdout || '')
  writeFileSync(join(out, `${name}.stderr`), r.stderr || '')
  runs.push({ name, start, end: new Date().toISOString(), status: r.status, signal: r.signal, error: r.error?.message })
  if (!allowed.includes(r.status)) failures.push(name)
  console.log(`${name}: ${r.status === null ? 'execution failed' : r.status}`)
  return r
}
const parse = (name, text) => {
  try { return JSON.parse(text) } catch { failures.push(`${name}: invalid JSON`); return {} }
}
const metadata = { started: new Date().toISOString(), runtime: process.version, platform: `${process.platform}/${process.arch}`, images, scope: images.length ? 'source-and-listed-images' : 'source-only', limitations: ['Does not inventory deployed hosts or prove code-path reachability.', 'Raw scanner candidates require semantic review; no exceptions automatically accepted.'] }
metadata.commit = run('commit', 'git', ['rev-parse', 'HEAD']).stdout?.trim()
metadata.npm = run('npm-version', 'npm', ['--version']).stdout?.trim()
metadata.trivy = run('trivy-version', join(tools, 'trivy'), ['--version']).stdout?.trim()
metadata.gitleaks = run('gitleaks-version', join(tools, 'gitleaks'), ['version']).stdout?.trim()
for (const [name, extra] of [['npm-all', []], ['npm-production', ['--omit=dev']]]) {
  const r = run(name, 'npm', ['audit', '--json', ...extra], [0, 1])
  const audit = parse(name, r.stdout)
  if (audit.error || !audit.metadata) failures.push(`${name}: audit unavailable`)
  npmAudits.push(audit); save(`${name}.json`, audit)
}
const toolAudit = parse('npm-toolchain', run('npm-toolchain', 'npm', ['audit', '--prefix', 'docker/security/npm', '--json'], [0, 1]).stdout)
if (toolAudit.error || !toolAudit.metadata) failures.push('npm-toolchain: audit unavailable')
npmAudits.push(toolAudit); save('npm-toolchain.json', toolAudit)
run('dependency-tree', 'npm', ['ls', '--all', '--json'])
const trivy = join(tools, 'trivy'), cache = join(tools, 'cache')
run('db-refresh', trivy, ['image', '--download-db-only', '--cache-dir', cache])
const dbPath = join(cache, 'db', 'metadata.json')
if (existsSync(dbPath)) {
  metadata.database = parse('database', readFileSync(dbPath, 'utf8'))
  if (!freshDatabase(metadata.database.UpdatedAt)) failures.push('invalid or stale vulnerability database timestamp')
} else failures.push('missing database metadata')
const snapshot = mkdtempSync(join(tmpdir(), 'axildb-security-'))
try {
  // Scan only tracked source; never read .env, uploads, backups, or installed secrets.
  const files = run('tracked-files', 'git', ['ls-files', '-z']).stdout?.split('\0').filter(Boolean) || []
  for (const file of files) {
    if (/^(\.env(?!\.example$)|public\/uploads\/|backups\/)/.test(file)) { failures.push('unexpected tracked sensitive path'); continue }
    const target = join(snapshot, file)
    mkdirSync(resolve(target, '..'), { recursive: true })
    if (existsSync(file)) writeFileSync(target, readFileSync(file))
  }
  const common = ['--cache-dir', cache, '--skip-db-update']
  for (const [name, kind, target] of [['source', 'filesystem', snapshot], ...images.map((image, i) => [`image-${i}`, 'image', image])]) {
    const imageOpts = kind === 'image' ? ['--image-src', 'docker,remote'] : ['--include-dev-deps']
    const reportPath = join(out, `${name}.json`), sbomPath = join(out, `${name}.cdx.json`)
    run(`${name}-scan`, trivy, [kind, '--scanners', 'vuln', '--list-all-pkgs', '--format', 'json', '--output', reportPath, ...imageOpts, ...common, target])
    if (existsSync(reportPath)) reports.push({ name, report: parse(name, readFileSync(reportPath, 'utf8')) })
    run(`${name}-sbom`, trivy, [kind, '--format', 'cyclonedx', '--output', sbomPath, ...imageOpts, ...common, target])
    if (existsSync(sbomPath)) run(`${name}-sbom-scan`, trivy, ['sbom', '--format', 'json', '--output', join(out, `${name}-sbom-scan.json`), ...common, sbomPath])
  }
  run('secrets', join(tools, 'gitleaks'), ['dir', '--redact=100', '--report-format', 'json', '--report-path', join(out, 'secrets.json'), snapshot], [0, 1])
} finally { rmSync(snapshot, { recursive: true, force: true }) }
let kev = {}
try {
  const response = await fetch('https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json', { signal: AbortSignal.timeout(30000) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  kev = await response.json()
  if (!Array.isArray(kev.vulnerabilities)) throw new Error('invalid catalog')
  save('kev.json', kev)
  metadata.kev = { retrieved: new Date().toISOString(), catalogVersion: kev.catalogVersion, dateReleased: kev.dateReleased }
} catch { failures.push('CISA KEV unavailable') }
const findings = consolidate(reports, kev.vulnerabilities)
const secrets = existsSync(join(out, 'secrets.json')) ? parse('secrets', readFileSync(join(out, 'secrets.json'), 'utf8')) : []
if (!existsSync(join(out, 'secrets.json'))) failures.push('missing secrets report')
if (!Array.isArray(secrets)) failures.push('invalid secrets report')
try {
  const decisions = reviewExceptions(JSON.parse(readFileSync('docs/security/exceptions.json', 'utf8')))
  save('exception-review.json', decisions)
  if (decisions.some(d => ['expired', 'review-due'].includes(d.state))) failures.push('Exception review overdue')
} catch { failures.push('Invalid exception register') }
const status = gate({ failures, findings, npmAudits, secrets: Array.isArray(secrets) ? secrets : [] })
save('findings.json', findings)
save('assessment.json', { ...metadata, ended: new Date().toISOString(), status, failures, runs, candidatePackageFindings: findings.length, uniqueAdvisoryIds: new Set(findings.map(v => v.id)).size })
writeFileSync(join(out, 'SUMMARY.md'), `# Security assessment\n\nScope: ${metadata.scope}. Exit ${status}: ${status === 2 ? 'assessment incomplete' : status === 1 ? 'review required' : 'automated gate passed; semantic review remains required'}.\n\n${findings.length} package/advisory candidates; ${failures.length} execution failures. See assessment.json, findings.json, npm audits and SBOMs.\n`)
console.log(`Security results: ${out}; exit ${status}`)
process.exitCode = status
