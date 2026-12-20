# Phase VI-B · Collection records and products

Application source `8351457` adds 25 operations shared by REST and MCP. The [crosswalk](operations.md) lists all routes, tool names and capability links. See [release 1](phase-vi-b-01.md) for earlier trust fixes.

## Before you start

In Application Updates, preflight the release and follow the recovery and downtime prompts. This release uses the existing schema, restricted roles, updater and rollback path. After deployment, enable only the needed permissions in the client ceiling and the user’s connection, then refresh tools. All new permissions start off. A connection with every permission can discover 208 tools. A connection with the old permissions alone will see fewer.

All new operations require active collection membership, MFA and at least Gardener access. Managers handle purchase reads and changes, local definition edits and reassignment. Grant collection-wide access for the intended collection on both halves of a change and every direct dependency shown in [inventory](inventory.json). Record reads use POST with a JSON body. Convert dots to path separators under `/api/v1/` or to underscores for MCP.

Read the record and copy `updatedAt` to `expectedUpdatedAt`. Use `.preview` with a reason and a new idempotency key. Check the exact values in the signed-in review. Approval expires with the preview after 15 minutes. Submit `.commit` with collection ID, preview ID and a separate key. If the response is interrupted, retry with identical input and the original key. Re-read and start a new review if records or grants changed. After an image rollback, suspend these writes until compatible images return. Retain existing records and receipts.

## What to use

- `plants.metadata.read` finds local accessions by exact code, ID, definition, type or status. `plants.metadata.edit.preview` can change stock, label, type and six lifecycle dates. Dates follow the reviewing account’s timezone. `plants.code.preview` proposes the generated code separately. Printed labels may need replacement.
- `plants.taxonomy.read` supports local exact matches, names and aliases. `plants.taxonomy.edit.preview` handles local creation or a versioned target, reference links and alias additions. Check automatic authority suggestions and the affected plants. Changing a name resets confidence. This does not validate a taxon globally.
- `plants.identity.preview` requires the previous and proposed definition IDs. Compare the default fertilizer, intervals and substrate recommendations. The code, purchase, care records, photos and explicit overrides stay attached. Use a separate review for enrolled plants, merges and lineage dependencies.
- `botany.directory.read` returns directory labels and parent IDs without private contacts. `botany.directory.edit.preview` creates or revises sources and sellers. Select existing channels, distributors and outlets by ID.
- `botany.purchases.register.preview` requires a reported acquisition, date, currency, explicit substrate and up to twelve accessions across all lines. Set location to null for an unplaced plant. Enter unit price as a decimal string. `"0"` means free and `null` means unknown. Check every proposed code and separately confirm acquisition in the browser. No wishlist fulfillment or care is inferred.
- `botany.purchases.read` shows linked plants, batch and line details. `botany.purchases.correct.preview` updates linked prices and line details together. Source arrays replace the ranked list. Annotated source rows, conflicting linked records, shared vendor or date changes and prices tied to batch totals require separate handling. For pending vendor questions, pass the question ID and version with `LINK` and matching commerce details or `DISMISS` alone. The original text survives.
- `products.create`, `products.update` and `products.read` support fifteen fertilizer analysis fields. Omit a nutrient to keep it, supply zero explicitly or use null to clear. `manufacturerRate` groups the printed amount, unit, water volume and water unit. Use null to clear all four. Reads return the four manufacturer feed fields separately. Label edits require renewed human verification. Treatment label fields include form and pet safety.
- `products.inventory.read` and `products.inventory.edit.preview` are separate private treatment permissions for lot, storage, container and dates. They never estimate remaining stock. `products.lifecycle.preview` and `recipes.treatment.lifecycle.preview` review active state changes independently. Resolve dependent active formulations, plans and pending work first. Restoration preserves past applications and leaves fertilizer recipe activation separate.

## Acceptance and remaining work

- [x] B-COL-01, B-COL-03 and B-COL-07 · Versioned local corrections, generated code, identity history, exact search and local definitions. Private notes, copy, broader validation, merges and transfer administration stay open.
- [x] B-COL-02 and B-COL-05 · Confirmed purchases, linked corrections, directory search and limited maintenance. Broader legacy reconciliation, channel maintenance, bulk retirement and commerce merges stay open.
- [x] B-REC-02 through B-REC-04 · Label composition, private inventory, guarded archive and restoration. Expanded treatment safety fields and substrate administration remain on the [backlog](phase-vi-b-backlog.md).
- [x] [Record tests](../../../scripts/check-integrations-records.ts) used disposable PostgreSQL and the official SDK. Successful requests crossed both transports with the same key, including all new operations. Cases included stale and missing permissions, an inaccessible source, conflicting prices, omitted versus cleared nutrients, a legacy vendor link and inactive treatment dependencies. The fixture raises its own request quota for paired calls. Default rate handling is tested separately. Chrome checked the acquisition checkbox and signed-in approval. The application database role passed the record tests.
- [x] Local checks covered all schemas and route discovery, integration parity, permission groups, botanical records, workflows, intelligence, media, relational safety, treatments, provenance, typography, lint, TypeScript and production build. The previous `645d4d1` integration suite passed before and after the new operations on the same disposable database. Controller tests and the isolated upgrade and recovery suite cover interruption, rollback and restored approvals.
- [ ] Owner follow-up after deployment · Refresh the hosted connection with chosen grants and check a read. Hosted ChatGPT refresh and production data changes are outside these fixtures.

## Coverage snapshot

See [metrics](metrics.md) for column definitions.

| Area | Total | Applicable | Full | Limited | Partial | Missing | Unverified | Excluded | N/A | Strict | Practical | Partial % | Missing % | Unverified % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| All | 499 | 417 | 48 | 158 | 65 | 144 | 2 | 75 | 7 | 11.5% | 49.4% | 15.6% | 34.5% | 0.5% |
