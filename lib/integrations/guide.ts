import { z } from 'zod'
import type { Operation } from './registry'
import { report } from './media-contracts'
import { supported } from './plan-contracts'
import { searchKinds, searchOperation } from './collection-search-contracts'

export const planInput = z.strictObject({
  operation: z.string().min(1).max(120).describe('Exact registry ID or MCP tool name.'),
  collectionId: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe('Compare only with this connection’s grant scope. No object lookup.'),
  report: z
    .strictObject({
      kind: report.shape.kind,
      includePhotos: z.boolean().optional(),
      includeFinancial: z.boolean().optional(),
      includeSourceIds: z.boolean().optional(),
      labels: z.enum(['plants', 'locations', 'both']).optional(),
      recreate: z.boolean().optional(),
    })
    .optional(),
  planOperations: z
    .array(supported)
    .min(2)
    .max(12)
    .optional()
    .describe(
      'For a coordinated plan pass all step operation names to include their permission pairs. Conditional fields are checked at preview.'
    ),
  searchKinds: searchKinds
    .optional()
    .describe('For collection.search, supply the same kinds as the intended query.'),
  photo: z.boolean().optional().describe('Attach evidence to a health session.'),
  treatment: z.boolean().optional().describe('Link a treatment to a health session.'),
  fertilizer: z.boolean().optional().describe('Use a fertilizer recipe in a care record.'),
})
const str = z.string()
const guide = z.strictObject({
  verb: str,
  effect: str,
  attribution: str,
  resource: str,
  humanStep: str,
  selection: str,
  fields: z.array(str),
  order: str,
  units: str,
  time: str,
  paging: str,
  limits: z.array(str),
  conditional: z.array(str),
})
export const planOutput = z.strictObject({
  operation: str,
  tool: str,
  guide,
  requirements: z.array(
    z.strictObject({
      permission: str,
      state: z.enum(['present', 'missing', 'scope_mismatch', 'target_check']),
      scopes: z.array(str),
    })
  ),
  missing: z.array(str),
  notice: str,
})
type Field = { maximum?: number; maxLength?: number; maxItems?: number; enum?: string[]; default?: unknown }
type Fields = { properties?: Record<string, Field>; anyOf?: Fields[]; oneOf?: Fields[]; items?: Fields }

// Field names on the wire remain source-specific, including nested references.
function versionGuidance(input: Fields, id: string) {
  const names = new Set<string>()
  function visit(s: Fields) {
    for (const [key, child] of Object.entries(s.properties ?? {})) {
      names.add(key)
      visit(child as Fields)
    }
    if (s.items) visit(s.items)
    for (const child of [...(s.anyOf ?? []), ...(s.oneOf ?? [])]) visit(child)
  }
  visit(input)
  const versionSource = id.startsWith('gallery.')
    ? 'gallery.search'
    : id.startsWith('intelligence.')
    ? 'intelligence.schedule.read'
    : 'botany.purchases.pot.read'
  const sources: Record<string, string> = {
    expectedUpdatedAt: 'Copy updatedAt from a fresh read of each referenced record. Preserve precision.',
    expectedVersion: 'Copy version from ' + versionSource + ' for this exact selection.',
    expectedRevision: 'Copy revision for this versionId from recipes.mix.read.',
    calendarVersion: 'Copy calendarVersion from care.calendar.read for the same collection.',
    version: 'Read the current version for each referenced record or enrollment. Never increment it locally.',
    versionId: 'Use the exact version ID returned by the relevant version list.',
    substrateRecipeVersionId: 'Use the selected substrate version ID, never the recipe ID.',
    recipeVersionId: 'Use the selected recipe version ID from the corresponding read.',
    expectedCaption: 'Use the exact current caption, preserving null.',
    expectedCurrentLocationId:
      'Read the current location of each selected accession again before proposing a move.',
    occurrence: 'Use the occurrence for the selected task from the current queue.',
    previewId:
      'Use the matching preview on this connection. Changes to reviewed data, selection or authority can require a fresh review.',
  }
  return Object.entries(sources)
    .filter(([field]) => names.has(field))
    .map(([key, source]) => key + ' · ' + source)
}

// Only advertise ordering guarantees implemented by the corresponding reader.
const byId = new Set([
  'recipes.mix.components',
  'recipes.mix.list',
  'gallery.evidence.read',
  'documents.checklists.read',
  'documents.exhibits.read',
  'workflows.campaigns.read',
  'workflows.campaigns.members',
  'workflows.members.read',
  'care.calendar.read',
  'treatments.batches.read',
  'treatments.applications.read',
  'treatments.plans.read',
  'care.personal.read',
  'plants.metadata.read',
  'plants.taxonomy.read',
  'botany.directory.read',
  'botany.purchases.read',
  'botany.purchases.orders.read',
  'botany.purchases.questions.read',
  'collection.wishlist.watch.read',
  'protocols.progress.read',
  'locations.types.list',
  'botany.wishlist.list',
  'media.audit.read',
  'intelligence.sources.read',
])
const sortKeys: Record<string, string> = {
  [searchOperation]: 'Requested kind order, then id ascending within each kind.',
  'intelligence.recommendations.trace': 'createdAt then id descending',
  'workflows.drafts.list': 'name then id ascending',
  'workflows.evidence.read': 'recordedAt then id descending',
  'care.forecast.read': 'dueAt then task key ascending',
  'care.calendar.conflicts': 'Calendar assessment order. Recheck after schedule changes.',
  'care.events.read': 'performedAt descending then id ascending',
  'health.watches.read': 'startsAt descending then id ascending',
  'health.conditions.read': 'observedAt then id descending',
  'health.quarantines.read': 'startDate then id descending',
  'care.cadence.impact': 'Schedule assessment order bound to the impact fingerprint.',
  'care.personal.history': 'createdAt then id descending',
  'collection.transfer.history': 'requestedAt descending then id ascending',
  'protocols.templates.read': 'publishedAt descending then id ascending',
  'protocols.history.read': 'createdAt then id descending. Use beforeId within one enrollment.',
  'care.notifications.attention.read': 'dueAt then task key ascending. Recheck after schedule changes.',
  'care.tasks.read': 'dueAt then task key ascending',
  'substrates.history.read': 'changedAt then id descending',
  'substrates.list': 'name then id ascending',
  'care.reminders.list': 'dueAt then id ascending',
  'media.events.read': 'createdAt then id descending',
  'media.search': 'createdAt then id descending',
  'media.timeline.read': 'createdAt then id in the requested order',
  'intelligence.details.read': 'Metric evidence order bound to the assessment fingerprint.',
  'intelligence.recommendations.read': 'updatedAt descending then id ascending',
  'botany.propagations.read': 'date descending then id ascending',
  'botany.blooms.read': 'bloomStartDate descending then id ascending',
  'botany.sports.read': 'createdAt descending then id ascending',
  'care.queue.read': 'Live queue order. Recheck after care changes.',
}

export function contractGuide(
  op: Operation,
  inputSchema: unknown,
  outputSchema: unknown
): z.infer<typeof guide> {
  const input = inputSchema as Fields,
    output = outputSchema as Fields
  const fields = { ...input.properties }
  for (const branch of input.anyOf ?? input.oneOf ?? []) Object.assign(fields, branch.properties)
  const search = op.id === searchOperation
  const history = op.handler === 'careHistory' || op.handler === 'treatmentHistory'
  const write = op.accessType === 'write'
  const preview = op.id.endsWith('.preview')
  const core = op.handler === 'instances'
  const query = op.handler === 'plantQuery'
  const conditional: string[] = write ? versionGuidance(input, op.id) : []
  if (op.handler === 'coordinatedPlan')
    conditional.push(
      'Pass planOperations to account.permissions.explain. Each step needs its own source and write grants. Check conditional choices such as purchase fulfillment and session evidence separately.',
      'For an existing or newly purchased plant, reference an earlier health.condition.preview CREATE with conditionStep counted from one. For a purchase, put from on the condition only. Never combine from and conditionStep. For health.quarantine.preview START omit plantInstanceId. For treatments.enroll.preview omit targets, exclude, campaignId and singlePlan.conditionId. Put quarantine before enrollment. Starting a plan never records an application.',
      'Use exact preview inputs without collectionId or idempotencyKey. Purchase references are one-based. Put schedules before enrollment. An existing or new plant may join one botanical protocol and one condition-linked treatment in either order. For existing plants, include the reported plantInstanceId in enrollProtocol.plantInstanceIds. Use identical temporary settings where they overlap, including future stages. Use from.additionalAccessions only to group more new plants into that enrollment. Never supply existing plant IDs for new purchases. Never infer physical events. Check operations.plan.receipt with previewId before retrying. A queued label ID is a job, not a completed PDF.'
    )
  if (search)
    conditional.push(
      'Use account.permissions.explain with searchKinds to check all selected sources. Accessions respect location and resource grants. Other sources require collection-wide scope.',
      'Status and instance type filter accessions only. Include DEFINITION to match local names and aliases on accessions.'
    )
  if (op.id.startsWith('botany.purchases.orders.create.'))
    conditional.push(
      'Confirm acquisition separately. FULFILLED requires collection.wishlist.fulfill preview and commit. REPEAT_PURCHASE requires collection.wishlist.edit preview and commit.',
      'Check possible duplicates by date and definition with botany.purchases.orders.read before acknowledging exact IDs.'
    )
  if (op.id.startsWith('botany.purchases.questions.resolve.'))
    conditional.push(
      'Supplier links require botany.purchases.orders.correct preview and commit. Outlet retirement also requires collection.directory.status preview and commit.'
    )
  if (op.id.startsWith('care.group.'))
    conditional.push('At most 50 plant and activity pairs per atomic group. Review each group independently.')
  if (op.id.startsWith('treatments.preparation.') || op.id.startsWith('treatments.regimen.'))
    conditional.push('Keep one physical preparation together. Never infer individual amounts from the total.')
  if (query)
    conditional.push(
      'Event filter covers at most 366 days, inclusive start and exclusive end. Check moreIssues after five open issues.'
    )
  if (op.handler === 'issues')
    conditional.push('Observation subsets stop at ten. Use history tools for more evidence.')
  if (op.id.startsWith('health.session.'))
    conditional.push('photo requires media.timeline.read', 'treatment requires care.plans.read')
  if (op.id.startsWith('documents.report.') || op.id === 'documents.artifacts.queue')
    conditional.push('Supply report kind, selection and optional fields for source checks.')
  if (op.id.startsWith('care.record.')) conditional.push('fertilizer requires recipes.read and products.read')
  const order = byId.has(op.id)
    ? 'id ascending'
    : sortKeys[op.id] ??
      (fields.reportFingerprint
        ? 'Selected group order bound to the member fingerprint.'
        : history
        ? (op.handler === 'careHistory' ? 'performedAt' : 'appliedAt') + ' descending, then id ascending'
        : core
        ? 'id ascending or plantId then id ascending'
        : ['locations', 'collections'].includes(op.handler)
        ? 'id ascending or name then id ascending'
        : op.handler === 'definitions'
        ? 'id ascending or genus, species then id ascending'
        : query
        ? 'plantId then id ascending'
        : op.handler === 'issues'
        ? 'updatedAt descending then id ascending. Up to ten observations by recordedAt then id descending.'
        : op.handler === 'intelPests'
        ? 'createdAt descending then id ascending'
        : ['profiles', 'products', 'recipes'].includes(op.handler)
        ? 'id ascending'
        : op.id === 'health.transitions.read'
        ? 'recordedAt then id descending'
        : fields.sort?.enum?.join(', ') ?? 'Operation specific. Do not assume a stable cross-request order.')
  const paging = search
    ? 'Send nextCursor as cursor with the same query, kind order, filters and limit. Null ends the results. Each page checks current access.'
    : history
    ? 'Offset or cursor. Send start, then continuation.nextCursor with the same filters and limit. Null ends the history.'
    : fields.offset
    ? (fields.limit
        ? 'Offset and limit. '
        : op.id === 'collection.transfer.history' || op.id === 'collection.wishlist.watch.read'
        ? 'Offset in pages of 50. '
        : 'Offset in pages of 25. ') +
      (output.properties?.nextOffset
        ? 'Follow nextOffset until null.'
        : output.properties?.more
        ? 'Check more.'
        : output.properties?.hasMore
        ? 'Check hasMore.'
        : 'Respect the response bounds.') +
      (fields.fingerprint ? ' Repeat the fingerprint on later pages.' : '') +
      (output.properties?.truncated ? ' Check truncated separately from page completion.' : '') +
      (fields.reportFingerprint ? ' Retain the originating report fingerprint.' : '')
    : 'Use the declared response fields. A bounded result may be incomplete.'
  return {
    verb: preview ? 'preview' : op.id.endsWith('.commit') ? 'commit' : write ? 'write' : 'read',
    effect: op.displayName,
    attribution: write
      ? 'Act for the connected user. Report physical events only on explicit user evidence.'
      : 'Read under the connected user’s current access.',
    resource: op.category,
    humanStep:
      op.confirmation === 'axildb'
        ? 'Review the exact proposal in AxilDB before commit. Approval alone cannot establish a physical event.'
        : write
        ? 'Require an explicit request and check the documented prerequisites.'
        : 'No change approval.',
    selection: search
      ? 'Choose record kinds and a literal substring. Search only local collection records. Display labels are for reading. Use kind and id for lookups.'
      : core
      ? 'Search codes with q, status, definition or location within granted scope. Related fields can be redacted.'
      : query
      ? 'Active plants only. Requires a location and genus. Add issue or care history filters with collection-wide source access.'
      : op.description,
    fields: Object.keys(fields),
    order,
    paging,
    conditional,
    units:
      op.handler === 'treatmentHistory'
        ? 'doseUnit as recorded, waterVolumeMl in milliliters. Null means unknown.'
        : 'Preserve supplied units and nulls. See field definitions.',
    time: history
      ? 'UTC instants.'
      : 'Keep calendar dates local to the specified calendar. Preserve timestamp offsets.',
    limits: Object.entries(fields).flatMap(([key, v]) => {
      const max = v.maximum ?? v.maxItems ?? v.maxLength
      return max === undefined
        ? []
        : [key + ' ≤ ' + max + (v.default === undefined ? '' : ' (default ' + String(v.default) + ')')]
    }),
  }
}
