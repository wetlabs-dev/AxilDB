# Connecting ChatGPT to collection management

[Collection administration guide](coverage/phase-vi-b-03.md) · Check the role and data requirements before merging records, exchanging plants, editing locations or managing the wishlist. Each side of a transfer reviews the offer separately.

[Identity and purchase guide](coverage/phase-vi-b-02.md) · Read the local record and its version before preparing a change. Review every affected accession. Approve purchase facts separately in AxilDB.

This guide covers movement and fertilizer lifecycle operations. See the [coverage assessment](coverage/README.md), [operational guide](operations.md) and [capability records](coverage/capabilities/collection.json) for acquisition, taxonomy and other collection work.

The existing OAuth connection and `/mcp` URL remain unchanged. These operations do not replace OpenAI credentials or AxilDB credentials. They use the AxilDB authorization already issued to the connected client.

An AxilDB administrator must add the desired permissions to the integration client’s maximum permissions, then the authorizing user must explicitly grant the operations and resource scopes. New operations do not expand existing grants. “Minimal connection” still grants only server information and account context. Use the existing integration controls. The mutations in this guide require a current Gardener role and the existing two-factor setup.

## Permissions

Each row is a separate permission. The preview and commit pair must both be available when preparing a review. Dependencies must also be granted, within the relevant scope. “Browser” means preview → signed-in approval → commit. Tools cannot approve. REST paths and exact schemas are also available in the authenticated `/api/v1/openapi.json` document.

| Permission / MCP tool | Purpose | Access | Scopes | Required related permissions | Approval |
| --- | --- | --- | --- | --- | --- |
| `plants.instances.move` / `plants_instances_move` | Move a plant | write | site, collection, location, resource | `locations.read` | No separate approval |
| `plants.instances.move.preview` / `plants_instances_move_preview` | Preview plant movement | write | site, collection, location, resource | `plants.instances.move.commit`, `locations.read` | Browser |
| `plants.instances.move.commit` / `plants_instances_move_commit` | Commit approved movement | write | site, collection, location, resource | `locations.read` | Browser |
| `recipes.usage.read` / `recipes_usage_read` | View recipe dependencies | read | site, collection | `recipes.read`, `products.read`, `plants.instances.read`, `plants.definitions.read`, `care.history.read` | No separate approval |
| `recipes.compare` / `recipes_compare` | Compare fertilizer formulations | read | site, collection | `recipes.read`, `products.read` | No separate approval |
| `care.configuration.recipe.read` / `care_configuration_recipe_read` | View effective recipe assignment | read | site, collection, location, resource | `recipes.read`, `products.read` | No separate approval |
| `care.configuration.recipe.assign` / `care_configuration_recipe_assign` | Assign a fertilizer recipe | write | site, collection, location, resource | `recipes.read`, `products.read`, `care.configuration.recipe.read` | No separate approval |
| `recipes.archive` / `recipes_archive` | Archive an unused fertilizer recipe | write | site, collection | `recipes.read`, `products.read`, `plants.instances.read`, `plants.definitions.read`, `care.history.read`, `recipes.usage.read` | No separate approval |
| `recipes.activate` / `recipes_activate` | Publish a fertilizer draft or enable an inactive recipe | write | site, collection | `recipes.read`, `products.read` | No separate approval |
| `recipes.restore` / `recipes_restore` | Restore a fertilizer recipe | write | site, collection | `recipes.read`, `products.read` | No separate approval |
| `recipes.consolidate.preview` / `recipes_consolidate_preview` | Preview recipe consolidation | write | site, collection | `recipes.read`, `products.read`, `plants.instances.read`, `plants.definitions.read`, `care.history.read`, `recipes.usage.read`, `care.configuration.recipe.assign`, `recipes.archive`, `recipes.consolidate.commit` | Browser |
| `recipes.consolidate.commit` / `recipes_consolidate_commit` | Commit approved consolidation | write | site, collection | `recipes.read`, `products.read`, `plants.instances.read`, `plants.definitions.read`, `care.history.read`, `recipes.usage.read`, `care.configuration.recipe.assign`, `recipes.archive` | Browser |
| `mutations.preview.read` / `mutations_preview_read` | View approval status | read | self | None | No separate approval |

## REST endpoints

- `POST /api/v1/plant-instances/move` — `plants.instances.move`.
- `POST /api/v1/plant-instances/move/preview` — `plants.instances.move.preview`.
- `POST /api/v1/plant-instances/move/commit` — `plants.instances.move.commit`.
- `GET /api/v1/recipes/{id}/usage` — `recipes.usage.read`.
- `POST /api/v1/recipes/compare` — `recipes.compare`.
- `GET /api/v1/care/configuration/recipe` — `care.configuration.recipe.read`.
- `POST /api/v1/care/configuration/recipe/assign` — `care.configuration.recipe.assign`.
- `POST /api/v1/recipes/{id}/archive` — `recipes.archive`.
- `POST /api/v1/recipes/{id}/activate` — `recipes.activate`.
- `POST /api/v1/recipes/{id}/restore` — `recipes.restore`.
- `POST /api/v1/recipes/consolidate/preview` — `recipes.consolidate.preview`.
- `POST /api/v1/recipes/consolidate/commit` — `recipes.consolidate.commit`.
- `GET /api/v1/mutations/previews/{id}` — `mutations.preview.read`.

## Individual movement

Minimum mutation permissions: `plants.instances.move` and `locations.read`. To discover the plant and destination, also enable `plants.instances.search`, `plants.instances.read`, `locations.list` and `collections.read` as needed.

The move permission must cover the source plant **and** destination location independently. A selected-plant grant alone cannot authorize a destination. A collection grant covers both within that collection. Location grants must cover the source and destination. `locations.read` must also cover both. The destination must be an active location in the same collection. A plant with no current location can be moved using a collection-scoped authorization. Cross-collection transfers and movement to “no location” are not exposed externally in this stage.

`POST /api/v1/plant-instances/move` (MCP `plants_instances_move`):

```json
{
  "collectionId": "your-collection-id",
  "plants": [{"id": "resolved-plant-instance-id", "expectedCurrentLocationId": "current-location-id"}],
  "destinationLocationId": "resolved-destination-id",
  "notes": "Moved to the living room",
  "idempotencyKey": "move-request-unique-001"
}
```

Use the actual current location, or JSON `null` for a truly unassigned plant. A null location in a scoped plant response can also mean the location was withheld. Verify location visibility first. This is an expected-state condition, not an instruction to clear the source. The response is:

```json
{"status":"completed","ids":["resolved-plant-instance-id"],"changed":1}
```

A stale source returns `location_changed`; it does not move the plant again. Compatibility warnings require explicit `compatibilityAcknowledged: true` and may include `compatibilityNote`. Do not interpret that as automatic permission to ignore a warning. Retrieve the existing location/environment guidance or review it in AxilDB before acknowledging. The canonical service writes location history and domain events. Identity, acquisition information and care history remain intact. Subsequent reads use the new location for scope evaluation and canonical queue generation.

Bulk movement uses the same body with 1–50 distinct plants at `/plant-instances/move/preview`, then `/plant-instances/move/commit`. Grant **both** movement preview and commit plus `locations.read`; the direct single-move permission is not required for the bulk operation. Open the returned `approvalUrl`, review exact targets and compatibility warnings, and approve the record changes. Commit with `previewId` and a fresh idempotency key within 15 minutes. New plants in a source location never join the approved set.

## Recipe analysis and reassignment

- Usage requires `recipes.usage.read`, `recipes.read`, `products.read`, `plants.instances.read`, `plants.definitions.read` and `care.history.read` with complete collection scopes. A narrow plant grant does not authorize aggregate counts. Hidden or malformed dependencies produce a generic error, with no partial counts.
- Comparison requires `recipes.compare`, `recipes.read` and `products.read`. Supply explicit source and destination IDs. Product identity, quantity, reference volume, application method and restrictions matter; similar names or NPK labels do not establish equivalence. Metric mass/volume and explicit US/imperial water units are normalized separately. Spoon units and drops can scale in place but cannot establish normalized equivalence. Missing quantities and ambiguous prose require clarification. `nearTolerancePercent` defaults to zero and is capped at 25. A nonzero tolerance is an explicit mathematical comparison setting, never a dosing recommendation.
- Assignment requires `care.configuration.recipe.assign`, `care.configuration.recipe.read`, `recipes.read` and `products.read`. Read `/care/configuration/recipe?collectionId=…&plantInstanceId=…` first, then POST `/care/configuration/recipe/assign` with that `expectedUpdatedAt`, `mode: "SET"` and `recipeId`, or `mode: "INHERIT"` without `recipeId`. Add an idempotency key. `INHERIT` clears only the recipe override. It is rejected for scheduled fertilizing without an inherited recipe. It does not remove other husbandry overrides, unpause fertilizing or alter cadence. No ambiguous null assignment mode is accepted. The read response distinguishes `none`, `disabled`, `definition` and `override`, plus Scheduled, Not Applicable and Not Scheduled cadence states.
- Archive requires `recipes.archive` and its usage/read dependencies. Restore requires `recipes.restore`, `recipes.read` and `products.read`. Both need `collectionId`, `expectedUpdatedAt` and an idempotency key. Archive refuses current references or outstanding care approvals, even for inactive recipes. Restore validates ingredients and units and never moves former assignments back.

## Catalog cautions

For `recipes.search`, grant `products.read` on the collection. Discovery now lists this dependency and exposes the product write inputs. See [formulation records](coverage/capabilities/recipes.json) for field limits.

**Avoid external treatment recipe updates that depend on preserving existing values.** In the assessment fixture, omitting category and sourceUrls during `recipes.update` reset the category to OTHER and cleared the source links. `recipes.read` omits those fields and ingredient notes. Both recipe kinds replace the ingredient list. Review existing data in the application before any formulation change.

## Publishing an existing draft

Normalizing a recipe with `recipes_update` preserves its existing draft state. Publishing is an explicit operation, not an incidental effect of editing quantities. No duplicate recipe is needed.

1. Add `recipes.activate` to the client’s maximum permissions and explicitly grant it for the collection, together with `recipes.read` and `products.read`. Existing grants are unchanged. A current Gardener role and the existing two-factor setup are required.
2. Read the existing recipe using `recipes_read` to obtain its current `updatedAt`. Search, read and usage all return consistent fields: `active` is true only for an enabled, non-draft, non-archived recipe; `draft` exposes the draft flag; `lifecycleStatus` is `ACTIVE`, `DRAFT`, `INACTIVE` or `ARCHIVED` (archived takes precedence). Active status alone does not certify formulation completeness or label safety.
3. Call MCP `recipes_activate` with the existing recipe ID:

```json
{
  "id": "existing-dilute-recipe-id",
  "collectionId": "your-collection-id",
  "expectedUpdatedAt": "timestamp-returned-by-recipes-read",
  "idempotencyKey": "<unique-request-id>"
}
```

For REST, use `POST /api/v1/recipes/{id}/activate` with the same body except `id`, which is supplied by the path. The operation requires complete, explicit quantities and water units, and active products from the same collection. An archived recipe returns `recipe_archived` and requires the separately authorized restore operation. An incomplete draft returns `recipe_incomplete` without changing its state. A changed version returns `version_conflict`.

On success, the response is `{"status":"completed","ids":["existing-dilute-recipe-id"],"changed":1}`. The same key/body safely returns the original result after a timeout. Only lifecycle fields and the update timestamp change: the formulation, inherited assignments, guidance, cadence and history are preserved. Activation does not verify label directions or chemical equivalence.

4. Read/validate the recipe again, then retry consolidation preview. An unpublished destination now returns `destination_recipe_draft`; disabled, archived and incomplete destinations return `destination_recipe_inactive`, `destination_recipe_archived` and `destination_recipe_incomplete`, respectively. Recipe validation likewise reports `recipe_draft`, `recipe_inactive` or `recipe_archived` instead of the former combined status issue. The eventual consolidation still requires a separate signed-in human approval.

## Atomic fertilizer consolidation

1. Search/read recipes, inspect `recipes.usage.read`, and compare explicit formulations. Incomplete sources must be reviewed manually; never select a replacement by a name or NPK ratio alone.
2. Choose existing, structurally valid, active destinations. New destinations can be created separately using `recipes.create` first. Creation inside the consolidation transaction is not supported; an unused staged destination can remain if review is abandoned. Do not archive or reassign sources during that staging step.
3. Grant `recipes.consolidate.preview` **and** `recipes.consolidate.commit`, plus every dependency in the table—including assignment and archive permissions. Complete collection authority is required for the dependency graph. Optionally grant `mutations.preview.read` with self scope to check review status.
4. POST `/api/v1/recipes/consolidate/preview` (MCP `recipes_consolidate_preview`):

```json
{
  "collectionId": "your-collection-id",
  "mappings": [
    {"sourceId":"redundant-recipe-a","destinationId":"retained-recipe"},
    {"sourceId":"redundant-recipe-b","destinationId":"another-retained-recipe"}
  ],
  "guidancePolicy":"RETAIN_SOURCE",
  "idempotencyKey":"consolidation-preview-001"
}
```

5. Review the returned URL in AxilDB. It lists mappings, definition/direct/effective counts, affected accession IDs, formulation differences, source guidance and archival effects. Approval authorizes these record changes; it makes no claim that physical care occurred. Denial never commits anything.
6. POST `/api/v1/recipes/consolidate/commit` with `{"previewId":"returned-id","idempotencyKey":"consolidation-commit-001"}`. Reuse that exact key/body after a timeout. A changed recipe, newly added inheriting plant, assignment, cadence, manual adjustment or permission invalidates the plan. Request a fresh preview and approval.

One database transaction updates definition defaults and direct recipe overrides, then archives sources. Inheriting plants remain inheriting; unrelated explicit overrides remain intact. History and stored formulation snapshots keep the original recipe IDs and contents. Frequencies, pause state, Not Applicable/Not Scheduled choices and manual scheduling decisions are not rewritten. Old recipe instructions, seasonal guidance and notes remain on the archived source, linked to its successor; they are deliberately **not** copied into destination dosing instructions. That retention policy is visible before approval. Missing historical details are not reconstructed.

Pending care approvals referencing these recipes must be committed, denied or expired first. Pending approvals owned by another authorization block complete dependency analysis without revealing their details. Treatment plans do not reference fertilizer recipes in the current schema; treatment-recipe consolidation is not supported.

The graph permits up to 20 mappings, 250 definition guides, 250 direct overrides, 250 pending care previews and 250 potentially affected plants, including inactive plants and plants with explicit overrides. Oversized graphs are rejected, never truncated or split into partial commits. Historical event counts do not consume the 250-plant mutation limit. Dependency graph locking is conservative and can briefly block concurrent writes; production-scale contention has not been benchmarked.

## Status and retention

`GET /api/v1/mutations/previews/{id}` / `mutations_preview_read` returns pending, approved, denied, expired, invalidated or committed. This includes photo metadata and temporary sharing. Open reviews are checked against their original evidence. Lost access can prevent lookup even after commit. The status endpoint requires the same authorization/user and current underlying operation authority. It does not approve or execute work. Failed commits roll back; their preview remains available or stale rather than falsely reporting committed.

The existing maintenance path compacts up to 100 old receipt bodies and removes up to 100 expired previews per pass after the integration audit retention period (90 days by default). Durable receipt key/hash tombstones remain. A compacted same-key retry returns `receipt_expired` and cannot repeat an operation; a deleted preview returns `preview_not_found`. No new timer, service or environment variable is required.

Local validation does not certify hosted tool refresh, production grants or a particular deployment.
