# Operation crosswalk

Generated inverse index for [inventory.json](inventory.json). Join by exact ID for schemas, handlers, access type, permissions, dependencies, risk and lifecycle. Follow the capability IDs to native sources, domain services, tests and caveats. All rows pass through [service.ts](../../../lib/integrations/service.ts). See the [evidence log](validation.md) for actual execution coverage.

## Core Access

| Operation | REST | MCP | Related capabilities |
|---|---|---|---|
| site.info.read | GET /api/v1/info | get_server_info | [core.identity](capabilities/core.json) |
| account.profile.read | GET /api/v1/me | get_current_user | [core.account](capabilities/core.json) |
| collections.list | GET /api/v1/collections | list_collections | [core.list](capabilities/core.json) |
| collections.read | GET /api/v1/collections/{id} | get_collection | [core.read](capabilities/core.json) |
| mutations.preview.read | GET /api/v1/mutations/previews/{id} | mutations_preview_read | [core.status](capabilities/core.json) |

## Collection Management

| Operation | REST | MCP | Related capabilities |
|---|---|---|---|
| collection.profile.read | POST /api/v1/collection/profile/read | collection_profile_read | [core.read](capabilities/core.json) |
| collection.profile.edit.preview | POST /api/v1/collection/profile/edit/preview | collection_profile_edit_preview | [core.settings](capabilities/core.json) |
| collection.profile.edit.commit | POST /api/v1/collection/profile/edit/commit | collection_profile_edit_commit | [core.settings](capabilities/core.json) |
| collection.notes.read | POST /api/v1/collection/notes/read | collection_notes_read | [collection.accession.note](capabilities/collection.json) |
| collection.notes.add.preview | POST /api/v1/collection/notes/add/preview | collection_notes_add_preview | [collection.accession.note](capabilities/collection.json) |
| collection.notes.add.commit | POST /api/v1/collection/notes/add/commit | collection_notes_add_commit | [collection.accession.note](capabilities/collection.json) |
| collection.notes.retract.preview | POST /api/v1/collection/notes/retract/preview | collection_notes_retract_preview | [collection.accession.note-delete](capabilities/collection.json) |
| collection.notes.retract.commit | POST /api/v1/collection/notes/retract/commit | collection_notes_retract_commit | [collection.accession.note-delete](capabilities/collection.json) |
| collection.archive.read | POST /api/v1/collection/archive/read | collection_archive_read | [collection.accession.archive-edit](capabilities/collection.json), [collection.accession.restore](capabilities/collection.json) |
| collection.archive.edit.preview | POST /api/v1/collection/archive/edit/preview | collection_archive_edit_preview | [collection.accession.archive-edit](capabilities/collection.json) |
| collection.archive.edit.commit | POST /api/v1/collection/archive/edit/commit | collection_archive_edit_commit | [collection.accession.archive-edit](capabilities/collection.json) |
| collection.archive.restore.preview | POST /api/v1/collection/archive/restore/preview | collection_archive_restore_preview | [collection.accession.restore](capabilities/collection.json) |
| collection.archive.restore.commit | POST /api/v1/collection/archive/restore/commit | collection_archive_restore_commit | [collection.accession.restore](capabilities/collection.json) |
| collection.accessions.merge.preview | POST /api/v1/collection/accessions/merge/preview | collection_accessions_merge_preview | [collection.accession.merge](capabilities/collection.json) |
| collection.accessions.merge.commit | POST /api/v1/collection/accessions/merge/commit | collection_accessions_merge_commit | [collection.accession.merge](capabilities/collection.json) |
| collection.definitions.merge.preview | POST /api/v1/collection/definitions/merge/preview | collection_definitions_merge_preview | [collection.definition.merge](capabilities/collection.json) |
| collection.definitions.merge.commit | POST /api/v1/collection/definitions/merge/commit | collection_definitions_merge_commit | [collection.definition.merge](capabilities/collection.json) |
| collection.transfer.history | POST /api/v1/collection/transfer/history | collection_transfer_history | [collection.transfer.history](capabilities/collection.json) |
| collection.transfer.offer.preview | POST /api/v1/collection/transfer/offer/preview | collection_transfer_offer_preview | [collection.transfer.request](capabilities/collection.json) |
| collection.transfer.offer.commit | POST /api/v1/collection/transfer/offer/commit | collection_transfer_offer_commit | [collection.transfer.request](capabilities/collection.json) |
| collection.transfer.withdraw.preview | POST /api/v1/collection/transfer/withdraw/preview | collection_transfer_withdraw_preview | [collection.transfer.request](capabilities/collection.json) |
| collection.transfer.withdraw.commit | POST /api/v1/collection/transfer/withdraw/commit | collection_transfer_withdraw_commit | [collection.transfer.request](capabilities/collection.json) |
| collection.transfer.respond.preview | POST /api/v1/collection/transfer/respond/preview | collection_transfer_respond_preview | [collection.transfer.respond](capabilities/collection.json) |
| collection.transfer.respond.commit | POST /api/v1/collection/transfer/respond/commit | collection_transfer_respond_commit | [collection.transfer.respond](capabilities/collection.json) |
| collection.locations.read | POST /api/v1/collection/locations/read | collection_locations_read | [collection.location.find](capabilities/collection.json), [collection.location.types](capabilities/collection.json) |
| collection.locations.edit.preview | POST /api/v1/collection/locations/edit/preview | collection_locations_edit_preview | [collection.location.edit](capabilities/collection.json), [collection.location.reparent](capabilities/collection.json), [collection.location.archive](capabilities/collection.json), [collection.location.restore](capabilities/collection.json) |
| collection.locations.edit.commit | POST /api/v1/collection/locations/edit/commit | collection_locations_edit_commit | [collection.location.edit](capabilities/collection.json), [collection.location.reparent](capabilities/collection.json), [collection.location.archive](capabilities/collection.json), [collection.location.restore](capabilities/collection.json) |
| collection.locations.types.preview | POST /api/v1/collection/locations/types/preview | collection_locations_types_preview | [collection.location.type-edit](capabilities/collection.json) |
| collection.locations.types.commit | POST /api/v1/collection/locations/types/commit | collection_locations_types_commit | [collection.location.type-edit](capabilities/collection.json) |
| collection.locations.climate.preview | POST /api/v1/collection/locations/climate/preview | collection_locations_climate_preview | [collection.location.environment](capabilities/collection.json) |
| collection.locations.climate.commit | POST /api/v1/collection/locations/climate/commit | collection_locations_climate_commit | [collection.location.environment](capabilities/collection.json) |
| collection.locations.compare | POST /api/v1/collection/locations/compare | collection_locations_compare | [collection.location.suitability](capabilities/collection.json) |
| collection.movement.history | POST /api/v1/collection/movement/history | collection_movement_history | [collection.movement.history](capabilities/collection.json) |
| collection.movement.unassign.preview | POST /api/v1/collection/movement/unassign/preview | collection_movement_unassign_preview | [collection.movement.unassign](capabilities/collection.json) |
| collection.movement.unassign.commit | POST /api/v1/collection/movement/unassign/commit | collection_movement_unassign_commit | [collection.movement.unassign](capabilities/collection.json) |
| collection.tags.read | POST /api/v1/collection/tags/read | collection_tags_read | [collection.tags.manage](capabilities/collection.json), [collection.tags.assign](capabilities/collection.json) |
| collection.tags.edit.preview | POST /api/v1/collection/tags/edit/preview | collection_tags_edit_preview | [collection.tags.manage](capabilities/collection.json) |
| collection.tags.edit.commit | POST /api/v1/collection/tags/edit/commit | collection_tags_edit_commit | [collection.tags.manage](capabilities/collection.json) |
| collection.tags.assign.preview | POST /api/v1/collection/tags/assign/preview | collection_tags_assign_preview | [collection.tags.assign](capabilities/collection.json) |
| collection.tags.assign.commit | POST /api/v1/collection/tags/assign/commit | collection_tags_assign_commit | [collection.tags.assign](capabilities/collection.json) |
| collection.tags.merge.preview | POST /api/v1/collection/tags/merge/preview | collection_tags_merge_preview | [collection.tags.manage](capabilities/collection.json) |
| collection.tags.merge.commit | POST /api/v1/collection/tags/merge/commit | collection_tags_merge_commit | [collection.tags.manage](capabilities/collection.json) |
| collection.directory.edit.preview | POST /api/v1/collection/directory/edit/preview | collection_directory_edit_preview | [collection.provenance.directory](capabilities/collection.json) |
| collection.directory.edit.commit | POST /api/v1/collection/directory/edit/commit | collection_directory_edit_commit | [collection.provenance.directory](capabilities/collection.json) |
| collection.directory.status.preview | POST /api/v1/collection/directory/status/preview | collection_directory_status_preview | [collection.provenance.archive](capabilities/collection.json) |
| collection.directory.status.commit | POST /api/v1/collection/directory/status/commit | collection_directory_status_commit | [collection.provenance.archive](capabilities/collection.json) |
| collection.directory.merge.preview | POST /api/v1/collection/directory/merge/preview | collection_directory_merge_preview | [collection.provenance.merge](capabilities/collection.json) |
| collection.directory.merge.commit | POST /api/v1/collection/directory/merge/commit | collection_directory_merge_commit | [collection.provenance.merge](capabilities/collection.json) |
| collection.wishlist.read | POST /api/v1/collection/wishlist/read | collection_wishlist_read | [collection.wishlist.list](capabilities/collection.json), [collection.wishlist.status](capabilities/collection.json), [collection.wishlist.details](capabilities/collection.json) |
| collection.wishlist.edit.preview | POST /api/v1/collection/wishlist/edit/preview | collection_wishlist_edit_preview | [collection.wishlist.status](capabilities/collection.json), [collection.wishlist.details](capabilities/collection.json) |
| collection.wishlist.edit.commit | POST /api/v1/collection/wishlist/edit/commit | collection_wishlist_edit_commit | [collection.wishlist.status](capabilities/collection.json), [collection.wishlist.details](capabilities/collection.json) |
| collection.wishlist.research.preview | POST /api/v1/collection/wishlist/research/preview | collection_wishlist_research_preview | [collection.wishlist.research](capabilities/collection.json) |
| collection.wishlist.research.commit | POST /api/v1/collection/wishlist/research/commit | collection_wishlist_research_commit | [collection.wishlist.research](capabilities/collection.json) |
| collection.wishlist.fulfill.preview | POST /api/v1/collection/wishlist/fulfill/preview | collection_wishlist_fulfill_preview | [collection.wishlist.fulfill](capabilities/collection.json) |
| collection.wishlist.fulfill.commit | POST /api/v1/collection/wishlist/fulfill/commit | collection_wishlist_fulfill_commit | [collection.wishlist.fulfill](capabilities/collection.json) |
| collection.definitions.copy.preview | POST /api/v1/collection/definitions/copy/preview | collection_definitions_copy_preview | [collection.definition.copy](capabilities/collection.json) |
| collection.definitions.copy.commit | POST /api/v1/collection/definitions/copy/commit | collection_definitions_copy_commit | [collection.definition.copy](capabilities/collection.json) |
| collection.definitions.readiness | POST /api/v1/collection/definitions/readiness | collection_definitions_readiness | [collection.definition.completeness](capabilities/collection.json) |
| collection.authorities.read | POST /api/v1/collection/authorities/read | collection_authorities_read | [collection.definition.registration](capabilities/collection.json), [collection.definition.authorities](capabilities/collection.json) |
| collection.authorities.edit.preview | POST /api/v1/collection/authorities/edit/preview | collection_authorities_edit_preview | [collection.definition.authorities](capabilities/collection.json) |
| collection.authorities.edit.commit | POST /api/v1/collection/authorities/edit/commit | collection_authorities_edit_commit | [collection.definition.authorities](capabilities/collection.json) |
| collection.authorities.match.preview | POST /api/v1/collection/authorities/match/preview | collection_authorities_match_preview | [collection.definition.registration-edit](capabilities/collection.json), [collection.definition.authorities](capabilities/collection.json) |
| collection.authorities.match.commit | POST /api/v1/collection/authorities/match/commit | collection_authorities_match_commit | [collection.definition.registration-edit](capabilities/collection.json), [collection.definition.authorities](capabilities/collection.json) |
| collection.definitions.submit.preview | POST /api/v1/collection/definitions/submit/preview | collection_definitions_submit_preview | [collection.definition.nominate](capabilities/collection.json) |
| collection.definitions.submit.commit | POST /api/v1/collection/definitions/submit/commit | collection_definitions_submit_commit | [collection.definition.nominate](capabilities/collection.json) |
| plants.metadata.read | POST /api/v1/plants/metadata/read | plants_metadata_read | [collection.accession.search](capabilities/collection.json), [collection.accession.read](capabilities/collection.json) |
| plants.metadata.edit.preview | POST /api/v1/plants/metadata/edit/preview | plants_metadata_edit_preview | [collection.accession.edit](capabilities/collection.json) |
| plants.metadata.edit.commit | POST /api/v1/plants/metadata/edit/commit | plants_metadata_edit_commit | [collection.accession.edit](capabilities/collection.json) |
| plants.code.preview | POST /api/v1/plants/code/preview | plants_code_preview | [collection.accession.code](capabilities/collection.json) |
| plants.code.commit | POST /api/v1/plants/code/commit | plants_code_commit | [collection.accession.code](capabilities/collection.json) |
| plants.identity.preview | POST /api/v1/plants/identity/preview | plants_identity_preview | [collection.accession.reidentify](capabilities/collection.json) |
| plants.identity.commit | POST /api/v1/plants/identity/commit | plants_identity_commit | [collection.accession.reidentify](capabilities/collection.json) |
| plants.taxonomy.read | POST /api/v1/plants/taxonomy/read | plants_taxonomy_read | [collection.definition.search](capabilities/collection.json), [collection.definition.read](capabilities/collection.json), [collection.definition.match](capabilities/collection.json) |
| plants.taxonomy.edit.preview | POST /api/v1/plants/taxonomy/edit/preview | plants_taxonomy_edit_preview | [collection.definition.create](capabilities/collection.json), [collection.definition.update](capabilities/collection.json), [collection.definition.references](capabilities/collection.json) |
| plants.taxonomy.edit.commit | POST /api/v1/plants/taxonomy/edit/commit | plants_taxonomy_edit_commit | [collection.definition.create](capabilities/collection.json), [collection.definition.update](capabilities/collection.json), [collection.definition.references](capabilities/collection.json) |
| botany.directory.read | POST /api/v1/botany/directory/read | botany_directory_read | [collection.provenance.directory](capabilities/collection.json) |
| botany.directory.edit.preview | POST /api/v1/botany/directory/edit/preview | botany_directory_edit_preview | [collection.provenance.directory](capabilities/collection.json) |
| botany.directory.edit.commit | POST /api/v1/botany/directory/edit/commit | botany_directory_edit_commit | [collection.provenance.directory](capabilities/collection.json) |
| botany.purchases.read | POST /api/v1/botany/purchases/read | botany_purchases_read | [collection.acquisition.read](capabilities/collection.json), [collection.provenance.resolve](capabilities/collection.json) |
| botany.purchases.register.preview | POST /api/v1/botany/purchases/register/preview | botany_purchases_register_preview | [collection.accession.create](capabilities/collection.json), [collection.acquisition.register](capabilities/collection.json), [collection.acquisition.batch](capabilities/collection.json) |
| botany.purchases.register.commit | POST /api/v1/botany/purchases/register/commit | botany_purchases_register_commit | [collection.accession.create](capabilities/collection.json), [collection.acquisition.register](capabilities/collection.json), [collection.acquisition.batch](capabilities/collection.json) |
| botany.purchases.correct.preview | POST /api/v1/botany/purchases/correct/preview | botany_purchases_correct_preview | [collection.acquisition.correct](capabilities/collection.json), [collection.provenance.resolve](capabilities/collection.json) |
| botany.purchases.correct.commit | POST /api/v1/botany/purchases/correct/commit | botany_purchases_correct_commit | [collection.acquisition.correct](capabilities/collection.json), [collection.provenance.resolve](capabilities/collection.json) |
| locations.types.list | POST /api/v1/locations/types/list | locations_types_list | [collection.location.types](capabilities/collection.json) |
| botany.wishlist.list | POST /api/v1/botany/wishlist/list | botany_wishlist_list | [collection.wishlist.list](capabilities/collection.json) |
| locations.create.commit | POST /api/v1/locations/create/commit | locations_create_commit | [collection.location.create](capabilities/collection.json) |
| locations.create.preview | POST /api/v1/locations/create/preview | locations_create_preview | [collection.location.create](capabilities/collection.json) |
| botany.acquisition.commit | POST /api/v1/botany/acquisition/commit | botany_acquisition_commit | [collection.accession.create](capabilities/collection.json), [collection.acquisition.register](capabilities/collection.json) |
| botany.acquisition.preview | POST /api/v1/botany/acquisition/preview | botany_acquisition_preview | [collection.accession.create](capabilities/collection.json), [collection.acquisition.register](capabilities/collection.json) |
| botany.wishlist.commit | POST /api/v1/botany/wishlist/commit | botany_wishlist_commit | [collection.wishlist.status](capabilities/collection.json) |
| botany.wishlist.preview | POST /api/v1/botany/wishlist/preview | botany_wishlist_preview | [collection.wishlist.status](capabilities/collection.json) |
| botany.provisional.commit | POST /api/v1/botany/provisional/commit | botany_provisional_commit | [collection.definition.provisional](capabilities/collection.json) |
| botany.provisional.preview | POST /api/v1/botany/provisional/preview | botany_provisional_preview | [collection.definition.provisional](capabilities/collection.json) |
| care.accessions.query | POST /api/v1/care/accessions/query | care_accessions_query | [collection.accession.query](capabilities/collection.json), [health.issues.read](capabilities/health.json) |
| intelligence.locations.preview | POST /api/v1/intelligence/locations/preview | intelligence_locations_preview | [collection.location.environment](capabilities/collection.json) |
| intelligence.locations.commit | POST /api/v1/intelligence/locations/commit | intelligence_locations_commit | [collection.location.environment](capabilities/collection.json) |
| botany.provenance.read | GET /api/v1/botany/provenance/read | botany_provenance_read | [collection.acquisition.read](capabilities/collection.json) |
| botany.retirement.preview | POST /api/v1/botany/retirement/preview | botany_retirement_preview | [collection.accession.retire](capabilities/collection.json) |
| botany.retirement.commit | POST /api/v1/botany/retirement/commit | botany_retirement_commit | [collection.accession.retire](capabilities/collection.json) |
| botany.accessions.read | GET /api/v1/botany/accessions/read | botany_accessions_read | [collection.accession.read](capabilities/collection.json), [lifecycle.milestones.read](capabilities/lifecycle.json) |
| locations.list | GET /api/v1/locations | list_locations | [collection.location.find](capabilities/collection.json) |
| locations.read | GET /api/v1/locations/{id} | get_location | [collection.location.find](capabilities/collection.json) |
| plants.instances.search | GET /api/v1/plant-instances | search_plant_instances | [collection.accession.search](capabilities/collection.json), [core.search](capabilities/core.json) |
| plants.instances.read | GET /api/v1/plant-instances/{id} | get_plant_instance | [collection.accession.read](capabilities/collection.json) |
| plants.definitions.search | GET /api/v1/plant-definitions | search_plant_definitions | [collection.definition.search](capabilities/collection.json), [collection.definition.match](capabilities/collection.json), [core.search](capabilities/core.json) |
| plants.definitions.read | GET /api/v1/plant-definitions/{id} | get_plant_definition | [collection.definition.read](capabilities/collection.json) |
| plants.instances.move | POST /api/v1/plant-instances/move | plants_instances_move | [collection.movement.single](capabilities/collection.json), [workflows.progress.records](capabilities/workflows.json) |
| plants.instances.move.preview | POST /api/v1/plant-instances/move/preview | plants_instances_move_preview | [collection.movement.bulk](capabilities/collection.json), [collection.location.suitability](capabilities/collection.json) |
| plants.instances.move.commit | POST /api/v1/plant-instances/move/commit | plants_instances_move_commit | [collection.movement.bulk](capabilities/collection.json) |

## Care & Husbandry

| Operation | REST | MCP | Related capabilities |
|---|---|---|---|
| care.group.commit | POST /api/v1/care/group/commit | care_group_commit | [care.record.group](capabilities/care.json), [care.record.visible](capabilities/care.json), [health.checks.combined](capabilities/health.json), [workflows.progress.records](capabilities/workflows.json) |
| care.group.preview | POST /api/v1/care/group/preview | care_group_preview | [care.record.group](capabilities/care.json), [care.record.visible](capabilities/care.json), [health.checks.combined](capabilities/health.json), [workflows.progress.records](capabilities/workflows.json) |
| care.tasks.read | POST /api/v1/care/tasks/read | care_tasks_read | [care.queue.tasks](capabilities/care.json), [care.queue.due](capabilities/care.json), [care.queue.forecast](capabilities/care.json), [care.quiet.read](capabilities/care.json), [care.notification.attention](capabilities/care.json), [health.conditions.read](capabilities/health.json), [health.plans.read](capabilities/health.json) |
| care.repot.commit | POST /api/v1/care/repot/commit | care_repot_commit | [care.repot.complete](capabilities/care.json), [workflows.progress.records](capabilities/workflows.json) |
| care.repot.preview | POST /api/v1/care/repot/preview | care_repot_preview | [care.repot.complete](capabilities/care.json), [workflows.progress.records](capabilities/workflows.json) |
| substrates.history.read | POST /api/v1/substrates/history/read | substrates_history_read | [care.substrate.current](capabilities/care.json), [care.substrate.history](capabilities/care.json), [recipes.substrate.recommend](capabilities/recipes.json) |
| care.reminders.list | POST /api/v1/care/reminders/list | care_reminders_list | [care.reminder.list](capabilities/care.json) |
| care.reminders.control.preview | POST /api/v1/care/reminders/control/preview | care_reminders_control_preview | [care.reminder.pause](capabilities/care.json), [care.reminder.resume](capabilities/care.json), [care.reminder.complete](capabilities/care.json) |
| care.reminders.control.commit | POST /api/v1/care/reminders/control/commit | care_reminders_control_commit | [care.reminder.pause](capabilities/care.json), [care.reminder.resume](capabilities/care.json), [care.reminder.complete](capabilities/care.json) |
| care.reminders.preview | POST /api/v1/care/reminders/preview | care_reminders_preview | [care.reminder.create](capabilities/care.json), [care.reminder.reschedule](capabilities/care.json) |
| care.reminders.commit | POST /api/v1/care/reminders/commit | care_reminders_commit | [care.reminder.create](capabilities/care.json), [care.reminder.reschedule](capabilities/care.json) |
| care.schedule.read | POST /api/v1/care/schedule/read | care_schedule_read | [care.queue.forecast](capabilities/care.json), [care.cadence.read](capabilities/care.json), [care.cadence.monitor](capabilities/care.json), [care.guide.read](capabilities/care.json), [health.profiles.effective](capabilities/health.json), [workflows.progress.temporary-care](capabilities/workflows.json) |
| care.watering.correction.preview | POST /api/v1/care/watering/correction/preview | care_watering_correction_preview | [care.history.watering](capabilities/care.json) |
| care.watering.correction.commit | POST /api/v1/care/watering/correction/commit | care_watering_correction_commit | [care.history.watering](capabilities/care.json) |
| care.schedule.preview | POST /api/v1/care/schedule/preview | care_schedule_preview | [care.cadence.definition](capabilities/care.json), [care.cadence.remove](capabilities/care.json), [care.cadence.override](capabilities/care.json), [care.cadence.clear](capabilities/care.json), [care.cadence.disable](capabilities/care.json), [care.cadence.inapplicable](capabilities/care.json), [health.overrides.set](capabilities/health.json), [health.overrides.clear](capabilities/health.json) |
| care.schedule.commit | POST /api/v1/care/schedule/commit | care_schedule_commit | [care.cadence.definition](capabilities/care.json), [care.cadence.remove](capabilities/care.json), [care.cadence.override](capabilities/care.json), [care.cadence.clear](capabilities/care.json), [care.cadence.disable](capabilities/care.json), [care.cadence.inapplicable](capabilities/care.json), [health.overrides.set](capabilities/health.json), [health.overrides.clear](capabilities/health.json) |
| intelligence.overrides.preview | POST /api/v1/intelligence/overrides/preview | intelligence_overrides_preview | [care.cadence.override](capabilities/care.json), [care.cadence.clear](capabilities/care.json), [health.overrides.set](capabilities/health.json), [health.overrides.clear](capabilities/health.json), [intelligence.advice.implement](capabilities/intelligence.json) |
| intelligence.overrides.commit | POST /api/v1/intelligence/overrides/commit | intelligence_overrides_commit | [care.cadence.override](capabilities/care.json), [care.cadence.clear](capabilities/care.json), [health.overrides.set](capabilities/health.json), [health.overrides.clear](capabilities/health.json), [intelligence.advice.implement](capabilities/intelligence.json) |
| intelligence.guides.preview | POST /api/v1/intelligence/guides/preview | intelligence_guides_preview | [care.guide.edit](capabilities/care.json), [intelligence.advice.implement](capabilities/intelligence.json) |
| intelligence.guides.commit | POST /api/v1/intelligence/guides/commit | intelligence_guides_commit | [care.guide.edit](capabilities/care.json), [intelligence.advice.implement](capabilities/intelligence.json) |
| intelligence.cadences.preview | POST /api/v1/intelligence/cadences/preview | intelligence_cadences_preview | [care.cadence.research](capabilities/care.json), [intelligence.research.enqueue](capabilities/intelligence.json), [intelligence.advice.implement](capabilities/intelligence.json) |
| intelligence.cadences.commit | POST /api/v1/intelligence/cadences/commit | intelligence_cadences_commit | [care.cadence.research](capabilities/care.json), [intelligence.research.enqueue](capabilities/intelligence.json), [intelligence.advice.implement](capabilities/intelligence.json) |
| care.history.read | GET /api/v1/care/history | care_history_read | [care.history.read](capabilities/care.json), [core.activity](capabilities/core.json), [health.checks.history](capabilities/health.json), [recipes.formula.snapshot](capabilities/recipes.json) |
| care.queue.read | GET /api/v1/care/queue | care_queue_read | [care.queue.routine](capabilities/care.json), [care.queue.due](capabilities/care.json), [care.record.scheduled](capabilities/care.json), [care.quiet.read](capabilities/care.json), [health.checks.health](capabilities/health.json), [health.checks.pests](capabilities/health.json) |
| care.record.preview | POST /api/v1/care/record/preview | care_record_preview | [care.record.scheduled](capabilities/care.json), [care.record.proactive](capabilities/care.json), [care.record.water](capabilities/care.json), [care.record.fertilize](capabilities/care.json), [care.record.prune](capabilities/care.json), [care.record.inspect](capabilities/care.json), [care.record.bulk](capabilities/care.json), [care.record.visible](capabilities/care.json), [health.checks.health](capabilities/health.json), [health.checks.pests](capabilities/health.json), [workflows.progress.records](capabilities/workflows.json) |
| care.record.commit | POST /api/v1/care/record/commit | care_record_commit | [care.record.scheduled](capabilities/care.json), [care.record.proactive](capabilities/care.json), [care.record.water](capabilities/care.json), [care.record.fertilize](capabilities/care.json), [care.record.prune](capabilities/care.json), [care.record.inspect](capabilities/care.json), [care.record.bulk](capabilities/care.json), [care.record.visible](capabilities/care.json), [health.checks.health](capabilities/health.json), [health.checks.pests](capabilities/health.json), [workflows.progress.records](capabilities/workflows.json) |
| care.configuration.recipe.read | GET /api/v1/care/configuration/recipe | care_configuration_recipe_read | [care.record.fertilize](capabilities/care.json), [care.recipe.read](capabilities/care.json) |
| care.configuration.recipe.assign | POST /api/v1/care/configuration/recipe/assign | care_configuration_recipe_assign | [care.recipe.assign](capabilities/care.json), [care.recipe.inherit](capabilities/care.json) |

## Health & Treatments

| Operation | REST | MCP | Related capabilities |
|---|---|---|---|
| treatments.regimen.preview | POST /api/v1/treatments/regimen/preview | treatments_regimen_preview | [health.applications.review](capabilities/health.json), [health.regimen.apply](capabilities/health.json), [health.regimen.volumes](capabilities/health.json), [workflows.progress.records](capabilities/workflows.json) |
| treatments.regimen.commit | POST /api/v1/treatments/regimen/commit | treatments_regimen_commit | [health.applications.review](capabilities/health.json), [health.regimen.apply](capabilities/health.json), [health.regimen.volumes](capabilities/health.json), [workflows.progress.records](capabilities/workflows.json) |
| treatments.preparation.commit | POST /api/v1/treatments/preparation/commit | treatments_preparation_commit | [health.preparations.record](capabilities/health.json) |
| treatments.preparation.preview | POST /api/v1/treatments/preparation/preview | treatments_preparation_preview | [health.preparations.record](capabilities/health.json) |
| treatments.preparation.read | POST /api/v1/treatments/preparation/read | treatments_preparation_read | [health.preparations.read](capabilities/health.json), [health.applications.visibility](capabilities/health.json), [recipes.formula.snapshot](capabilities/recipes.json) |
| care.plans.control.commit | POST /api/v1/care/plans/control/commit | care_plans_control_commit | [health.plans.skip](capabilities/health.json), [health.plans.finish](capabilities/health.json), [health.plans.cancel](capabilities/health.json) |
| care.plans.control.preview | POST /api/v1/care/plans/control/preview | care_plans_control_preview | [health.plans.skip](capabilities/health.json), [health.plans.finish](capabilities/health.json), [health.plans.cancel](capabilities/health.json) |
| care.plans.commit | POST /api/v1/care/plans/commit | care_plans_commit | [health.plans.start](capabilities/health.json), [workflows.enroll.treatment](capabilities/workflows.json) |
| care.plans.preview | POST /api/v1/care/plans/preview | care_plans_preview | [health.plans.start](capabilities/health.json), [workflows.enroll.treatment](capabilities/workflows.json) |
| care.plans.read | POST /api/v1/care/plans/read | care_plans_read | [care.cadence.monitor](capabilities/care.json), [health.applications.visibility](capabilities/health.json), [health.plans.read](capabilities/health.json) |
| intelligence.profiles.preview | POST /api/v1/intelligence/profiles/preview | intelligence_profiles_preview | [health.profiles.create](capabilities/health.json), [health.profiles.update](capabilities/health.json), [health.profiles.archive](capabilities/health.json), [health.profiles.restore](capabilities/health.json) |
| intelligence.profiles.commit | POST /api/v1/intelligence/profiles/commit | intelligence_profiles_commit | [health.profiles.create](capabilities/health.json), [health.profiles.update](capabilities/health.json), [health.profiles.archive](capabilities/health.json), [health.profiles.restore](capabilities/health.json) |
| intelligence.pests.read | GET /api/v1/intelligence/pests/read | intelligence_pests_read | [health.pests.history](capabilities/health.json) |
| intelligence.pests.record | POST /api/v1/intelligence/pests/record | intelligence_pests_record | [health.pests.observe](capabilities/health.json) |
| intelligence.inspections.read | GET /api/v1/intelligence/inspections/read | intelligence_inspections_read | [intelligence.workload.simulate](capabilities/intelligence.json) |
| care.profiles.read | GET /api/v1/care/profiles | care_profiles_read | [health.profiles.list](capabilities/health.json) |
| care.inspections.assign.preview | POST /api/v1/care/inspections/assign/preview | care_inspections_assign_preview | [health.profiles.assign](capabilities/health.json) |
| care.inspections.assign.commit | POST /api/v1/care/inspections/assign/commit | care_inspections_assign_commit | [health.profiles.assign](capabilities/health.json) |
| care.inspections.read | GET /api/v1/care/inspections | care_inspections_read | [care.cadence.monitor](capabilities/care.json), [health.profiles.effective](capabilities/health.json) |
| care.inspections.monitor | POST /api/v1/care/inspections/monitor | care_inspections_monitor | [health.monitoring.start](capabilities/health.json), [health.monitoring.extend](capabilities/health.json) |
| care.issues.read | GET /api/v1/care/issues | care_issues_read | [health.checks.history](capabilities/health.json), [health.issues.read](capabilities/health.json), [workflows.evaluation.issue](capabilities/workflows.json) |
| care.issues.observe | POST /api/v1/care/issues/observe | care_issues_observe | [health.issues.open](capabilities/health.json), [health.issues.observe](capabilities/health.json), [health.issues.monitor](capabilities/health.json), [health.issues.resolve](capabilities/health.json), [health.issues.dismiss](capabilities/health.json), [health.issues.recur](capabilities/health.json), [health.issues.reopen](capabilities/health.json) |
| treatments.history.read | GET /api/v1/treatments/history | treatments_history_read | [core.activity](capabilities/core.json), [health.applications.history](capabilities/health.json), [health.applications.visibility](capabilities/health.json), [intelligence.history.treatments](capabilities/intelligence.json), [recipes.formula.snapshot](capabilities/recipes.json) |
| treatments.record.preview | POST /api/v1/treatments/record/preview | treatments_record_preview | [health.applications.record](capabilities/health.json), [health.applications.batch](capabilities/health.json), [health.applications.review](capabilities/health.json) |
| treatments.record.commit | POST /api/v1/treatments/record/commit | treatments_record_commit | [health.applications.record](capabilities/health.json), [health.applications.batch](capabilities/health.json), [health.applications.review](capabilities/health.json) |

## Botanical Lifecycle

| Operation | REST | MCP | Related capabilities |
|---|---|---|---|
| botany.sports.report | POST /api/v1/botany/sports/report | botany_sports_report | [lifecycle.sports.report](capabilities/lifecycle.json) |
| botany.cultivars.preview | POST /api/v1/botany/cultivars/preview | botany_cultivars_preview | [lifecycle.cultivars.assess](capabilities/lifecycle.json), [lifecycle.cultivars.promote](capabilities/lifecycle.json) |
| botany.cultivars.commit | POST /api/v1/botany/cultivars/commit | botany_cultivars_commit | [lifecycle.cultivars.assess](capabilities/lifecycle.json), [lifecycle.cultivars.promote](capabilities/lifecycle.json) |
| botany.definitions.registration | GET /api/v1/botany/definitions/registration | botany_definitions_registration | [collection.definition.registration](capabilities/collection.json) |
| botany.sports.observe | POST /api/v1/botany/sports/observe | botany_sports_observe | [lifecycle.sports.observe](capabilities/lifecycle.json) |
| botany.accessions.milestone | POST /api/v1/botany/accessions/milestone | botany_accessions_milestone | [lifecycle.milestones.germinate](capabilities/lifecycle.json), [lifecycle.milestones.establish](capabilities/lifecycle.json) |
| botany.parentage.preview | POST /api/v1/botany/parentage/preview | botany_parentage_preview | [lifecycle.lineage.correct](capabilities/lifecycle.json) |
| botany.parentage.commit | POST /api/v1/botany/parentage/commit | botany_parentage_commit | [lifecycle.lineage.correct](capabilities/lifecycle.json) |
| botany.lineage.read | GET /api/v1/botany/lineage/read | botany_lineage_read | [lifecycle.lineage.trace](capabilities/lifecycle.json) |
| botany.propagations.read | GET /api/v1/botany/propagations/read | botany_propagations_read | [lifecycle.propagation.history](capabilities/lifecycle.json) |
| botany.blooms.read | GET /api/v1/botany/blooms/read | botany_blooms_read | [lifecycle.blooms.history](capabilities/lifecycle.json) |
| botany.sports.read | GET /api/v1/botany/sports/read | botany_sports_read | [lifecycle.sports.read](capabilities/lifecycle.json) |
| botany.blooms.start | POST /api/v1/botany/blooms/start | botany_blooms_start | [lifecycle.blooms.start](capabilities/lifecycle.json) |
| botany.blooms.update | POST /api/v1/botany/blooms/update | botany_blooms_update | [lifecycle.blooms.peak](capabilities/lifecycle.json), [lifecycle.blooms.close](capabilities/lifecycle.json) |
| botany.propagations.outcome | POST /api/v1/botany/propagations/outcome | botany_propagations_outcome | [lifecycle.propagation.outcome](capabilities/lifecycle.json) |
| botany.propagations.preview | POST /api/v1/botany/propagations/preview | botany_propagations_preview | [lifecycle.propagation.clonal](capabilities/lifecycle.json), [lifecycle.propagation.seed](capabilities/lifecycle.json), [lifecycle.propagation.parent-roles](capabilities/lifecycle.json) |
| botany.propagations.commit | POST /api/v1/botany/propagations/commit | botany_propagations_commit | [lifecycle.propagation.clonal](capabilities/lifecycle.json), [lifecycle.propagation.seed](capabilities/lifecycle.json), [lifecycle.propagation.parent-roles](capabilities/lifecycle.json) |

## Products & Recipes

| Operation | REST | MCP | Related capabilities |
|---|---|---|---|
| products.inventory.read | POST /api/v1/products/inventory/read | products_inventory_read | [recipes.treatment.read](capabilities/recipes.json), [recipes.treatment.create](capabilities/recipes.json), [recipes.treatment.edit](capabilities/recipes.json) |
| products.inventory.edit.preview | POST /api/v1/products/inventory/edit/preview | products_inventory_edit_preview | [recipes.treatment.create](capabilities/recipes.json), [recipes.treatment.edit](capabilities/recipes.json) |
| products.inventory.edit.commit | POST /api/v1/products/inventory/edit/commit | products_inventory_edit_commit | [recipes.treatment.create](capabilities/recipes.json), [recipes.treatment.edit](capabilities/recipes.json) |
| products.lifecycle.preview | POST /api/v1/products/lifecycle/preview | products_lifecycle_preview | [recipes.product.archive](capabilities/recipes.json), [recipes.product.restore](capabilities/recipes.json) |
| products.lifecycle.commit | POST /api/v1/products/lifecycle/commit | products_lifecycle_commit | [recipes.product.archive](capabilities/recipes.json), [recipes.product.restore](capabilities/recipes.json) |
| recipes.treatment.lifecycle.preview | POST /api/v1/recipes/treatment/lifecycle/preview | recipes_treatment_lifecycle_preview | [recipes.treatment.archive](capabilities/recipes.json), [recipes.treatment.restore](capabilities/recipes.json) |
| recipes.treatment.lifecycle.commit | POST /api/v1/recipes/treatment/lifecycle/commit | recipes_treatment_lifecycle_commit | [recipes.treatment.archive](capabilities/recipes.json), [recipes.treatment.restore](capabilities/recipes.json) |
| substrates.list | POST /api/v1/substrates/list | substrates_list | [recipes.substrate.list](capabilities/recipes.json) |
| substrates.scale | POST /api/v1/substrates/scale | substrates_scale | [recipes.substrate.scale](capabilities/recipes.json) |
| products.search | GET /api/v1/products | products_search | [core.search](capabilities/core.json), [recipes.product.search](capabilities/recipes.json) |
| products.read | GET /api/v1/products/{id} | products_read | [health.recipes.select](capabilities/health.json), [recipes.fertilizer.read](capabilities/recipes.json), [recipes.fertilizer.create](capabilities/recipes.json), [recipes.fertilizer.edit](capabilities/recipes.json), [recipes.fertilizer.nutrients](capabilities/recipes.json), [recipes.treatment.read](capabilities/recipes.json) |
| products.update | POST /api/v1/products/{id}/update | products_update | [recipes.fertilizer.edit](capabilities/recipes.json), [recipes.fertilizer.nutrients](capabilities/recipes.json), [recipes.treatment.edit](capabilities/recipes.json) |
| products.create | POST /api/v1/products | products_create | [recipes.fertilizer.create](capabilities/recipes.json), [recipes.fertilizer.nutrients](capabilities/recipes.json), [recipes.treatment.create](capabilities/recipes.json) |
| recipes.search | GET /api/v1/recipes | recipes_search | [core.search](capabilities/core.json), [health.recipes.select](capabilities/health.json), [recipes.formula.search](capabilities/recipes.json) |
| recipes.read | GET /api/v1/recipes/{id} | recipes_read | [health.recipes.select](capabilities/health.json), [recipes.formula.read](capabilities/recipes.json), [recipes.treatment.recipe-read](capabilities/recipes.json) |
| recipes.update | POST /api/v1/recipes/{id}/update | recipes_update | [recipes.formula.edit](capabilities/recipes.json), [recipes.treatment.recipe-edit](capabilities/recipes.json) |
| recipes.create | POST /api/v1/recipes | recipes_create | [recipes.formula.create](capabilities/recipes.json), [recipes.treatment.recipe-create](capabilities/recipes.json), [recipes.treatment.starters](capabilities/recipes.json) |
| recipes.validate | GET /api/v1/recipes/{id}/validate | recipes_validate | [health.recipes.select](capabilities/health.json), [recipes.formula.validate](capabilities/recipes.json) |
| recipes.scale | POST /api/v1/recipes/{id}/scale | recipes_scale | [health.recipes.scale](capabilities/health.json), [recipes.formula.scale](capabilities/recipes.json) |
| recipes.usage.read | GET /api/v1/recipes/{id}/usage | recipes_usage_read | [recipes.formula.read](capabilities/recipes.json), [recipes.formula.usage](capabilities/recipes.json) |
| recipes.compare | POST /api/v1/recipes/compare | recipes_compare | [recipes.formula.compare](capabilities/recipes.json) |
| recipes.archive | POST /api/v1/recipes/{id}/archive | recipes_archive | [recipes.formula.archive](capabilities/recipes.json) |
| recipes.activate | POST /api/v1/recipes/{id}/activate | recipes_activate | [recipes.formula.activate](capabilities/recipes.json) |
| recipes.restore | POST /api/v1/recipes/{id}/restore | recipes_restore | [recipes.formula.restore](capabilities/recipes.json) |
| recipes.consolidate.preview | POST /api/v1/recipes/consolidate/preview | recipes_consolidate_preview | [recipes.formula.consolidate](capabilities/recipes.json) |
| recipes.consolidate.commit | POST /api/v1/recipes/consolidate/commit | recipes_consolidate_commit | [recipes.formula.consolidate](capabilities/recipes.json) |

## Intelligence & Research

| Operation | REST | MCP | Related capabilities |
|---|---|---|---|
| intelligence.sources.read | GET /api/v1/intelligence/sources/read | intelligence_sources_read | [intelligence.acquisitions.sources](capabilities/intelligence.json) |
| intelligence.watches.preview | POST /api/v1/intelligence/watches/preview | intelligence_watches_preview | [health.monitoring.end](capabilities/health.json), [health.monitoring.extend](capabilities/health.json), [intelligence.advice.implement](capabilities/intelligence.json) |
| intelligence.watches.commit | POST /api/v1/intelligence/watches/commit | intelligence_watches_commit | [health.monitoring.end](capabilities/health.json), [health.monitoring.extend](capabilities/health.json), [intelligence.advice.implement](capabilities/intelligence.json) |
| intelligence.details.read | GET /api/v1/intelligence/details/read | intelligence_details_read | [care.cadence.read](capabilities/care.json), [intelligence.attention.inspect](capabilities/intelligence.json), [intelligence.configuration.inspect](capabilities/intelligence.json) |
| intelligence.patterns.read | GET /api/v1/intelligence/patterns/read | intelligence_patterns_read | [intelligence.patterns.read](capabilities/intelligence.json) |
| intelligence.summary.read | GET /api/v1/intelligence/summary/read | intelligence_summary_read | [intelligence.summary.read](capabilities/intelligence.json) |
| intelligence.attention.read | GET /api/v1/intelligence/attention/read | intelligence_attention_read | [care.notification.attention](capabilities/care.json), [intelligence.attention.read](capabilities/intelligence.json) |
| intelligence.history.read | GET /api/v1/intelligence/history/read | intelligence_history_read | [intelligence.history.read](capabilities/intelligence.json), [intelligence.history.treatments](capabilities/intelligence.json) |
| intelligence.environment.read | GET /api/v1/intelligence/environment/read | intelligence_environment_read | [care.guide.read](capabilities/care.json), [collection.location.environment](capabilities/collection.json), [collection.location.suitability](capabilities/collection.json), [intelligence.environment.read](capabilities/intelligence.json) |
| intelligence.acquisitions.read | GET /api/v1/intelligence/acquisitions/read | intelligence_acquisitions_read | [collection.acquisition.read](capabilities/collection.json), [intelligence.acquisitions.read](capabilities/intelligence.json) |
| intelligence.workload.read | GET /api/v1/intelligence/workload/read | intelligence_workload_read | [care.queue.forecast](capabilities/care.json), [intelligence.workload.read](capabilities/intelligence.json) |
| intelligence.curator.read | GET /api/v1/intelligence/curator/read | intelligence_curator_read | [care.cadence.research](capabilities/care.json), [intelligence.curator.status](capabilities/intelligence.json), [intelligence.curator.deferral](capabilities/intelligence.json), [intelligence.research.results](capabilities/intelligence.json) |
| intelligence.recommendations.read | GET /api/v1/intelligence/recommendations/read | intelligence_recommendations_read | [intelligence.advice.read](capabilities/intelligence.json), [intelligence.advice.implement](capabilities/intelligence.json) |
| intelligence.recommendations.submit | POST /api/v1/intelligence/recommendations/submit | intelligence_recommendations_submit | [intelligence.advice.submit](capabilities/intelligence.json) |
| intelligence.research.request | POST /api/v1/intelligence/research/request | intelligence_research_request | [intelligence.research.triage](capabilities/intelligence.json) |
| intelligence.monitor.configure | POST /api/v1/intelligence/monitor/configure | intelligence_monitor_configure | [intelligence.watch.configure](capabilities/intelligence.json) |
| intelligence.monitor.run | POST /api/v1/intelligence/monitor/run | intelligence_monitor_run | [intelligence.watch.run](capabilities/intelligence.json) |

## Media & Documentation

| Operation | REST | MCP | Related capabilities |
|---|---|---|---|
| media.metadata.preview | POST /api/v1/media/metadata/preview | media_metadata_preview | [media.metadata.batch](capabilities/media.json), [media.metadata.capture](capabilities/media.json), [media.metadata.cover](capabilities/media.json), [media.metadata.archive](capabilities/media.json), [media.metadata.restore](capabilities/media.json), [media.evidence.associate](capabilities/media.json), [media.evidence.detach](capabilities/media.json) |
| media.metadata.commit | POST /api/v1/media/metadata/commit | media_metadata_commit | [media.metadata.batch](capabilities/media.json), [media.metadata.capture](capabilities/media.json), [media.metadata.cover](capabilities/media.json), [media.metadata.archive](capabilities/media.json), [media.metadata.restore](capabilities/media.json), [media.evidence.associate](capabilities/media.json), [media.evidence.detach](capabilities/media.json) |
| media.events.read | POST /api/v1/media/events/read | media_events_read | [media.evidence.gallery](capabilities/media.json) |
| media.details.read | POST /api/v1/media/details/read | media_details_read | [media.metadata.read](capabilities/media.json) |
| documents.share.preview | POST /api/v1/documents/share/preview | documents_share_preview | [media.sharing.preview](capabilities/media.json) |
| documents.share.commit | POST /api/v1/documents/share/commit | documents_share_commit | [media.sharing.activate](capabilities/media.json) |
| documents.share.revoke | POST /api/v1/documents/share/revoke | documents_share_revoke | [media.sharing.revoke](capabilities/media.json) |
| media.timeline.read | POST /api/v1/media/timeline/read | media_timeline_read | [lifecycle.blooms.history](capabilities/lifecycle.json), [media.gallery.timeline](capabilities/media.json) |
| media.compare.read | POST /api/v1/media/compare/read | media_compare_read | [media.gallery.compare](capabilities/media.json), [media.gallery.hosted](capabilities/media.json) |
| media.image.read | POST /api/v1/media/image/read | media_image_read | [media.gallery.image](capabilities/media.json), [media.gallery.hosted](capabilities/media.json) |
| media.audit.read | POST /api/v1/media/audit/read | media_audit_read | [media.evidence.audit](capabilities/media.json) |
| media.caption.update | POST /api/v1/media/caption/update | media_caption_update | [media.metadata.caption](capabilities/media.json) |
| media.suggestions.create | POST /api/v1/media/suggestions/create | media_suggestions_create | [media.evidence.suggest](capabilities/media.json) |
| media.suggestions.read | POST /api/v1/media/suggestions/read | media_suggestions_read | [media.evidence.read](capabilities/media.json) |
| documents.templates.read | POST /api/v1/documents/templates/read | documents_templates_read | [media.labels.templates](capabilities/media.json) |
| documents.report.preview | POST /api/v1/documents/report/preview | documents_report_preview | [media.reports.preview](capabilities/media.json), [media.labels.print](capabilities/media.json), [media.reports.inventory](capabilities/media.json), [media.reports.dossier](capabilities/media.json), [media.reports.health](capabilities/media.json), [media.reports.propagation](capabilities/media.json), [media.reports.lineage](capabilities/media.json), [media.reports.illustrate](capabilities/media.json), [media.reports.exhibit](capabilities/media.json), [media.sheets.care](capabilities/media.json), [media.sheets.sitter](capabilities/media.json), [media.artifacts.regenerate](capabilities/media.json) |
| documents.report.generate | POST /api/v1/documents/report/generate | documents_report_generate | [media.gallery.hosted](capabilities/media.json), [media.reports.generate](capabilities/media.json), [media.labels.print](capabilities/media.json), [media.reports.inventory](capabilities/media.json), [media.reports.dossier](capabilities/media.json), [media.reports.health](capabilities/media.json), [media.reports.propagation](capabilities/media.json), [media.reports.lineage](capabilities/media.json), [media.reports.illustrate](capabilities/media.json), [media.reports.exhibit](capabilities/media.json), [media.sheets.care](capabilities/media.json), [media.sheets.sitter](capabilities/media.json) |
| documents.artifacts.queue | POST /api/v1/documents/artifacts/queue | documents_artifacts_queue | [media.artifacts.queue](capabilities/media.json), [media.artifacts.regenerate](capabilities/media.json) |
| documents.artifacts.read | POST /api/v1/documents/artifacts/read | documents_artifacts_read | [media.artifacts.status](capabilities/media.json), [media.artifacts.recover](capabilities/media.json), [media.artifacts.expire](capabilities/media.json) |
| documents.artifacts.list | POST /api/v1/documents/artifacts/list | documents_artifacts_list | [media.artifacts.list](capabilities/media.json), [media.artifacts.recover](capabilities/media.json) |
| documents.artifacts.download | POST /api/v1/documents/artifacts/download | documents_artifacts_download | [media.gallery.hosted](capabilities/media.json), [media.artifacts.download](capabilities/media.json) |
| documents.artifacts.cancel | POST /api/v1/documents/artifacts/cancel | documents_artifacts_cancel | [media.artifacts.cancel](capabilities/media.json) |
| media.search | POST /api/v1/media/search | media_search | [media.gallery.search](capabilities/media.json) |

## Workflows & Automation

| Operation | REST | MCP | Related capabilities |
|---|---|---|---|
| protocols.templates.read | POST /api/v1/protocols/templates/read | protocols_templates_read | [workflows.templates.read](capabilities/workflows.json), [workflows.enroll.treatment](capabilities/workflows.json) |
| protocols.progress.read | POST /api/v1/protocols/progress/read | protocols_progress_read | [care.cadence.monitor](capabilities/care.json), [health.plans.read](capabilities/health.json), [intelligence.workflows.inspect](capabilities/intelligence.json), [workflows.enroll.concurrent](capabilities/workflows.json), [workflows.progress.read](capabilities/workflows.json), [workflows.progress.wait](capabilities/workflows.json), [workflows.progress.recurring](capabilities/workflows.json), [workflows.evaluation.repeat](capabilities/workflows.json), [workflows.recovery.retry](capabilities/workflows.json) |
| protocols.campaigns.read | POST /api/v1/protocols/campaigns/read | protocols_campaigns_read | [intelligence.workflows.inspect](capabilities/intelligence.json), [workflows.enroll.extend](capabilities/workflows.json), [workflows.campaigns.summary](capabilities/workflows.json) |
| protocols.insights.read | POST /api/v1/protocols/insights/read | protocols_insights_read | [care.notification.attention](capabilities/care.json), [intelligence.workflows.inspect](capabilities/intelligence.json), [workflows.control.conflict](capabilities/workflows.json), [workflows.insights.counts](capabilities/workflows.json) |
| protocols.history.read | POST /api/v1/protocols/history/read | protocols_history_read | [core.activity](capabilities/core.json), [workflows.progress.recurring](capabilities/workflows.json), [workflows.history.read](capabilities/workflows.json) |
| protocols.migrate.preview | POST /api/v1/protocols/migrate/preview | protocols_migrate_preview | [workflows.control.migrate](capabilities/workflows.json) |
| protocols.migrate.commit | POST /api/v1/protocols/migrate/commit | protocols_migrate_commit | [workflows.control.migrate](capabilities/workflows.json) |
| protocols.enroll.preview | POST /api/v1/protocols/enroll/preview | protocols_enroll_preview | [workflows.enroll.single](capabilities/workflows.json), [workflows.enroll.bulk](capabilities/workflows.json), [workflows.enroll.extend](capabilities/workflows.json), [workflows.enroll.concurrent](capabilities/workflows.json), [workflows.progress.temporary-care](capabilities/workflows.json) |
| protocols.enroll.commit | POST /api/v1/protocols/enroll/commit | protocols_enroll_commit | [workflows.enroll.single](capabilities/workflows.json), [workflows.enroll.bulk](capabilities/workflows.json), [workflows.enroll.extend](capabilities/workflows.json), [workflows.enroll.concurrent](capabilities/workflows.json), [workflows.progress.temporary-care](capabilities/workflows.json) |
| protocols.edit.preview | POST /api/v1/protocols/edit/preview | protocols_edit_preview | [workflows.drafts.starter](capabilities/workflows.json), [workflows.drafts.rename](capabilities/workflows.json), [workflows.templates.duplicate](capabilities/workflows.json), [workflows.templates.archive](capabilities/workflows.json), [workflows.templates.restore](capabilities/workflows.json) |
| protocols.edit.commit | POST /api/v1/protocols/edit/commit | protocols_edit_commit | [workflows.drafts.starter](capabilities/workflows.json), [workflows.drafts.rename](capabilities/workflows.json), [workflows.templates.duplicate](capabilities/workflows.json), [workflows.templates.archive](capabilities/workflows.json), [workflows.templates.restore](capabilities/workflows.json) |
| protocols.publish.preview | POST /api/v1/protocols/publish/preview | protocols_publish_preview | [workflows.templates.publish](capabilities/workflows.json) |
| protocols.publish.commit | POST /api/v1/protocols/publish/commit | protocols_publish_commit | [workflows.templates.publish](capabilities/workflows.json) |
| protocols.control.preview | POST /api/v1/protocols/control/preview | protocols_control_preview | [workflows.progress.temporary-care](capabilities/workflows.json), [workflows.evaluation.repeat](capabilities/workflows.json), [workflows.control.pause](capabilities/workflows.json), [workflows.control.resume](capabilities/workflows.json), [workflows.control.cancel](capabilities/workflows.json), [workflows.control.assign](capabilities/workflows.json), [workflows.control.retry](capabilities/workflows.json), [workflows.control.conflict](capabilities/workflows.json), [workflows.recovery.retry](capabilities/workflows.json) |
| protocols.control.commit | POST /api/v1/protocols/control/commit | protocols_control_commit | [workflows.progress.temporary-care](capabilities/workflows.json), [workflows.evaluation.repeat](capabilities/workflows.json), [workflows.control.pause](capabilities/workflows.json), [workflows.control.resume](capabilities/workflows.json), [workflows.control.cancel](capabilities/workflows.json), [workflows.control.assign](capabilities/workflows.json), [workflows.control.retry](capabilities/workflows.json), [workflows.control.conflict](capabilities/workflows.json), [workflows.recovery.retry](capabilities/workflows.json) |
| protocols.evaluate.preview | POST /api/v1/protocols/evaluate/preview | protocols_evaluate_preview | [workflows.evaluation.submit](capabilities/workflows.json), [workflows.evaluation.repeat](capabilities/workflows.json) |
| protocols.evaluate.commit | POST /api/v1/protocols/evaluate/commit | protocols_evaluate_commit | [workflows.evaluation.submit](capabilities/workflows.json), [workflows.evaluation.repeat](capabilities/workflows.json) |
| protocols.observation.preview | POST /api/v1/protocols/observation/preview | protocols_observation_preview | [workflows.evaluation.issue](capabilities/workflows.json) |
| protocols.observation.commit | POST /api/v1/protocols/observation/commit | protocols_observation_commit | [workflows.evaluation.issue](capabilities/workflows.json) |
| protocols.evidence.preview | POST /api/v1/protocols/evidence/preview | protocols_evidence_preview | [workflows.evaluation.photo](capabilities/workflows.json) |
| protocols.evidence.commit | POST /api/v1/protocols/evidence/commit | protocols_evidence_commit | [workflows.evaluation.photo](capabilities/workflows.json) |
| protocols.report.preview | POST /api/v1/protocols/report/preview | protocols_report_preview | [workflows.progress.report](capabilities/workflows.json) |
| protocols.report.commit | POST /api/v1/protocols/report/commit | protocols_report_commit | [workflows.progress.report](capabilities/workflows.json) |
