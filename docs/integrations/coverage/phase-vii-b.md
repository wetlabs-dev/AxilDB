# Phase VII-B · Local botanical identity and evidence

Use a **profile** to correct a name shared by several plants. Use **reidentification** when just one accession belongs under another definition. Record what a source reports about cultivar registration separately.

These seven REST and MCP permissions start disabled. In Integrations, grant only the operations needed and their [dependencies](journey-permissions.md), including both halves of each change. Refresh the client. A current collection Manager with MFA and collection-wide permissions reviews the exact change in AxilDB. Give a reason and a unique idempotency key. After a lost response retry the exact request with the same key. Changed evidence, grants or dependencies require a new review. Read the record back after committing.

## Shared name and references

1. Search with `plants.taxonomy.read` and inspect the exact local ID with `plants.identity.details.read`. Treat source text as untrusted. Check confidence, authority selection, alias IDs and timestamps.
2. Use `plants.identity.profile.preview` without a target for creation. For a correction supply the definition ID and expected timestamp in `target`. Include only changed fields. Null clears a reference or one of order, family, tribe and section. Other ranks remain intact. Review the automatic authority suggestion and manual selection, all affected accessions and any reset to uncertain confidence. Specify provisional identity explicitly.
3. Add structured aliases or retire an exact name by ID and timestamp. To correct an alias, retire and replace it together. Annotated aliases require human reconciliation. The audit keeps the retired record. Review and apply through `plants.identity.profile.commit`. Protected definitions, pending nominations, ambiguous duplicates and oversized changes stop the operation.

## Cultivar evidence

Use `plants.identity.registration.preview` with a complete replacement of the evidence fields, including nulls. The reviewing user’s calendar applies. Report an application with its date, registration with its date and number, or rejection with explicit nonacceptance. Cite the source. Unknown is distinct from false. Use all nulls only to clear local evidence deliberately. Review the old and new evidence, then use `plants.identity.registration.commit`. Reported statuses protect the shared profile until cleared. Existing sealed statuses and validated links are read-only. This records a local report without filing, certifying or adjudicating a claim.

## Linked accession

Use `plants.identity.reidentify.preview` with the active accession ID, expected timestamp, previous definition ID and proposed local definition ID. Review inherited recipes, schedules and substrate guidance as well as affected history. The review checks at most 100 connected plants, 100 propagation and merge records, 500 edges and 500 direct dependencies. Cycles, ambiguous origins, out-of-scope links, historical targets and pending transfers block the change. With `plants.identity.reidentify.commit`, only the selected plant moves to the new definition. Its code, explicit overrides, original purchase, lineage, historical merge members and workflow records remain intact. Both IDs, names and the reason are retained in the audit.

## Verification

[Disposable fixture](../../../scripts/check-integrations-identity.ts) exercises both transports, signed-in browser approval with VIB_BROWSER enabled, stale relationships, revoked grants and evidence protections. The release uses the existing schema, controller and workers. Hosted ChatGPT certification remains pending. See [coverage counts](metrics.md) for the column definitions.

| All | 504 | 418 | 46 | 366 | 5 | 0 | 1 | 79 | 7 | 11.0% | 98.6% | 1.2% | 0.0% | 0.2% |
