# Phase VI-B · Core Access

Release 9 adds ten [REST and MCP operations](operations.md) to the 509 in release 8. Each starts disabled. Enable only the permissions you need in **Core Access**, including the dependencies shown for each tool, then refresh the client. Existing grants stay unchanged.

## Personal calendar and display units · B-CORE-02

Use `account_preferences_read` with no arguments. The response distinguishes site defaults from saved personal preferences. The day starts at the first instant of the local date and ends just before the next local day. Both boundaries use UTC. A day can last less or more than 24 hours.

For `account_preferences_edit_preview`, supply the returned timestamp as `expectedUpdatedAt`, or null for defaults. Send a reason, a new idempotency key and just the desired fields in `changes`. Supported fields are timezone, temperatureUnit and lightUnit. For example, use `{"lightUnit":"FOOT_CANDLE"}` to change light display alone. Compare the old and new day boundaries in AxilDB before approving. A change of local day or saved preferences requires a fresh review. Commit using the preview ID and a new key. These operations accept no collection ID or other account identifier. They leave recorded dates, measurements and notification options intact.

## Collection activity · B-CORE-03

Use `activity_events_read` with a collection ID. Filter by event ID or accession ID and pass the returned `next` as `after` to continue in recording order. Keep filters unchanged. Pages include up to 50 events from selected plant, care, flowering, propagation, definition and location histories. Read the corresponding domain history for full details. This feed omits raw payloads, actor identities and redacted events. It requires active Logger access or higher, MFA and collection-wide grants.

Gardeners can propose a historical observation with `activity_observations_add_preview`. Include a local date **or** a timestamp with an offset, the accession, title, description, audience, reason and key. Confirm the observation separately in AxilDB. Managers can propose a corrected summary with `activity_observations_correct_preview`. Verify the original and audience before approval. Public observations and correction reasons may be visible publicly. Commit each approved preview with its matching commit tool, collection ID and a separate key. Reuse a key only to retry the same request.

The original remains available with its original actor, date precision and a superseded flag. The correction points back to it. A competing amendment must stop. Older date-only observations without a recorded local date return an unknown date. Manual entries never satisfy care or change a schedule.

## Evidence and printed labels

**B-CORE-04.** `activity_calibration_read` takes a collection, local definition and activity. Logger access or higher, MFA and the linked care and inspection permissions are required. This read uses the existing observation window and exclusions without initializing a job. AVAILABLE supplies descriptive interval statistics only. UNAVAILABLE means no contributing intervals, SUPPRESSED means the evidence is insufficient or ineligible, and TRUNCATED means an analysis limit was reached. Individual samples and private notes stay out of the response.

**B-CORE-05.** Supply a collection ID and a printed accession URL or bare accession code to `plants_labels_resolve`. Resolution requires active membership, MFA and current access to the plant through both the resolver and accession permissions. A location move can change eligibility. There is no external lookup, public link fallback or location label resolution. Unknown, archived and inaccessible plants return the same unavailable result.

## Verification and recovery

The local SDK discovered 519 tools and validated 1,036 patterns in JavaScript and Python. The restricted database fixture exercised all ten operations over both transports and both earlier releases passed relational checks after candidate writes. Run `scripts/check-integrations-core.ts` with the disposable integration fixture, `scripts/check-integrations-personal-day.ts` for timezone transitions and `scripts/check-integrations-core-browser.ts` against a local build on port 3105 for approval and read-back. See the [capability records](capabilities/core.json) for scope limits. Hosted client file certification and acquired pot size remain open.

Deploy through Application Updates after verifying recovery and running preflight. No migration, additional database privilege or controller change is required. Retain the previous Phase II images. If verification fails use the supported recovery path. Reverting removes the new tools and retains already committed settings and observations.

| Area | Total | Applicable | Full | Limited | Partial | Missing | Unverified | Excluded | N/A | Strict | Practical | Partial % | Missing % | Unverified % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| All | 500 | 415 | 46 | 351 | 16 | 1 | 1 | 78 | 7 | 11.1% | 95.7% | 3.9% | 0.2% | 0.2% |
