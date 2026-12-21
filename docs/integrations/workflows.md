# Using the writable API and MCP tools

[Product and inventory guide](coverage/phase-vi-b-02.md) · Public label fields and private lot details have separate permissions. Archive through review and keep historical applications intact.

This guide covers grouped care, treatment recording and longitudinal Workflows on the assessed source baseline. See [coverage and validation](coverage/README.md), [health actions](coverage/capabilities/health.json), [Workflow actions](coverage/capabilities/workflows.json) and [exact operation contracts](coverage/inventory.json). Grant each listed dependency separately. Repository support does not establish deployed availability.

## Enable access in AxilDB

1. Open **Account → Integrations** as the site administrator. Under **Registered clients**, open the existing ChatGPT client and explicitly add the desired operations to its maximum permissions. Saving a larger maximum does not grant them to any authorization.
2. Open the existing ChatGPT authorization’s **Review permissions and scopes**. Select the desired operations and collections/locations/plants, review the final authorization, and save. Retain the existing connection/account/collection/location/plant read permissions needed to find targets.
3. Refresh ChatGPT’s available tools or reconnect the app if it caches its tool list. The MCP transport is stateless; it does not push tool-list notifications. The exact ChatGPT refresh UI varies by client.
4. Product/recipe writes require current Gardener-or-higher collection access and enabled account two-factor authentication. Standalone care and treatment recording require Logger or higher. Grouped care, preparations and Workflow operations have additional checks below. Public visibility alone never permits a write.

| Capability | Permissions to enable | Scope |
| --- | --- | --- |
| Find and read products | `products.search`, `products.read` | Selected collection(s), or site |
| Register products | `products.create` | Selected collection(s), or site |
| Update product fields | `products.update`, `products.read` | Selected collection(s), or site |
| Find/read/validate recipes | `recipes.search`, `recipes.read`, `recipes.validate`, `products.read` | Selected collection(s), or site |
| Create recipes | `recipes.create`, `products.read` | Selected collection(s), or site |
| Replace recipe formulations | `recipes.update`, `recipes.read`, `products.read` | Selected collection(s), or site |
| Calculate a batch | `recipes.scale`, `products.read` | Selected collection(s), or site |
| Read care workload/history | `care.queue.read`, `care.history.read` | Collection, location (optional descendants), selected plants, or site |
| Record completed care | `care.record.preview`, `care.record.commit` | Independently selected collection/location/plant scopes |
| Read treatment history | `treatments.history.read` | Collection, location, selected plants, or site |
| Record completed treatment | `treatments.record.preview`, `treatments.record.commit`, `recipes.read`, `products.read` | Recording can be location/plant-scoped; recipe/product reads are collection-scoped |

Fertilizing with a recipe also requires `recipes.read` and `products.read` in that recipe’s collection. Scheduled completion needs the current occurrence returned by `care.queue.read`. Granting one operation does not implicitly grant its dependencies. Review declared dependencies and approval requirements in the permission panel. Recipe search also requires `products.read` despite the missing declaration (B-REC-10).

## Product → recipe → deterministic scale

Use `products.search` before creating a product. Product names that match case-insensitively within the same collection/kind produce `duplicate_candidate`; the server does not merge records. The `kind` discriminator is `FERTILIZER` or `TREATMENT`. A treatment recipe is the existing TreatmentDefinition, not a parallel model.

Example REST request (replace placeholders with actual authorized identifiers):

```http
POST /api/v1/products
Authorization: Bearer <access-token>
Content-Type: application/json
Idempotency-Key: product-example-001

{"collectionId":"<collection-id>","kind":"FERTILIZER","name":"User-supplied fertilizer","fields":{"brand":"User-supplied brand","nitrogen":10,"phosphorus":5,"potassium":5,"sourceUrl":"https://example.org/label"}}
```

The result is `{"status":"completed","id":"…","collectionId":"…","kind":"FERTILIZER"}`. URLs are stored as provenance and never fetched. These example nutrient values demonstrate structure, not a recommendation.

```http
POST /api/v1/recipes
Content-Type: application/json
Authorization: Bearer <access-token>

{"collectionId":"<collection-id>","kind":"FERTILIZER","name":"User-supplied formulation","ingredients":[{"productId":"<product-id>","amount":1,"unit":"G"}],"referenceWater":{"amount":1,"unit":"L"},"applicationMethod":"ROOT_DRENCH","idempotencyKey":"recipe-example-001"}
```

Ingredient amounts must come from the user or a checked source; the server does not infer pesticide/fertilizer rates. Validate with `GET /api/v1/recipes/<id>/validate?collectionId=<collection-id>&kind=FERTILIZER`. `structurallyValid` never implies `labelVerified`; the latter is always false.

Scale with `POST /api/v1/recipes/<id>/scale` and body `{"collectionId":"…","kind":"FERTILIZER","targetWater":{"amount":2,"unit":"US_GAL"}}`. Water units are `ML`, `L`, `US_GAL`, `IMP_GAL`. Ingredient units are explicit and remain unchanged: no mass/volume conversion or density inference. Quantities are decimal strings rounded to eight decimal places. Ambiguous legacy units such as bare `gal` or `oz` require correction before scaling. Scaling does not create a recipe, record care or schedule work.

**Editing treatment recipes.** Omit category or source URLs to preserve them. A supplied list replaces the sources. To remove all saved sources, a Manager must send both `sourceUrls: []` and `confirmClearSources: true`. Retained products keep their roles and omitted notes. Send an empty note to clear it. Supply all ingredients in the desired order. Product tools advertise both kinds. Use fertilizer fields such as `nitrogen` only for `FERTILIZER`, and treatment fields such as `activeIngredient` only for `TREATMENT`.

Updates use `POST /api/v1/products/<id>/update` (explicit supplied fields) and `POST /api/v1/recipes/<id>/update` (replacement structured formulation). Both require `expectedUpdatedAt` from the read response and a fresh idempotency key. A stale version returns `version_conflict`; do not overwrite a concurrent edit. Product edits reset fertilizer verification status. Existing application snapshots remain unchanged.

## Reported treatment → preview → human approval → commit

1. Resolve the collection, location and exact plant IDs using authorized read operations. Resolve a treatment recipe and read its ingredients. Ask for missing factual quantities and the actual application time; never infer that a plan was carried out.
2. `POST /api/v1/treatments/record/preview` accepts `collectionId`, 1–50 distinct `plantInstanceIds`, `treatmentDefinitionId`, `appliedAt` (ISO timestamp, not in the future), `doseAmount`, `doseUnit`, `waterVolumeMl`, `applicationMethod`, optional `notes`, and `idempotencyKey`. A single target uses the same approval flow.
3. The response has `status: confirmation_required`, `previewId`, exact targets, warnings, expiration and `approvalUrl`. Open that URL in the user’s browser. The signed-in user must confirm that the stated physical work happened and acknowledge the warnings. There is no MCP/API approval operation and no `confirmed: true` bypass.
4. Within 15 minutes, `POST /api/v1/treatments/record/commit` with `{"previewId":"…","idempotencyKey":"unique-commit-key"}`. Commit rechecks live authorization, targets, recipe, warnings and related state. Changed state returns `preview_stale`; request a new preview and approval. New plants matching an old search are never added.
5. A successful result reports completed count and record IDs. The transaction creates the canonical treatment batch, per-plant applications and domain events, retaining formulation and product snapshots. It neither schedules follow-ups nor completes existing treatment plan steps. Blocking safety conditions and maximum-application limits are rejected; there is no external override command.

`doseAmount` and `waterVolumeMl` are shared batch quantities, even with one target. This path sends no measured allocation per plant. Individual application dose and water can therefore be null in `treatments.history.read`. Do not divide quantities among plants or substitute the current recipe for historical measurements. Inaccessible products or targets abort the batch.

## Reported routine care

Use `care/record/preview` and `care/record/commit` with the same human approval flow. Supported task types: `WATER`, `FERTILIZE`, `PRUNE`, `PEST_CHECK`, `HEALTH_CHECK`. `performedDate` is `YYYY-MM-DD` in the authorizing account’s existing care timezone; future dates are rejected.

For `mode: PROACTIVE`, provide exact plant IDs and the actual date. For `mode: SCHEDULED`, fetch `GET /api/v1/care/queue?collectionId=…`, then provide one `{plantInstanceId,key,occurrence}` entry per selected plant. Scheduled completion records today’s work and rejects stale occurrence hashes. A recipe-linked fertilizing obligation requires the matching `fertilizerRecipeId`. Repeated same-day care returns `alreadyCompleted` rather than inventing a second physical action. Deliberate same-day repeats are currently web-only.

The shared care mutation service creates canonical events and clears the completed task’s current adjustment according to existing completion semantics. Other task adjustments, care cadence, quiet-day rules and calendar configuration are not edited. A newer manual adjustment changes the occurrence/state and invalidates the preview. Queue reads and preview validation use the canonical schedule engine without persisting a new quiet-day plan. Queue-based workflows reject collections over 5,000 active plants; narrow reads/history remain available.

## Combined inspections and treatment follow-up

For completed checks together use `care.group.preview` and `care.group.commit`. Require Gardener and site or collection grants for both, `care.record.preview`, `care.record.commit`, `plants.instances.read` and `care.history.read`. Supply `physicallyCompleted: true` only after an explicit report. Send two to four distinct proactive children from WATER, PRUNE, HEALTH_CHECK and PEST_CHECK. Each carries exact plant IDs, local performedDate and optional notes up to 300 characters. At most 50 records share one browser attestation, one approval and one atomic receipt with child IDs. Already recorded work aborts the group. There is no arbitrary child list, separate child retry or cross-domain execution.

Use `care.issues.observe` separately for one concern. A check does not attest to the absence of issues. The browser can link multiple concerns, observed dates, photos, care events and a plan. The external operation cannot preserve those links. `intelligence.watches.preview` and `intelligence.watches.commit` end an inspection watch. See [operational care](operations.md) for additional configuration and exact reviewed inputs.

Use a published compatible standard revision with `care.plans.preview` and `care.plans.commit` to start one reviewed treatment series. The receipt ID identifies the plan. No application is recorded. Read `care.plans.read`, `care.tasks.read` and `protocols.progress.read` for step, due and enrollment state. `care.plans.control.preview` and `care.plans.control.commit` support SKIP, FINISH and CANCEL only for active independent plans without linked conditions. A Workflow-linked plan needs browser control and observed follow-up evaluation.

Standalone external treatments leave plant conditions unlinked. To attribute treatment to a condition, select it explicitly or use the reviewed step that carries the link. For one explicitly prepared and applied solution, use the `treatments.preparation.preview` and `treatments.preparation.commit` pair. For selected pending regimen steps, use `treatments.regimen.preview` and `treatments.regimen.commit`. Both require Gardener and collection-wide authority, a single active product, 1–100 exact plants, `preparedAndApplied: true` and separate browser attestation. Regimen recording also requires current member authority, an exact plant, enrollment, version and step match per application, plus protocol, plan, recording and preparation dependencies. Review the full [grant inventory](coverage/inventory.json). Use the returned ID with `treatments.preparation.read`.

**Regimen volumes.** Supply a positive `individualVolumeMl` for each measured plant and omit it for unknown amounts. The browser shows the totals for each group and the measurements by plant. Confirm physical application separately from approving the record. If anything differs, deny and request a new preview. Renew pending preparation reviews made before this update.

## Longitudinal Workflows

The registry contains five reads and nine preview/commit pairs under `protocols.`. All use POST. Each requires active collection membership, MFA and site or collection grants for accession, definition, location, recipe and product reads. Beyond templates, grant `protocols.templates.read` and `treatments.history.read`. History, campaigns, insights and all changes also need `protocols.progress.read`. Both halves of a change and their dependencies must cover the collection.

- A Gardener can inspect `protocols.templates.read` for published revisions of unarchived templates. A Manager can use the edit pair for STARTER, RENAME, DUPLICATE, ARCHIVE or RESTORE, and the publish pair for a checked draft. Obtain the current editable version in AxilDB. Published revision numbers cannot substitute. Use `workflows.drafts.*` and `workflows.simulate` for [draft editing and simulation](coverage/phase-vi-b-05.md).
- For botanical enrollment send `POST /api/v1/protocols/enroll/preview` or `protocols_enroll_preview` as a Gardener. Supply the current published revision and up to 50 exact plants. Replace the example values and supply any required parameters as key/value entries.

```json
{"collectionId":"collection-id","idempotencyKey":"enroll-example-001","enrollProtocol":{"revisionId":"revision-id","title":"Establishment","plantInstanceIds":["plant-id"],"values":[]}}
```

Review the selection in AxilDB using the returned `approvalUrl`. Within 15 minutes send `POST /api/v1/protocols/enroll/commit` with `collectionId`, `previewId` and a fresh `idempotencyKey`. The committed result’s `id` identifies the campaign. Read `protocols.campaigns.read` by campaignId and `protocols.progress.read` for independent enrollments. Template, progress and history pages default to 10 and cap at 25. For older history use `nextBeforeId` as `beforeId` without an offset. Use `protocols.insights.read` for current collection counts.

- Gardener decisions require current enrollment ID, version and task ID. Use the evaluate pair for a dated answer and optional notes or measurement. Zero is a valid measurement. The evidence pair adds a qualifying approved photo. The observation pair adds an issue observation and optionally a photo. Both need media timeline and bloom reads. The latter also requires issue read access. Generic decisions reject linked treatment enrollments.
- The report pair requires `physicallyCompleted: true`, eligible `performedAt` and separate browser confirmation for DEFLASK, RINSE, PLANT, VENT, UNCOVER or OBSERVE. Actual watering, movement and repotting use their own records. Check progression after event processing. A clock wake never attests to work.
- Manager control covers PAUSE, RESUME, CANCEL, ASSIGN and RETRY on eligible individual botanical enrollments. Migration reviews one newer compatible revision and at most 100 visits. Check authority, deadlines and conflicts before retrying. Keep competing evidence, waivers, disputed corrections and treatment timing review in AxilDB.

## Errors, retries and client contracts

REST and MCP use the same schemas and services. Use the exact MCP names in the inventory. The authenticated `/api/v1/openapi.json` documents exact contracts; `docs/integrations/coverage/inventory.json` records the same metadata for offline review.

Write idempotency keys are required in JSON (MCP/REST) or `Idempotency-Key` (REST). Reuse the identical key and normalized body after a timeout. The committed result is returned without another mutation; changed data with the same key returns `idempotency_conflict`. Keys are bound to authorization and operation. A new key cannot reuse a consumed preview. Depending on the family it can return `preview_already_consumed` or `approval_required`. Authorization and target scope are still checked before a cached result is returned. Receipt keys and hashes are retained indefinitely. Response bodies and expired previews are compacted after the existing integration audit retention period (90 days by default); a compacted retry returns `receipt_expired` and never runs again. An already removed preview returns `preview_not_found`.

REST errors use Problem Details with stable `title` codes and `requestId`. MCP errors contain equivalent `status`, `error` and `requestId`. Relevant codes include `invalid_input`, `operation_denied`, `collection_role_required`, `resource_not_found`, `duplicate_candidate`, `version_conflict`, `confirmation_required`, `preview_expired`, `preview_stale`, `idempotency_conflict`, `treatment_safety_conflict`, and `rate_limited`. A failed transaction has no committed partial result. Transport failure after commit is recovered with the same idempotency key.

Use separately authorized `mutations.preview.read` for review status. Recover a committed result by retrying the identical request with its original key. A status lookup is not the result. See [botanical lifecycle](botanical-lifecycle.md) for propagation and flowering, and [collection intelligence](collection-intelligence.md) for reviewed research requests.

See [collection management](collection-management.md) for movement, assignment, dependency analysis and consolidation permissions and examples.
