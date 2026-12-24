import { permissionScopes, type IntegrationContext } from './authorization'
import { fail, IntegrationError } from './contracts'
import { accessionPermission, searchOperation, searchRequirements } from './collection-search-contracts'
import { operations, operationMetadata, type Operation } from './registry'
import { reportRequirements, exportKinds } from './report-access'
import { contractGuide, planInput, planOutput } from './guide'

// Inspect only the requesting authorization. No resource, membership or other connection lookup.
export function grantPlan(ctx: IntegrationContext, planner: Operation, input: unknown) {
  permissionScopes(ctx, planner)
  const p = planInput.parse(input)
  const op = operations.find((o) => o.id === p.operation || o.mcp.toolName === p.operation)
  if (!op) return fail(400, 'unknown_operation')
  const needed = new Set([op.id, ...(op.dependencies ?? [])])
  if (op.confirmation === 'axildb') {
    const pair = operations.find(
      (o) =>
        o.id ===
        op.id.replace(/\.(preview|commit)$/, (_, step) => (step === 'preview' ? '.commit' : '.preview'))
    )
    if (pair) {
      needed.add(pair.id)
      for (const dep of pair.dependencies ?? []) needed.add(dep)
    }
  }
  const report = op.id.startsWith('documents.report.') || op.id === 'documents.artifacts.queue'
  if (
    report !== !!p.report ||
    (op.id === searchOperation) !== !!p.searchKinds ||
    ((p.photo !== undefined || p.treatment !== undefined) && !op.id.startsWith('health.session.')) ||
    (p.fertilizer !== undefined && !op.id.startsWith('care.record.'))
  )
    return fail(400, 'check_operation_options')
  if (p.planOperations) {
    if (op.handler !== 'coordinatedPlan') return fail(400, 'check_operation_options')
    for (const name of p.planOperations) {
      const ids =
        name === 'documents.artifacts.queue'
          ? [
              name,
              'documents.report.preview',
              'documents.report.generate',
              'documents.artifacts.read',
              'plants.instances.read',
            ]
          : [name, name.replace(/\.preview$/, '.commit')]
      for (const id of ids) {
        needed.add(id)
        if (name !== 'documents.artifacts.queue')
          for (const dep of operations.find((o) => o.id === id)?.dependencies ?? []) needed.add(dep)
      }
    }
  }
  const whole = new Set<string>()
  if (p.report) {
    const { kind, labels, recreate, includeFinancial } = p.report
    if (
      (labels && kind !== 'labels') ||
      (recreate && op.id !== 'documents.artifacts.queue') ||
      (includeFinancial && !['wishlist', 'acquisition-provenance'].includes(kind))
    )
      return fail(400, 'check_operation_options')
    if (recreate) needed.add('documents.artifacts.read')
    const simple = ['labels', 'inventory', 'exhibit'].includes(kind)
    const sources = reportRequirements(
      op.id === 'documents.artifacts.queue' ? 'documents.report.generate' : op.id,
      kind,
      labels !== 'locations',
      p.report
    )
    if (labels === 'locations' || labels === 'both') needed.add('locations.read')
    for (const id of sources) {
      needed.add(id)
      if (!simple || id === 'plants.definitions.read') {
        whole.add(id)
        if (exportKinds.includes(kind) || id === 'media.events.read')
          for (const dep of operations.find((o) => o.id === id)?.dependencies ?? []) sources.add(dep)
      }
    }
  }
  if (p.searchKinds) for (const id of searchRequirements(p.searchKinds, operations)) needed.add(id)
  if (p.photo) needed.add('media.timeline.read')
  if (p.treatment) needed.add('care.plans.read')
  if (p.fertilizer) {
    needed.add('recipes.read')
    needed.add('products.read')
  }
  if (op.introduced === 'v4' && op.handler !== 'resolveLabel') for (const id of needed) whole.add(id)
  if (p.searchKinds) whole.delete(accessionPermission)
  const requirements = Array.from(needed, (permission) => {
    const current = operations.find((o) => o.id === permission)
    if (!current) return fail(500, 'operation_unavailable')
    try {
      const grants = permissionScopes(ctx, current)
      const scopes = [...new Set(grants.map((s) => s.type))]
      const matches = grants.some(
        (s) =>
          s.type === 'site' ||
          s.type === 'self' ||
          (s.type === 'collection' && p.collectionId && s.ids.includes(p.collectionId))
      )
      const maybe =
        (!p.collectionId && scopes.includes('collection')) ||
        (!whole.has(permission) && scopes.some((s) => s === 'resource' || s === 'location' || s === 'global'))
      const state = matches ? 'present' : maybe ? 'target_check' : 'scope_mismatch'
      return { permission, state, scopes }
    } catch (e) {
      if (!(e instanceof IntegrationError)) throw e
      return { permission, state: 'missing', scopes: [] }
    }
  })
  const meta = operationMetadata(op)
  return planOutput.parse({
    operation: op.id,
    tool: op.mcp.toolName,
    guide: contractGuide(op, meta.inputSchema, meta.outputSchema),
    requirements,
    missing: requirements
      .filter((r) => r.state === 'missing' || r.state === 'scope_mismatch')
      .map((r) => r.permission),
    notice:
      'Grant planning only. Target visibility, roles, MFA, field choices, approval and live policy are checked at execution. No target was looked up.',
  })
}
