# Phase VI-B · Products & Recipes

This release adds 47 permissions to the 462 available at `3a49877`. Existing grants stay unchanged. In the connection’s **Products & Recipes** group, enable only the operations you need and their [dependencies](operations.md) for the same collection. Refresh tools in the client. Use an active membership with MFA. Fertilizer and treatment reads require Logger or higher. Substrate access and edits require Gardener or higher. Component status changes, family archive and restoration, and clearing saved treatment sources require Manager.

## Working with a recipe

1. Read the current record. Supply its exact version or timestamp when editing. Include the collection ID, a reason and a new idempotency key for a preview. Send only the fields you intend to change. An explicit null clears a nullable value. A replacement list must include every entry you want to keep.
2. Review the proposed changes in AxilDB. Check ingredient identity, measurement units and affected records. Approval authorizes the displayed record changes only. Commit the returned preview ID with a separate idempotency key. Reuse that commit key only for retries of the same request.
3. Read the saved result. If the approval has expired or anything involved changed, refresh the record and review a new proposal. A recipe edit never records physical care.

**Fertilizers · B-REC-05.** Create an inactive draft, including an empty draft, with `recipes_formula_create_preview`. Publish separately. Use `recipes_formula_read` and `recipes_formula_patch_preview` to change guidance or notes. For example, supply `"fields":{"seasonalNotes":"Review at the start of active growth."}` to keep other fields intact. Use ingredientNotes to change an individual product’s notes without replacing the list. Reassign scheduled defaults and resolve open care previews before deactivation. Edits leave existing schedules in place.

**Treatments · B-REC-06.** Use `recipes_safety_read` to inspect ingredients, application limits, environmental restrictions, protective equipment, cautions and condition links. The reviewed editor accepts explicit Celsius or Fahrenheit inputs and reports Celsius. Unknown and false remain distinct where supported. Review the original label before use. Stored precautions are not independently verified or automatically enforced in every workflow. Starter installation skips existing slugs, including custom definitions. Use the reviewed editor for safety changes and edits affecting active plans.

**Historical evidence · B-REC-07.** From care history, supply the accession and fertilizer event IDs to `recipes_formula_history`. Quantities describe the saved recipe. They do not establish what an individual plant received. A missing snapshot returns unavailable. Never substitute current ingredients. For treatment applications use `treatments_applications_read` and retrieve shared preparation totals separately with the appropriate product, batch and preparation permissions. Count a shared batch once.

**Substrates · B-REC-08.** Browse components and versions with `recipes_mix_components` and `recipes_mix_list`. Read the selected version for the revision required by the draft and publication tools. Supply a full composition with at most 50 active, distinct components totaling 100% by volume. Copy to a draft for revisions. Review activation separately. Existing plants retain their assigned versions. Use the browser for incomplete drafts.

**Preferences · B-REC-09.** Use `recipes_preferences_read` with a plant definition ID, even before acquiring a plant. Add, rerank or remove an exact choice. Accept one to four reviewed external suggestions at a time. These retain external provenance and do not approve pending server Curator jobs. Workflow selection uses current, active RECOMMENDED versions only. The lowest rank wins unless tied. A tie requires review. Existing assignments and pinned choices stay in place. At most 100 preferences and 100 open enrollments are reviewed per definition.

## Verification and recovery

The disposable PostgreSQL fixtures exercise both transports, denied and stale approvals, concurrency, edited and superseded recipes, withheld product grants, missing snapshots, cross-collection links, starter collisions, tied rankings and a changed Workflow target. The local SDK discovered 509 tools and checked 1,018 patterns in JavaScript and Python. Hosted client verification remains pending. See the [capability records](capabilities/recipes.json) for operation-specific tests and limits.

Use Application Updates with the usual verified recovery copy and preflight. No new migration, role grant, host service or controller change is required. Keep the previous Phase II image set available. If verification fails, use the supported recovery path. Reverting the app removes access to the new tools and retains committed records. The previous revision’s relational tests passed after the candidate wrote records.

| Area | Total | Applicable | Full | Limited | Partial | Missing | Unverified | Excluded | N/A | Strict | Practical | Partial % | Missing % | Unverified % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| All | 500 | 415 | 46 | 344 | 17 | 7 | 1 | 78 | 7 | 11.1% | 94.0% | 4.1% | 1.7% | 0.2% |
