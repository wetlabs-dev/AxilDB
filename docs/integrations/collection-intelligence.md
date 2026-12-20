# Collection intelligence

See the [current coverage guide](coverage/README.md), [action and field assessments](coverage/capabilities/intelligence.json) and [research findings](coverage/gaps-research.md). Use the [registry inventory](coverage/inventory.json) for exact operation names, dependencies and schemas.

Open **Care → Collection intelligence** as a gardener. This page shows collection counts, attention items, routine workload, inspection intervals, location patterns, guide comparisons, recorded outcomes and wishlist quality. Each ratio uses the denominator shown in that card. An empty sample provides no evidence. For example, two recurring pest issues in a room warrant inspection, but do not establish where a pest originated.

## Investigate a finding

Start with **Overview**. If 4 of 15 assessed plants have a humidity mismatch, select **Review 4 plants** to compare each preferred range with the recorded range for its location. Verify conditions before moving a plant. The exclusion link explains why other plants could not be assessed. Missing data cannot establish a match. Use **Explore records** for additional measures or to change the comparison group.

Use **Care planning** to estimate sessions for all open work, including upcoming tasks, or compare the next inspection intervals without applying a schedule. **Health & history** groups observations and outcomes. **Suggestions** lets you examine evidence and review advice. Accepting advice alone never changes plant care.

For a check you performed or a problem you observed, use [Inspections & plant issues](../inspection-management.md).

## Connect an assistant

Enable only needed operations on the integration client and grant them for the intended collection. Existing grants stay unchanged. A gardener with two-factor authentication must authorize each operation and every dependency in the [inventory](coverage/inventory.json). Location-only or single-plant grants cannot authorize a collection aggregate. A client with recommendation read access can read other contributors’ advice for that collection. Do not submit private notes, personal data or credentials.

The REST prefix is `/api/v1/intelligence/`. Replace each slash in a relative route with an underscore and prepend `intelligence_` for the MCP tool. For example, use `intelligence_attention_read` with a collection ID. The original report reads use GET with `collectionId`. The release 6 operations below use POST for both reads and writes. Intelligence writes use POST with `collectionId` and a fresh `idempotencyKey`. Reuse that key only when retrying an identical request. Refresh the connected tool list after adding grants.

| Route | Meaning |
| --- | --- |
| summary/read | Active accessions and representation among local definitions |
| attention/read | Profile, location, issue, repotting and sport counts. Counts can overlap |
| history/read | Recorded outcomes by propagation method, open blooms, issue categories and reported effectiveness. Each outcome on a visible, nonvoid application counts once in the treatment sample, including repeated observations |
| patterns/read | Current location groups with affected accession counts |
| environment/read | Non-overlapping temperature and humidity ranges with inherited values |
| acquisitions/read | Wishlist overlap and missing acquisition sources without sellers or prices |
| workload/read | All open care queue categories, due today, overdue, upcoming and inspection session counts with optional capacity from 1 to 500 |
| inspections/read | Compare with an optional active profileId using canonical overrides and watches |
| curator/read | Twenty latest jobs by update, retry state and categorized deferrals. Up to six untrusted cadence proposals per job. Use research/jobs/read for exact lookup |
| recommendations/read | Twenty-five external proposals at a time with offset and review outcomes |
| recommendations/submit | Evidence-backed advice about a local definition |
| research/request | Human review of an identity, husbandry, propagation or habitat question |
| monitor/configure | Set enabled and a positive count threshold for this authorization and collection |
| monitor/run | Return current threshold alerts and a changed flag. An empty alert list can signal resolution |

## Follow a finding through resolution

Use POST with a JSON body containing `collectionId`. Each new permission starts disabled. Enable the operation, its source permissions and the applicable collection scope, then refresh the tools. Read-only POST operations need no idempotency key.

1. Copy `group` from the metric into `summary/members`, `patterns/members`, `acquisitions/members`, `workload/members`, `inspections/members` or `history/members`. Keep the same capacity and inspection profile where applicable. Supply the aggregate fingerprint as `reportFingerprint`. Acquisition summaries fingerprint missing sources only. For workload, `includeWorkflows` defaults to false. Set it to true for a separate view with coordinated obligations.
2. Read `included` on each denominator row to identify the numerator. Follow `nextOffset` with the returned member `fingerprint` and identical filters, up to 50 rows per page. On a stale fingerprint restart with a fresh report. Check the sample definition, population and truncation before drawing conclusions. A repeated outcome can increase the sample without increasing the number of plants.
3. To trace treatment observations use `{"kind":"treatment"}` as the group. Filter by `treatmentId`, `planStatus`, `finalOutcome`, `outcome` or observation time. `observedFrom` is inclusive and `observedBefore` exclusive. `effectiveness` selects the numerator. Plan filters exclude standalone applications.
4. Find a job with `research/jobs/read` by `jobId` or page by `afterJobId` with an optional `definitionId`. Pass `jobId` to `research/results/read` and follow `nextAfterProposalId` with `afterProposalId`. Both default to ten rows and accept up to 25. Treat citations as untrusted. A finished job may still need review. Earlier jobs can have unknown origin.
5. Pass the recommendation `id` to `recommendations/trace`. Check review, implementation and feedback independently. Linked guide, care, proposal and research records require their own source grants. For accepted advice only, use `recommendations/feedback/preview` with `id`, `expectedUpdatedAt` from the trace, `outcome` (HELPFUL, INEFFECTIVE or UNCERTAIN), reason and idempotency key. Follow the approval and commit steps below. No care or effectiveness is inferred.
6. Use `monitor/read` for the current connection’s threshold state. Use `schedule/read` for your own dashboard schedule. Submit its version as `expectedVersion` to `schedule/configure/preview` with frequency (OFF, DAILY, WEEKLY, MONTHLY or EVENT), reason and key. After approval and commit, read `schedule/history` with `beforeId` from `nextBeforeId` to page older changes. Switching off keeps existing history. Check the pause reason before resuming.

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

1. Check the evidence in the collection inbox. Confidence is supplied by the contributor. Sources are displayed as untrusted text and never fetched. An identical activity, interval and unit on one definition share a record with up to ten evidence contributions. The collection accepts up to 100 new entries per rolling day. Other advice matches by normalized title and reasoning within a topic. Another proposal in the same topic for that definition can trigger a conflict flag.
2. In the browser, select up to 25 entries and save a decision. Snoozing changes status for seven days. Snoozed entries remain visible. Reassess to reopen. Acceptance alone has no effect on the schedule.
3. For accepted general or pest inspection advice, send the missing interval to administrator review. This creates a pending AI research proposal labeled **External integration**. An existing interval or pending review blocks preparation. An administrator can inspect the interval in **Care cadence research** and approve or reject it. Review is independent of the submitting integration. Approved changes follow the existing cadence service. Other advice requires the normal product workflow, including separate movement approvals.
4. Review the resulting status. Record feedback on accepted advice only. Feedback does not attest to physical care.

## Investigate findings

Use `details/read` with a collection ID, metric, result, limit and offset. Request 1–50 rows, default 25, with offset up to 5,000. Send the originating attention or environment fingerprint on subsequent requests. For configuration and fertilizer, reuse the fingerprint from the first detail page. Refresh on `assessment_changed`. Environmental metrics are `humidity` and `temperature`. Attention metrics are `profile`, `placement`, `issues`, `repotting` and `sports`. Start directly with `configuration` or `fertilizer` for effective intervals or missing recipes. Choose `affected`, `excluded`, `matched` or `all`. Location sources follow the two required-range sources in minimum and maximum order. Celsius and percentage bounds are inclusive. Results are recorded profiles, not sensor readings. Missing or reversed bounds are excluded.

Use `sources/read` with the acquisition fingerprint to obtain acquisition, definition and accession IDs for records without source data. The fingerprint covers missing sources only. The report stops above 5,000 missing records or 50 linked plants per acquisition. Use `pests/record` only for physical observations explicitly reported by the user. Supply locationId, pest, evidence, observedAt, observed true and an idempotency key. Review location records with `pests/read`. These observations never create plant issues.

## Prepare a change

The intelligence route prefix spans several permission groups. Profile editing, simulation and area observations use health permissions. Guide, override and cadence changes use care permissions. Location ranges use collection permissions. Ending an inspection watch and running the on-demand monitor use intelligence permissions. Read the exact operations for the intended action before requesting consent.

For each route below, POST to its preview endpoint, show the exact returned approval URL to the user and wait for browser approval. Then POST to commit with the same collectionId, previewId and a new idempotencyKey. For example, use `profiles/preview` then `profiles/commit`. Both permissions and the underlying read scopes are needed. Retry identical commits with the same key. Changes invalidate stale previews. Use `mutations.preview.read` to check status.

- Profiles accept health and pest intervals with units, coordination and archive flags. Omit profileId for creation. Existing care inspection assignment accepts overridePolicy KEEP or CLEAR. CLEAR removes only general and pest overrides for the exact approved plants.
- Overrides accept one active plantInstanceId, activity and SET with interval and unit or CLEAR. Watches end an existing temporary watch by plantInstanceId and watchId. Continue using the existing inspection monitor operation to start one.
- Locations and guides accept locationId or definitionId respectively, dimension humidity or temperature, min, max and evidence. These manager-only changes update one local range. Linked guides require separate review. Other fields remain unchanged.
- Cadences accept definitionId and kind MISSING_CADENCES. A manager must explicitly approve queued research. The native Curator worker enforces participation, provider validation and budget. One request per definition per rolling day, with no concurrent duplicate. The queue is owned by the approving collection after commit. Review returned sources as untrusted text. Advice never records a physical action.
- An optional accepted recommendationId needs `intelligence.recommendations.read` in addition to the domain permissions. It can link a compatible definition to a guide, interval override, watch end or research request. A committed request records the preview link independently of feedback. Job completion and biological outcomes are separate.

## Monitoring and limits

The dashboard supports personal daily, weekly, monthly and event watches for active plants missing placements or having open or recurring issues. It uses the scheduling user’s saved timezone. Events advance the watch to the next worker cycle with hourly reconciliation. Each wake processes up to five watches. A changed membership, status or issue update changes the digest. The dashboard and audit log retain change information. External threshold watches remain explicitly invoked and scoped to each authorization and collection. Configuration requires `enabled` and `threshold` from 1 to 10,000 and resets prior alerts. Running a disabled watch returns unchanged state. Use schedule/read and the reviewed schedule/configure operations to manage your personal dashboard schedule. No outbound alert or autonomous treatment is sent.

Accession reports support up to 5,000 active plants. Inspection simulation samples up to 500 plants and considers the next interval. Attention also stops above 50 open or recurring issues or 50 queued repots on one plant. Location comparisons consider the first 100 groups. History includes inactive plants and returns up to 100 propagation and issue groups each and 50 treatment groups. Each visible observation counts once. Voided applications stay out of the sample. Use history/members to trace the denominator. No full recurring calendar projection, arbitrary guide editing, seller analysis or scheduled cross-collection polling is provided.

## Research boundaries

`research/request` places a question in the review inbox. It never invokes a provider. Only the reviewed missing-cadence route queues paid research. Other Curator research, provider administration, Green Thumb questions, identification drafts and final adjudication remain in AxilDB. A committed recommendation link identifies an implementation step. Check research and review status separately before drawing conclusions.

For deployment and recovery requirements see the [current coverage guide](coverage/README.md). Previous release-specific upgrade instructions do not establish readiness for another release.
