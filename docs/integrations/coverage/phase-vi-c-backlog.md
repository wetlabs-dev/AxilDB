# Phase VI-C · Contract consistency and usability

> Phase VI-A baseline · `6224b9a`. See the [Phase VI-B release ledger](phase-vi-b-01.md) for subsequent fixes and outstanding limits.

[Release 1](phase-vi-c-01.md) covers C-DISC, C-PAGE and C-RETRY within the documented boundaries. Phase VI-B addressed C-PRODUCT locally. Hosted checks remain separate. [Release 2](phase-vi-c-02.md) covers C-REVIEW, C-COMPOSE and C-DOCS. See [compatibility checks](compatibility.md) and the separate [Phase VI-D certification plan](phase-vi-d-certification.md).

Keep stable REST paths, tool names, grant keys and receipt identities. First repair the discovery defect alongside VI-B. Apply the remaining improvements across domains before certification. Use the [operation crosswalk](operations.md) and [test evidence](validation.md) as fixtures.

### C-PRODUCT · P1 · Restore discoverable product inputs

The official SDK returned empty input properties for `products.create` and `products.update` while REST exposes kind-specific alternatives. Explicit requests with valid arguments did replay successfully. In [MCP registration](../../../lib/integrations/mcp.ts), publish an object-root schema with a discriminator and discoverable common fields, documenting valid fertilizer and treatment combinations. Keep server union validation, strict rejection and name compatibility. Avoid silently relaxing validation to fit a client. Test both kinds, conflicting combinations, required fields, no extra properties and hosted refresh. A new tool or grant is unnecessary if the accepted payloads are unchanged.

### C-DISC · P3 · Explain grants before proposing work

[Permission planning](journey-permissions.md) shows why direct discovery cannot answer “can I complete this task?” Add consistent verb, effect, attribution, resource, dependency, limit and human-step descriptions. Generate a scoped view of missing prerequisites for the caller’s own requested operation, including conditional photo and report reads. Do not expose denied object existence or make tool visibility proof of authorization. Reconcile B-REC-10 first. The registry repeats `treatments.history.read` in `protocols.history.read`. Deduplicate the metadata without changing authority. Keep existing names, including `care.accessions.query` versus `plants.instances.search`. Explain filtering differences and test an agent choosing between them under a narrow grant. Version any replacement and retain a tested adapter through documented deprecation.

### C-PAGE · P3 · Unify bounded results and filters

[Service](../../../lib/integrations/service.ts) returns offset and limit for core reads while issues and profiles can return only items and hasMore. Aggregate drill-down needs its own stable fingerprint. Document supported filters, sort keys, units, timezone and truncation in one metadata catalog. Offer opt-in cursors with a unique tie-breaker and typed continuation for large histories. Preserve existing offset payloads and caps. Test equal dates, record movement, redaction, empty pages and access removal between pages. Introduce a versioned response if strict clients reject new keys.

### C-RETRY · P3 · Distinguish status, refusal and uncertain outcomes

[Mutation receipts](../../../lib/integrations/mutations.ts) return 409 on changed input and 410 after result expiry. [OpenAPI](../../../lib/integrations/openapi.ts) omits 410. Document it additively. Preserve MCP protocol errors separately from domain tool errors. Include equivalent safe reason, request ID, retry advice and stage for stale previews, changed grants, temporary failures and rate limiting. Repair media and sharing review status (B-CORE-06). A lost response requires same-key, same-body replay. A future scoped receipt status projection should bind to the original authorization and operation and withhold sensitive results. Test concurrent cross-transport retries, 410 tombstones and revocation. Never remap key namespaces during migration.

### C-REVIEW · P3 · Align versions and confirmation

The [journeys](scenarios.md) span timestamp checks on products, issue versions, binding previews and independent physical assertions. Standardize the documentation for how to get each version and what invalidates approval. Share display and payload generation between browser and API, including unknown versus zero, units and actual timestamps. Keep existing field names and separate approval and factual assertions. First address B-HLT-05. Test stale references, DST, moved plants, revoked access and restore. Changes to approval binding invalidate pending decisions explicitly and require fresh review.

### C-COMPOSE · P3 · Share execution without merging authority

[Workflow examples](../workflows.md) distinguish grouped observations, ordinary care, one prepared solution and regimen steps. Reuse source-specific services and a common exact-selection and evidence summary. Keep separate operations where plan state, dose, role, independent approvals or historical corrections differ. A convenience wrapper must preserve every dependency, transactional boundary, idempotency key and partial failure state. Test the same 68-plant campaign through bounded routes with no duplicate evidence. Do not split a single batch just to satisfy a generic cap.

### C-DOCS · P3 · Make compatibility checks permanent

Keep [metrics](metrics.md), contracts, worked examples and dated results separate. Add the semantic checker to the maintained validation pipeline once the controller allows script changes. Generate the OAuth artifact during builds. Compare SDK field sets and nested alternatives against canonical schemas in CI, recording intentional client adaptations such as genus. Update the historical recovery harness to invoke the current helper with isolated fixture targeting. Require compatibility snapshots and a migration notice before retiring any action. Existing authorizations must never acquire replacement operations implicitly.
