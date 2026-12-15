# Operational collection management

This is a partial Phase V release. The deployed baseline examined during development was c4159b15a3562c2b4d94f7c5828e9ee03bb82ad7. The existing integration offered reports, care history and execution, inspections, recommendations, recipe and movement approvals, and botanical and visual records. It lacked a general schedule editor, a combined task projection and reviewed ordinary acquisition. The counts in [the generated inventory](coverage/inventory.json) describe transport coverage, not parity with every web action.

## Calling the operations

Each dotted permission below corresponds to a POST under `/api/v1/` with dots replaced by slashes. MCP names use underscores instead. The same schema and services apply to both. Use internal IDs and an explicit collectionId. Read the registry for all required dependencies. New grants support site or collection scope. Existing OAuth clients and personal tokens gain no new rights. Managers must enable the desired client ceiling and users must grant the individual operations. Refresh discovery and reconnect if consent is missing. A gardener with MFA is required. Administration and definition changes require a manager.

For names ending in preview and commit, send a unique idempotencyKey with the exact proposed change. Present the returned approvalUrl in a signed-in browser. The person can deny or approve the fixed change within 15 minutes. Send collectionId, previewId and a distinct idempotencyKey to commit. Reuse that same commit body and key after a transport error. If state or permissions changed, stop and review a new preview. Check the resulting record before proposing another change. Never treat approval as evidence of completed work.

| Permissions | Supported behavior and bounds |
| --- | --- |
| care.schedule.read, care.schedule.preview, care.schedule.commit | One active ACCESSION or a DEFINITION with up to 50 active plants. Use targetId and activity. SET accepts 1–3650 DAY, WEEK, MONTH or YEAR units. CLEAR restores inheritance or removes a definition cadence. DISABLE is accession-only. NOT_APPLICABLE is limited to supported activities. |
| care.accessions.query | Exact genus and locationId, active plants only. Returns total, up to ten accessions ordered by plant code then ID, watering configuration, last completion, base due date and five open or recurring issues per plant. Check moreIssues and hasMore. |
| substrates.list, substrates.scale, substrates.history.read | List active versions, calculate nominal component volumes for versionId, volume and unit L or mL, and separate current assignment from definition recommendations and past changes. Up to 50 components. Settled volume can differ. |
| care.repot.preview, care.repot.commit | One explicit completed repotting with an active substrateRecipeVersionId, performedDate, plantInstanceId and physicallyCompleted true. Browser attestation is separate. The canonical care mutation updates substrate history, queue and schedule adjustments. No inference of root pruning or container changes. |
| care.tasks.read | Paginated canonical care queue including the caller’s reminders and pending treatment steps. Uses the queue’s existing horizon and eligibility rules. Sorted by date and key. Overdue means before the caller’s current local day. |
| care.reminders.list, care.reminders.preview, care.reminders.commit | Personal one-time general reminders. CREATE takes title and future dueAt. RESCHEDULE takes reminderId and future dueAt for an unpaused item. No care event. |
| care.plans.read, care.plans.preview, care.plans.commit | Single plantInstanceId, active treatmentDefinitionId, startDate, repeatCount, repeatIntervalDays and followUpDays. Uses the treatment step builder, safety checks and an outcome assessment. Read the resulting planId using the receipt ID. Planning creates no diagnosis or application. |
| botany.provisional.preview, botany.provisional.commit | Create an unvalidated collection definition from a provisionalTaxon after checking for the same provisional text. Reuse an existing identity whenever possible. |
| botany.wishlist.list, botany.wishlist.preview, botany.wishlist.commit | Read existing intentions and change wishlistStatus for one definitionId without replacing seller, price or research data. |
| locations.types.list, locations.create.preview, locations.create.commit | Create a location under an optional parentLocationId with an active locationTypeId and generated code. |
| botany.acquisition.preview, botany.acquisition.commit | Record 1–12 acquired MOTHER or ACQUIRED_PROPAGATION plants of one definitionId, at one locationId on acquiredDate. Optional vendor and label. No assumed substrate or automatic wishlist change. Use returned accession IDs in the existing private label workflow. |
| treatments.preparation.preview, treatments.preparation.commit, treatments.preparation.read | Record a single explicitly prepared and applied product for up to 100 distinct plants. Supply preparedAndApplied true, appliedAt, treatmentDefinitionId, plantInstanceIds and mix with preparedAt, productId, productAmount, productUnit, preparedVolume, volumeUnit and applicationMethod. Use the returned batch ID as preparationId. Shared quantities appear once in the batch. Check Your recent shared preparations on the batch treatment page. |
| care.group.preview, care.group.commit | Two to four distinct, explicitly reported WATER, PRUNE, PEST_CHECK or HEALTH_CHECK actions, up to 50 total records. Each child carries taskType, plantInstanceIds, performedDate and optional notes. Set physicallyCompleted true only on an explicit report. One browser attestation and one atomic receipt. A duplicate or failed child aborts the group. |

Example for a four-day watering override, after resolving the correct accession and reading its current settings.

```json
{"collectionId":"collection-id","target":"ACCESSION","targetId":"instance-id","activity":"WATERING","change":"SET","interval":4,"unit":"DAY","idempotencyKey":"unique-preview-key"}
```

The forecast uses the user timezone, actual completion history, activation and lifecycle anchors, recipe availability, monitoring and personal schedule adjustments. It is a base due date. Quiet-day planning and other calendar changes may shift the displayed queue. Definition changes leave independent overrides intact. Verify the result through care.schedule.read.

## Capability review and further work

| Scenario | Evidence and limits |
| --- | --- |
| A–B | Disposable tests set four days, apply a seven-day default to three plants, verify the override, restore inheritance and check event counts. No timed pause, arbitrary bulk selection, full profile configuration or definition fertilizer assignment. |
| C | Four-liter scaling and completed repotting with event-linked history exercised. Recipe authoring, preferred assignment, independent container history, substrate-only variants and bulk repotting remain open. |
| D–E | Combined queue, reminder scheduling, repeated planned steps and follow-up exercised. No complete task editing, location-wide campaigns or external plan-step execution and outcome lifecycle. Use native web actions for these. |
| F | Tested duplicate-safe acquisition of two plants with a new provisional definition and location. Mixed-definition batches, richer commerce fields, acquisition corrections and automatic label handoff remain open. |
| G–H | No new identity reassignment or consolidation. The existing fertilizer merge is not a botanical merge. Enumerate inherited care, lineage, provenance, event and validation dependencies before implementing either. Definition maintenance, location moves, full wishlist, environment and guide editing remain partial. |
| I | The 68-plant fixture uses one versioned sharedPreparationV1 record on the existing treatment batch. Its two teaspoons and two US gallons are recorded once. All linked applications retain null doses and volumes. Legacy batches are unchanged. Reuse across batches, fertilizer preparations, partial volumes, corrections and aggregate consumption reporting remain open. |
| J | Grouped care checks child grants, stale state, human attestation, atomic execution and receipt replay. No generic workflow graph, child job recovery, separate status or cancellation endpoint. Deny in the approval page before execution. |
| K | No history rewriting. An immutable amendment trail and schedule reconciliation are outstanding, as are voiding and accession restoration. |
| L | Fixed Hoya-style query and denied issue access exercised. No arbitrary expression language, cross-domain aggregates or general historical filtering. |
| M | Registry validation, the shared permission editor, SDK invocation and revoked child rights are covered. Live external client consent and production preflight remain owner actions. |

The web updater accepts these application and documentation changes. This release adds no migration, worker, host service, credentials or dependencies. Durable shared preparation and correction models need migration and grant support beyond the current pinned updater. Do not bypass that restriction. Keep the local recovery point, verify readiness and grants, and use the Updates interface. No production data should be used for acceptance fixtures.
