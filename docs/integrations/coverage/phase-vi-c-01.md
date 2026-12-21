# Phase VI-C · Choosing a tool, continuing a history and retrying safely

Release 1 adds one optional self permission to the 522 operations in [Phase VI-B](phase-vi-b-10.md). All 523 operations keep separate REST and MCP access checks. Existing tools, permission keys and receipt identities remain valid.

## Before a task · C-DISC

Enable **Core Access → Account and connection → Check tool prerequisites** for the connection and refresh its tools. Use `account_permissions_explain` or POST `/api/v1/account/permissions/explain`. Supply an operation ID or its exact MCP name. An optional collection ID compares against the connection’s declared scopes. The response never lists granted object IDs. The authenticated OpenAPI document also includes an `x-axildb-guide` for each operation alongside the input and output schemas.

For a known accession code, try `{"operation":"search_plant_instances"}`. Search uses the caller’s scope and can redact linked names and IDs. To filter active plants by genus and location, ask about `care_accessions_query` instead. This query requires collection-wide source access and supports issue and event filters.

For a report, explain the selected fields before requesting the preview.

```json
{
  "operation": "documents.report.generate",
  "collectionId": "example-collection",
  "report": { "kind": "dossier", "includePhotos": true, "includeSourceIds": true }
}
```

For location labels set `labels` to `locations` or `both`. Use `includeFinancial` only for eligible acquisition and wishlist reports. Use `recreate` on the queue operation for a saved predecessor. Set the top-level flags `photo` or `treatment` for health session evidence and `fertilizer` for a care record using a recipe.

| Requirement state | How to proceed |
|---|---|
| present | The grant matches the supplied scope. Execution still checks access. |
| missing | The operation or a prerequisite is unavailable to this connection. Ask the owner to review it. |
| scope_mismatch | The granted scope does not cover the requested scope. |
| target_check | Selection or resource checks remain. Supply a collection when applicable. |

The planner checks registry dependencies, paired approvals and the options above. It cannot certify a particular record, infer hidden selections, inspect another connection or approve changes. Live roles, MFA, visibility, policy, evidence, transient state and other input-specific restrictions still apply. Never request broad permissions to work around a refusal.

## Continuing results · C-PAGE

Use the operation guide for supported fields, units, sort keys, bounds and continuation. Existing offset clients keep their response shapes. A result may have an independent truncation or sample limit even after the last page. When drilling into a report, keep the original report fingerprint and repeat the group fingerprint with subsequent offsets. Restart if the assessment changes.

For `care.history.read` and `treatments.history.read`, opt in with `cursor=start`, for example `GET /api/v1/care/history?collectionId=example&limit=25&cursor=start`. The matching MCP tools take the same fields. Follow `continuation.nextCursor` until null. Keep collection, optional accession and limit unchanged. Omit offset. The limit defaults to 25 and cannot exceed 100. Cursor mode can continue beyond the legacy offset ceiling of 10,000.

Rows use descending UTC event time and ascending ID for ties. Pages reflect current access. A new, more recent event does not displace the last row of the previous page. Backdated edits can change later results. Restart if the anchor disappears, becomes inaccessible or changes date. Cursor tokens are opaque to the client and convey no access. This is a live history. Use a fresh query for reconciliation.

## Failures · C-RETRY

REST problem details use `title`. MCP tool errors use `error`. Both include status, request ID, stage and retry guidance. Use the request ID when reporting a failure. JSON-RPC errors, unavailable tools and SDK validation errors remain distinct from tool execution failures.

| Result | Action |
|---|---|
| Lost response, timeout, busy or transient failure | Back off and replay only the exact body and original key under the same authorization and operation. |
| Rate limited | Wait for the indicated delay before an exact retry. |
| Changed authorization or unavailable target | Recheck access and the intended selection. |
| Stale review | Read current state, create a new preview and request fresh human approval. |
| Key conflict or expired receipt (410) | Reconcile the original result before considering another request. A tombstone keeps the key reserved. Never invent a new key to force a retry. |

There is no new general receipt lookup. Known preview status still requires the original connection and current access. Approval remains separate from the user’s report of a physical event.

## Validation and recovery

Run `scripts/check-integrations-contracts.ts` on the [disposable fixture](validation.md). The paired checks cover narrow grants, report options, denied scope, identical times, changes between pages, redacted links, expired receipts and protocol errors. Run the workflow suite for simultaneous retries and the media suite for approval status. Hosted client certification remains pending.

Use Application Updates after verifying the recovery point and preflight. No database migration, service change or controller exchange is required. On rollback use the previous Phase II images and stop sending cursor parameters. The previous app lacks the new planner. Preserve the existing authorization records and mutation tombstones.

| Area | Total | Applicable | Full | Limited | Partial | Missing | Unverified | Excluded | N/A | Strict | Practical | Partial % | Missing % | Unverified % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| All | 500 | 415 | 46 | 353 | 15 | 0 | 1 | 78 | 7 | 11.1% | 96.1% | 3.6% | 0.0% | 0.2% |
