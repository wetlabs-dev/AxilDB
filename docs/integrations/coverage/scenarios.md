# Cross-domain journeys

[Before starting a journey](phase-vi-c-01.md), check prerequisites for each selected operation. For S and T, include the report kind and optional content. For care and treatment history, preserve cursor filters. After a lost response retry only the exact payload and key.

The outcome covers the entire requested journey, including the last verification step. A successful test of one link does not certify the chain. See [test evidence](validation.md) and [operation crosswalk](operations.md). A route in this table is an operation ID and its matching permission. A pair written `x.*` means `x.preview` → signed-in review of exact values → `x.commit`, each request using its own key. Repeat only an identical request with its original key. A person must separately report physical work. Collection writes also require live membership, role and any applicable MFA. Never grant a whole group as a shortcut.

Help lists categorized changes with public commit links. The dashboard shows the latest edition. Dismissing a dashboard announcement affects only the signed-in user and the current edition. No integration can change this preference.

Manual screenshot publication requires server administrator review in the browser. An integration cannot pair a worker, enqueue captures or publish draft images.

**How to read permissions.** For each named operation include its direct dependencies in [inventory.json](inventory.json), intersected with the actual resources. The [journey permission index](journey-permissions.md) expands these for each route, including both halves of pairs. It is a planning aid, not a grant template. Apply the extra record-specific checks described below. Browser-only actions use the native role and have no connector permission.

## A · New acquisition

[Coordinated onboarding](phase-viii-b.md) connects a purchase to a note or a botanical campaign. Validate position mapping across mixed quantities and inspect the enrollment IDs on the receipt.

Use `operations.plan.preview` for one reported purchase and selected follow-up steps. Check the exact accession numbers, approve and confirm each real event, then submit `operations.plan.commit`. [Example and limits](phase-viii-a.md).

For a documented order use `botany.purchases.orders.read` to check duplicates, then `botany.purchases.orders.create.*` and read back the exact batch. Use `botany.purchases.orders.correct.*` to correct shared amounts, dates or suppliers. Check `botany.purchases.questions.read` and use `botany.purchases.questions.resolve.*` for an exact pending question. See [conditional permissions](phase-vii-a.md) before changing wishlist status or an outlet.

**Available with review for confirmed purchases.** Find a local definition through `plants.taxonomy.read` and the seller and sources through `botany.directory.read`. A Manager can use `botany.purchases.register.*` for a batch, then `botany.purchases.read` and `plants.metadata.read` to verify. Use `botany.purchases.correct.*` to correct a line. The earlier `botany.acquisition.*` remains available for simple entries. Use `care.schedule.*` to review care and `documents.report.preview` → `documents.report.generate` for supported reports. No implicit fulfillment or physical care. See B-COL-02 and B-MED-01.

## B · Correct identification

Read `plants.identity.details.read` alongside the local definition. For shared corrections use `plants.identity.profile.preview` and `plants.identity.profile.commit`. For reported evidence use `plants.identity.registration.preview` and `plants.identity.registration.commit`. Reidentify a linked accession through `plants.identity.reidentify.preview` and `plants.identity.reidentify.commit`. [Limits and examples](phase-vii-b.md).

**Available with review for eligible local plants.** `plants.metadata.read` → `plants.taxonomy.read` → `plants.identity.*`. Compare inherited defaults before approval. Use `plants.code.*` separately only if a new code is wanted. Review eligible duplicate definitions through `collection.definitions.merge.*`. Only use `collection.accessions.merge.*` for a confirmed physical combination. Resolve conflicting lineage, defaults or workflows first. See B-COL-03.

## C · Organize locations

**Available with review.** Read `collection.locations.read` for current types, parents and versions. Use `locations.create.*` for a new location or `collection.locations.edit.*` for a reviewed change. Compare suitability through `collection.locations.compare` before requesting `plants.instances.move.*`. Check both endpoints and verify `collection.movement.history`. Use `collection.movement.unassign.*` for confirmed removal. Reparenting that changes descendant grants requires a separate permissions decision. B-COL-10, B-COL-11, B-COL-12.

## D · Change watering for one plant

**Release 4.** Use `care.cadence.impact` before `care.schedule.*`. Review the initial date and any legacy adjustments. A snooze uses `care.forecast.read` and `care.forecast.snooze.*`.

**Earlier assessment.** **Ordinary human approval for a bounded interval change.** `care.schedule.read` → `care.schedule.*` with ACCESSION and SET → reread → `care.tasks.read` → repeat the pair with CLEAR → reread. Review the proposed dates before applying. Compare the effective obligation against inherited restrictions. Full future projection and source attribution remain limited. Intelligence fixture tested cadence and restoration without a care event. B-CAR-05.

## E · Change a definition default

**Release 4.** Page `care.cadence.impact` under one fingerprint. Review `care.guidance.read`, `care.fertilizer.default.*` and `care.fertilizer.shared.*` separately from `care.schedule.*`. Reject changed membership of the reviewed set.

**Earlier assessment.** **Documented limitations.** `plants.definitions.read` → `care.schedule.read` → `care.schedule.*` with DEFINITION → reread representative overrides. Up to 50 active plants for this path. Review exact impact and preserve independent settings. No automatic splitting of a shared change. Use the browser for unsupported guidance and broader consequences. Source and cadence fixture, B-CAR-05–07.

## F · Routine care session

Use `care.notifications.attention.read` to review delivery. Use `care.notifications.delivery.preview` and, after approval, `care.notifications.delivery.commit` to filter one digest channel. Care remains due.

**Release 4.** Select current occurrences from `care.forecast.read` for `care.visible.record.*`, including explicit skips. `care.forecast.sync.*` changes dates only. Managers review `care.calendar.read`, `care.calendar.change.*` and `care.calendar.resolve.*` separately.

**Earlier assessment.** **Documented limitations.** `care.tasks.read` → `care.queue.read` → `care.record.*` per reported type → `care.history.read` and refresh the queue. For fertilizer also authorize `recipes.read` and `products.read` where required. Logger, exact eligible plants, 1–50 per preview. The proactive composite cannot carry fertilizer. Separate measured dose and water volumes require native recording. Workflow and protocol tests, B-CAR-02–03.

## G · Combined inspection

**Release 4.** Use `health.assignments.read` and `health.watches.read`. Submit `health.session.*` for reported checks and supported observations together. Photo and treatment evidence require additional grants. Missing observations remain unknown.

**Earlier assessment.** **Documented limitations.** `care.inspections.read` → `care.group.*` for proactive HEALTH_CHECK plus PEST_CHECK → `care.history.read`. Gardener, both child permissions and explicit completion. The local composite fixture rejected substitution and preserved facts on replay. Do not infer a negative finding from an absent issue. Session-level evidence and heterogeneous scheduled selections remain incomplete. B-HLT-01.

## H · Health issue

[Pair protocols for an existing plant](phase-viii-f.md) in a group. Check that only the reported accession receives a treatment plan, older enrollments remain intact and no application is recorded.

[Combine two enrollments](phase-viii-e.md) for one purchase position. Review each protocol and its temporary settings. Check both the botanical campaign membership and the treatment plan against the accession in the purchase receipt.

[Review a new arrival](phase-viii-d.md) with the purchase and plant health permissions. Reference the exact position on the condition, then its step on quarantine and treatment. Check the receipt against the purchased accession and verify that no application was recorded.

[Coordinate a new report](phase-viii-c.md) with `operations.plan.preview`, `health.condition.*`, optional `health.quarantine.*` and `treatments.enroll.*`. After approval use `operations.plan.commit` and check `operations.plan.receipt`. Verify the linked plan with `treatments.plans.read`.

**Release 4.** Use `health.observations.read`, `health.conditions.read` and `health.quarantines.read`. Record `health.condition.*` or `health.quarantine.*` explicitly. A quarantine does not move the plant.

**Earlier assessment.** **Additional native intervention.** `care.issues.read` → `media.events.read` → `care.inspections.monitor` → `care.issues.observe` → reread. Check the current issue version. The text observation and a gallery association do not establish a canonical link to that observation. Use native evidence controls where available. Issue and media tests cover components. B-HLT-01, B-MED-06.

## I · Regimen for 68 plants

**Release 4.** Review `treatments.safety.read` and enroll the exact set with `treatments.enroll.*`. Use `treatments.plans.read` and `treatments.regimen.*` with each selected step and version for the actual application. Verify with `treatments.preparation.read`. Do not submit a second standalone preparation for the same work. Follow with `treatments.evaluate.*` when evidence is available.

**Earlier assessment.** **Additional native intervention for the campaign.** `recipes.read` → `protocols.templates.read` → `care.plans.*` for an individual plan. Create the exact bulk regimen in AxilDB. Generic botanical enrollment is limited to 50 and rejects this kind. `protocols.progress.read` and `care.plans.read` resolve current enrollments and pending steps. Use `treatments.regimen.*` with the exact plant, step and version for each treated participant, then `treatments.preparation.read`. Repeat with 67 selected, inspect the omitted participant separately. Do not divide one preparation across fictitious batches. Check every measured amount and the number of unknown volumes before attesting. The 68-participant native exercise and the shared preparation and SDK component tests were separate. B-HLT-06.

## J · Outcome and correction

**Release 4.** Use `treatments.batches.read` and `treatments.applications.read` before `treatments.outcome.*`, `treatments.correct.*` or `treatments.void.*`. Retain shared quantities and the original record.

**Earlier assessment.** **Partially executable.** `treatments.history.read` → `care.plans.read` → `care.issues.observe` when there is an actual issue observation. It cannot replace a treatment outcome, application void or protocol reconciliation. A manager adjudicates in AxilDB. Verify the retained application, outcome linkage and updated progression. Protocol fixture includes preserved snapshots, void and unknown outcome. B-HLT-07, B-INT-03.

## K · Acclimatization

For a new purchase, put schedule changes before `protocols.enroll.preview` in the plan. Confirm the purchase separately from enrollment. Each physical step still requires its own evidence.

**Release 5.** Use `workflows.drafts.list`, `workflows.drafts.read` and `workflows.references.read` before `workflows.drafts.create.*` or `workflows.drafts.save.*`. Project the draft with `workflows.simulate`. Publish separately with `protocols.publish.*`. Use `workflows.campaigns.enroll.*` and inspect `workflows.obligations.read`. Confirm only eligible manual steps with `workflows.advance.*`. Link an observed evaluation to a current note or active quarantine with `workflows.context.*`.

**Earlier assessment.** **Additional native intervention.** `protocols.templates.read` → `protocols.enroll.*` → `protocols.progress.read` → `care.record.*` for eligible inspections → `protocols.evaluate.*` → `substrates.list` → `care.repot.*` → `protocols.history.read`. Require a suitable published revision. Configure branches and temporary settings natively first. Wait for gates and check linked evidence before progressing. A repot is a separate factual act. Protocol clocks and repot fixtures tested separately. B-WFL-01, B-WFL-03.

## L · Concurrent protocols

**Release 5.** Compare `workflows.campaigns.read` and `workflows.campaigns.members` with `workflows.obligations.read` and `workflows.evidence.read`. Review explicit targets with `workflows.campaigns.pause.*`. Managers use `workflows.members.read` before `workflows.campaigns.assign.*` or review cancellation separately with `workflows.campaigns.cancel.*`.

**Earlier assessment.** **Additional native intervention.** After `protocols.enroll.*` and `care.plans.*` inspect `protocols.progress.read` and `care.tasks.read`. Check exact plant, temporary contributions and current safety limits. Do not overwrite permanent settings to suppress a conflict. A manager must review disputed settings natively. Native concurrency and authority tests, B-WFL-03.

## M · Repotting

**Release 4.** Use `care.repot.windows` and `care.repot.queue.*` to plan. Use `care.repot.report.*` for reported repots or `care.substrate.assign.*` for a substrate fact alone. Read `substrates.history.read`.

**Earlier assessment.** **Documented limitations.** `substrates.history.read` → `substrates.list` → `substrates.scale` → `care.repot.*` → history again. Distinguish recommendation, current version and actually applied mix. Record only a reported repot using one active version. Full container detail, custom media and planning need the native path. Intelligence fixture tested history and no duplicate. B-CAR-10–11.

## N · Propagation and lineage

**Release 5.** After `lifecycle.propagate.*` follow the child IDs with `lifecycle.lineage.read`. For a correction use `lifecycle.propagation.correct.*` and `lifecycle.corrections.read` or `lifecycle.milestones.correct.*` and `lifecycle.milestones.history`. Use `lifecycle.establish.*` for an established propagation from day 14.

**Earlier assessment.** **Documented limitations.** `botany.propagations.*` → `botany.lineage.read` → `botany.propagations.outcome` or `botany.accessions.milestone` for the actual applicable fact → `botany.parentage.*` and inspect the graph again. Respect parent roles. Missing pollen is not a known parent. Single replacement cannot remove arbitrary links. Botanical tests, B-LIF-01.

## O · Bloom and cultivar

**Release 5.** Use `workflows.inspections.*` only for actual protocol checks. Read recorded events and notes with `lifecycle.blooms.read` and `lifecycle.sports.read`. Reversion (`lifecycle.revert.*`) and assessed promotion (`lifecycle.promote.*`) are distinct decisions.

**Earlier assessment.** **Documented limitations.** `botany.blooms.start` → `botany.blooms.update` → `botany.blooms.read` → `botany.sports.report` → `botany.sports.observe` → `botany.cultivars.*` when ready. Local promotion does not establish registration. Read recorded metadata via `botany.definitions.registration`. Browser review for authoritative submissions. Botanical fixture, B-LIF-02.

## P · Formulation lifecycle

**Partially executable.** `products.search` → `recipes.create` or `recipes.update` → `recipes.validate` → `recipes.scale` → `recipes.usage.read` → `recipes.compare` → `recipes.consolidate.*` or `recipes.archive` on eligible fertilizer objects. Require `products.read` even for `recipes.search`. Inspect full graph and versions. For treatment edits, read category, sources and retained roles back. Clearing saved sources requires explicit Manager confirmation. Relational and parity fixtures, B-REC-01, B-REC-10.

## Q · Intelligence to resolution

**Documented limitations.** `intelligence.attention.read` → `intelligence.details.read` with current fingerprint → `intelligence.recommendations.submit` → `intelligence.recommendations.read`. Human acceptance is distinct from implementing the proposed action. A compatible range can use `intelligence.guides.*` with manager approval. Verify via the source and a fresh report. Many findings lack typed remedies. Intelligence tests and source, B-INT-02, B-INT-05. See [release 6](phase-vi-b-06.md) for report members, exact job results and personal monitoring. Use `intelligence.recommendations.trace` before and after reviewed feedback. Check the implementation separately from the decision and any research result. [Phase VII-C](phase-vii-c.md) adds `intelligence.research.options.read` before each paid preview and `intelligence.recommendations.evidence.preview` → independent browser approval → `intelligence.recommendations.evidence.commit` for an existing record. Recheck trace for changes, missing evidence and research status.

## R · Visual evidence

**Documented limitations.** `media.search` → `media.timeline.read` → `media.image.read` → `media.compare.read` → `media.suggestions.create` → `media.suggestions.read`. Confirm in the native review where required. Use `media.metadata.*` only for supported existing associations. Hosted rendering, upload and observation-specific evidence are distinct. Local media fixture, B-MED-03–06. Use `media.upload.request` and sign in to select one file. Poll `media.upload.status`. For a bloom or definition, use the corresponding `media.upload.bloom.request`, `media.upload.bloom.status` and `media.upload.bloom.withdraw` or `media.upload.definition.request`, `media.upload.definition.status` and `media.upload.definition.withdraw`. Use `gallery.search` and `gallery.evidence.read` to distinguish current event links from suggestions. Use `gallery.history.read` for integration edits.

## S · Private dossier

**Documented limitations.** `documents.report.preview` → `documents.artifacts.queue` → `documents.artifacts.read` → `documents.artifacts.download`. Include collection-wide `plants.definitions.read` and dossier source grants from `lib/integrations/report-access.ts` and `documents.report.generate`. Adding photographs requires timeline, image and bloom reads. Recheck access and manifest. A seven-day job can be regenerated with a new preview. No permanent archive. Media tests, B-MED-09, B-MED-11. Use `documents.artifacts.list` with its cursor. For another version, preview the returned options and submit the new hash with the predecessor ID.

## T · Plant sitter

**Partially executable.** `documents.report.preview` → `documents.report.generate` for sitter with collection-wide `plants.definitions.read`, `care.queue.read` and `locations.read`. Up to 20 plants and local today through day 20. Check projected items against `care.tasks.read` and `protocols.progress.read`. Conditional transitions cannot be promised. No complete interactive care handoff with temporary requirements through this report. Source and media tests, B-MED-10. For a private checklist, use `documents.checklists.create.preview`, approve in AxilDB and call `documents.checklists.create.commit`. Check `documents.checklists.read`. Leave recipient access in the browser. For a separate persistent exhibit use `documents.exhibits.draft.preview` and `documents.exhibits.draft.commit` after human review. Verify the draft using `documents.exhibits.read`.

## U · Correct a past care event

**Release 4.** Use `care.events.read` to review prior timestamps and retained evidence. Broader correction types remain unavailable.

**Earlier assessment.** **Partially executable.** `care.history.read` → `care.watering.correction.*` → `care.schedule.read` and `protocols.history.read`. Manager, exact watering ID, reason and date. Verify recalculation. No general historical editor, no automatic reversal of dependent evidence. Intelligence fixture verified original and corrected watering dates. B-CAR-03, B-WFL-03.

## V · Query the collection

Check source permissions with `account.permissions.explain` and `searchKinds`, then page through `collection.search` with the same kinds. Use kind and ID to open a result.

**Documented limitations.** `locations.list` → `care.accessions.query` with exact location, genus and optional issue and history predicates → `care.schedule.read` and `care.issues.read` per result → `intelligence.workload.read`. The final aggregate covers the collection, not the selected subset. Preserve pagination and avoid claiming this is an arbitrary query engine. Intelligence fixture, B-INT-02.

## W · Narrow authorization

**Intentionally restricted setup.** In the signed-in editor grant `plants.instances.search` and `plants.instances.read` for selected resources. Discover allowed MCP tools, call REST and MCP against included and excluded records. A scoped plant grant cannot authorize whole-collection analysis. Browser permissions, OAuth and database scope tests passed.

## X · Interrupted approved request

Use `operations.plan.receipt` with the original preview ID for an interrupted coordinated commit. Keep the original key. A queued job still needs a separate status check.

**Externally executable given the original request.** Read `mutations.preview.read`, check exact status and retry the same approved commit, for example `plants.instances.move.*`, with its original key and body. The preview ID is not a replacement key. Changed payload conflicts, expired receipts must not be replayed as fresh facts. Cross-transport retry verified in protocol and relational tests. Status includes media metadata and temporary sharing under current grants (B-CORE-06, C-RETRY).

## Y · Revocation

**Intentionally restricted setup.** Revoke through the browser. Repeat discovery and reuse the old grant against `plants.instances.read` and a pending `protocols.control.*` decision. Cached names confer no access. Distinguish full revocation from an operation removed while others remain active. SDK, OAuth and protocol checks tested these branches separately.

## Z · Future grant

**Intentionally restricted setup.** The synthetic operation test adds an in-memory candidate to the grouping check and requests its permission against existing grants. Both the existing ceiling and an enlarged ceiling without a new individual grant deny it. No live registry mutation or persistent wildcard. See `scripts/check-integrations-parity.ts`.

On a managed server, verify that only a server administrator can rebuild Help screenshots. Confirm that a previous worker key cannot claim a job, a discarded batch cannot publish, and only the reviewed set becomes visible to signed-in readers.

For Help illustrations, flag a draft and confirm publication fails. Clear the flag and review the complete set. Verify the enlarged view, Escape and keyboard focus return. On the same managed revision replace one illustration, compare untouched images byte for byte, then restore the previous set. Confirm stale baselines and arbitrary filenames are refused.
