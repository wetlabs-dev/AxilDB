/** External availability has one meaning across catalog and dependency projections.
 * A stored active flag does not publish a draft or restore an archived recipe.
 */
export const recipeLifecycleStates = ['ACTIVE', 'DRAFT', 'INACTIVE', 'ARCHIVED'] as const
export function recipeAvailability(recipe: { active: boolean; draft?: boolean; archivedAt?: Date | null }) {
  const draft = recipe.draft ?? false
  const lifecycleStatus = recipe.archivedAt ? 'ARCHIVED' : draft ? 'DRAFT' : recipe.active ? 'ACTIVE' : 'INACTIVE'
  return { active: lifecycleStatus === 'ACTIVE', draft, lifecycleStatus } as const
}
