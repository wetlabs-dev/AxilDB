# Phase VIII-A · Coordinated plans

Use a plan when several changes must succeed together. For example, report a purchase of two plants, record an observed condition on the first and request a label for the second. AxilDB presents one review link and accepts one commit. A chat message cannot approve a plan.

## Set up the connection

Enable preview, commit and receipt under **Core Access → Coordinated changes** for the intended collection. All three start disabled. Refresh the client’s tools. Each step still requires its ordinary permissions, including the paired commit, source reads and any conditional grants, such as wishlist fulfillment. The caller needs at least Gardener access and any higher role required for a step. Use `account.permissions.explain` with `operation` set to `operations.plan.preview`, the collection ID and `planOperations` containing the ordered operation names. This checks declared requirements. Record visibility and field-specific grants are checked on the actual request.

## Propose and review

Send a POST to `/api/v1/operations/plan/preview` or use `operations_plan_preview`. Supply a reason, a unique idempotency key and 2–12 steps in one collection. Use the registry ID with dots for each step. For an ordinary preview, copy its input schema, omitting the collection ID and key. Supply explicit versions, dates and targets as required by that operation. Never infer a physical action from intent.

Example with an existing plant. Substitute current identifiers, a fresh key and the actual version.

```json
{
  "collectionId": "COLLECTION_ID",
  "reason": "Document the accession and prepare its label",
  "idempotencyKey": "27791ace-745d-4eee-b573-4aa359f492aa",
  "steps": [
    {
      "operation": "collection.notes.add.preview",
      "input": {
        "id": "ACCESSION_ID",
        "expectedUpdatedAt": "2026-12-23T19:00:00.000Z",
        "reason": "Document the label source",
        "note": "Original nursery tag retained."
      }
    },
    {
      "operation": "documents.artifacts.queue",
      "input": { "kind": "labels", "plantInstanceIds": ["ACCESSION_ID"] }
    }
  ]
}
```

The [supported list](../../../lib/integrations/plan-contracts.ts) contains 34 operations. Other writes keep their existing review procedures. Plans cannot contain plans, arbitrary API requests, client-supplied callbacks, generic recommendation implementation links or multiple orders.

For a purchase, use `botany.purchases.orders.create.preview`. To target the second new plant from step 1, put `"from": {"step": 1, "accession": 2}` beside the follow-up step’s `input`. Count plants from one in order across lines and quantities. Omit the direct plant ID. Only a quarantine start, new condition, accession schedule change other than clearing, or label request can use this reference. The code, definition, location and purchase link must match. See the [purchase fixture](../../../scripts/check-integrations-plan-acquisition.ts). Protocol enrollment needs existing accessions, so enroll newly acquired plants in a later review.

Open the returned approval URL as the connected user in AxilDB. Check the requesting client, collection, order, targets, warnings and proposed values. Confirm reported events individually only if true. Deny the whole plan if any step is wrong. Changes require a fresh preview and review. Approval expires with the preview after 15 minutes. Approval alone writes no botanical records.

## Commit and recover

Use `operations_plan_commit` or POST to `/api/v1/operations/plan/commit` with `collectionId`, `previewId` and a new commit `idempotencyKey`. The server rechecks grants, evidence and approval. A stale target, conflicting earlier change or failed step rolls back the transaction, including job requests and step audits. Each committed step has its own audit entry. Committed changes require ordinary reviewed corrections to undo.

On interruption, use `operations_plan_receipt` or POST to `/api/v1/operations/plan/receipt` with the same collection and preview IDs. The original connection needs current access to the whole plan. Status can be pending, approved, denied, expired, invalidated or committed. A retained receipt lists the ordered results. Retry a submitted commit only with exactly its original parameters and key. A missing result after retention expires does not authorize another write. Reconcile the records before proposing changes.

A queued label ID identifies a private document job. Check `documents.artifacts.read` and use `documents.artifacts.download` with their own grants. Rendering runs after commit. A later failure leaves committed records intact. No physical printing, public sharing or file delivery is implied.

## Verification

[Transaction tests](../../../scripts/check-integrations-plans.ts), [browser decisions](../../../scripts/check-integrations-plan-browser.ts) and [queued labels](../../../scripts/check-integrations-plan-labels.ts) use disposable data. Hosted ChatGPT testing remains pending. The release uses existing tables, database roles and document processing. No new host service or migration is required.

| All | 505 | 419 | 46 | 372 | 0 | 0 | 1 | 79 | 7 | 11.0% | 99.8% | 0.0% | 0.0% | 0.2% |
