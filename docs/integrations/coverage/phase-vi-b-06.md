# Phase VI-B · Collection intelligence, research and monitoring

Source `78f38f1` adds 16 default-denied permissions. The shared [operation index](operations.md) now covers 438 REST and MCP operations. See [Collection intelligence](../collection-intelligence.md) for inputs and limits.

## Deploy and verify

1. Check that the tunnel, sign-in and public readiness are healthy and verify the current recovery copy. Use Application Updates to check for updates, run preflight and review the target, recovery and downtime. No migration, host command, new worker or controller change is required from `1786ceb`.
2. Grant only needed permissions to the client and connection and refresh tools. These operations require MFA, active collection membership at Gardener or above and separate permissions for underlying records. Existing grants stay unchanged. Review conditional source permissions before tracing advice.
3. Compare one report with its member count, find a known job and read a personal schedule. To test a change, preview with a reason and fresh idempotency key, inspect the exact change in AxilDB, approve and commit with a separate key. Retry identical requests with the same key. Changes to source data or access can require fresh review.
4. If recovery is needed, stop new integration writes and follow Application Updates recovery. Previous images can read the existing schema. Image rollback retains committed configuration and feedback, while older software lacks the new reads and may reset schedule metadata on edits. Verify schedules and job state before resuming. Restoring data requires the protected recovery copy.

## Evidence and limits

- **B-INT-02 and B-INT-03.** Member pages identify the denominator and numerator, including repeated observations. Treatment reports require a visible, nonvoid application. Tests cover sample stability, inactive plants, cross-collection isolation and a linked regimen before and after voiding. Corrections remain in history.
- **B-INT-04.** Job lookup and result paging expose worker and review states separately. Ambiguous origin stays unknown. No new paid request type or provider authority was added.
- **B-INT-05.** Trace implementation separately from acceptance and versioned feedback. Advice decisions stay in the browser. A queued request is no evidence of successful research or physical care. Older links can lack target details.
- **B-INT-06.** Personal scheduling includes OFF, daily, weekly, monthly and coalesced event checks with hourly reconciliation. The independent threshold watch supports status without running it. Tests exercise timezone changes across daylight saving, leap day, access loss, worker reconnect, stale approval and unchanged observations.

The restricted application fixtures exercised REST and MCP using synthetic data. A signed-in browser approved a schedule without care attestation. Discovery checked 438 tools and 865 patterns in JavaScript and Python. The previous 422-tool release ran before and after candidate writes against the same database. TypeScript, production build, integration lint, typography, relational checks and updater unit tests passed locally. Provider responses were simulated. A live tool refresh is a post-deployment check. The public endpoint returned Cloudflare 1033 during preparation, so the earlier readiness observation does not establish the installed revision during that outage.

| Area | Total | Applicable | Full | Limited | Partial | Missing | Unverified | Excluded | N/A | Strict | Practical | Partial % | Missing % | Unverified % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| All | 499 | 416 | 46 | 298 | 33 | 38 | 1 | 76 | 7 | 11.1% | 82.7% | 7.9% | 9.1% | 0.2% |
