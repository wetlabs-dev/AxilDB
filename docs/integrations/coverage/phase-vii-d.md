# Phase VII-D · Combined search, photo handoffs and personal care digests

All ten permissions start disabled. Grant each required operation and its dependencies in the selected collection. REST and MCP use the same checks. Existing connections keep their existing rights.

## Find records across the collection

Call `account.permissions.explain` for `collection.search` with `searchKinds` to check the source permissions. Search using `collectionId`, a literal substring in `q` and an ordered list of distinct `kinds`. Use `ACCESSION` for accession codes, add `DEFINITION` for local botanical names and aliases, or choose `TREATMENT`, `TREATMENT_PRODUCT`, `FERTILIZER_RECIPE`, `FERTILIZER_PRODUCT`, `SUBSTRATE_RECIPE` or `SUBSTRATE_COMPONENT`. The query requires access to every requested source. Location and record restrictions apply to accessions. Other sources require collection-wide access.

Use each result’s kind and ID to open it. Status and instance type filter accessions only. Pages default to 25 results with a maximum of 50. Repeat the same inputs with the returned cursor until exhausted. Access and records can change between pages. Private notes, global references, application history, tags, purchases and location trees are outside this search.

## Attach one photo

Use `media.upload.bloom.request` with the accession’s `plantInstanceId` and its `bloomEventId`, or `media.upload.definition.request` with `plantDefinitionId`. Include the collection ID and a fresh idempotency key. Existing accession requests still use `media.upload.request`.

Open the returned private link in AxilDB as the requesting user within 15 minutes. Verify the target and select one local image. The signed-in handoff requires MFA and fresh authorization. Attaching a definition photo leaves the selected type photo unchanged. No URL fetching or direct file transfer through MCP is enabled.

Use the same family’s `.status` operation with collection ID and request ID. Distinguish pending selection, submission and moderation. Check status for up to seven days. Use `.withdraw` with those IDs and an idempotency key to cancel a pending request. Withdrawal cannot remove an uploaded photo. The three families share the ten-pending-request limit.

## Choose what goes into a care digest

Call `care.notifications.attention.read` with the collection ID. Use `topic`, `offset` and `limit` to narrow the results. A Gardener or Manager needs MFA and the collection’s source permissions. Collections above 5,000 active accessions are excluded. The queue is calculated in your account timezone. “Included” describes schedule and filter eligibility. Actual delivery depends on verification, device availability, the daily send window and previous delivery claims.

Use `care.notifications.delivery.preview` with collection ID, topic, channel (`email` or `push`), enabled flag, reason and a new idempotency key. Include `occurrenceId` to change one exact dated task. Omitting it changes that topic for this collection, including future tasks. Review in AxilDB before calling `care.notifications.delivery.commit` with the collection ID, preview ID and a new key. Reuse a key only for an identical retry.

Treatment steps take precedence, followed by Workflow tasks, health or pest checks and quarantine reviews, then routine care. The topic identifiers are `TREATMENT`, `WORKFLOW`, `MONITORING` and `ROUTINE`. Each channel has separate topic and occurrence exclusions. To restore delivery, enable both levels and the account channel. A rescheduled item has a new identity. Its previous exclusion no longer applies. These private filters leave care records, daily limits, critical and conflict warnings, Quiet Days, direct reminders and existing subscriptions unchanged. They do not create additional delivery times.

## Verification

Use the [search](../../../scripts/check-integrations-search.ts), [upload](../../../scripts/check-integrations-uploads.ts) and [digest](../../../scripts/check-integrations-attention.ts) fixtures for REST and MCP. The digest fixture uses the restricted worker and in-memory delivery. The browser upload fixture uses synthetic files and simulates moderation. Hosted ChatGPT certification remains pending. The existing schema, grants, reminder worker and web update path support this release. See [coverage counts](metrics.md) for the distinction between limited scope and full coverage.

| All | 504 | 418 | 46 | 371 | 0 | 0 | 1 | 79 | 7 | 11.0% | 99.8% | 0.0% | 0.0% | 0.2% |
