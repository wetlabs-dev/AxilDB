# Phase VII-C · Research requests and recommendation follow-through

All nine new permissions start disabled. A manager needs MFA, the collection grant for each step, its dependencies and a signed-in browser review. REST and MCP use the same operations. The connection’s permission list shows the dependencies. A research request can share botanical details, related plants and local catalog information with the configured provider. Only authorize research for collections that permit that use.

## Ask the Curator a question

1. Call `intelligence.research.options.read` with the collection and definition IDs. If unavailable, check collection participation, server settings, credit, budget and recent jobs. The response contains no credentials or account balances.
2. Choose one eligible topic. Use `intelligence.research.completeness.preview` with one returned field, `intelligence.research.repotting.preview` for seasonal windows or `intelligence.research.consolidation.preview` for shared husbandry. Use the existing `intelligence.cadences.preview` for missing cadences. Completeness follows the Curator’s manual shortlist, including aliases or a holistic review where eligible. Image work is excluded.
3. For the three new previews, send the definition ID, its returned `expectedUpdatedAt` value from `updatedAt`, a reason, an idempotency key and `paidResearchConfirmed` set to true. Review the model, cost estimate, temporary provider storage and target in AxilDB. After confirmation use the matching `.commit` with the preview ID and a fresh key. Reuse that key for a retry of the same commit.
4. Check `intelligence.research.jobs.read` and `intelligence.research.results.read` using the job ID. A receipt means queued. The worker checks available spending capacity before sending data. It may defer or skip work, including consolidation without suitable candidates. Where ingredient access is restricted, the worker identifies missing composition information. Suggestions require separate review.

An active job, a request for the same field in the previous 24 hours, a pending suggestion or the rejection cooldown can block another request. Start over with fresh options if the reviewed definition, eligibility or settings have changed. No external bulk dispatch or provider administration is included.

## Follow accepted advice

Read `intelligence.recommendations.trace` first. Existing guide updates, overrides, watch endings and missing-cadence jobs can still link their own reviewed changes. A specific cadence proposal uses the dedicated cadence process.

For an action recorded separately, use `intelligence.recommendations.evidence.preview` with the collection, recommendation ID in `id`, `expectedUpdatedAt`, `recordKind`, `recordId`, reason and idempotency key. Verify the association in AxilDB before `intelligence.recommendations.evidence.commit`. One association is allowed per accepted recommendation. It must belong to the same definition and collection, and date from acceptance or later.

| Topic | Evidence | Additional source permission |
|---|---|---|
| HEALTH | ISSUE on an active accession | `care.issues.read` |
| BOTANY | DEFINITION revision | `plants.taxonomy.read` |
| CARE | CARE_EVENT on an active accession | `care.history.read` |
| ENVIRONMENT | GUIDE_RECORD for a local guide | `care.guidance.read` |
| RESEARCH | CURATOR_JOB from a reviewed definition request | `intelligence.research.results.read` |

The source grant is checked again on commit, retry and detailed trace. The inbox distinguishes a linked record from a directly committed change or queued research. Trace reports changed or unavailable records and follows job and suggestion decisions. Evidence alone never certifies physical care, task completion or effectiveness. Feedback remains independent. Older references without a verifiable target can be unavailable.

## Verification

The [disposable fixture](../../../scripts/check-integrations-followthrough.ts) checks both transports, restricted worker context, stale approvals, funding limits, lost grants and evidence history. Set `VIB_BROWSER=1` for signed-in browser approval with the isolated test server. No paid provider calls or hosted ChatGPT certification are included. The release uses the existing schema, worker roles and web updater. See [coverage counts](metrics.md).

| All | 504 | 418 | 46 | 368 | 3 | 0 | 1 | 79 | 7 | 11.0% | 99.0% | 0.7% | 0.0% | 0.2% |
