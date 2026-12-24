# Phase VIII-C · From a condition report to a treatment plan

Use this when someone reports a new condition on an existing accession and wants to begin a published treatment regimen. A report of symptoms does not establish a diagnosis, isolation or application. Ask for each missing fact. If the person has only requested advice, leave the records unchanged.

## Prepare the review

Use the [coordinated plan permissions and review flow](phase-viii-a.md). Both REST and MCP require Gardener access or higher, an active membership and each step’s permissions, including reads and both halves of its write pair. Check with `account.permissions.explain` and `planOperations`. No permissions are enabled by this update.

1. Check the accession, open conditions, quarantine, prior treatments and current published treatment revision. For an existing condition use its actual ID in the ordinary enrollment request. A new report requires `health.condition.preview` with `record.action` set to `CREATE` and explicit confirmation of the observation.
2. If the person reports starting isolation, include `health.quarantine.preview` with `record.action` set to `START`. Set `conditionStep` to the number of the condition step, counting from one, and omit `plantInstanceId`. This records isolation on the same plant. It does not move or release the plant.
3. For enrollment, put `conditionStep` beside `input` on `treatments.enroll.preview`. Omit `targets`, `exclude`, `campaignId` and `singlePlan.conditionId`. The server selects only the reviewed plant and attaches the new condition. A preceding quarantine start contributes to the safety review. Place it before enrollment. Use at most one linked start and one linked enrollment per plant. Never combine this reference with a purchase reference.

Example step after a condition at position one. Replace the identifiers and parameter list with those for the selected published revision and reviewed recipe.

```json
{
  "operation": "treatments.enroll.preview",
  "conditionStep": 1,
  "input": {
    "reason": "Start the regimen selected for this report",
    "title": "Follow up on the reported condition",
    "revisionId": "PUBLISHED_TREATMENT_REVISION_ID",
    "values": [
      { "key": "recipe", "value": "REVIEWED_RECIPE_ID" },
      { "key": "count", "value": 1 }
    ]
  }
}
```

## Approve and verify

Check the linked step, accession, condition, instructions, schedule and warnings on the review page. Attest to the condition and any reported isolation separately. Enrollment schedules future work. Record applications only after they occur, using the usual safety review.

Submit the exact approval once. An invalid target, changed safety assessment, lost grant or failed step prevents the whole transaction from committing. On interruption check `operations.plan.receipt` and keep the original commit key. Each linked step returns `conditionId` for reconciliation. The treatment step’s `id` identifies the persisted plan. The quarantine step’s `id` identifies a separate quarantine record for the same plant. Check `treatments.plans.read` for current progress.

## Validation and limits

The [health plan test](../../../scripts/check-integrations-plan-health.ts) covers both transports, mismatched conditions, safety changes, lost permissions, conflicting treatments, rollback, audit links, receipts and the absence of treatment applications. Set `VIB_BROWSER=1` against the disposable local server to exercise mobile review. The [ordinary enrollment test](../../../scripts/check-integrations-therapy.ts) covers standalone treatment operations. The existing controller, grants, workers and schema suffice. Hosted ChatGPT certification remains pending.

| All | 507 | 419 | 46 | 372 | 0 | 0 | 1 | 81 | 7 | 11.0% | 99.8% | 0.0% | 0.0% | 0.2% |
