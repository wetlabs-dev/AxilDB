# Using the writable API and MCP tools

The existing ChatGPT connection and first-party OAuth server remain in place. Deploy the update through the normal application updater; the additive Prisma migration runs through the existing deployment path. No new environment variables, external identity provider or infrastructure service is required.

## Enable access in AxilDB

1. Open **Account → Integrations** as the site administrator. Under **Registered clients**, open the existing ChatGPT client and explicitly add the desired operations to its maximum permissions. Saving a larger maximum does not grant them to any authorization.
2. Open the existing ChatGPT authorization’s **Review permissions and scopes**. Select the desired operations and collections/locations/plants, review the final authorization, and save. Retain the existing connection/account/collection/location/plant read permissions needed to find targets.
3. Refresh ChatGPT’s available tools or reconnect the app if it caches its tool list. The MCP transport is stateless; it does not push tool-list notifications. The exact ChatGPT refresh UI varies by client.
4. Product/recipe writes require current Gardener-or-higher collection access and enabled account two-factor authentication. Care and treatment recording require Logger-or-higher. Public visibility alone never permits a write.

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

Fertilizing with a recipe also requires `recipes.read` and `products.read` in that recipe’s collection. Scheduled completion needs the current occurrence returned by `care.queue.read`. Granting one operation does not implicitly grant its dependencies. Dependencies and approval requirements are shown in the permission panel.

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

Updates use `POST /api/v1/products/<id>/update` (explicit supplied fields) and `POST /api/v1/recipes/<id>/update` (replacement structured formulation). Both require `expectedUpdatedAt` from the read response and a fresh idempotency key. A stale version returns `version_conflict`; do not overwrite a concurrent edit. Product edits reset fertilizer verification status. Existing application snapshots remain unchanged.

## Reported treatment → preview → human approval → commit

1. Resolve the collection, location and exact plant IDs using authorized read operations. Resolve a treatment recipe and read its ingredients. Ask for missing factual quantities and the actual application time; never infer that a plan was carried out.
2. `POST /api/v1/treatments/record/preview` accepts `collectionId`, 1–50 distinct `plantInstanceIds`, `treatmentDefinitionId`, `appliedAt` (ISO timestamp, not in the future), `doseAmount`, `doseUnit`, `waterVolumeMl`, `applicationMethod`, optional `notes`, and `idempotencyKey`. A single target uses the same approval flow.
3. The response has `status: confirmation_required`, `previewId`, exact targets, warnings, expiration and `approvalUrl`. Open that URL in the user’s browser. The signed-in user must confirm that the stated physical work happened and acknowledge the warnings. There is no MCP/API approval operation and no `confirmed: true` bypass.
4. Within 15 minutes, `POST /api/v1/treatments/record/commit` with `{"previewId":"…","idempotencyKey":"unique-commit-key"}`. Commit rechecks live authorization, targets, recipe, warnings and related state. Changed state returns `preview_stale`; request a new preview and approval. New plants matching an old search are never added.
5. A successful result reports completed count and record IDs. The transaction creates the canonical treatment batch, per-plant applications and domain events, retaining formulation and product snapshots. It neither schedules follow-ups nor completes existing treatment plan steps. Blocking safety conditions and maximum-application limits are rejected; there is no external override command.

The dose is the reported application’s main dose. Ingredient-level actual application overrides are not yet supported; the immutable recipe formulation is retained alongside it. Cross-collection targets or inaccessible products are rejected atomically. No partial batch is accepted.

## Reported routine care

Use `care/record/preview` and `care/record/commit` with the same human approval flow. Supported task types: `WATER`, `FERTILIZE`, `PRUNE`, `PEST_CHECK`, `HEALTH_CHECK`. `performedDate` is `YYYY-MM-DD` in the authorizing account’s existing care timezone; future dates are rejected.

For `mode: PROACTIVE`, provide exact plant IDs and the actual date. For `mode: SCHEDULED`, fetch `GET /api/v1/care/queue?collectionId=…`, then provide one `{plantInstanceId,key,occurrence}` entry per selected plant. Scheduled completion records today’s work and rejects stale occurrence hashes. A recipe-linked fertilizing obligation requires the matching `fertilizerRecipeId`. Repeated same-day care returns `alreadyCompleted` rather than inventing a second physical action. Deliberate same-day repeats are currently web-only.

The shared care mutation service creates canonical events and clears the completed task’s current adjustment according to existing completion semantics. Other task adjustments, care cadence, quiet-day rules and calendar configuration are not edited. A newer manual adjustment changes the occurrence/state and invalidates the preview. Queue reads and preview validation use the canonical schedule engine without persisting a new quiet-day plan. Queue-based workflows reject collections over 5,000 active plants; narrow reads/history remain available.

## Errors, retries and client contracts

REST and MCP use the same schemas and services. MCP names are permission identifiers with dots replaced by underscores. The authenticated `/api/v1/openapi.json` documents exact contracts; `docs/integrations/coverage/inventory.json` records the same metadata for offline review.

Write idempotency keys are required in JSON (MCP/REST) or `Idempotency-Key` (REST). Reuse the identical key and normalized body after a timeout. The committed result is returned without another mutation; changed data with the same key returns `idempotency_conflict`. Keys are bound to authorization and operation. Retrying with a new key against a consumed preview returns `preview_already_consumed`. Authorization and target scope are still checked before a cached result is returned. Receipt keys and hashes are retained indefinitely. Response bodies and expired previews are compacted after the existing integration audit retention period (90 days by default); a compacted retry returns `receipt_expired` and never runs again. An already removed preview returns `preview_not_found`.

REST errors use Problem Details with stable `title` codes and `requestId`. MCP errors contain equivalent `status`, `error` and `requestId`. Relevant codes include `invalid_input`, `operation_denied`, `collection_role_required`, `resource_not_found`, `duplicate_candidate`, `version_conflict`, `confirmation_required`, `preview_expired`, `preview_stale`, `idempotency_conflict`, `treatment_safety_conflict`, and `rate_limited`. A failed transaction has no committed partial result. Transport failure after commit is recovered with the same idempotency key.

Acquisition, plant movement, propagation, bloom lifecycle and Curator submission remain unavailable externally in this phase. Use the existing web workflows until the shared services and permissions in the [coverage roadmap](coverage/README.md) are implemented. Never substitute another operation or generic CRUD for an unavailable capability.

See [collection management](collection-management.md) for movement, assignment, dependency analysis and consolidation permissions and examples.
