# Phase VI-C · Reviewing and recording coordinated work

This release keeps the 523 operation identities from [release 1](phase-vi-c-01.md). Use the same tools and permissions. OpenAPI and the optional prerequisite planner now describe version inputs, including nested targets. Check the exact input schema before sending a value.

## C-REVIEW · What the user is confirming

A preview authorizes no write to a plant record. For reported work, get the user’s actual observations first. Compare the proposed targets, measurements and dates to the user’s report. Open the approval link in AxilDB. Confirm the physical statement separately from permission to record it. If either is wrong, request a new preview. Only the original connection can submit its matching commit. Preserve the same body and key when retrying that commit.

The care and standalone treatment previews return an optional `summary` alongside the existing targets and warnings. The browser renders that same evidence. Dates for ordinary care are local calendar dates in the displayed zone. A treatment uses the actual UTC instant, including across daylight saving transitions. Keep distinct preparation and application times. Never fill a missing individual amount from a batch total or a recipe default. Unknown is distinct from zero. Positive-only inputs still reject zero.

| Input | Get a current value |
|---|---|
| `expectedUpdatedAt` | Copy the specific record’s `updatedAt` unchanged, including milliseconds. Refresh each referenced product, recipe, step or plant individually. |
| `version` | Read the specific issue from `care.issues.read`, or the corresponding draft, enrollment, campaign member or step from its scoped reader. Keep each member’s own value. |
| `expectedVersion` | Copy `version` from `gallery.search`, `intelligence.schedule.read` or `botany.purchases.pot.read` for that subject. |
| `expectedRevision` | Use the selected version’s revision from `recipes.mix.read`. Keep the version identifier separate from the recipe ID. |
| `calendarVersion`, `occurrence` | Refresh the care calendar or queue. Match the collection, plant, task key and occurrence. Never reuse yesterday’s selection. |
| `expectedCaption`, `expectedCurrentLocationId` | Copy the exact prior caption or current location from a fresh authorized read, preserving null where accepted. |
| `previewId` | Use the matching preview receipt. A new selection requires a new preview and decision. |

Expiry, denial, stale records, movement, a changed recipe or reviewed selection, lost authority and recovery can close or invalidate a proposal. Check status when available. Re-read before changing a request. A previous approval cannot be carried into a replacement proposal. Replaying a consumed request with its original key only returns an authorized receipt.

## C-COMPOSE · Choosing the operation

| Report | How to record it |
|---|---|
| One ordinary care activity | Use `care.record` for up to 50 plants. Match each scheduled occurrence or report proactive care. |
| Multiple proactive activities | Use `care.group` for 2–4 distinct supported activities, up to 50 plant and activity pairs. A failed child rolls the group back. |
| One solution prepared once | Use `treatments.preparation` for up to 100 distinct plants. Internal safety checks run in sets of at most 50. Only one preparation is recorded. |
| Workflow regimen | Use `treatments.regimen` with the exact enrollment, version and step for every application. Only the named steps advance. |
| Independent treatment or plan step | Keep `treatments.batch` and `treatments.steps.apply` separate. Verify allocations, condition links, formulation and timing. |

For 68 plants with two reported checks each, review groups of 25, 25 and 18 plants. Keep a separate preview, approval and commit key for each. If group three fails, retain the first two receipts and reconcile group three independently. For one shared solution across the same 68 plants, submit a single preparation. Never split the solution or record its applications again through another route. There is no combined permission or implicit approval.

## Deployment and recovery

No schema, role, controller or background service changes. Use Application Updates after verifying the recovery point. Finish any open approvals before upgrading. Pending care, grouped care and treatment proposals using the previous evidence format require a fresh preview. Preserve the original connections and receipts. For image rollback use the supported Phase II updater and start new reviews on the restored version. An application backup restore revokes prior external access and sessions.

## Local validation · December 21, 2026

The production build, TypeScript, integration lint, typography, calendar checks and release unit tests passed. Discovery matched all 523 operations. A synthetic retirement without a migration notice failed the gate as expected. Browser checks ran on the local development server because production requires HTTPS. Separate care, repotting and propagation confirmations passed. Both prior revisions (`3320393` and `e7a04a4`) ran the workflow fixture against the disposable database after candidate writes. The dump and restore fixture verified session and external access invalidation. No production data was used.

## Verification scope

See [compatibility gates](compatibility.md), [current coverage](metrics.md) and [historical evidence](validation.md). The [workflow fixture](../../../scripts/check-integrations-workflows.ts) checks the 68-plant example, movement, changed dose, access loss, concurrent receipt replay and calendar boundaries. [Browser checks](../../../scripts/check-integrations-ui.ts) distinguish physical confirmation from permission to record. These local checks do not certify hosted downloads or every end-to-end journey in Phase VI-D.

| Area | Total | Applicable | Full | Limited | Partial | Missing | Unverified | Excluded | N/A | Strict | Practical | Partial % | Missing % | Unverified % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| All | 500 | 415 | 46 | 353 | 15 | 0 | 1 | 78 | 7 | 11.1% | 96.1% | 3.6% | 0.0% | 0.2% |
