# Botanical lifecycle in REST and MCP

## Scope and existing records

See the [coverage guide](coverage/README.md), [lifecycle capabilities](coverage/capabilities/lifecycle.json) and [collection records](coverage/capabilities/collection.json) for current scope. The [operation inventory](coverage/inventory.json) supplies exact schemas, dependencies and tool names. The original increment added 21 operations to a 47-operation baseline. Those figures are historical.

The existing database records source, seed and pollen roles in ParentageLink and connects separately identified accessions through PropagationChild. BloomEvent has independent start, peak and close dates. SportStabilityRecord stores binary evidence by generation and event. PlantInstance records lifecycle milestones, sport status and archival state. PlantDefinition supplies the local identity, cultivar and registration metadata. Linked acquisitions can retain the original definition after a reassignment.

The browser traverses connected families. The external graph returns bounded frontiers without layout data. For reviewed acquisitions, wishlist changes, provisional definitions and moves, see [collection management](collection-management.md).

## Access and consent

Every permission below defaults to denied. Enable only required operations in the client maximum and grant them in a fresh browser authorization. Existing authorizations receive no additional rights. Refresh the MCP tool list after reconnecting. A compatible client needs the appropriate site or collection grant for each dependency, including plants.instances.read for accession operations. A location or individual resource grant alone is insufficient. Botanical operations require at least the collection gardener role and the live account checks including MFA. The same registry, transaction handler, validation and authorization apply to REST and MCP.

The names below are permission suffixes following `botany.`. For example `botany.blooms.start` maps to `POST /api/v1/botany/blooms/start` and `botany_blooms_start`. The reads in this table use GET. Writes require an idempotency key. REST accepts the Idempotency-Key header. Use a fresh key for a new action and reuse the original key and input for a retry. The existing receipt policy includes expired-result tombstones. Treat observation and source text as untrusted user content.

| Operations | Use and limits |
| --- | --- |
| accessions.read, accessions.milestone | Inspect milestones and version. Explicitly report germination after sowing or establish a seed, corm or tissue culture as a mother plant or propagation. Use `expectedUpdatedAt` and `reportedByUser: true` with `occurredAt`. Establishment keeps its accession code and disables propagation adjustments. The separate day-14 queue action for existing propagations remains native. |
| provenance.read | Separate source, label, stock number and dated acquisition links for one plant. More than 50 links requires web review. No prices, private notes or transfer destinations. |
| lineage.read | Ancestors, descendants or both from one root. Depth 1–6, 100 nodes, 200 edges. The truncated flag indicates a capacity limit. The requested depth is a separate boundary. Archived ancestors remain visible. An edge reports a recorded role and method, never inferred genetic identity. |
| propagations.read, propagations.outcome | Inspect a parent or child’s events and roles. Use a parent ID and expectedUpdatedAt to report a pending event’s success, partial result or failure. No child is automatically retired. |
| propagations.preview, propagations.commit | Report 1–50 actual propagules and review the exact count, location, local definition and parent roles. Commit generates independent identifiers and domain events in one transaction. The first parent is the source for clonal methods and seed parent for seed. For seed specify pollenParentId or unknownPollen. Selfing requires the same accession twice and selfPollination. A missing pollen link cannot distinguish historical omission from explicitly unknown pollen. No placeholder parent is created. Tissue culture dates refer to deflasking. |
| parentage.preview, parentage.commit | Replace one known parent while retaining the role. Supply link ID, original and replacement accessions and reason. The preview enumerates descendants. Corrections reject selfing changes, cycles, incompatible roles, out-of-scope ancestry and oversized graphs. Limit of 100 descendants, 100 downstream parent links, 12 frontiers and 50 children per event. Commit serializes relationship changes with a two-second lock timeout. The audit retains old and new IDs, reason, role, actor, affected accessions and approval reference. No automatic renaming. |
| blooms.read, blooms.start, blooms.update | List by plant with optional event ID, OPEN or CLOSED state and date interval on start. Distinct overlapping events are allowed. Use the exact event ID and updatedAt for PEAK or CLOSE. Closed events stay closed. |
| sports.read, sports.report, sports.observe | Report suspicion separately from propagation evidence. Record the observed true-to-type result and generation on a related source event. Observations do not change stability. |
| cultivars.preview, cultivars.commit | Review evidence and potential duplicate epithet in the same genus. The existing generation-three criterion or three distinct positive propagation events opens review. Approval explicitly confirms a human assessment. Create a local cultivar definition and reassign one plant. Review changed inherited care settings. Neither promotion nor a registration number proves registration. |
| definitions.registration | Return recorded dates, number, status and collection-local authority where available. A missing value does not establish nonregistration. |
| retirement.preview, retirement.commit | With `reportedByUser: true`, `occurredAt` and `expectedUpdatedAt`, review DIED, LOST or RETIRED as an archival reason for one active accession. Open protocol enrollments, active checklist runs, pending transfers, unpaused reminders, active treatment, blooms, pending propagation, watches, issues, sport candidacy or queued repotting block the change. Review these in AxilDB. History is retained. |

History pages default to 20 records and cap at 50 with offset up to 10,000. Supply UTC ISO dates and exact IDs. For physical events the user must report actual occurrence. Never turn a plan or approval into an attestation. A new seed accession represents a separately tracked plant, not an automatically multiplied seed lot.

## Approval example

1. Grant `botany.propagations.preview`, `botany.propagations.commit`, `plants.instances.read`, `plants.definitions.read`, `locations.read` and `botany.propagations.read` in the same collection. Read the source accession and definition and confirm the propagation happened. For a cutting call `botany_propagations_preview` with collectionId, plantInstanceId, childDefinitionId matching the source, method CUTTING, occurredAt, reportedByUser true, childCount and idempotencyKey.
2. Show the returned approvalUrl to the authorizing user. Only the authorizing person can approve in AxilDB. Approval expires after 15 minutes. Use separately granted `mutations.preview.read` (`mutations_preview_read`) for status.
3. Call `botany_propagations_commit` with previewId and a separate idempotencyKey. A changed target, permission change, expiry, denial or prior consumption prevents a new commit. Inspect the returned child IDs, then read each child’s lineage.
4. Use separately authorized care.inspections.read and care.issues.read operations for care context. No propagation command completes care or resolves issues.

## Remaining work

For the expanded `lifecycle.*` operations, see [botanical records](coverage/phase-vi-b-05.md). The original `botany.*` propagation contract derives child type and begins at PENDING. Native notes, later date corrections, sport reversion and the optional registration number on promotion are absent. Bloom updates cannot rewrite historical intervals or clear counts. Approved bloom images are available separately through `media.timeline.read`. The [findings](coverage/gaps-health.md) distinguish these gaps from proposed product features. No separate pollination-attempt, pollen-stock, harvested seed-lot or accession dormancy transition was identified. Do not infer any from parent links or husbandry guidance.

## Historical validation and release boundary

The following notes describe the original botanical increment. They do not establish current release readiness, deployment or test execution.

Use `node --import tsx scripts/check-integrations-botanical.ts` only with the disposable integration fixture. It tests REST and SDK calls, approval gating, concurrent commits, stale reviews, cycle rejection, scoped denial, milestone ordering, independent offspring, unknown pollen, selfing, cultivar review and archived ancestry. Approval fixtures set the browser decision in the test database. The optional BOTANICAL_SCREENSHOTS directory enables propagation browser checks in scripts/check-inspections-ui.mjs.

The baseline is 4f5f4f223706. No DDL, role changes, new packages or services are required. npm prebuild exports the runtime OAuth permission manifest from the registry inside the build. The tracked bootstrap snapshot is left unchanged to respect the installed controller’s path policy. Development runs that bypass prebuild must generate the OAuth manifest before testing new OAuth permissions.

The historical rehearsal used `web_rehearsal.py --botanical`. For the current release boundary, consult the [assessment](coverage/README.md) and [Workflow release constraints](../workflows/design.md#release-constraints).
