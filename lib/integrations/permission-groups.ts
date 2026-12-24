import {reviews,identifiers} from './care-review-list'
// Presentation only. Never persist a group as a grant.
export const permissionGroups = [
  {
    id: 'core',
    label: 'Core Access',
    description: 'Account details, collections and approval status.',
    capabilities: [
      {id:'coordinated-plans',label:'Coordinated changes',ids:['operations.plan.preview','operations.plan.commit','operations.plan.receipt']},
      {
        id: 'account-and-connection',
        label: 'Account and connection',
        ids: ['site.info.read', 'account.profile.read', 'account.permissions.explain'],
      },
      {
        id:'watch-digest',label:'Personal Wishlist digest',ids:['account.preferences.watch.read',
          'account.preferences.watch.edit.preview',
          'account.preferences.watch.edit.commit',],
      },
      {
        id: 'personal-preferences',
        label: 'Calendar and display units',
        ids: ['account.preferences.read','account.preferences.edit.preview','account.preferences.edit.commit'],
      },
      {
        id:'printed-labels',label:'Printed plant labels',ids:['plants.labels.resolve'],
      },
      {
        id: 'collection-discovery',
        label: 'Collection discovery',
        ids: ['collections.list', 'collections.read'],
      },
      {
        id: 'activity-and-history',
        label: 'Activity and history',
        ids: [],
      },
      {
        id: 'approval-status',
        label: 'Approval status',
        ids: ['mutations.preview.read'],
      },
    ],
  },
  {
    id: 'collection',
    label: 'Collection Management',
    description: 'Manage accessions, plant records and locations.',
    capabilities: [
      {
        id: 'plant-records',
        label: 'Plant records',
        ids: [
          'collection.profile.read',
          'collection.profile.edit.preview',
          'collection.profile.edit.commit',
          'collection.notes.read',
          'collection.notes.add.preview',
          'collection.notes.add.commit',
          'collection.notes.retract.preview',
          'collection.notes.retract.commit',
          'collection.accessions.merge.preview',
          'collection.accessions.merge.commit',
          'collection.definitions.merge.preview',
          'collection.definitions.merge.commit',
          'collection.tags.read',
          'collection.tags.edit.preview',
          'collection.tags.edit.commit',
          'collection.tags.assign.preview',
          'collection.tags.assign.commit',
          'collection.tags.merge.preview',
          'collection.tags.merge.commit',
          'collection.definitions.copy.preview',
          'collection.definitions.copy.commit',
          'collection.definitions.readiness',
          'collection.authorities.read',
          'collection.authorities.edit.preview',
          'collection.authorities.edit.commit',
          'collection.authorities.match.preview',
          'collection.authorities.match.commit',
          'collection.definitions.submit.preview',
          'collection.definitions.submit.commit',
          'plants.metadata.read',
          'plants.metadata.edit.preview',
          'plants.metadata.edit.commit',
          'plants.code.preview',
          'plants.code.commit',
          'plants.identity.details.read',
          'plants.identity.profile.preview',
          'plants.identity.profile.commit',
          'plants.identity.registration.preview',
          'plants.identity.registration.commit',
          'plants.identity.reidentify.preview',
          'plants.identity.reidentify.commit',
          'plants.identity.preview',
          'plants.identity.commit',
          'plants.taxonomy.read',
          'plants.taxonomy.edit.preview',
          'plants.taxonomy.edit.commit',
          'care.accessions.query',
          'botany.accessions.read',
          'plants.instances.search',
          'plants.instances.read',
          'plants.definitions.search',
          'plants.definitions.read',
          'botany.provisional.commit',
          'botany.provisional.preview',
        ],
      },
      {
        id: 'acquired-pot-size',
        label: 'Pot size at acquisition',
        ids: ['botany.purchases.pot.read', 'botany.purchases.pot.edit.preview', 'botany.purchases.pot.edit.commit'],
      },
      {
        id: 'acquisition-and-provenance',
        label: 'Acquisition and provenance',
        ids: [
          'collection.directory.edit.preview',
          'collection.directory.edit.commit',
          'collection.directory.status.preview',
          'collection.directory.status.commit',
          'collection.directory.merge.preview',
          'collection.directory.merge.commit',
          'botany.directory.read',
          'botany.directory.edit.preview',
          'botany.directory.edit.commit',
          'botany.purchases.orders.read',
          'botany.purchases.orders.create.preview',
          'botany.purchases.orders.create.commit',
          'botany.purchases.orders.correct.preview',
          'botany.purchases.orders.correct.commit',
          'botany.purchases.questions.read',
          'botany.purchases.questions.resolve.preview',
          'botany.purchases.questions.resolve.commit',
          'botany.purchases.read',
          'botany.purchases.register.preview',
          'botany.purchases.register.commit',
          'botany.purchases.correct.preview',
          'botany.purchases.correct.commit',
          'botany.acquisition.commit',
          'botany.acquisition.preview',
          'botany.provenance.read',
        ],
      },
      {
        id: 'wishlist',
        label: 'Wishlist',
        ids: [
          'collection.wishlist.watch.read',
          'collection.wishlist.watch.monitor.preview',
          'collection.wishlist.watch.monitor.commit',
          'collection.wishlist.watch.review.preview',
          'collection.wishlist.watch.review.commit',
          'collection.wishlist.read',
          'collection.wishlist.draft.read',
          'collection.wishlist.draft.preview',
          'collection.wishlist.draft.commit',
          'collection.wishlist.edit.preview',
          'collection.wishlist.edit.commit',
          'collection.wishlist.research.preview',
          'collection.wishlist.research.commit',
          'collection.wishlist.fulfill.preview',
          'collection.wishlist.fulfill.commit',
          'botany.wishlist.list',
          'botany.wishlist.commit',
          'botany.wishlist.preview',
        ],
      },
      {
        id: 'locations',
        label: 'Locations',
        ids: [
          'collection.locations.read',
          'collection.locations.edit.preview',
          'collection.locations.edit.commit',
          'collection.locations.types.preview',
          'collection.locations.types.commit',
          'collection.locations.climate.preview',
          'collection.locations.climate.commit',
          'collection.locations.compare',
          'locations.list',
          'locations.read',
          'locations.types.list',
          'locations.create.commit',
          'locations.create.preview',
          'intelligence.locations.preview',
          'intelligence.locations.commit',
        ],
      },
      {
        id: 'movement-and-retirement',
        label: 'Movement and retirement',
        ids: [
          'collection.archive.read',
          'collection.archive.edit.preview',
          'collection.archive.edit.commit',
          'collection.archive.restore.preview',
          'collection.archive.restore.commit',
          'collection.transfer.history',
          'collection.transfer.offer.preview',
          'collection.transfer.offer.commit',
          'collection.transfer.withdraw.preview',
          'collection.transfer.withdraw.commit',
          'collection.transfer.respond.preview',
          'collection.transfer.respond.commit',
          'collection.movement.history',
          'collection.movement.unassign.preview',
          'collection.movement.unassign.commit',
          'plants.instances.move',
          'plants.instances.move.preview',
          'plants.instances.move.commit',
          'botany.retirement.preview',
          'botany.retirement.commit',
        ],
      },
    ],
  },
  {
    id: 'care',
    label: 'Care & Husbandry',
    description: 'Record routine care, plan schedules and manage repotting.',
    capabilities: [
      {
        id: 'care-queue-and-history',
        label: 'Care queue and history',
        ids: ['care.tasks.read', 'care.history.read', 'care.queue.read'],
      },
      {
        id: 'record-care',
        label: 'Record care',
        ids: [
          'care.record.preview',
          'care.record.commit',
          'care.group.preview',
          'care.group.commit',
          'care.watering.correction.preview',
          'care.watering.correction.commit',
        ],
      },
      {
        id: 'care-settings-and-schedules',
        label: 'Care settings and schedules',
        ids: [
          'care.schedule.read',
          'care.schedule.preview',
          'care.schedule.commit',
          'intelligence.guides.preview',
          'intelligence.guides.commit',
          'intelligence.cadences.preview',
          'intelligence.cadences.commit',
          'intelligence.overrides.preview',
          'intelligence.overrides.commit',
          'care.configuration.recipe.read',
          'care.configuration.recipe.assign',
        ],
      },
      {
        id: 'reminders',
        label: 'Reminders',
        ids: [
          'care.reminders.list',
          'care.reminders.control.preview',
          'care.reminders.control.commit',
          'care.reminders.preview',
          'care.reminders.commit',
        ],
      },
      {
        id: 'repotting-and-substrate-history',
        label: 'Repotting and substrate history',
        ids: [
          'care.repot.commit',
          'care.repot.preview',
          'substrates.history.read',
        ],
      },
    ],
  },
  {
    id: 'health',
    label: 'Health & Treatments',
    description: 'Inspect plants, track issues and record treatments.',
    capabilities: [
      {
        id: 'inspections',
        label: 'Inspections',
        ids: [
          'care.profiles.read',
          'care.inspections.read',
          'care.inspections.assign.preview',
          'care.inspections.assign.commit',
          'care.inspections.monitor',
          'intelligence.profiles.preview',
          'intelligence.profiles.commit',
          'intelligence.inspections.read',
        ],
      },
      {
        id: 'issues-and-pests',
        label: 'Issues and pests',
        ids: [
          'care.issues.read',
          'care.issues.observe',
          'intelligence.pests.read',
          'intelligence.pests.record',
        ],
      },
      {
        id: 'treatment-plans',
        label: 'Treatment plans',
        ids: [
          'care.plans.read',
          'care.plans.preview',
          'care.plans.commit',
          'care.plans.control.preview',
          'care.plans.control.commit',
        ],
      },
      {
        id: 'prepare-treatments',
        label: 'Prepare treatments',
        ids: [
          'treatments.preparation.read',
          'treatments.preparation.preview',
          'treatments.preparation.commit',
        ],
      },
      {
        id: 'record-treatments',
        label: 'Record treatments',
        ids: [
          'treatments.history.read',
          'treatments.record.preview',
          'treatments.record.commit',
          'treatments.regimen.preview',
          'treatments.regimen.commit',
        ],
      },
    ],
  },
  {
    id: 'lifecycle',
    label: 'Botanical Lifecycle',
    description: 'Track propagation, flowering, parentage and cultivars.',
    capabilities: [
      {
        id: 'propagation-and-lineage',
        label: 'Propagation and lineage',
        ids: [
          'botany.lineage.read',
          'botany.propagations.read',
          'botany.propagations.preview',
          'botany.propagations.commit',
          'botany.propagations.outcome',
          'botany.parentage.preview',
          'botany.parentage.commit',
          'botany.accessions.milestone',
        ],
      },
      {
        id: 'flowering',
        label: 'Flowering',
        ids: [
          'botany.blooms.read',
          'botany.blooms.start',
          'botany.blooms.update',
        ],
      },
      {
        id: 'sports-and-cultivars',
        label: 'Sports and cultivars',
        ids: [
          'botany.sports.report',
          'botany.sports.read',
          'botany.sports.observe',
          'botany.cultivars.preview',
          'botany.cultivars.commit',
          'botany.definitions.registration',
        ],
      },
    ],
  },
  {
    id: 'recipes',
    label: 'Products & Recipes',
    description: 'Manage products, formulas and reusable substrates.',
    capabilities: [
      {
        id: 'products',
        label: 'Products',
        ids: [
          'products.inventory.read',
          'products.inventory.edit.preview',
          'products.inventory.edit.commit',
          'products.lifecycle.preview',
          'products.lifecycle.commit',
          'products.search',
          'products.read',
          'products.update',
          'products.create',
        ],
      },
      {
        id: 'recipes-and-scaling',
        label: 'Recipes and scaling',
        ids: [
          'recipes.treatment.lifecycle.preview',
          'recipes.treatment.lifecycle.commit',
          'recipes.search',
          'recipes.read',
          'recipes.update',
          'recipes.create',
          'recipes.validate',
          'recipes.scale',
          'recipes.usage.read',
          'recipes.compare',
          'substrates.list',
          'substrates.scale',
        ],
      },
      {
        id: 'recipe-lifecycle',
        label: 'Recipe lifecycle',
        ids: [
          'recipes.archive',
          'recipes.activate',
          'recipes.restore',
          'recipes.consolidate.preview',
          'recipes.consolidate.commit',
        ],
      },
    ],
  },
  {
    id: 'intelligence',
    label: 'Intelligence & Research',
    description: 'Analyze trends, request research and review recommendations.',
    capabilities: [
      {
        id: 'collection-analysis',
        label: 'Collection analysis',
        ids: [
          'intelligence.sources.read',
          'intelligence.details.read',
          'intelligence.patterns.read',
          'intelligence.summary.read',
          'intelligence.attention.read',
          'intelligence.history.read',
          'intelligence.environment.read',
          'collection.wishlist.watch.request.preview',
          'collection.wishlist.watch.request.commit',
          'intelligence.acquisitions.read',
          'intelligence.workload.read',
        ],
      },
      {
        id: 'research-and-recommendations',
        label: 'Research and recommendations',
        ids: [
          'intelligence.curator.read',
          'intelligence.recommendations.read',
          'intelligence.recommendations.submit',
          'intelligence.research.request',
        ],
      },
      {
        id: 'watches-and-monitoring',
        label: 'Watches and monitoring',
        ids: [
          'intelligence.watches.preview',
          'intelligence.watches.commit',
          'intelligence.monitor.configure',
          'intelligence.monitor.run',
        ],
      },
    ],
  },
  {
    id: 'media',
    label: 'Media & Documentation',
    description:
      'Manage photos, generate documents and control public sharing.',
    capabilities: [
      {
        id: 'photos-and-timelines',
        label: 'Photos and timelines',
        ids: [
          'media.upload.request',
          'media.upload.status',
          'media.upload.withdraw',
          'media.upload.bloom.request',
          'media.upload.bloom.status',
          'media.upload.bloom.withdraw',
          'media.upload.definition.request',
          'media.upload.definition.status',
          'media.upload.definition.withdraw',
          'media.search',
          'media.events.read',
          'media.details.read',
          'media.timeline.read',
          'media.compare.read',
          'media.image.read',
          'media.audit.read',
        ],
      },
      {
        id: 'captions-and-visual-evidence',
        label: 'Captions and visual evidence',
        ids: [
          'media.metadata.preview',
          'media.metadata.commit',
          'media.caption.update',
          'media.suggestions.create',
          'media.suggestions.read',
        ],
      },
      {
        id: 'documents-and-exports',
        label: 'Documents and exports',
        ids: [
          'documents.templates.read',
          'documents.report.preview',
          'documents.report.generate',
          'documents.artifacts.queue',
          'documents.artifacts.read',
          'documents.artifacts.list',
          'documents.artifacts.download',
          'documents.artifacts.cancel',
        ],
      },
      {
        id: 'exhibit-sharing',
        label: 'Exhibit sharing',
        ids: [
          'documents.share.preview',
          'documents.share.commit',
          'documents.share.revoke',
        ],
      },
    ],
  },
  {
    id: 'workflows',
    label: 'Workflows & Automation',
    description: 'Design protocols, enroll plants and manage progression.',
    capabilities: [
      {
        id: 'protocol-definitions',
        label: 'Protocol definitions',
        ids: [
          'protocols.templates.read',
          'protocols.edit.preview',
          'protocols.edit.commit',
          'protocols.publish.preview',
          'protocols.publish.commit',
        ],
      },
      {
        id: 'campaigns-and-progress',
        label: 'Campaigns and progress',
        ids: [
          'protocols.progress.read',
          'protocols.campaigns.read',
          'protocols.insights.read',
          'protocols.history.read',
        ],
      },
      {
        id: 'enrollment-and-control',
        label: 'Enrollment and control',
        ids: [
          'protocols.enroll.preview',
          'protocols.enroll.commit',
          'protocols.migrate.preview',
          'protocols.migrate.commit',
          'protocols.control.preview',
          'protocols.control.commit',
        ],
      },
      {
        id: 'evaluations-and-reports',
        label: 'Evaluations and reports',
        ids: [
          'protocols.evaluate.preview',
          'protocols.evaluate.commit',
          'protocols.observation.preview',
          'protocols.observation.commit',
          'protocols.evidence.preview',
          'protocols.evidence.commit',
          'protocols.report.preview',
          'protocols.report.commit',
        ],
      },
    ],
  },
]
for(const group of permissionGroups)for(const cap of group.capabilities)
 cap.ids.push(...reviews.filter(s=>s.group===cap.id).flatMap(identifiers))
const index = new Map<string, { group: string; capability: string }>()
for (const group of permissionGroups)
  for (const cap of group.capabilities)
    for (const id of cap.ids) {
      if (index.has(id)) throw Error('Duplicate permission grouping ' + id)
      index.set(id, { group: group.id, capability: cap.id })
    }
export function grouping(id: string) {
  const found = index.get(id)
  if (!found) throw Error('Classify integration operation ' + id)
  return found
}
export function validateGroups(rows: readonly { id: string }[]) {
  const keys = new Set(rows.map((r) => r.id))
  if (
    keys.size !== rows.length ||
    index.size !== keys.size ||
    new Set(permissionGroups.map((g) => g.id)).size !== permissionGroups.length
  )
    throw Error('Permission inventory mismatch')
  for (const g of permissionGroups) {
    if (
      !g.capabilities.length ||
      new Set(g.capabilities.map((c) => c.id)).size !== g.capabilities.length ||
      g.capabilities.some((c) => !c.ids.length)
    )
      throw Error('Invalid permission subdivision')
  }
  for (const id of keys) grouping(id)
}
