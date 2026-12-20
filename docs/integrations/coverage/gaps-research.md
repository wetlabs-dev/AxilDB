# Intelligence and documentation findings

> Phase VI-A baseline · `6224b9a`. See the [Phase VI-B release ledger](phase-vi-b-01.md) for subsequent fixes and outstanding limits.

The [intelligence](capabilities/intelligence.json) and [media](capabilities/media.json) records are the finding index. Match each heading to the record’s `backlog` array for the exact actions, classifications, native paths, current operation IDs, authorization checks and evidence. A registered operation can fail at runtime. An empty operation list denotes no direct contract. These proposals do not change permissions.

For all items, exercise REST and MCP against the same disposable records, including denied source access and expired authorization. Use existing live role and MFA checks, new grants defaulting to denied, and shared domain services. Reads require no human approval unless noted. For writes use atomic actor-attributed receipts, a new key per intent, replay tests and a conflict on changed inputs. Reviewed changes must bind exact targets and revalidate versions and permissions at commit. A decision never attests to physical care. References to test scripts identify relevant tests or extension points. See the [coverage guide](README.md) for execution evidence.

## Collection intelligence

### B-INT-02 · P2 · Trace an aggregate to its members

Limited discovery, medium complexity. The dashboard and `lib/collection-intelligence.ts` share bounded reports. Attention, environmental fit and missing sources support targeted drill-down. A location label, workload estimate, simulation group, wishlist overlap or historical count cannot reliably identify every contributing record. Extend `lib/collection-audit.ts` with typed group keys, explicit sample and truncation metadata and fingerprinted member pages. Preserve existing caps and distinguish grouped events from distinct plants. Use the original timezone, assessment date, profile and capacity. Require the aggregate and underlying collection reads, including workflow authorization for enrollment references. No stored data changes. Test that page unions match the displayed denominator on ties, missing data and inactive plants. Reject changed fingerprints and oversized selections without leaking IDs. Related to B-INT-03 and B-INT-06.

### B-INT-03 · P1 · Reconcile treatment outcomes with active evidence

Partial reporting, medium complexity. `history` groups outcome rows by collection without checking the parent void marker. Application history and health PDFs filter voids. Native treatment reports separately summarize visible plans. Clients cannot establish whether an aggregate describes currently valid applications. The native outcome action checks that an application is current at entry. A subsequent `voidRegimenApplication` preserves that record and does not remove its outcomes. Verify the resulting count with a linked regimen fixture. Share visibility and validity rules with `app/treatments/reports/page.tsx`, return explicit sample definitions, treatment IDs, date bounds and status and outcome filters, and support authorized drill-down. Require gardener, treatment history and applicable workflow access. Leave correction records untouched. Test mixed plans, repeats, void eligibility, retracted outcomes, inaccessible plans and empty groups. Bridge to B-MED-08 and B-MED-09.

### B-INT-04 · P2 · Follow a bounded research request to its result

Partial request and result lifecycle, high complexity. Human triage and manager-approved missing-cadence work are different routes. A queued job can leave the latest 20 before inspection. In `lib/ai-curator.ts` and the Curator read service add exact job lookup, paged result summaries, safe deferral categories and explicit terminal decisions. Preserve collection, definition, source references, proposal version and origin. Use existing job IDs and queue records. Any additional paid research kind needs a reviewed allowlist, separate manager grant, live participation, budget and worker checks. Never return prompts, credentials or raw provider responses. Test a displaced job, duplicate day, disabled provider, unrelated collection, retry and rejected result with deterministic fixtures. Related to B-INT-05.

### B-INT-05 · P2 · Trace recommendation implementation and feedback

Partial linkage and missing feedback, medium complexity. `decide` and `lib/integrations/configuration.ts` separate acceptance, preparation, commit and feedback. The inbox can show COMMITTED for a queued job, with no target ID or proof of the eventual outcome. Return typed, separately authorized target references and distinct review, execution and result states. Preserve the browser decision. Add a versioned, gardener-confirmed feedback action only on accepted advice. Retain each feedback revision and reviewer separately from the botanical record. Never infer success. Test wrong topic, stale target, duplicate linkage, lost domain rights, unchanged care and pending research. Related to B-INT-04.

### B-INT-06 · P2 · Manage personal scheduled and event checks

Missing modes, medium complexity. A grant-specific threshold run cannot read or update the personal schedule in `lib/collection-watch.ts`. Add an owner-scoped status read and reviewed frequency change through the existing service. Show timezone, next and last checks, revision, pause reason and digest. Keep the authorization watch separate. Require gardener and collection attention, issue and placement reads. Bind the prior revision and keep change audit across resets. Do not add outbound delivery. Test OFF, calendar boundaries, event coalescing, identical digest, membership loss and worker restart. Related to B-INT-02.

## Visual records and evidence

### B-MED-02 · P2 · Discover approved gallery content

Partial search, medium complexity. `app/gallery/page.tsx` includes definition and bloom records while `media.search` returns specimen uploads only. Extend the approved projection with typed owner filters, stable ordering by upload or accession, safe cursors and exact entity references. Require collection gardener and relevant instance, definition or bloom reads for each type. Reuse derivative checks. No new files or history edits. Compare pages against the native gallery after restricting to eligible records. Test ties, archived images, cross-plant references and removed targets. Related to B-MED-05.

### B-MED-03 · P3 · Verify hosted binary delivery

Unverified client behavior, small certification task. `lib/integrations/mcp.ts` emits image content and embedded resources. Local SDK parsing cannot establish what a hosted client can display or save. With an explicitly authorized disposable client and synthetic media, record client version, successful rendering, saved checksums, payload ceilings and accessible fallback for JPEG strips, PDFs and CSV. Test near-limit and rejected oversize responses and revoked grants. Reuse image and report reads. No schema or permission expansion. Keep direct attachment ingestion separately unsupported under B-MED-04.

### B-MED-04 · P1 · Track new visual evidence through moderation

Missing ingestion and status, high complexity. The current upload page handoff cannot return a verified attachment or distinguish waiting from rejection. First add an authenticated browser handoff bound to one target, uploader and short-lived request with owner-only coarse status. Reuse `app/api/photos/route.ts` validation, re-encoding, quota and moderation queue. Add durable status linkage if existing upload identity cannot support it. Require separately granted target access and explicit file selection. Keep moderator decisions and rejected bytes private. No remote fetch. Test duplicate uploads, abandoned requests, invalid media, wrong account, moderation delay and withdrawal. Gate any direct transfer separately on both transport and client evidence from B-MED-03.

### B-MED-05 · P2 · Correct metadata with reviewable history

Partial editing, high complexity. Native framing and type actions are missing. Direct caption receipts do not preserve the before and after values recorded by the browser. `PHOTO_DOCUMENTATION` stores the latest merged note. Add versioned, attributable revisions with reason and old and new values, archive discovery, and explicit source and framing projections. Keep uploader boundaries. Require separate gardener authority for any type or cross-contributor change, exact sibling and cover impact review and browser approval. Preserve original upload time, evidence and moderation. Test null versus omitted, zero focal positions, false restore, multiple covers, stale reviews and rollback. Related to B-MED-02 and B-MED-06.

### B-MED-06 · P2 · Distinguish gallery links from factual evidence

Partial associations, medium complexity. `eventTarget` validates ownership but accepts treatment IDs without checking void state. Explicit links, bloom uploads, observation attachments and uncertain suggestions have different semantics. Add a paged read with typed provenance, current validity and explicit truncation. Keep unconfirmed suggestions separate. Require all event and image permissions, including independent workflow eligibility where applicable. Revalidate at metadata approval, retain the original evidence trail and flag historical invalidation without silently changing a botanical event. Test duplicate sources, detached links, void handling, missing images and audit pages with no matches. Related to B-INT-03 and B-MED-09.

## Reports and publishing

### B-MED-01 · P1 · Restore template discovery

Missing working projection, small complexity. `scripts/check-integrations-parity.ts` reproduced REST 500 and MCP isError for `documents.templates.read`. Map the shared `lib/plant-labels.ts` options from `value` to the contract’s `format` before strict output validation in the media service. Keep existing collection gardener and instance read checks, with no persistence change. Update the diagnostic to require all three labels on both transports, reject unexpected fields and render every returned code. Related to B-MED-07.

### B-MED-07 · P2 · Select location and mixed QR labels

Missing modes, medium complexity. The native bulk route uses `lib/label-render.ts` for locations, mixed sets and added-date ordering. The report accepts only explicit plant IDs. Add bounded typed selections and sort modes, enforce location and accession permissions independently, and hash exact rendered target order, paths and configured QR destination. Never expand a preview to newly added items. No new stored labels needed. Test mixed scope denial, renamed or moved locations, stale hash, portrait defaults and decoded QR targets. Related to B-MED-01.

### B-MED-08 · P2 · Provide safe domain exports

Missing export modes, high complexity. The inventory CSV cannot reproduce the six `app/api/exports` projections identified in the media inventory. Add separate, bounded, typed export kinds through the shared preview and artifact path. Require gardener and each source grant, with distinct explicit authorization for financial or private fields. Preserve audience restrictions on wishlist and protocol records. Show included columns before export, use existing snapshot and formula guards and retain historical recipe versions and units. No change to source rows. Test each native header against eligible fields, private-column omission, formula prefixes, Unicode, nulls, zero prices, voids and stale previews. Related to B-INT-03 and B-MED-11.

### B-MED-09 · P2 · Make report history traceable

Partial dossier and limited summaries, medium complexity. In `lib/integrations/reports.ts`, acquisition date, relationship arrows and recent specimen uploads cannot identify exact provenance, correction or event evidence. Add optional source IDs, correction indicators, typed links, date windows and truncation flags by category. Preserve separate permissions for provenance, lineage, history, treatments and media. Never label a recent image as event-specific without a validated association. Include the authorized manifest in the preview hash and saved snapshot. Test UTC boundaries, long graph labels, unknown parentage, revised treatment history and archived evidence. Related to B-MED-06 and B-MED-11.

### B-MED-10 · P1 · Prepare and monitor care handoffs

Partial reports and missing session controls, high complexity. A sitter PDF cannot replace a native checklist or communicate custom tasks. Add section and task selection, instructions, private checklist creation, redacted status and manager revocation through shared care-sheet services. Use existing sheet and task rows with versioned review and audited transitions. Require gardener and collection queue and location reads for planning, manager for revocation. Keep bearer issuance, recipient completion, contact details and notes in the browser. Test timezone boundaries, empty tasks, excluded work, expired sessions, lost role and no care events on approval or withdrawal. Related to B-MED-11.

### B-MED-11 · P2 · Recover document jobs and recreate selections

Limited asynchronous lifecycle, high complexity. `drainDocument` depends on later artifact traffic and reports failures without an actionable cause. Add a bounded background drain, owner cursor, safe failure reason and permission-filtered original options. Link new versions to predecessors. Keep immutable bytes, checksum, seven-day expiry and quota. Require live owner, generation, queue and every source grant before replay or download. Use the supported updater and rehearse worker interruption, cancellation races, stale source, quota exhaustion, expiry, backup restoration and rollback. Durable archival requires a separate native retention decision. Related to B-MED-09.

### B-MED-12 · P2 · Separate persistent exhibit control from temporary links

Missing lifecycle, high complexity. Temporary names-only PDFs do not manage `CollectionExhibit`. Start with a redacted status read, bounded private drafts and exact selection review through shared exhibit services. Require gardener and all source grants for drafts and separate manager authority for withdrawal. Keep publication and disclosure changes subject to human review, with secrets and subscriber delivery confined to AxilDB. Bind draft versions, public fields and audience to review. Retain withdrawal markers across recovery. Test token rotation, renamed sources, changed visibility, restored journals, missing grant and isolation from temporary shares. Related to B-MED-10.
