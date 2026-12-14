# Collection intelligence

Open **Care → Collection intelligence** as a gardener. This page shows collection counts, attention items, routine workload, inspection intervals, location patterns, guide comparisons, recorded outcomes and wishlist quality. Each ratio uses the denominator shown in that card. An empty sample provides no evidence. For example, two recurring pest issues in a room warrant inspection, but do not establish where a pest originated.

## Connect an assistant

Enable only needed operations on the integration client and grant them for the intended collection. Existing grants stay unchanged. A gardener with two-factor authentication must authorize each operation and every dependency in the [inventory](coverage/inventory.json). Location-only or single-plant grants cannot authorize a collection aggregate. A client with recommendation read access can read other contributors’ advice for that collection. Do not submit private notes, personal data or credentials.

The REST prefix is `/api/v1/intelligence/`. Replace each slash in a relative route with an underscore and prepend `intelligence_` for the MCP tool. For example, use `intelligence_attention_read` with a collection ID. All reads use GET with `collectionId`. All writes use POST with `collectionId` and a fresh `idempotencyKey`. Reuse that key only when retrying an identical request. Refresh the connected tool list after adding grants.

| Route | Meaning |
| --- | --- |
| summary/read | Active accessions and representation among local definitions |
| attention/read | Profile, location, issue, repotting and sport counts. Counts can overlap |
| history/read | Recorded outcomes by propagation method, open blooms, issue categories and reported effectiveness |
| patterns/read | Current location groups with affected accession counts |
| environment/read | Non-overlapping temperature and humidity ranges among directly comparable profiles |
| acquisitions/read | Wishlist overlap and missing acquisition sources without sellers or prices |
| workload/read | Session estimate for routine queue tasks with optional capacity from 1 to 500 |
| inspections/read | Compare with an optional active profileId using canonical overrides and watches |
| curator/read | Twenty latest jobs and pending native suggestion count |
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

## Limits and operation

Reports are snapshots. Inspection comparison considers the next interval from today for up to 500 active local plants. It is not a recurring calendar forecast. Direct environmental comparisons exclude overrides, incomplete or linked guides and inherited placement estimates. Current location patterns use up to 100 groups. Queue analysis supports up to 5,000 active plants. History uses bounded group counts. No diagnoses or purchasing decisions are inferred.

Research requests are triage items. They never spend provider credits. Existing administrator-controlled Curator jobs remain independent. A watch runs on explicit request only. Poll with a fresh key, and notify only on changed results. Identical counts can hide turnover. No scheduled delivery, background AI dispatch or event subscriptions are installed. Reconfiguration resets comparison history. Each invocation rechecks live grants. New recommendations are limited to 100 per collection per rolling day.

The release uses existing Curator suggestions in a separate phase and existing cadence approvals. No schema, role, agent, credential, or container changes. Use the Updates page to check, preflight, back up and upgrade. Keep the verified recovery point. Returning to the previous image hides the new dashboard. Existing approved intervals and pending administrator reviews persist. Review pending proposals separately before rollback. Do not restore an older database over newer writes.

Run `node --import tsx scripts/check-integrations-intelligence.ts` and `node scripts/check-intelligence-ui.mjs` against separate disposable local integration fixtures. Use `scripts/deployment-agent/web_rehearsal.py --intelligence` with baseline images tagged axil-intel-old and candidate images tagged axil-phase2.
