# Wishlist and Acquisition Pipeline

Use **Wishlist** to shortlist plants, set a spending ceiling and take a shopping list with you. Use **Acquisition Pipeline** to compare sources, keep a dated journal and record what you actually acquired. Both pages open the same collection definition.

## Shopping and research

- Search and sort cards by your priorities. Expand filters to narrow a shopping trip. A missing price stays unknown. A recorded zero means zero. Compare observations within their stated currency.
- Choose **Acquisition details** on the card. Select **Edit acquisition intent** to change a price, size, location, research summary or interest notes. Clear the summary field and save to remove it from the card. Check the resulting card. The separate journal retains dated evidence.
- Switching targets resets forms. If another person or integration saved changes, reopen the target and review the new values before editing again. Photo uploads use a separate request. A failed photo upload can be retried without recreating the target.
- **Quick Add** accepts a name and an optional maximum in USD. Choose manual entry or request research. Review possible matches, choose an existing local definition or a provisional label, review the price and explicitly confirm. Reusing a target can reactivate it. A blank Quick Add budget leaves its existing budget unchanged. No purchase, ownership or care event is inferred.
- Optional research uses the existing Curator worker. Only the supplied name goes into the research context. Keep personal information out of that field. The provider may charge for web searches. The worker checks eligibility and budget again. Recent drafts are available to their requester for seven days. This access window is separate from server job retention. Check sources and identity before saving. A suggestion does not establish accepted taxonomy or pet safety. When research is disabled, delayed or inconclusive, continue manually.
- **I got one!** opens the recording form for that plant. Cancel if you have yet to acquire it. A sighting documents what was available on that date. Confirm the actual date, source, price, quantity, new accessions and fulfillment separately. See **Purchase history** at the bottom for grouped records and linked plants. Receipt views reproduce recorded amounts. Gifts and trades use existing notes where supplied.
- Export filtered or selected entries. The botanical catalog and shopping checklist use the existing PDF renderer. Limit each PDF to 200 entries or fewer if the layout limit is reached. Use CSV for larger selections. Public views and exports follow collection visibility. Keep private details out of shared summaries.

## Integration changes

See the [operation index](operations.md) for routes and tool names. For reviewed collection changes use a manager connection with MFA, collection scope, all dependencies and separate signed-in approval. Read the exact definition using `collection_wishlist_read`. Use its current version in `collection_wishlist_edit_preview`. To change the summary supply only the intended field, for example `"fields":{"acquisitionResearchSummary":"Check the trade name with the nursery."}`. To clear it, use a request like this with actual identifiers and the current timestamp.

```json
{
  "collectionId": "<collection>",
  "reason": "Remove unrelated research from this target",
  "idempotencyKey": "<new unique key>",
  "id": "<definition>",
  "expectedUpdatedAt": "<updatedAt from the read>",
  "fields": {"acquisitionResearchSummary": null},
  "confirmClear": true
}
```

Review the exact change in AxilDB, use the corresponding commit tool with the approved preview ID and a fresh idempotency key, then read back the same ID. Omitted fields stay unchanged. Clearing a summary leaves prices, seller preferences and journal entries intact.

The three new permissions under Collection Management start disabled. Preview a private research request with `collection_wishlist_draft_preview`, specifying collectionId, reason, a fresh idempotencyKey, name, optional maximum as a decimal string and `consentToResearch: true`. After approval, `collection_wishlist_draft_commit` queues the request. Use `collection_wishlist_draft_read` with collectionId and the returned id to check progress. Complete the review in Wishlist. Photo selection, final Quick Add, bulk acquisition, receipts and the new PDF layouts remain browser workflows. Existing bounded document CSV and purchase workflows retain their own permissions.

## Acceptance and compatibility

| Scenarios | Evidence and checks |
| --- | --- |
| A–C | `check-wishlist-browser.ts` and `check-acquisition-pipeline.ts` exercise selection, sorting and collapsed history. Inspect location details, 150 targets, 120 purchases and 60 notes. |
| D–G | Pipeline browser fixture records a citation, priced sighting and two specimens. Check provenance, receipt grouping, source, zero, unknown price, gift notes, fulfillment and linked accessions. |
| H–J | Browser fixture opens the exact card in each direction, cancels the purchase, checks switching, stale submissions and separate photo upload. |
| K–O | Quick Add browser and transaction fixtures cover manual entry, ambiguous identity, duplicate review, retry, changed price, expiry, revoked membership, failure and budget refusal. Provider responses are simulated. |
| P–S | Catalog tests generate 1, 3, 12 and 150 entry examples. Review printed pages, selection, CSV and phone and desktop layouts. |
| T–V | Administration, visibility, document and parity tests check authorization, explicit clearing and stale reviews. Browser tests compare both records and independent audit values. No historical rewrite or backfill. |

Field history begins with new instrumented writes. Collection administrators can review previous and new values, source and actor in Audit. Older entries cannot establish every previous price. Correct any existing mismatches individually after checking the intended values.

| Area | Total | Applicable | Full | Limited | Partial | Missing | Unverified | Excluded | N/A | Strict | Practical | Partial % | Missing % | Unverified % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| All | 500 | 415 | 46 | 324 | 26 | 18 | 1 | 78 | 7 | 11.1% | 89.2% | 6.3% | 4.3% | 0.2% |

## Release

Baseline `9d704e1`. No schema, grants, dependency, infrastructure or controller changes. Use Application Updates with a current verified recovery copy, preflight and reviewed downtime. After deployment verify a known target, test a draft and refresh integration tools if needed. Before rollback stop new writes and discard pending Wishlist research requests. The earlier worker predates these jobs. Use the supported Phase II recovery flow with current data. Verify the revision, worker state and recent records. Restoring application images does not undo saved edits. Local tests do not certify live provider responses, hosted clients or production deployment.
