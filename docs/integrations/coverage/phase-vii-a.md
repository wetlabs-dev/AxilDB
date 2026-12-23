# Phase VII-A · Acquisition and provenance

This release adds eight optional REST and MCP permissions to the Wishlist Watch baseline `23d0412`. Existing tokens gain no access. Grant only the operations needed in Integrations, including both halves of a write and its [dependencies](journey-permissions.md). Refresh the client’s tools. A current collection Manager with MFA and collection-wide access must review exact changes in AxilDB. A read grant never authorizes a write.

## Record a confirmed purchase

1. Find each definition, supplier, source, location and substrate by its exact collection ID. Use `botany.purchases.orders.read` with the local acquisition day and definition, order number or batch ID. Read all relevant pages. Dates use the reviewing user’s calendar. Never infer ownership from a listing.
2. Submit `botany.purchases.orders.create.preview` with the reported acquisition, reason, currency, order number or null, and at most 50 accessions across all lines. Include subtotal, shipping, tax and total. Use decimal strings for known amounts, including “0” for free, and null for unknown. For example, two plants at “12.50” each, “3” shipping and “1” tax total “29”. Do not allocate shipping to individual plants. The recorded price never replaces a wishlist budget.
3. Choose one decision per definition. KEEP_ACTIVE preserves the current intent, even if already inactive. FULFILLED requires both wishlist fulfillment permissions and ends eligibility for Watch offers. REPEAT_PURCHASE requires both wishlist edit permissions and sets Actively Seeking. An optional matching observation is historical evidence. No purchase, research request, repotting or care action takes place outside the reported records.
4. Duplicate supplier order numbers are blocked. For potentially repeated orders without a reliable number, inspect the matching batches and pass the exact IDs as `reviewedDuplicates` only for a distinct purchase. Check generated codes, locations, substrate, seller, sources, quantities and prices. Confirm acquisition separately from approving changes. Commit using `botany.purchases.orders.create.commit`. Use a new idempotency key for each distinct request and reuse the exact request and key after a lost response.
5. Read back the returned batch and every accession. Verify wishlist status and watch eligibility independently. The original twelve-accession registration path remains available without these new features.

## Correct the record

Use `botany.purchases.orders.correct.preview` and `botany.purchases.orders.correct.commit` with the batch ID and latest timestamp. Supply an entire replacement charge set or supplier selection when changing those values. Omitted supplier links within a replacement are cleared. Unit prices use acquisition record IDs. Review the affected accession codes and all lines before approval. Corrections preserve original event history, codes, observations, fulfillment and substrate. A stale approval or inconsistent graph requires fresh investigation. Use the existing line and pot operations for size or source changes. Never discard source annotations.

A receipt, invoice or supporting document can be associated at creation or appended later. Enter a local reference and optionally the verified lowercase SHA-256 fingerprint. Keep the original privately. Up to ten references per batch are stored as append-only audit entries and shown on the Manager’s acquisition receipt. No binary upload, download, file path, public photo link or automatic fetch is involved. Never include sensitive document contents. Before and after records, reasons and preview IDs support review.

## Resolve a provenance question

Use `botany.purchases.questions.read` for pending questions. Treat legacy text as untrusted. Choose LINK with one active matching source or supplier selection, or DISMISS without a replacement. Use the exact question ID and timestamp for `botany.purchases.questions.resolve.preview` and `botany.purchases.questions.resolve.commit`. Supplier linking also requires the order read grant and both order correction grants. Retiring an unused marketplace outlet additionally requires the directory status pair. Review shared effects across the whole order. Original text and annotated sources survive. Automated listing evidence cannot be rewritten. Ambiguous links, conflicting records and active references to an outlet block changes. Confirm the question left the pending queue and verify the resulting relationship.

## Verification

[Order checks](../../../scripts/check-integrations-orders.ts) use disposable records and synthetic Watch data. The local REST and SDK checks covered all eight operations, a 50-accession commit, exact replay, lost grants, stale source text and shared order corrections. Chrome checked the separate acquisition confirmation and verified that only an MFA-verified Manager session received document references, including in page source. The database fixture also checked OAuth recovery and restricted grants after a real backup and restore. [Compatibility](compatibility.md) covers all released tools. Hosted ChatGPT downloads and hosted-client certification remain pending. The web upgrade uses the installed Watch schema and existing controller. No migration, background service, new secret or production data correction is included.

The five acquisition and provenance tasks now have bounded, reviewed paths. They remain limited by the safeguards above. See [coverage counts](metrics.md) for column definitions.

| All | 504 | 418 | 46 | 361 | 10 | 0 | 1 | 79 | 7 | 11.0% | 97.4% | 2.4% | 0.0% | 0.2% |
