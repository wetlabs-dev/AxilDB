# Collection intelligence

Open **Care → Collection intelligence** as a gardener. This page shows collection counts, attention items, routine workload, inspection intervals, location patterns, guide comparisons, recorded outcomes and wishlist quality. Each ratio uses the denominator shown in that card. An empty sample provides no evidence. For example, two recurring pest issues in a room warrant inspection, but do not establish where a pest originated.

## Investigate a finding

Start with **Overview**. If 4 of 15 assessed plants have a humidity mismatch, select **Review 4 plants** to compare each preferred range with the recorded range for its location. Verify conditions before moving a plant. The exclusion link explains why other plants could not be assessed. Missing data cannot establish a match. Use **Explore records** for additional measures or to change the comparison group.

Use **Care planning** to estimate sessions for all open work, including upcoming tasks, or compare the next inspection intervals without applying a schedule. **Health & history** groups observations and outcomes. **Suggestions** lets you examine evidence and review advice. Accepting advice alone never changes plant care.

For a check you performed or a problem you observed, use [Inspections & plant issues](../inspection-management.md).

## Connect an assistant

Enable only needed operations on the integration client and grant them for the intended collection. Existing grants stay unchanged. A gardener with two-factor authentication must authorize each operation and every dependency in the [inventory](coverage/inventory.json). Location-only or single-plant grants cannot authorize a collection aggregate. A client with recommendation read access can read other contributors’ advice for that collection. Do not submit private notes, personal data or credentials.

The REST prefix is `/api/v1/intelligence/`. Replace each slash in a relative route with an underscore and prepend `intelligence_` for the MCP tool. For example, use `intelligence_attention_read` with a collection ID. All reads use GET with `collectionId`. All writes use POST with `collectionId` and a fresh `idempotencyKey`. Reuse that key only when retrying an identical request. Refresh the connected tool list after adding grants.

| Route | Meaning |
| --- | --- |
| summary/read | Active accessions and representation among local definitions |
| attention/read | Profile, location, issue, repotting and sport counts. Counts can overlap |
| history/read | Recorded outcomes by propagation method, open blooms, issue categories and reported effectiveness |
| patterns/read | Current location groups with affected accession counts |
| environment/read | Non-overlapping temperature and humidity ranges with inherited values |
| acquisitions/read | Wishlist overlap and missing acquisition sources without sellers or prices |
| workload/read | All open care queue categories, due today, overdue, upcoming and inspection session counts with optional capacity from 1 to 500 |
| inspections/read | Compare with an optional active profileId using canonical overrides and watches |
| curator/read | Twenty latest jobs, categorized deferrals, retries and untrusted cadence results |
| recommendations/read | Twenty-five external proposals at a time with offset and review outcomes |
| recommendations/submit | Evidence-backed advice about a local definition |
| research/request | Human review of an identity, husbandry, propagation or habitat question |
| monitor/configure | Set enabled and a positive count threshold for this authorization and collection |
| monitor/run | Recompute attention counts and return changed alerts, including an empty set when resolved |

## Review an inspection interval

An example submission follows. Replace both IDs with authorized IDs.

```json
{
  "collectionId": "collection-id",
  "definitionId": "definition-id",
  "topic": "CARE",
  "title": "Review the pest inspection interval",
  "evidence": "Two recurrent observations in the last month",
  "reason": "Consider a weekly inspection while the recurrence is investigated.",
  "confidence": 0.6,
  "cadence": {"activity":"PEST_INSPECTION","interval":1,"unit":"WEEK"},
  "idempotencyKey": "review-request-001"
}
```

1. Check the evidence in the collection inbox. Confidence is supplied by the contributor. Sources are displayed as untrusted text and never fetched. Equivalent intervals on one definition share a record with up to ten evidence contributions. Other advice matches by normalized title and reasoning within a topic. A concurrent alternative in the same topic can trigger a conflict flag.
2. Select up to 25 entries and save a decision. Snoozing changes status for seven days. Snoozed entries remain visible. Reassess to reopen. Acceptance alone has no effect on the schedule.
3. For accepted general or pest inspection advice, send the missing interval to administrator review. This creates a pending AI research proposal labeled **External integration**. An existing interval or pending review blocks preparation. An administrator can inspect the interval in **Care cadence research** and approve or reject it. Review is independent of the submitting integration. Approved changes follow the existing cadence service. Other advice requires the normal product workflow, including separate movement approvals.
4. Review the resulting status. Record feedback on accepted advice only. Feedback does not attest to physical care.

## Investigate findings

Use `details/read` with a collection ID, metric, result, limit and offset. Use the fingerprint returned by the originating report on subsequent requests. Refresh on `assessment_changed`. Environmental metrics are `humidity` and `temperature`. Attention metrics are `profile`, `placement`, `issues`, `repotting` and `sports`. Start directly with `configuration` or `fertilizer` for effective intervals or missing recipes. Choose `affected`, `excluded`, `matched` or `all`. Location sources follow the two required-range sources in minimum and maximum order. Celsius and percentage bounds are inclusive. Results are recorded profiles, not sensor readings. Missing or reversed bounds are excluded.

Use `sources/read` with the acquisition fingerprint for missing source IDs. Use `pests/record` only for physical observations explicitly reported by the user. Supply locationId, pest, evidence, observedAt, observed true and an idempotency key. Review location records with `pests/read`. These observations never create plant issues.

## Prepare a change

For each route below, POST to its preview endpoint, show the exact returned approval URL to the user and wait for browser approval. Then POST to commit with the same collectionId, previewId and a new idempotencyKey. For example, use `profiles/preview` then `profiles/commit`. Both permissions and the underlying read scopes are needed. Retry identical commits with the same key. Changes invalidate stale previews. Use `mutations.preview.read` to check status.

- Profiles accept health and pest intervals with units, coordination and archive flags. Omit profileId for creation. Existing care inspection assignment accepts overridePolicy KEEP or CLEAR. CLEAR removes only general and pest overrides for the exact approved plants.
- Overrides accept one active plantInstanceId, activity and SET with interval and unit or CLEAR. Watches end an existing temporary watch by plantInstanceId and watchId. Continue using the existing inspection monitor operation to start one.
- Locations and guides accept locationId or definitionId respectively, dimension humidity or temperature, min, max and evidence. These manager-only changes update one local range. Linked guides require separate review. Other fields remain unchanged.
- Cadences accept definitionId and kind MISSING_CADENCES. A manager must explicitly approve queued research. The native Curator worker enforces participation, provider validation and budget. One request per definition per rolling day, with no concurrent duplicate. The queue is owned by the approving collection after commit. Review returned sources as untrusted text. Advice never records a physical action.
- An optional accepted recommendationId can link a compatible definition to a guide, interval override, watch end or research request. A committed request records the preview link independently of feedback. Job completion and biological outcomes are separate.

## Monitoring and limits

The dashboard supports personal daily, weekly, monthly and event watches for active plants missing placements or having open or recurring issues. It uses the scheduling user’s saved timezone. Events advance the watch to the next worker cycle with hourly reconciliation. Each wake processes up to five watches. A changed membership, status or issue update changes the digest. The dashboard and audit log retain change information. External threshold watches remain explicitly invoked and scoped to each authorization. No outbound alert or autonomous treatment is sent.

Accession reports support up to 5,000 active plants. Inspection simulation samples up to 500 plants and considers the next interval. History and location groups remain bounded. No full recurring calendar projection, arbitrary guide editing, seller analysis or scheduled cross-collection polling is provided.

## Operations

The release follows the routine Updates path from 46a4ed6. The previously repaired production database already received worker cadence reads. Fresh Phase II provisioning includes scripts/deployment-agent/cadence-reader.sql. Research preview fails closed when the reader permission is missing. This release contains no schema DDL. Existing grants and credentials stay intact. Check the target and off-host recovery point, run preflight, approve the update and verify worker health and OAuth. Image rollback preserves new records. Disable watches and resolve pending jobs before a planned rollback. Never overwrite later writes with an old database snapshot.
