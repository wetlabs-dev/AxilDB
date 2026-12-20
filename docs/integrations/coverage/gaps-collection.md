# Collection, care and recipe findings

> Phase VI-A baseline · `6224b9a`. See the [Phase VI-B release ledger](phase-vi-b-01.md) for subsequent fixes and outstanding limits.

See the [assessment](README.md). These are implementation proposals. The affected IDs under each item select its current behavior, classification, native pages and actions, operation IDs, permissions, limits and evidence in [collection](capabilities/collection.json), [care](capabilities/care.json) and [recipes](capabilities/recipes.json). Priority reflects the consequence of the missing behavior. Unless a storage change is specified, use existing records and the cited services.

For each item, expose the same strict contract on both transports, default-deny new grants and independently enforce every linked read and write. Require live role, scope, version and MFA checks where applicable. Reads need no approval. For new structural writes use a fixed preview, signed-in approval and atomic idempotent commit with actor and before/after audit. Require separate factual confirmation for work performed. Test both transports against disposable fixtures for denied dependencies, revoked approval, stale records, concurrent edits, replay, rollback, omitted versus cleared fields and historical preservation. The specific acceptance tests below are additional. Rehearse any migration, grants and recovery through the supported updater before release.

## Catalog integrity and discovery

### B-REC-01 · P0 · Prevent loss of treatment provenance

Source-only extension. The native productRole field is absent from ingredient input. The catalog adapter never forwards it and `lib/catalog-service.ts` rebuilds treatment links. Preserve retained roles, notes and order and test reorder, replacement, explicit clearing and omission independently.

`recipes.treatment.recipe-edit`

**Factual integrity defect · Medium.** The [fixture](../../../scripts/check-integrations-parity.ts) reproduced an authorized edit replacing MECHANICAL with OTHER and a recorded URL list with an empty array. Schema defaults are applied before the preservation check. Existing clients cannot read these fields back. Separate create defaults from update parsing, preserve absence through dispatch, return sources and category and authorize deliberate clearing separately. Compare prior receipts or trustworthy snapshots before any owner-led repair. Never guess missing sources. Test omitted, explicit OTHER, explicit empty list, changed source and same-key replay against a preexisting treatment with warnings and links. Block reliance on lossless treatment edits until this passes. Related to B-REC-06.

### B-REC-10 · P2 · Declare product access for recipe search

`recipes.formula.search`

**Authorization metadata · Small.** Search can fail after a seemingly sufficient grant. Declare the existing collection product dependency in the registry. Preserve denial, refresh discovery and test product-less consent against search, detail and scaling. Verify no ingredient names leak. Related to B-REC-01.

### B-REC-02 · P1 · Round-trip fertilizer analysis

`recipes.fertilizer.read` · `recipes.fertilizer.create` · `recipes.fertilizer.edit` · `recipes.fertilizer.nutrients`

**Missing fields · Medium.** Prose cannot replace trace composition or manufacturer rates. Extend typed product read and write fields through the fertilizer service with explicit units and clear semantics. Maintain the review reset and require human verification. Test zero, absent and cleared nutrients, valid decimal precision and retained references. Coordinate with C-PRODUCT to fix missing SDK discovery properties for both product kinds.

### B-REC-03 · P2 · Retain treatment inventory and labels

`recipes.treatment.read` · `recipes.treatment.create` · `recipes.treatment.edit`

**Missing projection and fields · Medium.** Missing lot and expiration data impede selection. Extend the product contract with form readback, storage, container, purchase, expiry, lot and pet safety. Gate private inventory separately. Test date-only round trips across zones, omitted notes and mismatched kind. Reuse C-PRODUCT. No inferred stock balance.

### B-REC-04 · P1 · Withdraw and restore products and treatments

`recipes.product.archive` · `recipes.product.restore` · `recipes.treatment.archive` · `recipes.treatment.restore`

**Missing transitions · Medium.** Ineligible products cannot be withdrawn externally. Reuse native toggles with separate product and treatment authority and dependent plan, formulation and pending approval review. Test inactive ingredients, active regimens, restore after retirement and preservation of historical use. Keep fertilizer recipe activation distinct. Depends on B-REC-06.

### B-REC-05 · P1 · Preserve fertilizer guidance during edits

`recipes.formula.read` · `recipes.formula.create` · `recipes.formula.edit` · `recipes.formula.draft`

**Missing fields and modes · Medium.** Read and patch ingredient notes, dose, NPK, strength, schedule and seasonal guidance before enabling full formulation replacement. Separate draft creation and deactivation from publication. Test omission against guidance-rich entries, empty ingredients, repeated IDs and inactive or archived state. Do not rewrite assigned cadence. Coordinate with B-CAR-07.

### B-REC-06 · P1 · Review treatment safety and applicability

Include the reviewed starter setup. Test repeat initialization with an existing custom definition and protect possible condition associations.

`recipes.treatment.recipe-read` · `recipes.treatment.recipe-create` · `recipes.treatment.recipe-edit` · `recipes.treatment.safety` · `recipes.treatment.starters`

**Missing fields · Large.** Generic prose leaves native restrictions invisible to formulators. Extend read and approved write contracts for dosage, interval limits, precautions, disposal, PPE and environmental restrictions with explicit condition and tag grants. Require a fresh preview when a plan, tag or ingredient changes. Verify false versus unknown, temperature units, caution retention, linked conditions and prior safety snapshots. Resolve B-REC-01 first.

### B-REC-07 · P2 · Read recorded formulation evidence

`recipes.formula.snapshot`

**Missing history · Medium.** Current ingredients can differ from the applied mix. Return scoped, dated snapshots through care and application history with separate product and preparation grants. Distinguish missing evidence from zero and avoid duplicating shared quantities. Test edited, consolidated and legacy recipes. Depends on B-CAR-03.

## Collection and taxonomy

### B-COL-01 · P1 · Edit accessions and private notes

`collection.accession.search` · `collection.accession.read` · `collection.accession.query` · `collection.accession.edit` · `collection.accession.code` · `collection.accession.note` · `collection.accession.note-delete`

**Missing fields and writes · Large.** Basic links cannot support routine corrections. Add filtered, versioned reads and a narrow gardener patch for type, lifecycle metadata and label fields. Separate ID regeneration and logger notes from metadata. Gate confidential text and audited retraction by author or authorized reviewer. Test hidden relationships, status escalation, merged constituents and stable internal links. Route identity and commerce changes to B-COL-03 and B-COL-02.

### B-COL-02 · P1 · Register and correct purchases

`collection.accession.create` · `collection.acquisition.register` · `collection.acquisition.batch` · `collection.acquisition.read` · `collection.acquisition.correct` · `care.repot.container`

**Missing modes and historical correction · Large.** A single vendor string loses source attribution and shared-purchase structure. Reuse acquisition validation for manager-approved unassigned or located batches with per-line price, pot size, source ranks, instance type and substrate. Require explicit acquisition evidence. Version the linked acquisition and accession together, preserving original values and correction reason. Test free versus unknown price, multiple lines, shared record conflicts, replays and no implicit fulfillment or repot. Depends on B-COL-05.

### B-COL-03 · P1 · Review identity changes and consolidation

`collection.accession.reidentify` · `collection.accession.merge` · `collection.definition.merge`

**Missing transitions · Large.** Provide separate reidentification, definition merge and physical constituent merge reviews. Require collection authority on every dependent plant, source and destination, validation reads, care, evidence and lineage. Reject hidden, cyclic or oversized graphs. Retain immutable old-to-new identification references and reason, adding a history relation if existing logs cannot represent both identities. Test shared defaults, lost inherited recipes, locked constituents, concurrent progeny, partial denial and rollback. No rewritten events. Depends on B-COL-07.

### B-COL-04 · P2 · Restore archived accessions

`collection.accession.retire` · `collection.accession.archive-edit` · `collection.accession.restore`

**Missing transition · Medium.** Add a guarded gardener restore and archive-metadata amendment, showing prior reason, care consequences and dependent work. Retain original archive details in audit before clearing. Test active and merged rejection, stale restore, follower effects and no inferred work. Related to B-COL-01.

### B-COL-05 · P2 · Maintain commerce relationships

For `collection.provenance.resolve`, require current Gardener authority and bind candidate IDs. Test an intervening merge and preserve the original source on dismissal.

`collection.provenance.directory` · `collection.provenance.archive` · `collection.provenance.merge`

**Missing operations · Large.** Add scoped provenance directories, gardener maintenance and manager-reviewed archive, restoration and merge. Reuse native role and channel validation. Exclude private contacts without separate visibility. Test primary source preservation, inactive storefronts, cross-collection references and merge races. Supports B-COL-02.

### B-COL-06 · P2 · Manage acquisition intent

`collection.wishlist.list` · `collection.wishlist.status` · `collection.wishlist.details` · `collection.wishlist.research` · `collection.wishlist.fulfill`

**Missing fields and transitions · Medium.** Extend manager wishlist access to budget, size, priority, preferred sellers, citations and observations. Keep fulfillment tied to authorized acquisition evidence and clearing separate from rejection. Test reactivation, private budgets, zero price and overlapping targets without inferred purchases. Depends on B-COL-02.

### B-COL-07 · P1 · Maintain local definitions

Use the native exact-match predicate for duplicate lookup. Check null versus empty cultivar, case normalization and inaccessible definitions before suggesting a candidate.

`collection.definition.search` · `collection.definition.read` · `collection.definition.provisional` · `collection.definition.create` · `collection.definition.completeness` · `collection.definition.match` · `collection.definition.update` · `collection.definition.references` · `collection.definition.copy`

**Missing contract · Large.** Add structured local creation, copy, search, read and proposed patch through identity normalization. Preserve aliases, placement, provisional markers and references. Show affected accessions and authority rematches before shared changes. Test alias collisions, provisional ambiguity, hybrid spelling, confidence, invalid URLs and immutable global definitions. Coordinate with B-COL-08.

### B-COL-08 · P2 · Record botanical authority evidence

`collection.definition.registration` · `collection.definition.registration-edit` · `collection.definition.authorities` · `collection.definition.nominate`

**Missing operations · Medium.** Add scoped authority, rule and publication lookup, local gardener maintenance and explicit rematch review. Separate manager nomination or dispute submission from server adjudication. Test conflicting bodies, sealed evidence and no implied registration or global certification. Supports B-COL-07.

### B-COL-09 · P2 · Preserve tag-based grouping

`collection.tags.manage` · `collection.tags.assign`

**Missing operations · Medium.** Add gardener catalog, assignments and guarded lifecycle including merge. Show linked cautions with separate treatment permission. Test clearing all versus leaving unchanged, inactive tags and conflicting cautions. Related to B-REC-06.

### B-COL-10 · P1 · Administer a location tree

`collection.location.find` · `collection.location.types` · `collection.location.type-edit` · `collection.location.create` · `collection.location.edit` · `collection.location.reparent` · `collection.location.archive` · `collection.location.restore`

**Missing fields and lifecycle · Large.** Extend type and node reads, then manager updates, code regeneration, reordering, reparenting, archive and restore. Check every affected subtree, old and new parents and resulting descendant grants. Test cycles, stale code, hidden parent, occupied archive and changed visibility. Related to B-COL-12.

### B-COL-11 · P2 · Align location environmental ranges

For `collection.location.suitability`, offer read-only hypothetical comparisons with separate definition, plant and destination grants. A missing measurement must remain unknown. Test inherited limits without issuing a movement.

`collection.location.environment`

**Inconsistent validation · Medium.** Share native bounds and unit conversion with reviewed climate writes, add explicit clearing and measured light. Require manager environment and location rights. Verify temperature boundary rejection, zero humidity, inherited values and changing compatibility warnings. Pair with B-CAR-06.

### B-COL-12 · P2 · Handle unassigned plants and movement history

`collection.movement.unassign` · `collection.movement.history`

**Missing mode and read · Medium.** Add an explicit unassign command via movement service requiring collection authority for the resulting plant. Scope historical endpoints independently. Test true null versus redacted source, lost visibility and no changed care facts. A retrospective movement correction would require a separate native decision. Related to B-COL-10.

### B-COL-13 · P2 · Exchange plants across collections

`collection.transfer.request` · `collection.transfer.respond` · `collection.transfer.history`

**Missing lifecycle · Large.** Use existing connections and transfer requests. Offer and withdrawal require source authority, acceptance and refusal need independently authenticated recipients. Preserve request history and prevent partner enumeration. Test blocked connections, concurrent acceptance, changed ownership and cancelled shares. Depends on B-COL-03.

## Care and scheduling

### B-CAR-01 · P1 · Forecast and identify obligations

`care.queue.routine` · `care.queue.tasks` · `care.queue.forecast`

**Missing projection · Medium.** Combine scoped forecast service output with occurrence references and explicit continuation. Preserve distinct base, shifted, overdue and eligible dates. Test 5,000-plant boundaries, hidden reminders, local midnight, daylight saving and future occurrences. Keep factual recording dependent on a fresh occurrence. Related to B-CAR-04.

### B-CAR-02 · P1 · Defer and reschedule care

For `care.record.visible`, bind up to 100 exact occurrences, signed-in approval, shared and per-entry values, and per-key results. Exercise concurrent completion, invalid rows and atomic rollback. Do not conflate rescheduling with an actual event.

`care.queue.snooze` · `care.queue.sync` · `care.queue.skip` · `care.record.bulk`

**Missing task controls · Large.** Expose reviewed adjustment and synchronization through native logger services. Bind exact plant IDs, owner reminders, dates and skip reasons. Require separate cadence approval when requested. Test nested locations, changed occurrences, partial skip, zero created events on snooze and no scope expansion. Depends on B-CAR-01.

### B-CAR-03 · P1 · Distinguish care events and amendments

Extend both recording and history for `care.record.fertilize`. Preserve measured strength, dose, water volume and units separately from a selected recipe. Test known versus null and stale formulation previews.

`care.record.fertilize` · `care.history.read` · `care.history.watering`

**Missing historical projection · Medium.** Add authorized actor, evidence links and watering amendment reads. Preserve checklist privacy, actor, reason and prior timestamps. Test occupied days, corrected latest event, Workflow review, notification retention and legacy nulls. A broader correction ledger for fertilization, inspections, pruning or repotting needs native policy first. Never mutate evidence through ordinary recording. Related to B-REC-07.

### B-CAR-04 · P2 · Review Quiet Day rules

A manager’s manual resolution must bind selected keys, calendar version and preview hash. Recheck consent to early watering warnings. Replay the same adjustment once without activity events.

`care.quiet.read` · `care.quiet.create` · `care.quiet.remove` · `care.quiet.shift` · `care.quiet.resolve`

**Missing calendar controls · Large.** Reuse native manager impact review for dates, ranges, weekdays, removal and directional shift bounds. Project effects without disclosing other members’ reminders. Test zero bounds, conflicting shifts, timezone changes, stale impact and unchanged factual history. Supports B-CAR-01.

### B-CAR-05 · P1 · Explain the effective schedule

`care.cadence.read` · `care.cadence.definition` · `care.cadence.override` · `care.cadence.disable` · `care.cadence.inapplicable` · `care.cadence.monitor`

**Missing projection · Large.** Resolve authorized permanent and temporary contributions, winning rule, conflicts and manual adjustments through existing cadence and Workflow services. Page large definition impacts against a fixed version without expanding approved targets. Unify legacy adjustment resets with the native editor and expose initial dates. Test stale snoozes after disable and reenable, 51 plants, profile inheritance, authorization loss, watch expiration and restoration after paused or ended enrollment. Related to B-CAR-07.

### B-CAR-06 · P2 · Maintain growing guidance

`care.guide.read` · `care.guide.edit` · `care.guide.override` · `care.guide.link` · `care.guide.restore`

**Missing fields and modes · Large.** Extend authorized guide and accession reads and gardener patches. Review linked source, fork, restoration and retirement separately with full impacted scope. Reuse native environment validation. Test inheritance, explicit clearing, rejected shared edit and source changes. Depends on B-COL-11.

### B-CAR-07 · P1 · Set fertilizer defaults and pause state

`care.cadence.definition` · `care.cadence.remove` · `care.cadence.override` · `care.cadence.clear` · `care.cadence.disable` · `care.cadence.inapplicable` · `care.recipe.default` · `care.recipe.pause`

**Missing modes and inconsistent behavior · Medium.** Add definition assignment, pause and resume through shared guide and cadence services. Reconcile legacy pause resets explicitly. Require manager approval for shared changes and product, recipe and affected plant scope. Test paused assignment, inherited fallback, recipe withdrawal, unrelated overrides and no fabricated fertilization. Depends on B-CAR-05.

### B-CAR-08 · P2 · Manage personal reminders

`care.reminder.list` · `care.reminder.create` · `care.reminder.cancel` · `care.reminder.pause` · `care.reminder.resume` · `care.reminder.complete` · `care.reminder.history`

**Missing modes and history · Medium.** Add owner-only linked, recurring and categorized reminders, cancellation and history. Check live entity access and user identity at execution and delivery. Preserve cancellation as distinct from completion, adding a status if required. Test two users, paused recurrence, overdue resume and quiet hours. Related to B-CAR-09.

### B-CAR-09 · P2 · Manage personal notification choices

`care.notification.preferences` · `care.notification.follow` · `care.notification.attention`

**Missing controls · Medium.** Use existing preferences, follows and delivery services for owner-only category toggles and digest times. Keep device credentials and security mail controls native. Test explicit false, lost plant visibility, follow revocation and independent care and treatment alerts. No new scheduler. Related to B-CAR-08.

## Substrate and repotting

### B-REC-08 · P1 · Author versioned substrate mixes

`recipes.substrate.list` · `recipes.substrate.component` · `recipes.substrate.component-status` · `recipes.substrate.create` · `recipes.substrate.edit` · `recipes.substrate.revise` · `recipes.substrate.activate` · `recipes.substrate.archive` · `recipes.substrate.restore`

**Missing lifecycle · Large.** Expose component and family management, draft copy, edit, activation and manager archive or restore. Scope every ingredient and version. Reject invalid totals, archived components and stale publication. Test prior mix resolution after replacement and no silent assignment. Supports B-REC-09.

### B-REC-09 · P1 · Choose definition preferences

`recipes.substrate.recommend` · `recipes.substrate.preference`

**Missing fields and writes · Medium.** Add definition-level recommendation read and gardener-approved ranking, removal and suggestion acceptance. Retain suitability, source and notes. Test tied rank, no current plant, stale Workflow target and no automatic substrate replacement. Depends on B-REC-08.

### B-CAR-10 · P1 · Plan and report repotting

`care.repot.window` · `care.repot.plan` · `care.repot.reschedule` · `care.repot.alternate` · `care.repot.bulk`

**Missing task modes · Large.** Reuse window and queue services for gardener window edits, logger planning, rescheduling and cancellation. Extend separately attested completion to non-recipe modes and exact multi-plant reviews. Test inactive window, ambiguous queue, duplicate date, rollback and no event for a plan. Depends on B-REC-09.

### B-CAR-11 · P1 · Maintain substrate independently

`care.substrate.history` · `care.substrate.assign`

**Missing change and history · Medium.** Expose logger assignment with reason and effective date plus mode-aware history. Require version scope when applicable and separate factual reporting from metadata amendments. Test unknown versus no substrate, refresh without repot, concurrent queue completion and retained prior links. Related to B-CAR-10.
