# Phase VI-B · Pot size at acquisition

Release 10 adds three default-denied permissions in Collection Management. Use them to capture the original supplier’s pot description or correct a transcription. A later repot never changes this history. No price, vendor, private notes, photograph or location is returned by the pot lookup.

## B-COL-02 · Read and correct a purchase line

1. Enable accession read and the pot read permission for the whole collection. The external caller must be an active manager with MFA. Send the collection ID and plant instance ID to `botany_purchases_pot_read`. Use the [operation index](operations.md) for identical POST inputs over REST.
2. A recorded line includes its ID, version, linked plants, acquired size and receipt comparison. Null means unknown. An unrecorded result needs a real acquisition. Use the confirmed purchase registration flow only for a reported acquisition. A blocked result needs native review of ambiguous, incomplete, inactive or incompatible links. The maximum is 50 linked plants.
3. Enable both edit permissions to request a correction. Send `collectionId`, `plantInstanceId`, line `id`, `expectedVersion`, `potSize`, reason and a fresh idempotency key to `botany_purchases_pot_edit_preview`. Keep units and supplier wording on one line of up to 200 characters. Pass null to clear. When sizes disagree, check the original evidence before setting `reconcile` to true.
4. Review every affected accession and both values in AxilDB. After approval, use `botany_purchases_pot_edit_commit` with collection ID, preview ID and its own idempotency key. Reuse a key only for an exact retry. Read back the size. If the links or values changed, review again. A correction updates the record and any matching receipt together and audits the prior values, reason and linked plants. It never records care or changes substrate.
5. In the web application, open the accession’s acquisition page and choose **Correct acquired pot size**. Confirm shared changes and clearing explicitly. Loggers can correct consistent records. Managers must reconcile conflicts. The separate provenance form preserves the recorded size.

## Phase VI-B reconciliation

The [70 work packages](phase-vi-b-backlog.md) span nine domains. The following table maps them to implementation evidence. The [capability inventory](README.md) records retained limits. A delivered package can have narrower scope than its native counterpart.

| Domain | Packages and evidence |
|---|---|
| Core | [01](phase-vi-b-03.md), [02–05](phase-vi-b-09.md), [06](phase-vi-b-01.md) |
| Collection | [01–13](phase-vi-b-03.md) including [identity, provenance and purchases](phase-vi-b-02.md) and the acquired size correction above |
| Care | [01–11](phase-vi-b-04.md) |
| Health | [01–04 and 06–07](phase-vi-b-04.md), [05 and 08](phase-vi-b-01.md) |
| Lifecycle | [01–02](phase-vi-b-05.md) |
| Workflows | [01–03](phase-vi-b-05.md) |
| Research and intelligence | [02–06](phase-vi-b-06.md) including [evidence filtering](phase-vi-b-01.md) |
| Products and recipes | [01 and 10](phase-vi-b-01.md), [02–04](phase-vi-b-02.md), [05–09](phase-vi-b-08.md) |
| Media | [01](phase-vi-b-01.md), [02 and 04–12](phase-vi-b-07.md). B-MED-03 has local checks only. |

Hosted ChatGPT file delivery remains pending. Use synthetic files with a disposable authorized connection before claiming certification. Existing limits on historical evidence, authority decisions, complex transfers, public disclosure and paid actions still apply. No existing permission is expanded.

## Verification and recovery

The local SDK discovered 522 tools and verified 1,039 patterns in JavaScript and Python. The disposable database passed acquired pot, records and media checks. Browser approval and native correction round-tripped through REST and MCP. Both the live baseline `36b2698` and previous main `a5d5396` passed relational tests after candidate writes.

Use the disposable integration database and the acquired pot, records and media checks. Set `VIB_BROWSER=1` for the acquired pot test against a local production build on port 3105. Review stale previews, role loss, conflicting receipts, foreign links, unknown values, shared plants, exact retries and unchanged care history. Rehearse earlier releases against the resulting records.

Deploy through Application Updates after verifying recovery and running preflight. This release needs no schema, database privilege or controller change. Retain the previous Phase II images. The supported recovery path removes the new tools while preserving committed records and audit history. Older interfaces lack the linked size safeguards. Avoid changing these sizes after rollback.

| Area | Total | Applicable | Full | Limited | Partial | Missing | Unverified | Excluded | N/A | Strict | Practical | Partial % | Missing % | Unverified % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| All | 500 | 415 | 46 | 352 | 16 | 0 | 1 | 78 | 7 | 11.1% | 95.9% | 3.9% | 0.0% | 0.2% |
