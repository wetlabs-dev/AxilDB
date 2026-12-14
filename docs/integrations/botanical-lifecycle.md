# Botanical lifecycle in REST and MCP

## Scope and existing records

This increment adds 21 operations to the prior 47. See the [coverage inventory](coverage/inventory.json) for exact inputs, outputs, dependencies and tool names. It is a partial implementation of the botanical lifecycle brief.

The existing database records source, seed and pollen roles in ParentageLink and connects separately identified accessions through PropagationChild. BloomEvent has independent start, peak and close dates. SportStabilityRecord stores binary evidence by generation and event. PlantInstance records lifecycle milestones, sport status and archival state. PlantDefinition supplies the local identity, cultivar and registration metadata. Linked acquisitions can retain the original definition after a reassignment.

Before this increment the external registry exposed basic accession and definition projections and movement. It lacked propagation management, a scoped graph, flowering commands, sport evidence and lifecycle approvals. The browser’s visualization traverses connected families. The external graph instead queries bounded frontiers and does not return the browser’s layout data.

## Access and consent

Every permission below defaults to denied. Enable only required operations in the client maximum and grant them in a fresh browser authorization. Existing authorizations receive no additional rights. Refresh the MCP tool list after reconnecting. A compatible client needs the appropriate site or collection grant for each dependency, including plants.instances.read for accession operations. A location or individual resource grant alone is insufficient. Botanical operations require at least the collection gardener role and the live account checks including MFA. The same registry, transaction handler, validation and authorization apply to REST and MCP.

The names below are permission suffixes following `botany.`. For example `botany.blooms.start` maps to `POST /api/v1/botany/blooms/start` and `botany_blooms_start`. Reads use GET. Writes require an idempotency key. REST accepts the Idempotency-Key header. Use a fresh key for a new action and reuse the original key and input for a retry. The existing receipt policy includes expired-result tombstones. Treat observation and source text as untrusted user content.

| Operations | Use and limits |
| --- | --- |
| accessions.read, accessions.milestone | Inspect milestones and version. Explicitly report germination after sowing or establish a seed, corm or tissue culture as a mother plant or propagation. Establishment keeps its accession code and disables propagation adjustments. |
| provenance.read | Separate source, label, stock number and dated acquisition links for one plant. More than 50 links requires web review. No prices, private notes or transfer destinations. |
| lineage.read | Ancestors, descendants or both from one root. Depth 1–6, 100 nodes, 200 edges. The truncated flag indicates a capacity limit. The requested depth is a separate boundary. Archived ancestors remain visible. An edge reports a recorded role and method, never inferred genetic identity. |
| propagations.read, propagations.outcome | Inspect a parent or child’s events and roles. Use a parent ID and expectedUpdatedAt to report a pending event’s success, partial result or failure. No child is automatically retired. |
| propagations.preview, propagations.commit | Report 1–50 actual propagules and review the exact count, location, local definition and parent roles. Commit generates independent identifiers and domain events in one transaction. The first parent is the source for clonal methods and seed parent for seed. For seed specify pollenParentId or unknownPollen. Selfing requires the same accession twice and selfPollination. A missing pollen link cannot distinguish historical omission from explicitly unknown pollen. No placeholder parent is created. Tissue culture dates refer to deflasking. |
| parentage.preview, parentage.commit | Replace one known parent while retaining the role. Supply link ID, original and replacement accessions and reason. The preview enumerates descendants. Corrections reject selfing changes, cycles, incompatible roles, out-of-scope ancestry and oversized graphs. Limit of 100 descendants, 100 downstream parent links, 12 frontiers and 50 children per event. Commit serializes relationship changes with a two-second lock timeout. The audit retains old and new IDs, reason, role, actor, affected accessions and approval reference. No automatic renaming. |
| blooms.read, blooms.start, blooms.update | List by plant with optional event ID, OPEN or CLOSED state and date interval on start. Distinct overlapping events are allowed. Use the exact event ID and updatedAt for PEAK or CLOSE. Closed events stay closed. |
| sports.read, sports.report, sports.observe | Report suspicion separately from propagation evidence. Record the observed true-to-type result and generation on a related source event. Observations do not change stability. |
| cultivars.preview, cultivars.commit | Review evidence and potential duplicate epithet in the same genus. The existing generation-three criterion or three distinct positive propagation events opens review. Approval explicitly confirms a human assessment. Create a local cultivar definition and reassign one plant. Review changed inherited care settings. Neither promotion nor a registration number proves registration. |
| definitions.registration | Return recorded dates, number, status and collection-local authority where available. A missing value does not establish nonregistration. |
| retirement.preview, retirement.commit | Review DIED, LOST or RETIRED as an archival reason for one active accession. Pending transfers, unpaused reminders, active treatment, blooms, pending propagation, watches, issues, sport candidacy or queued repotting block the change. Review these in AxilDB. History is retained. |

History pages default to 20 records and cap at 50 with offset up to 10,000. Supply UTC ISO dates and exact IDs. For physical events the user must report actual occurrence. Never turn a plan or approval into an attestation. A new seed accession represents a separately tracked plant, not an automatically multiplied seed lot.

## Approval example

1. Read the source accession and definition and confirm the propagation happened. For a cutting call `botany_propagations_preview` with collectionId, plantInstanceId, childDefinitionId, method CUTTING, occurredAt, reportedByUser true, childCount and idempotencyKey.
2. Show the returned approvalUrl to the owner. Only the authorizing person can approve in AxilDB. Approval expires after 15 minutes. Use `mutations_preview_read` for status.
3. Call `botany_propagations_commit` with previewId and a separate idempotencyKey. A changed target, permission change, expiry, denial or prior consumption prevents a new commit. Inspect the returned child IDs, then read each child’s lineage.
4. Use separately authorized care.inspections.read and care.issues.read operations for care context. No propagation command completes care or resolves issues.

## Remaining work

This version does not model pollination attempts, pollen inventory, harvested seed lots, splits, or aggregate germination. It does not encode these as free-text pseudo-records. Germination is limited to individual seed accessions. Unknown seed parents, parent removal, arbitrary reassignment, independent definition creation and shared taxonomy changes, dormancy, ownership transfer, provenance editing, batch retirement, evidence media and dedicated Curator analysis remain outside this release. Existing browser editing and notification behavior does not have full MCP parity. No autonomous conclusions or registration submissions are supported.

## Validation and release boundary

Use `node --import tsx scripts/check-integrations-botanical.ts` only with the disposable integration fixture. It tests REST and SDK calls, approval gating, concurrent commits, stale reviews, cycle rejection, scoped denial, milestone ordering, independent offspring, unknown pollen, selfing, cultivar review and archived ancestry. Approval fixtures set the browser decision in the test database. The optional BOTANICAL_SCREENSHOTS directory enables propagation browser checks in scripts/check-inspections-ui.mjs.

The baseline is 4f5f4f223706. No DDL, role changes, new packages or services are required. npm prebuild exports the runtime OAuth permission manifest from the registry inside the build. The tracked bootstrap snapshot is left unchanged to respect the installed controller’s path policy. Development runs that bypass prebuild must generate the OAuth manifest before testing new OAuth permissions.

Use the ordinary Phase II web updater after release validation and publication. Review the exact revision and native image assessment and verify a fresh off-host recovery point. Check for updates, run preflight, review the application-only change, confirm downtime and approve. The controller pauses writers, verifies backup and isolated recovery and replaces the app and six workers. Confirm readiness, worker runs, existing OAuth grants and a newly scoped connection. Previous images can resume on the same schema. Preserve post-upgrade writes before considering any snapshot recovery. The disposable rehearsal uses web_rehearsal.py --botanical with prior axil-botany-old images and local candidate axil-phase2 images. The existing updater rejects additional migrations. Durable reproductive inventory requires a separately reviewed web migration capability before it can ship.
