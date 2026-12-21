# Phase VI-B · Close functional gaps

The [first release](phase-vi-b-01.md) addresses steps 0 and 1. Retain the original findings below for traceability. The [second release](phase-vi-b-02.md) delivers the reviewed portion of step 2. Keep merges, transfers, location administration, private notes, broader taxonomy, substrate versions and remaining workflow gaps open. No grants are added by the first release.

[Release 2](phase-vi-b-02.md) and [release 3](phase-vi-b-03.md) cover the collection portion of step 2. See the capability records for remaining limits, including registration evidence, complex consolidation and transfers involving files.

[Release 4](phase-vi-b-04.md) covers B-CAR-01 through B-CAR-11 and B-HLT-01 through B-HLT-04, B-HLT-06 and B-HLT-07. See the updated capability rows for retained limits. Timing adjudication, device credentials, historical reconstruction and unsupplied measurements stay outside integration writes.

[Release 5](phase-vi-b-05.md) covers B-LIF-01, B-LIF-02 and B-WFL-01 through B-WFL-03. Historical bloom replacement, deletion and disputed evidence decisions remain outside the integration.

[Release 6](phase-vi-b-06.md) addresses B-INT-02 through B-INT-06. Paid research remains limited to the existing approved path. Legacy implementation links may lack durable targets.

[Release 7](phase-vi-b-07.md) addresses B-MED-02 and B-MED-04 through 12 with the limits in the capability records. B-MED-03 remains pending for a disposable hosted client. Direct transfer, disclosure edits and exhibit publication stay outside integration writes.

[Release 8](phase-vi-b-08.md) addresses B-REC-05 through B-REC-09. See the capability records for scope, history and safety limits. Core preferences and other outstanding convenience features remain in step 5.

[Release 9](phase-vi-b-09.md) addresses B-CORE-02 through B-CORE-05. The capability records retain limits on historical amendments, label resolution and calibration.

[Release 10](phase-vi-b-10.md) addresses the remaining acquired pot size gap in B-COL-02. Hosted download verification in B-MED-03 remains pending by owner direction.

## Implementation order

| Order | Workstream | Completion test |
|---|---|---|
| 0 · P0 | [B-REC-01](gaps-collection.md) and [B-HLT-05](gaps-health.md) in parallel | Omitted recipe category and source evidence survive update. Browser statements, payload and recorded allocations agree for measured, unknown and mixed batches. Inspect historical discrepancies with the owner. Never reconstruct missing facts by guessing. |
| 1 · Establish trust | B-HLT-08 membership verification, B-INT-03 active evidence, B-CORE-06 review status, B-MED-01 template response, B-REC-10 dependencies, [C-PRODUCT](phase-vi-c-backlog.md) discovery | Effective access matches native policy. Exclude voided evidence, return valid options and publish usable product inputs. Repeat the red fixture. Escalate any confirmed access violation immediately. |
| 2 · Identity and foundations | Collection, purchase, locations, taxonomy and provenance B-COL, product fields and substrate versions B-REC, local dates B-CORE-02 | Correct an identity without severing care, photo or lineage history. Round-trip recipes and version references. Preserve previous purchases and history. |
| 3 · Care and health | Care scheduling, rescheduling, reminders, fertilizer, substrates and repotting B-CAR. In parallel address inspection, quarantine, applications and corrections B-HLT after step 1. | Journeys D–J and M preserve exact local dates, obligations, batch membership and prior evidence. Check role and target changes on every write. |
| 4 · Longitudinal use | Protocol authoring and responsibility B-WFL, propagation and flowering B-LIF, recommendations and monitoring B-INT, visual records and handoffs B-MED | K–T retain versioned plans, provenance and private artifacts. A suggested action cannot fabricate care or publish content. |
| 5 · Remaining P2/P3 | Scoped preferences, manual history, calibration, scan resolution and outstanding convenience modes | Verify a read-after-write under a narrow grant and refusal outside it. Preserve intentional exclusions. |

P1 blocks an important journey, P2 materially improves it, P3 improves consistency or uncommon use. P4 native ideas are separate in [VI-D](phase-vi-d-certification.md). Sequence accounts for dependencies, so a small P2 dependency correction may precede larger P1 work. Run independent domain tracks in parallel only after shared identity, correction and approval semantics are settled.

## Work packages

Each finding includes the affected records selected by `backlog` in the [capability files](capabilities/). Those records supply exact classification, native entry points, field limits, current operation IDs and evidence. Use the [operation index](operations.md) for route, grant and tool identifiers. A ticket can span several records. Test each one independently before closing it.

- [Collection, care and recipes](gaps-collection.md) · B-COL, B-CAR, B-REC.
- [Health, botanical lifecycle and Workflows](gaps-health.md) · B-HLT, B-LIF, B-WFL.
- [Research, intelligence and documentation](gaps-research.md) · B-INT, B-MED.
- [Core](capabilities/core.json) · B-CORE below.

For each core item, reuse the cited service and records unless specified. Default-deny both transport grants. Require current membership and scoped reads, no approval for reads. Protect writes with version checks, current role and applicable MFA, idempotent transactions, actor and prior-value history. Exercise REST and SDK success, scope denial, revocation and concurrent retries. Keep security policy and credentials private.

### B-CORE-01 · P2 · Manage basic collection details

Core read projection and settings, medium. A remote owner cannot correct the collection description. Extend the safe projection and add a manager-only collection-scoped edit of display name, description and introductory text. Bind approval to the precise diff, especially any public wording. Keep slug changes, visibility, invite policy and exhibit publication separate. Use existing collection fields. Test that unauthorized fields are refused and URLs and memberships survive. Coordinate with B-COL-01.

### B-CORE-02 · P2 · Resolve calendar and measurement preferences

Core settings, medium. Clients cannot reliably identify local day and unit choices. Add self-only preference read and separately confirmed update for supported fields. Resolve site versus personal defaults explicitly. Show the boundary change before approval. Retain recorded dates and original amounts. Test DST, rounding, invalid zones and stale settings with B-CAR-01. No site configuration rights.

### B-CORE-03 · P2 · Reconcile observations and manual history

Core activity and event lifecycle, high. Per-domain feeds omit a general change stream and manual amendments. Add a paginated authorized activity projection and distinct gardener entry and correction operations. Bind review to the visible plant, original event, date precision, audience and reason. Preserve superseded text, actor and original precision in append-only revisions if the existing record cannot retain them. Never use manual events to complete care. Test restricted history, concurrent amendments and replay with B-CAR-03 and B-HLT-07.

### B-CORE-04 · P2 · Read calibration evidence

Core calibration, medium. Provide bounded summary reads for authorized definitions and eligible underlying collections. Separate any initialization from the query. Return an explicit unavailable state for absent evidence. Exclude other owners’ notes and provider data. Test no database writes on a cold read, membership loss and suppressed samples alongside B-INT-02.

### B-CORE-05 · P2 · Resolve printed plant codes

Core scan, medium. A client holding a printed payload cannot necessarily derive an authorized resource ID. Add strict parsing and resolution against current accession read scope, with no network fetch or public-link fallback. Keep original label references. Unknown, retired and inaccessible records must not reveal private mappings. Exercise malformed codes, moved plants and withdrawn public links alongside B-MED-01.

### B-CORE-06 · P2 · Read the status of media and sharing approvals

Core and media, medium. Source trace in `core.status` shows the two v5 commit families fall through to a treatment parser in `executeRelational`. A client cannot reliably distinguish pending from committed by that route. Route by stored operation to the existing photo or sharing state validator. Keep exact self, grant, user, source and membership checks. Do not return tokens or change state during lookup. No new model or permission. Compare pending, expired, denied, changed evidence and committed states to browser review on both transports. Replay the same commit key after a simulated lost response and confirm one effect. Coordinate with C-RETRY.
