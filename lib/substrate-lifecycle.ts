import { createHash } from 'node:crypto'
import type {
  Prisma,
  SubstrateRecipe,
  SubstrateRecipeComponent,
  SubstrateRecipeVersion,
  SubstrateComponent,
} from '@prisma/client'
import { emitDomainEvent } from './events/emit'
import { percentTotal, substrateSlug, validRecipeTotal } from './substrates'

type DB = Prisma.TransactionClient
type Actor = { id: string; role?: string | null }
type Ingredient = Pick<SubstrateRecipeComponent, 'substrateComponentId' | 'sortOrder' | 'notes'> & {
  percentByVolume: number | Prisma.Decimal
}
type Formulation = { changeSummary: string | null; notes: string | null; components: Ingredient[] }
type Loaded = SubstrateRecipeVersion & {
  components: Array<SubstrateRecipeComponent & { component: SubstrateComponent }>
}

export class SubstrateConflict extends Error {}

// Draft versions lack an updatedAt column. Include family publication, rows, order and component edits.
export function substrateRevision(family: SubstrateRecipe, version: Loaded) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        family.id,
        family.updatedAt,
        family.activeVersionId,
        family.archivedAt,
        version.id,
        version.versionNumber,
        version.status,
        version.totalPercent,
        version.notes,
        version.changeSummary,
        version.components.map((r) => [
          r.id,
          r.substrateComponentId,
          r.sortOrder,
          r.percentByVolume,
          r.notes,
          r.component.updatedAt,
          r.component.active,
          r.component.archivedAt,
        ]),
      ])
    )
    .digest('hex')
}

export async function checkComposition(db: DB, collectionId: string, rows: Ingredient[], complete: boolean) {
  const ids = rows.map((r) => r.substrateComponentId)
  if (
    !rows.length ||
    new Set(ids).size !== rows.length ||
    rows.some((r) => !(Number(r.percentByVolume) > 0 && Number(r.percentByVolume) <= 100))
  )
    throw new SubstrateConflict('Use each component once with a positive percentage up to 100%.')
  if (complete && !validRecipeTotal(percentTotal(rows)))
    throw new SubstrateConflict('The formulation must total 100% by volume.')
  const selected = await db.substrateComponent.findMany({
    where: { collectionId, id: { in: ids }, active: true, archivedAt: null },
    orderBy: { id: 'asc' },
  })
  if (selected.length !== ids.length)
    throw new SubstrateConflict('One or more substrate components are unavailable in this collection.')
  return selected
}

function formulationData(collectionId: string, formulation: Formulation) {
  const { notes, changeSummary, components } = formulation
  return {
    notes,
    changeSummary,
    totalPercent: percentTotal(components),
    components: {
      create: components.map(({ substrateComponentId, percentByVolume, sortOrder, notes }) => ({
        collectionId,
        substrateComponentId,
        percentByVolume,
        sortOrder,
        notes,
      })),
    },
  }
}

export async function createSubstrateFamily(
  db: DB,
  collectionId: string,
  actor: Actor,
  fields: { name: string; intendedUse?: string | null; description?: string | null },
  formulation: Formulation,
  activate: boolean
) {
  await checkComposition(db, collectionId, formulation.components, activate)
  const family = await db.substrateRecipe.create({
    data: { collectionId, ...fields, slug: substrateSlug(fields.name), createdByUserId: actor.id },
  })
  const version = await db.substrateRecipeVersion.create({
    data: {
      collectionId,
      substrateRecipeId: family.id,
      versionNumber: 1,
      status: 'DRAFT',
      createdByUserId: actor.id,
      ...formulationData(collectionId, formulation),
    },
  })
  await emitDomainEvent(db, {
    eventType: 'substrate.recipe_created',
    collectionId,
    aggregateId: family.id,
    actor,
    idempotencyKey: `substrate-recipe:${family.id}:created`,
    payload: {
      subjectId: family.id,
      recordId: version.id,
      recordType: 'SubstrateRecipeVersion',
      displayName: family.name + ' v1',
      status: activate ? 'ACTIVE' : 'DRAFT',
      totalPercent: Number(version.totalPercent),
    },
  })
  if (!activate) return { family, version }
  const published = await publishSubstrateDraft(db, collectionId, actor, version.id)
  return { family: published.family, version: published.version }
}

export async function copySubstrateVersion(
  db: DB,
  family: SubstrateRecipe,
  actor: Actor,
  source: Loaded,
  nextNumber: number,
  changeSummary: string | null
) {
  const { collectionId, id } = family
  if (
    family.archivedAt ||
    source.substrateRecipeId !== id ||
    source.collectionId !== collectionId ||
    source.components.some(
      (r) => r.collectionId !== collectionId || r.component.collectionId !== collectionId
    )
  )
    throw new SubstrateConflict('This formulation is unavailable.')
  await checkComposition(db, collectionId, source.components, false)
  const version = await db.substrateRecipeVersion.create({
    data: {
      collectionId,
      substrateRecipeId: id,
      versionNumber: nextNumber,
      status: 'DRAFT',
      createdByUserId: actor.id,
      ...formulationData(collectionId, { ...source, changeSummary }),
    },
  })
  await emitDomainEvent(db, {
    eventType: 'substrate.recipe_version_created',
    collectionId,
    aggregateId: id,
    actor,
    idempotencyKey: `substrate-recipe:${id}:v${nextNumber}:created`,
    payload: {
      subjectId: id,
      recordId: version.id,
      recordType: 'SubstrateRecipeVersion',
      displayName: `${family.name} v${nextNumber}`,
      sourceVersion: source.versionNumber,
    },
  })
  return version
}

export const editableDraft = {
  status: 'DRAFT',
  supersededAt: null,
  activeForRecipe: null,
  recommendations: { none: {} },
  currentAssignments: { none: {} },
  previousHistory: { none: {} },
  newHistory: { none: {} },
  careEvents: { none: {} },
} satisfies Prisma.SubstrateRecipeVersionWhereInput

async function draftState(db: DB, collectionId: string, id: string, expectedRevision?: string) {
  const draft = await db.substrateRecipeVersion.findFirst({
    where: { id, collectionId, ...editableDraft, recipe: { collectionId, archivedAt: null } },
    include: {
      recipe: true,
      components: { include: { component: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
    },
  })
  if (
    !draft ||
    draft.components.some(
      (r) => r.collectionId !== collectionId || r.component.collectionId !== collectionId
    ) ||
    (expectedRevision !== undefined && substrateRevision(draft.recipe, draft) !== expectedRevision)
  )
    throw new SubstrateConflict('This draft has changed or is unavailable. Review the latest version.')
  return draft
}

export async function replaceSubstrateDraft(
  db: DB,
  collectionId: string,
  id: string,
  expectedRevision: string,
  formulation: Formulation,
  replaceRows: boolean
) {
  const draft = await draftState(db, collectionId, id, expectedRevision)
  await checkComposition(db, collectionId, formulation.components, false)
  const { components, ...fields } = formulationData(collectionId, formulation)
  // Guard the parent write before touching any children, even for submissions from an old editor.
  return db.substrateRecipeVersion.update({
    where: { id, collectionId, substrateRecipeId: draft.substrateRecipeId, ...editableDraft },
    data: {
      ...fields,
      ...(replaceRows ? { components: { deleteMany: { collectionId }, ...components } } : {}),
    },
  })
}

export async function publishSubstrateDraft(
  db: DB,
  collectionId: string,
  actor: Actor,
  id: string,
  expectedRevision?: string
) {
  const draft = await draftState(db, collectionId, id, expectedRevision)
  const { recipe } = draft
  await checkComposition(db, collectionId, draft.components, true)
  const active = await db.substrateRecipeVersion.findMany({
    where: { substrateRecipeId: recipe.id, status: 'ACTIVE' },
    take: 2,
  })
  if (
    active.length !== (recipe.activeVersionId ? 1 : 0) ||
    active.some((v) => v.collectionId !== collectionId || v.id !== recipe.activeVersionId)
  )
    throw new SubstrateConflict('Review the currently published version.')
  const family = await db.substrateRecipe.update({
    where: {
      id: recipe.id,
      collectionId,
      archivedAt: null,
      updatedAt: recipe.updatedAt,
      AND: { activeVersionId: recipe.activeVersionId },
    },
    data: { activeVersionId: id },
  })
  const previous = recipe.activeVersionId
    ? await db.substrateRecipeVersion.update({
        where: { id: recipe.activeVersionId, collectionId, substrateRecipeId: recipe.id, status: 'ACTIVE' },
        data: { status: 'SUPERSEDED', supersededAt: new Date() },
      })
    : null
  const version = await db.substrateRecipeVersion.update({
    where: { id, collectionId, substrateRecipeId: recipe.id, status: 'DRAFT', supersededAt: null },
    data: { status: 'ACTIVE', totalPercent: percentTotal(draft.components) },
  })
  await emitDomainEvent(db, {
    eventType: 'substrate.recipe_version_activated',
    collectionId,
    aggregateId: recipe.id,
    actor,
    idempotencyKey: `substrate-recipe:${recipe.id}:v${version.versionNumber}:activated`,
    payload: {
      subjectId: recipe.id,
      recordId: id,
      recordType: 'SubstrateRecipeVersion',
      displayName: `${recipe.name} v${version.versionNumber}`,
      versionNumber: version.versionNumber,
    },
  })
  return { family, version, previous }
}

type ComponentFields = Pick<SubstrateComponent, 'name' | 'slug'> &
  Partial<
    Pick<
      SubstrateComponent,
      | 'category'
      | 'description'
      | 'particleSize'
      | 'organicity'
      | 'waterRetention'
      | 'aeration'
      | 'drainage'
      | 'cationExchangeCapacity'
      | 'longevity'
      | 'phTendency'
      | 'renewable'
      | 'notes'
      | 'displayColor'
      | 'displayPattern'
      | 'shortLabel'
      | 'visualFamily'
    >
  >

export async function saveSubstrateComponent(
  db: DB,
  collectionId: string,
  actor: Actor,
  prior: SubstrateComponent | null,
  change: ComponentFields | { active: boolean }
) {
  let saved: SubstrateComponent
  if ('active' in change) {
    if (!prior || change.active === prior.active) throw new SubstrateConflict('This component has changed.')
    saved = await db.substrateComponent.update({
      where: { collectionId, id: prior.id, updatedAt: prior.updatedAt, active: prior.active },
      data: { active: change.active, archivedAt: change.active ? null : new Date() },
    })
  } else if (prior) {
    saved = await db.substrateComponent.update({
      where: { collectionId, id: prior.id, updatedAt: prior.updatedAt },
      data: change,
    })
  } else {
    saved = await db.substrateComponent.create({
      data: { collectionId, createdByUserId: actor.id, ...change },
    })
  }
  const eventType = !prior
    ? 'substrate.component_created'
    : 'active' in change && !change.active
    ? 'substrate.component_archived'
    : 'substrate.component_updated'
  const action = 'active' in change ? (change.active ? 'restored' : 'archived') : 'updated'
  await emitDomainEvent(db, {
    eventType,
    collectionId,
    actor,
    aggregateId: saved.id,
    idempotencyKey:
      'substrate-component:' +
      saved.id +
      ':' +
      (prior ? action + ':' + saved.updatedAt.toISOString() : 'created'),
    payload: {
      subjectId: saved.id,
      recordId: saved.id,
      recordType: 'SubstrateComponent',
      displayName: saved.name,
      ...('active' in change ? {} : { category: saved.category }),
    },
  })
  return saved
}

export async function updateSubstrateFamily(
  db: DB,
  prior: SubstrateRecipe,
  actor: Actor,
  change:
    | Partial<Pick<SubstrateRecipe, 'name' | 'slug' | 'description' | 'intendedUse'>>
    | { archivedAt: Date | null }
) {
  const { collectionId, id } = prior
  const lifecycle = 'archivedAt' in change
  if (lifecycle && !change.archivedAt && prior.activeVersionId) {
    const active = await db.substrateRecipeVersion.findFirstOrThrow({
      where: { collectionId, id: prior.activeVersionId, substrateRecipeId: id, status: 'ACTIVE' },
      include: { components: true },
    })
    if (active.components.some((r) => r.collectionId !== collectionId))
      throw new SubstrateConflict('Review the active formulation.')
    await checkComposition(db, collectionId, active.components, true)
  }
  const saved = await db.substrateRecipe.update({
    where: { collectionId, id, updatedAt: prior.updatedAt, archivedAt: prior.archivedAt },
    data: change,
  })
  if (lifecycle)
    await emitDomainEvent(db, {
      eventType: 'substrate.recipe_archived',
      collectionId,
      aggregateId: id,
      actor,
      idempotencyKey:
        'substrate-recipe:' +
        id +
        ':' +
        (saved.archivedAt ? 'archived' : 'restored') +
        ':' +
        saved.updatedAt.toISOString(),
      payload: {
        subjectId: id,
        recordId: id,
        recordType: 'SubstrateRecipe',
        displayName: saved.name,
        archived: Boolean(saved.archivedAt),
      },
    })
  return saved
}
