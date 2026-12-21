# Phase VI-B · Visual records, reports and handoffs

Source `1aa5832` adds 21 permissions, disabled by default. The [operation index](operations.md) covers 459 REST and MCP operations. See [Visual records](../visual-records.md) for supported selections and examples.

## Deploy and verify

1. Confirm a current verified recovery copy, check for updates in Application Updates and review preflight, the target and downtime. This change from `bcec2a0` needs no host commands, schema changes or new containers.
2. Enable only the required client and connection permissions. Review existing report grants too. Additional report kinds use the existing preview and generation permissions together with their individual source grants. Refresh tools and verify a small selection against the browser.
3. Check a photo request with a consenting uploader. Check that a queued document finishes without a second API request. A checklist must create no completed care. An exhibit draft must have no public link. Publication stays in AxilDB.
4. If recovery is necessary, stop integration writes and use Application Updates recovery. Committed records, audit entries and revocation markers remain. Older images cannot process new report kinds or new upload links. Keep document access paused on older images and return to compatible code before processing pending requests. Retain the newest revocation journal when restoring data. Review public links after any whole-machine restore.

## Evidence and limits

- **B-MED-02, 05 and 06.** Exercised exact gallery owners, archives, separate evidence sources, changed and voided targets, reviewed framing and sibling type selection. Revisions cover new integration edits. No reconstructed history.
- **B-MED-03 remains unverified.** Local SDK and REST checks cover JPEG and embedded document data, checksum comparison, a synthetic 3,000,000-byte CSV and rejection one byte over the limit. These do not certify the hosted ChatGPT renderer or saving behavior. No production connection was used.
- **B-MED-04.** A signed-in browser rejected invalid bytes, then uploaded a synthetic PNG. REST and MCP showed processing, approval and subsequent unavailability. Exercised wrong owner, target and permission loss, expiry, consumption and withdrawal. One active accession per request. Direct transfers remain unsupported.
- **B-MED-07 through 09.** Decoded generated QR destinations. Exercised six bounded CSV projections, financial permissions, changed selections and historical evidence. Read the source manifest alongside the report.
- **B-MED-10 and 12.** Reviewed private instructions, exact checklist tasks and private draft selection. Tested authorization changes, revocation, rotated exhibit identity and journal retention. Contact details, bearer issuance, disclosure changes and publication remain native.
- **B-MED-11.** Exercised skipped locks and transaction interruption, the independent timer, cancellation, stale inputs, quota, pagination, expiry, permission changes and linked regeneration. Checked 11 checksums after backup and isolated restore and denied revoked access. The app handles private jobs under its normal role. No new worker privileges.

The restricted application fixtures ran against disposable PostgreSQL. The 438-tool baseline ran before and after candidate writes. The local SDK discovered 459 tools and checked 951 patterns in JavaScript and Python. Registry parity, relational checks, QR resolution, TypeScript, production build, integration lint, typography and web updater tests passed. Hosted-client verification requires an authorized disposable client and synthetic files.

| Area | Total | Applicable | Full | Limited | Partial | Missing | Unverified | Excluded | N/A | Strict | Practical | Partial % | Missing % | Unverified % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| All | 499 | 414 | 46 | 323 | 26 | 18 | 1 | 78 | 7 | 11.1% | 89.1% | 6.3% | 4.3% | 0.2% |
