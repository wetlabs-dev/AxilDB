# Phase VI-B · Botanical records, lineage and Workflows

Source `acd4636` adds 46 permissions to the shared REST and MCP registry, bringing the total to 422. All new permissions start disabled. See the [operation index](operations.md) for direct dependencies and the [inventory](inventory.json) for typed inputs and outputs.

## Deploy and enable

1. Confirm a current verified recovery copy. In Application Updates check for updates, run preflight, review the target and approve downtime when ready. An installation on `cf9bb43` also receives [care and health](phase-vi-b-04.md). No controller installation, database migration, role change or VM command is required.
2. Select only the needed permissions for the client and the connection. Existing grants do not expand. Existing protocol editing and publication now require `workflows.drafts.list`, `workflows.drafts.read`, `workflows.references.read`, `care.profiles.read` and `substrates.list` alongside prior grants. Refresh tools in ChatGPT after changing access.
3. Verify a known accession’s lineage and one published revision before making changes. Integrations require active membership, MFA and scoped access to each contributing operation. Use `collectionId`, the current target versions and the exact identifiers returned by reads. These new REST routes use POST under `/api/v1/` with slashes replacing dots. MCP uses underscores.
4. Request the preview, review what will change in AxilDB and commit the approved preview. Report physical events only after they happen. Use separate idempotency keys for preview and commit. Retry the same request with the same key after interruption. Recheck permissions and obtain a fresh review on drift.
5. If the updater rolls back the images, suspend integration writes and check the records before retrying. Earlier images retain the committed data but lack the new tools. Use the existing verified recovery procedure for data recovery.

## Botanical lifecycle

- **B-LIF-01.** A Gardener can record 1–50 identified offspring with an explicit initial type, notes and result. Every offspring creates a live accession, even when recording an unsuccessful outcome. Do not supply hypothetical offspring. Declare unknown pollen or selfing explicitly. Page direct relationships with `lifecycle.lineage.read`, continuing with the cursor and returned plant IDs. Review event corrections separately from existing development date corrections. Both retain earlier values and a reason. Neither changes parentage. Use the separate establishment action for propagations from local calendar day 14.
- **B-LIF-02.** Existing bloom, sport observation and milestone operations accept notes. Use the new history reads for notes. Zero flowers and an omitted count have different meanings. Reversion retains stability evidence. Promotion requires a personal assessment, consistent clonal evidence and local references. A supplied registration number records a claim without verifying it. General historical bloom replacement has no active editor and remains unavailable. Deletion stays outside the integration.

## Workflows

- **B-WFL-01.** Managers can list drafts and archives, load the editable version, look up local references and create a typed draft or derive one from a treatment recipe. Save replaces the entire draft at its exact version. Review up to 50 parameters and 50 stages, each with up to 20 actions and six temporary settings. Request and draft size limits also apply. Simulation projects earliest progress with immediate responses and up to 2,000 occurrences. Publication requires a separate review. Existing enrollments keep their immutable revisions.
- **B-WFL-02.** Gardeners can find botanical campaigns, read original values and review up to 100 candidates by explicit IDs, definition, tag or location. Use explicit exclusions for ineligible plants. Extend only with the original title, values and revision. Review pause, assignment or cancellation for up to 25 versioned enrollments in one campaign. Managers alone assign or cancel. Select a current member by role and short code or clear responsibility with null. Prior assignments and visits remain recorded. Use `treatments.enroll.preview` and its commit for regimens.
- **B-WFL-03.** Inspect current instructions, eligibility, conditional destinations, recurrence, contributions and evidence before acting. Confirm a manual step separately from a physical check. A reported bloom check and propagation check may share one time and enrollment. The event worker matches evidence without inferring outcomes. Link a reported evaluation to a current accession note or active quarantine using the exact record versions. Resolve ambiguous matches, waivers and disputed evidence in AxilDB.

## Validation

The four domain fixtures exercise REST and the official MCP SDK with disposable data and the restricted application role. They cover selector drift, a 100-plant enrollment, late-page decisions, lost authority, assignment removal, independent visits, correction history, repeated holds, version conflicts and retry. Browser verification required separate attestation for propagation. Discovery covered 422 tools and 775 patterns in JavaScript and Python. The rollback test loaded `cf9bb43`, exercised the candidate, then loaded `cf9bb43` against the same database. Production build, TypeScript, typography, integration lint, relational checks and updater tests passed locally. Confirm live client discovery after deployment.

| Area | Total | Applicable | Full | Limited | Partial | Missing | Unverified | Excluded | N/A | Strict | Practical | Partial % | Missing % | Unverified % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| All | 499 | 416 | 46 | 291 | 36 | 42 | 1 | 76 | 7 | 11.1% | 81.0% | 8.7% | 10.1% | 0.2% |
