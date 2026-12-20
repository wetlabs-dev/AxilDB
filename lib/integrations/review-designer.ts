import {
  editorDraftSchema,
  parameters,
  quantityOf,
  type Definition,
  type Values,
} from '../protocols/definition'
import { recipeDraftCommand } from '../protocols/recipe-draft'
import { referenceKinds, referencePage } from '../protocols/reference-options'
import { forecast } from '../protocols/forecast'
import { simulate } from '../protocols/simulate'
import { editProtocol, reviewPublication, validateReferences } from '../protocols/store'
import { fail, IntegrationError } from './contracts'
import type { DB, Context } from './record-contracts'
import { type Proposal, page, zone } from './record-review'
import { recipeDetail } from './review-therapy-history'
import * as s from './review-designer-contracts'

const fields = {
  id: true,
  version: true,
  kind: true,
  name: true,
  published: true,
  archivedAt: true,
  updatedAt: true,
} as const
function header({
  archivedAt,
  updatedAt,
  ...row
}: {
  archivedAt: Date | null
  updatedAt: Date
  id: string
  kind: string
  name: string
  version: number
  published: number | null
}) {
  return { ...row, archived: !!archivedAt, updatedAt: updatedAt.toISOString() }
}

// Include linked product versions even for an unfinished draft with no runnable regimen.
// Return only the safe reference labels in the review, never the backing records.
export async function designerReferences(
  db: DB,
  collectionId: string,
  definition: Definition,
  values?: Values
) {
  const ids = new Map<string, Set<string>>(referenceKinds.map((kind) => [kind, new Set<string>()]))
  for (const p of definition.parameters) {
    const group = ids.get(p.type)
    const ref = values ? values[p.key] : p.default
    if (!group || ref === undefined) continue
    if (typeof ref !== 'string' || !ref || ref.length > 100) return fail(422, 'invalid_workflow_reference')
    group.add(ref)
  }
  const references = await validateReferences(db, collectionId, definition, values).catch(() =>
    fail(409, 'workflow_reference_unavailable')
  )
  const where = (kind: string) => ({ collectionId, id: { in: [...ids.get(kind)!] } })
  const stamp = { id: true, updatedAt: true }
  const orderBy = { id: 'asc' as const }
  const locations = await db.location.findMany({ where: where('LOCATION'), select: stamp, orderBy })
  const profiles = await db.inspectionProfile.findMany({ where: where('PROFILE'), select: stamp, orderBy })
  const substrates = await db.substrateRecipeVersion.findMany({
    where: where('SUBSTRATE'),
    select: { id: true, substrateRecipeId: true, activeForRecipe: { select: stamp } },
    orderBy,
  })
  if (substrates.some((s) => s.substrateRecipeId !== s.activeForRecipe?.id))
    return fail(409, 'workflow_reference_unavailable')
  const treatments = []
  for (const id of ids.get('TREATMENT')!) {
    const t = await recipeDetail(db, collectionId, id)
    treatments.push({
      id,
      updatedAt: t.updatedAt,
      products: t.products.map(({ id, amount, unit, product }) => ({
        id,
        amount,
        unit,
        productId: product.id,
        updatedAt: product.updatedAt,
      })),
    })
  }
  return { references, locations, profiles, substrates, treatments }
}

export async function read(db: DB, ctx: Context, op: string, input: unknown): Promise<unknown> {
  if (op === 'workflows.drafts.list') {
    const { collectionId, archived, kind, offset, limit } = s.list.parse(input)
    const rows = await db.protocol.findMany({
      where: { collectionId, archivedAt: archived ? { not: null } : null, kind },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      skip: offset,
      take: limit + 1,
      select: fields,
    })
    return page(rows.map(header), limit)
  }
  if (op === 'workflows.references.read') {
    const { collectionId, kind, search, page } = s.references.parse(input)
    return referencePage(db, collectionId, kind, search, page)
  }
  if (op === 'workflows.drafts.read') {
    const { collectionId, id } = s.detail.parse(input)
    const row = await db.protocol.findFirst({
      where: { collectionId, id },
      select: { ...fields, draft: true },
    })
    if (!row) return fail(404, 'resource_not_found')
    const { draft: stored, ...meta } = row
    const draft = editorDraftSchema.parse({ ...(stored as object), kind: row.kind, name: row.name })
    // Keep the local draft repairable if a default was retired. Never expand stale references.
    const publishable = await designerReferences(db, collectionId, draft)
      .then(() => reviewPublication(db, collectionId, row))
      .then(
        () => true,
        () => false
      )
    return { ...header(meta), draft, publishable }
  }
  if (op !== 'workflows.simulate') return fail(400, 'unsupported_operation')
  const { collectionId, id, version, start, accession, draft, values: supplied } = s.projection.parse(input)
  if (new Set(supplied.map((v) => v.key)).size !== supplied.length)
    return fail(422, 'duplicate_workflow_parameter')
  const row = await db.protocol.findFirst({ where: { collectionId, id, version } })
  if (!row) return fail(409, 'version_conflict')
  const timeZone = await zone(db, ctx.user.id)
  try {
    if (draft && (draft.kind !== row.kind || JSON.stringify(draft).length > 100000))
      return fail(422, 'invalid_workflow_draft')
    const { definition } = await reviewPublication(
      db,
      collectionId,
      draft ? { ...row, draft, name: draft.name } : row
    )
    const values = parameters(definition, Object.fromEntries(supplied.map((v) => [v.key, v.value])))
    await designerReferences(db, collectionId, definition, values)
    const occurrences = definition.stages
      .flatMap((stage) => stage.actions)
      .reduce((n, a) => n + (a.repeat ? quantityOf(a.repeat.count, values) : 1), 0)
    if (occurrences > 2000) return fail(422, 'workflow_projection_too_large')
    const { subject, resolved, warnings, minimumDays } = await forecast(
      db,
      { collectionId, userId: ctx.user.id },
      id,
      accession ?? '',
      definition,
      values,
      new Date()
    )
    const { earliestCompletion, stages } = simulate(
      definition,
      values,
      new Date(start),
      timeZone,
      minimumDays
    )
    return {
      projected: true,
      subject,
      resolved,
      warnings,
      timeZone,
      earliestCompletion,
      values: Object.entries(values).map(([key, value]) => ({ key, value })),
      stages,
    }
  } catch (error) {
    if (error instanceof IntegrationError) throw error
    return fail(422, 'workflow_cannot_simulate')
  }
}

export async function review(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const p =
    op === 'workflows.drafts.recipe'
      ? { ...s.recipe.parse(input), kind: 'recipe' as const }
      : op === 'workflows.drafts.save'
      ? { ...s.save.parse(input), kind: 'save' as const }
      : op === 'workflows.drafts.create'
      ? { ...s.create.parse(input), kind: 'create' as const }
      : fail(400, 'unsupported_operation')
  const { collectionId } = p
  const userId = ctx.user.id
  const before =
    p.kind === 'save'
      ? await db.protocol.findFirst({
          where: { collectionId, id: p.id, version: p.version, archivedAt: null },
          select: { ...fields, draft: true },
        })
      : null
  if (p.kind === 'save' && !before) return fail(409, 'version_conflict')
  const generated =
    p.kind === 'recipe'
      ? await recipeDraftCommand(db, collectionId, p.recipeId).catch(() =>
          fail(409, 'workflow_recipe_unavailable')
        )
      : null
  const draft = p.kind !== 'recipe' ? p.draft : generated!.draft
  if (before && before.kind !== draft.kind) return fail(422, 'workflow_kind_immutable')
  if (JSON.stringify(draft).length > 100000) return fail(422, 'workflow_draft_too_large')
  const snapshot = await designerReferences(db, collectionId, draft)
  const command = before
    ? { operation: 'SAVE', id: before.id, version: before.version, name: draft.name, draft }
    : { operation: 'CREATE', name: draft.name, kind: draft.kind, draft }
  return {
    state: { before, command, snapshot },
    summary: [
      before
        ? 'Replace draft · ' + before.name + ' · version ' + before.version
        : 'New draft · ' + draft.name,
      ...(before ? ['Previous draft · ' + JSON.stringify(before.draft)] : []),
      ...(generated ? ['Generated draft · ' + JSON.stringify(generated.draft)] : []),
      ...Object.entries(snapshot.references).map(([key, value]) => key + ' · ' + JSON.stringify(value)),
    ],
    warnings: [
      'Only the draft changes. Publication requires separate review. Existing enrollments keep their revisions.',
    ],
    save: async (previewId) => {
      const { approvedAt } = await db.integrationMutationPreview.findUniqueOrThrow({
        where: { id: previewId },
        select: { approvedAt: true },
      })
      if (!approvedAt) return fail(409, 'approval_required')
      return editProtocol(
        db,
        {
          collectionId,
          userId,
          approval: { previewId, approvedAt: approvedAt.toISOString(), approvedBy: userId },
        },
        'integration.' + previewId,
        command
      )
    },
  }
}
