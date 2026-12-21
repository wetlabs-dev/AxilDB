import type { Spec } from './care-review-spec'
import * as p from './preference-contracts'
import { evidenceLookup, evidenceResult } from './formulation-evidence'
import * as f from './formula-contracts'
import * as t from './treatment-formula-contracts'
import * as m from './mix-contracts'

function recipe(
  id: string,
  label: string,
  input: Spec['input'],
  dependencies: string[],
  output?: Spec['output'],
  role: Spec['role'] = output ? 'LOGGER' : 'GARDENER'
): Spec {
  return {
    id: 'recipes.' + id,
    label,
    input,
    dependencies,
    output,
    role,
    group: output ? 'recipes-and-scaling' : 'recipe-lifecycle',
  }
}
const catalog = ['recipes.read', 'products.read']
const formula = [...catalog, 'recipes.formula.read']
const usage = [
  ...formula,
  'recipes.usage.read',
  'plants.instances.read',
  'plants.definitions.read',
  'care.history.read',
]
const safety = [
  ...catalog,
  'collection.tags.read',
  'health.conditions.read',
  'plants.instances.read',
  'plants.definitions.read',
  'plants.taxonomy.read',
]
const mixes = ['substrates.list']
const mixReads = [...mixes, 'recipes.mix.components', 'recipes.mix.list', 'recipes.mix.read']
const definitions = [...mixReads, 'plants.definitions.read']
const preferences = [
  ...definitions,
  'recipes.preferences.read',
  'plants.instances.read',
  'protocols.progress.read',
]
export const specs: Spec[] = [
  recipe(
    'formula.history',
    'Read a recorded fertilizer mix by accession and care event',
    evidenceLookup,
    [...catalog, 'plants.instances.read', 'care.history.read'],
    evidenceResult
  ),
  recipe(
    'preferences.read',
    'Read ranked substrate preferences for a definition',
    p.preferences,
    definitions,
    p.preferencesResult,
    'GARDENER'
  ),
  recipe('preferences.add', 'a substrate preference', p.addPreference, preferences),
  recipe('preferences.edit', 'substrate ranking or notes', p.editPreference, preferences),
  recipe('preferences.remove', 'removal of a substrate preference', p.removePreference, preferences),
  recipe('preferences.accept', 'external substrate suggestions', p.acceptSuggestions, preferences),
  recipe(
    'formula.read',
    'Read fertilizer guidance and ingredient notes',
    f.formulaRead,
    catalog,
    f.formulaResult
  ),
  recipe('formula.create', 'a fertilizer draft', f.formulaCreate, [...formula, 'recipes.create']),
  recipe('formula.patch', 'fertilizer guidance and ingredient changes', f.formulaPatch, [
    ...usage,
    'recipes.update',
  ]),
  recipe('formula.deactivate', 'fertilizer deactivation', f.formulaDeactivate, usage),
  recipe(
    'safety.read',
    'Read treatment formulation and safety guidance',
    t.safetyLookup,
    safety,
    t.safetyResult
  ),
  recipe('safety.create', 'a treatment formulation with safety guidance', t.safetyCreate, [
    ...safety,
    'recipes.safety.read',
    'recipes.create',
  ]),
  recipe('safety.edit', 'treatment formulation and safety changes', t.safetyEdit, [
    ...safety,
    'recipes.safety.read',
    'recipes.update',
    'treatments.plans.read',
    'treatments.safety.read',
    'protocols.progress.read',
  ]),
  recipe('safety.starters', 'installation of missing starter treatments', t.safetyStarters, [
    ...catalog,
    'recipes.create',
    'health.conditions.read',
    'plants.instances.read',
  ]),
  recipe(
    'mix.components',
    'Browse substrate components',
    m.mixComponents,
    mixes,
    m.mixComponentPage,
    'GARDENER'
  ),
  recipe('mix.list', 'Browse substrate recipe versions', m.mixList, mixes, m.mixPage, 'GARDENER'),
  recipe(
    'mix.read',
    'Read a substrate formulation',
    m.mixRead,
    [...mixes, 'recipes.mix.components', 'recipes.mix.list'],
    m.mixDetail,
    'GARDENER'
  ),
  recipe('mix.component.create', 'a substrate component', m.mixComponentCreate, mixReads),
  recipe('mix.component.edit', 'substrate component changes', m.mixComponentEdit, mixReads),
  recipe(
    'mix.component.status',
    'substrate component availability',
    m.mixComponentStatus,
    mixReads,
    undefined,
    'MANAGER'
  ),
  recipe('mix.create', 'a new substrate recipe', m.mixCreate, mixReads),
  recipe('mix.edit', 'substrate recipe details', m.mixEdit, mixReads),
  recipe('mix.revise', 'a new draft from a substrate version', m.mixRevise, mixReads),
  recipe('mix.draft', 'substrate draft changes', m.mixDraft, mixReads),
  recipe('mix.activate', 'substrate version publication', m.mixActivate, mixReads),
  recipe('mix.archive', 'substrate recipe archiving', m.mixLifecycle, mixReads, undefined, 'MANAGER'),
  recipe('mix.restore', 'substrate recipe restoration', m.mixLifecycle, mixReads, undefined, 'MANAGER'),
]
