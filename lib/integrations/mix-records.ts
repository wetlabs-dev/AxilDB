import type { SubstrateRecipeVersion, SubstrateRecipe, SubstrateComponent, Prisma } from '@prisma/client'
import * as schema from './mix-contracts'
import { fail } from './contracts'
import type { Context, DB } from './record-contracts'
import { page, paging, version, type Proposal } from './record-review'
import { substrateSlug } from '../substrates'
import { substrateVisualDefaults } from '../substrate-visuals'
import {
  checkComposition,
  saveSubstrateComponent,
  updateSubstrateFamily,
  createSubstrateFamily,
  copySubstrateVersion,
  replaceSubstrateDraft,
  publishSubstrateDraft,
  substrateRevision,
  editableDraft,
  SubstrateConflict,
} from '../substrate-lifecycle'

const limit = 100
const shape = {
  recipe: true,
  components: { take: 51, include: { component: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.SubstrateRecipeVersionInclude

function describe(row: SubstrateRecipeVersion & { recipe: SubstrateRecipe }) {
  const { recipe: family } = row
  return {
    id: row.id,
    versionNumber: row.versionNumber,
    status: row.status,
    totalPercent: Number(row.totalPercent),
    changeSummary: row.changeSummary,
    createdAt: row.createdAt.toISOString(),
    supersededAt: row.supersededAt?.toISOString() ?? null,
    family: {
      id: family.id,
      name: family.name,
      description: family.description,
      intendedUse: family.intendedUse,
      updatedAt: family.updatedAt.toISOString(),
      archivedAt: family.archivedAt?.toISOString() ?? null,
      activeVersionId: family.activeVersionId,
    },
  }
}

async function load(db: DB, collectionId: string, id: string) {
  const row = await db.substrateRecipeVersion.findFirstOrThrow({
    where: { collectionId, id, recipe: { collectionId } },
    include: shape,
  })
  if (
    row.components.length > 50 ||
    row.components.some((r) => r.collectionId !== collectionId || r.component.collectionId !== collectionId)
  )
    return fail(409, 'review_mix_dependencies')
  await assertPointers(db, collectionId, [row.recipe])
  return row
}

async function checkEdges(db: DB, collectionId: string, ids: string[]) {
  if (!ids.length) return
  const foreign = await db.substrateRecipeComponent.findFirst({
    where: {
      substrateRecipeVersionId: { in: ids },
      OR: [{ collectionId: { not: collectionId } }, { component: { collectionId: { not: collectionId } } }],
    },
    select: { id: true },
  })
  if (foreign) return fail(409, 'review_mix_dependencies')
}

async function assertPointers(db: DB, collectionId: string, families: SubstrateRecipe[]) {
  const refs = new Map(families.filter((f) => f.activeVersionId).map((f) => [f.activeVersionId!, f.id]))
  if (!refs.size) return
  const active = await db.substrateRecipeVersion.findMany({
    where: { collectionId, id: { in: [...refs.keys()] }, status: 'ACTIVE' },
    select: { id: true, substrateRecipeId: true },
  })
  if (active.length !== refs.size || active.some((v) => v.substrateRecipeId !== refs.get(v.id)))
    return fail(409, 'review_mix_dependencies')
}

function componentDto(c: SubstrateComponent) {
  const { collectionId: _scope, createdAt: _date, createdByUserId: _creator, slug: _slug, starterKey: _starter, ...item } = c
  return { ...item, updatedAt: c.updatedAt.toISOString(), archivedAt: c.archivedAt?.toISOString() ?? null }
}

export async function readMix(db: DB, _ctx: Context, op: string, input: unknown) {
  if (op === 'recipes.mix.components') {
    const p = schema.mixComponents.parse(input)
    const rows = await db.substrateComponent.findMany({
      ...paging(p),
      where: { collectionId: p.collectionId, id: p.id, active: p.active },
    })
    return page(rows.map(componentDto), p.limit)
  }
  if (op === 'recipes.mix.list') {
    const p = schema.mixList.parse(input)
    const rows = await db.substrateRecipeVersion.findMany({
      ...paging(p),
      where: {
        collectionId: p.collectionId,
        substrateRecipeId: p.familyId,
        recipe: { collectionId: p.collectionId },
      },
      include: { recipe: true },
    })
    await checkEdges(
      db,
      p.collectionId,
      rows.map((r) => r.id)
    )
    await assertPointers(
      db,
      p.collectionId,
      rows.map((r) => r.recipe)
    )
    return page(rows.map(describe), p.limit)
  }
  if (op !== 'recipes.mix.read') return fail(400, 'invalid_mix_operation')
  const { collectionId, versionId } = schema.mixRead.parse(input)
  const row = await load(db, collectionId, versionId)
  return {
    ...describe(row),
    revision: substrateRevision(row.recipe, row),
    notes: row.notes,
    components: row.components.map((r) => ({
      substrateComponentId: r.substrateComponentId,
      name: r.component.name,
      active: r.component.active && !r.component.archivedAt,
      percentByVolume: Number(r.percentByVolume),
      notes: r.notes,
    })),
  }
}

function audit(db: DB, ctx: Context, op: string, collectionId: string, reason: string) {
  return async (previewId: string, entityType: string, id: string, before: unknown, after: unknown) => {
    await db.auditLog.create({
      data: {
        collectionId,
        userId: ctx.user.id,
        entityType,
        entityId: id,
        action: before === null ? 'CREATE' : op.endsWith('.activate') ? 'ACTIVATE' : 'UPDATE',
        summary: op,
        metadata: JSON.stringify({ previewId, reason, before, after }),
      },
    })
    return { id }
  }
}

async function uniqueName(db: DB, collectionId: string, name: string, component: boolean, exclude?: string) {
  const slug = substrateSlug(name)
  if (!slug) return fail(400, 'invalid_mix_name')
  const where = { collectionId, slug, id: exclude ? { not: exclude } : undefined }
  if (component ? await db.substrateComponent.count({ where }) : await db.substrateRecipe.count({ where }))
    return fail(409, 'duplicate_mix_name')
  return slug
}

async function componentReview(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const p =
    op === 'recipes.mix.component.create'
      ? schema.mixComponentCreate.parse(input)
      : op === 'recipes.mix.component.edit'
      ? schema.mixComponentEdit.parse(input)
      : op === 'recipes.mix.component.status'
      ? schema.mixComponentStatus.parse(input)
      : fail(400, 'invalid_mix_operation')
  const { collectionId } = p
  const before =
    'id' in p ? await db.substrateComponent.findFirstOrThrow({ where: { collectionId, id: p.id } }) : null
  if (before && 'expectedUpdatedAt' in p) version(before, p.expectedUpdatedAt)
  if ('active' in p && p.active === before?.active) return fail(409, 'already_in_requested_state')
  if ('fields' in p && !Object.keys(p.fields).length) return fail(400, 'empty_change')
  const fields = 'fields' in p ? p.fields : {}
  const name = fields.name ?? before?.name
  if (!name) return fail(400, 'invalid_mix_name')
  const slug = fields.name ? await uniqueName(db, collectionId, name, true, before?.id) : before!.slug
  const defaults = substrateVisualDefaults({ name, slug })
  const links = before
    ? await db.substrateRecipeComponent.findMany({
        where: { substrateComponentId: before.id },
        take: limit + 1,
        orderBy: { id: 'asc' },
        include: { recipeVersion: { include: { recipe: true } } },
      })
    : []
  if (
    links.length > limit ||
    links.some(
      (r) =>
        r.collectionId !== collectionId ||
        r.recipeVersion.collectionId !== collectionId ||
        r.recipeVersion.recipe.collectionId !== collectionId
    )
  )
    return fail(409, 'review_mix_dependencies')
  await checkEdges(
    db,
    collectionId,
    links.map((r) => r.substrateRecipeVersionId)
  )
  const summary = [before ? 'Shared component · ' + before.name : 'Create component · ' + name]
  if (links.length)
    summary.push(
      'Existing formulations retain this component link and show its current label.',
      ...links.map(({ recipeVersion: v }) => v.recipe.name + ' v' + v.versionNumber + ' · ' + v.status)
    )
  const log = audit(db, ctx, op, collectionId, p.reason)
  return {
    state: { before, links },
    summary,
    save: async (previewId) => {
      const data =
        'active' in p
          ? { active: p.active }
          : {
              ...(before
                ? {}
                : {
                    displayColor: defaults.color,
                    displayPattern: defaults.pattern,
                    shortLabel: defaults.shortLabel,
                    visualFamily: defaults.family,
                  }),
              ...fields,
              name,
              slug,
            }
      const saved = await saveSubstrateComponent(
        db,
        collectionId,
        { id: ctx.user.id, role: ctx.user.role },
        before,
        data
      )
      return log(previewId, 'SUBSTRATE_COMPONENT', saved.id, before, saved)
    },
  }
}

async function versions(db: DB, family: SubstrateRecipe) {
  const rows = await db.substrateRecipeVersion.findMany({
    where: { substrateRecipeId: family.id },
    take: limit + 1,
    orderBy: { versionNumber: 'desc' },
  })
  if (
    rows.length > limit ||
    rows.some(
      (r) =>
        r.collectionId !== family.collectionId ||
        (r.status === 'ACTIVE') !== (family.activeVersionId === r.id)
    ) ||
    (family.activeVersionId && !rows.some((r) => r.id === family.activeVersionId))
  )
    return fail(409, 'review_mix_dependencies')
  await checkEdges(
    db,
    family.collectionId,
    rows.map((r) => r.id)
  )
  return rows
}
const unchanged =
  'Existing preferences and plant assignments stay on their recorded versions. No care is recorded.'
async function familyReview(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const edit = op === 'recipes.mix.edit' ? schema.mixEdit.parse(input) : null
  const p = edit ?? schema.mixLifecycle.parse(input)
  const { collectionId, id } = p
  const family = await db.substrateRecipe.findFirstOrThrow({ where: { collectionId, id } })
  version(family, p.expectedUpdatedAt)
  const restore = op === 'recipes.mix.restore'
  if (restore !== Boolean(family.archivedAt)) return fail(409, 'invalid_mix_state')
  const all = await versions(db, family)
  const active = family.activeVersionId ? await load(db, collectionId, family.activeVersionId) : null
  if (restore && active) await checkComposition(db, collectionId, active.components, true)
  const fields = edit?.fields
  if (fields && !Object.keys(fields).length) return fail(400, 'empty_change')
  const slug = fields?.name ? await uniqueName(db, collectionId, fields.name, false, id) : family.slug
  const log = audit(db, ctx, op, collectionId, p.reason)
  return {
    state: { family, all, active },
    summary: [
      family.name + ' · ' + all.length + ' versions',
      'Family details apply to all versions.',
      unchanged,
    ],
    save: async (previewId) => {
      const saved = await updateSubstrateFamily(
        db,
        family,
        { id: ctx.user.id, role: ctx.user.role },
        fields ? { ...fields, slug } : { archivedAt: restore ? null : new Date() }
      )
      return log(previewId, 'SUBSTRATE_RECIPE', id, family, saved)
    },
  }
}

type Rows = ReturnType<typeof schema.mixCreate.parse>['components']
function prepareRows(rows: Rows, prior: { substrateComponentId: string; notes: string | null }[] = []) {
  const notes = new Map(prior.map((r) => [r.substrateComponentId, r.notes]))
  return rows.map((r, sortOrder) => ({
    ...r,
    sortOrder,
    notes: r.notes === undefined ? notes.get(r.substrateComponentId) ?? null : r.notes,
  }))
}
async function formulationReview(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  const actor = { id: ctx.user.id, role: ctx.user.role }
  if (op === 'recipes.mix.create') {
    const p = schema.mixCreate.parse(input)
    const { collectionId, fields } = p
    await uniqueName(db, collectionId, fields.name, false)
    const components = prepareRows(p.components)
    const selected = await checkComposition(db, collectionId, components, true)
    const log = audit(db, ctx, op, collectionId, p.reason)
    return {
      state: selected,
      summary: ['Create draft · ' + fields.name, ...selected.map((c) => c.name + ' · ' + c.id), unchanged],
      save: async (previewId) => {
        const result = await createSubstrateFamily(
          db,
          collectionId,
          actor,
          fields,
          {
            components,
            notes: p.notes ?? null,
            changeSummary: p.changeSummary === undefined ? 'Initial formulation' : p.changeSummary,
          },
          false
        )
        return log(previewId, 'SUBSTRATE_RECIPE', result.family.id, null, { ...result, components })
      },
    }
  }
  const copy = op === 'recipes.mix.revise' ? schema.mixRevise.parse(input) : null
  const draft = op === 'recipes.mix.draft' ? schema.mixDraft.parse(input) : null
  const publish = op === 'recipes.mix.activate'
  const p = copy ?? draft ?? (publish ? schema.mixActivate.parse(input) : fail(400, 'invalid_mix_operation'))
  const { collectionId, versionId: id, expectedRevision } = p
  const prior = await load(db, collectionId, id)
  const { recipe } = prior
  if (recipe.archivedAt || expectedRevision !== substrateRevision(recipe, prior))
    return fail(409, 'version_conflict')
  const all = await versions(db, recipe)
  if (!copy && !(await db.substrateRecipeVersion.count({ where: { id, collectionId, ...editableDraft } })))
    return fail(409, 'immutable_mix')
  if (copy && all.length >= limit) return fail(409, 'review_mix_dependencies')
  const priorActive =
    publish && recipe.activeVersionId ? await load(db, collectionId, recipe.activeVersionId) : null
  if (draft && !draft.components && draft.notes === undefined && draft.changeSummary === undefined)
    return fail(400, 'empty_change')
  const components = draft?.components ? prepareRows(draft.components, prior.components) : prior.components
  const selected = await checkComposition(db, collectionId, components, true)
  const names = new Map(selected.map((c) => [c.id, c.name]))
  const summary = [
    recipe.name + ' v' + prior.versionNumber + ' · ' + prior.status,
    unchanged,
    ...components.map((c) => String(c.percentByVolume) + '% · ' + names.get(c.substrateComponentId)),
  ]
  const next = all[0].versionNumber + 1
  if (copy) summary.push('Copy to draft v' + next)
  if (publish)
    summary.push(
      priorActive ? 'Supersede v' + priorActive.versionNumber : 'Publish the first active version.'
    )
  const log = audit(db, ctx, op, collectionId, p.reason)
  return {
    state: { prior, all, selected, priorActive },
    summary,
    save: async (previewId) => {
      if (copy) {
        const summary =
          copy.changeSummary !== undefined ? copy.changeSummary : 'Copied from v' + prior.versionNumber
        const saved = await copySubstrateVersion(db, recipe, actor, prior, next, summary)
        return log(previewId, 'SUBSTRATE_RECIPE_VERSION', saved.id, null, {
          ...saved,
          sourceVersionId: id,
          components,
        })
      }
      if (draft) {
        const saved = await replaceSubstrateDraft(
          db,
          collectionId,
          id,
          expectedRevision,
          {
            components,
            notes: draft.notes === undefined ? prior.notes : draft.notes,
            changeSummary: draft.changeSummary === undefined ? prior.changeSummary : draft.changeSummary,
          },
          !!draft.components
        )
        return log(previewId, 'SUBSTRATE_RECIPE_VERSION', id, prior, { ...saved, components })
      }
      const saved = await publishSubstrateDraft(db, collectionId, actor, id, expectedRevision)
      return log(previewId, 'SUBSTRATE_RECIPE_VERSION', id, { prior, priorActive }, saved)
    },
  }
}

export async function reviewMix(db: DB, ctx: Context, op: string, input: unknown): Promise<Proposal> {
  try {
    if (op.startsWith('recipes.mix.component.')) return await componentReview(db, ctx, op, input)
    if (['recipes.mix.edit', 'recipes.mix.archive', 'recipes.mix.restore'].includes(op))
      return await familyReview(db, ctx, op, input)
    return await formulationReview(db, ctx, op, input)
  } catch (error) {
    if (error instanceof SubstrateConflict) return fail(409, 'invalid_mix_composition')
    throw error
  }
}
