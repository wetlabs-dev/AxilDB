export function consolidate(reports, kev = []) {
  const findings = new Map()
  const known = new Set(kev.map(v => v.cveID))
  for (const { name, report } of reports) for (const result of report.Results || []) {
    for (const v of result.Vulnerabilities || []) {
      const key = `${v.VulnerabilityID}|${v.PkgName}|${v.InstalledVersion}`
      const item = findings.get(key) || {
        id: v.VulnerabilityID, component: v.PkgName, version: v.InstalledVersion,
        fixedVersion: v.FixedVersion || null, severity: v.Severity, title: v.Title,
        cvss: v.CVSS || {}, cwes: v.CweIDs || [], references: v.References || [],
        published: v.PublishedDate, modified: v.LastModifiedDate,
        kev: known.has(v.VulnerabilityID), applicability: 'under_investigation', occurrences: [],
      }
      item.occurrences.push({ report: name, target: result.Target, path: v.PkgPath || null })
      findings.set(key, item)
    }
  }
  return [...findings.values()]
}

// Scanner candidates require review; no automatic risk acceptance or blanket ignores.
export function gate({ failures = [], findings = [], npmAudits = [], secrets = [] }) {
  if (failures.length) return 2
  if (secrets.length || findings.some(v => v.kev || ['CRITICAL', 'HIGH', 'UNKNOWN'].includes(v.severity))) return 1
  if (npmAudits.some(a => Object.values(a.vulnerabilities || {}).some(v => ['critical', 'high'].includes(v.severity)))) return 1
  return 0
}

export function freshDatabase(updatedAt, now = Date.now()) {
  const updated = Date.parse(updatedAt)
  return Number.isFinite(updated) && updated <= now + 300000 && now - updated <= 48 * 3600000
}

// Review records never suppress raw scanner evidence or bypass the release gate.
export function reviewExceptions(records, now = Date.now()) {
  if (!Array.isArray(records)) throw new Error('Expected exception register')
  const ids = new Set()
  const required = ['id', 'advisory', 'component', 'version', 'imageDigest', 'severity',
    'context', 'applicability', 'blocker', 'mitigations', 'risk', 'owner', 'followUp']
  return records.map(record => {
    if (required.some(k => typeof record[k] !== 'string' || !record[k].trim() || record[k].includes('*')) ||
        ids.has(record.id) || !/^sha256:[a-f0-9]{64}$/.test(record.imageDigest) ||
        !['proposed', 'approved', 'rejected'].includes(record.status) ||
        (record.status === 'approved' && !record.evidence?.trim())) throw new Error('Invalid exception scope or evidence')
    ids.add(record.id)
    const review = Date.parse(record.review), expires = Date.parse(record.expires)
    if (!(review <= expires)) throw new Error('Invalid exception dates')
    return { id: record.id, state: expires <= now ? 'expired' : review <= now ? 'review-due' : record.status }
  })
}
