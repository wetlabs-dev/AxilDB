# Wishlist Watch · implementation and validation

**Local feature candidate, 22 December 2026. Release blocked.** See [the current validation status](#current-validation-status). The worker, application, integrations, reminders and additive database changes are implemented. Monitoring, manual paid requests and email start disabled. The Watch budget starts at zero. Three separately authorized synthetic requests were submitted to OpenAI. No production deployment, purchase, message to an actual recipient or Git push was performed.

## Provenance

The dedicated `codex/feature-work` worktree started at `e096bd7e3dbf22904b374d54c9f7eb17ad77f683`. It was fast-forwarded to the observed remote main at **`32e132fea698b88dfcd81be2be083e6839decff2`** before the final checks, including Phase VI-D. The original longitudinal worktree was kept separate. The [native candidate](#native-amd64-evidence) is a single local commit on this revision. The original input fingerprint `af217501830fd19a5a7d9ddd44adf20ab74aee32` is the first 40 hexadecimal digits of the SHA-256 of the sorted JSON file-hash manifest, used only for disposable images. It is not a release commit. The standalone provider test and final documentation followed the image build. The subsequent TypeScript check and local production build covered the new test. The [VI-D report](../integrations/coverage/phase-vi-d-results.md) identifies `e7a04a41ad5d3954b48ed1f1f887f5688ff0cc33` as the last observed ready application. I used its source for the recovery fixture. Production state was not queried.

## How the feature works

- The [existing worker](../../scripts/process-ai-curator.ts) drains bounded polls and tries one submission alongside Curator. An eligible target is due initially, then by default three calendar days after a successful check. Settings and target overrides accept 1–90 days. A pending, failed, blocked or budget-limited check cannot advance the success clock. Bounded groups rotate through existing URLs, including sold-out variants. Known sellers, aliases and preferences inform replacement searches. Broad discovery runs initially, on its own default nine-day schedule and when no leads remain.
- [Seller sightings](../../lib/wishlist-watch/listings.ts) stores meaningful changes as PlantObservation records. A scoped WatchListing identifies a canonical URL and option, tracks checks separately and points to current evidence. An unchanged recheck refreshes verification without duplicating history. Existing observations can remain URL-less. Manual source, seller, prices and individual historical rows are preserved. A stale listing or unresolved match cannot promote an acquisition or change its price cap.
- [Validation](../../lib/wishlist-watch/domain.ts) checks structured fields, direct product-page evidence, purchase state, identity, cultivar and requested specimen condition. Uncertain evidence is ineligible. Decimal comparisons distinguish at-target from within-maximum. The default respects the acquisition USD price. Shipping-inclusive comparison requires explicit free or confirmed same-currency shipping. Unknown shipping is shown separately. Foreign amounts are retained without conversion. No browser checkout or direct server fetch of a retailer URL occurs.
- The Wishlist, sidebar, API and digest use the same live qualification rules. WatchReceipt is personal and event-specific. Unchanged offers stay reviewed, while a verified restock or newly qualifying price can create a new event. Access loss, fulfillment, changed criteria, stock loss or expiry can hide an opportunity without destroying its observation. Evidence expires after the revisit interval plus twelve hours from submission. The badge refreshes on navigation, focus and periodic checks.
- The [reminders worker](../../scripts/send-reminders.ts) groups qualifying events by plant for each verified recipient. Account preferences control frequency, local time, event types and price bands. The send path rechecks eligibility, membership and preferences. An uncertain send is quarantined. A confirmed delivery does not mark the offer read. SMTP cannot guarantee exactly-once delivery across a lost acknowledgement.
- See the [operating guide](README.md) for settings, limitations and recovery, the [integration assessment](../integrations/coverage/wishlist-watch.md) for REST and MCP and the [persistent checklist](checklist.md) for the assignment. No package, lockfile, service, container topology or provider SDK dependency was added. Both existing workers must be rebuilt.

## Provider and spending evidence

The [adapter](../../lib/wishlist-watch/provider.ts) uses HTTPS Responses requests, hosted web search, a strict JSON schema, background mode, nonstreaming output, default service tier and an explicit completion window. The allowlist contains GPT-6 Luna and GPT-6.1 Terra. The [background guide](https://developers.openai.com/api/docs/guides/background) and [pricing](https://developers.openai.com/api/docs/pricing) describe two-hour and eight-hour windows and 30% and 40% token discounts respectively. The default is eight hours. Soonest is an explicit full-price choice. The [search tool](https://developers.openai.com/api/docs/guides/tools-web-search) is separately metered. No unsupported request is silently retried at another price. The test project accepted the combined Luna request. Terra and the two-hour window remain untested on that project. Temporary provider retention requires explicit opt-in even with storage disabled.

WatchJob's active target key, expiring lease, remote handle and locked reservation protect against concurrent submissions. Settlement writes one WISHLIST_WATCH usage event. Outstanding reservations cross UTC month boundaries. The initial estimate conservatively uses undiscounted long-context rates and the tool cap. The local ledger counts the entire reservation when usage is missing and applies a token discount only with matching response metadata. A missing submission acknowledgement keeps the hold for review. Raw retailer pages, account credentials, photos, private notes, recipient addresses, internal object identifiers and price limits are excluded from research requests. Public fields must still be reviewed before enabling research. The app checks source actions and excerpt consistency but relies on the provider's interpretation of the product page.

**Cost evidence.** One synthetic Luna response used 1,000 simulated input tokens including 100 cached, 100 output tokens and two tool calls. The eight-hour fixture estimated USD 0.020085 rounded up to a microdollar, including USD 0.02 for tools. The default preflight reservation is about USD 0.3149. These figures belong to the offline fixtures.

### Live provider check

On 21 December 2026 at 18:47 UTC, after the owner confirmed a dedicated unused project and enforced USD 0.50 ceiling, the [bounded probe](README.md#single-provider-check) made one POST for *Hoya carnosa* in the United States. It used the provider code in local tree `1fc9a1c30b132573b7a6afc7c76475cc311744a6`, an estimated USD 0.1725 hold, a maximum of four hosted calls and 6,000 output tokens. It used no collection data or application credentials. The console limit was owner-attested. The probe cannot inspect it independently.

OpenAI accepted the request with HTTP 200 and returned a queued response for GPT-6 Luna on Standard. Subsequent GETs recovered the same response ID. The queued metadata did not echo the requested eight-hour window. **Retrieval unresolved.** The last successful read reported queued. The monitor stopped on HTTP 404. At 21:44 UTC on 21 December, repeated GETs for the same project-bound ID again returned HTTP 404. Read-only monitoring resumed with a 15-minute interval while unavailable, bounded by the original window and polling margin. The monitor ended at 03:00 UTC on 22 December. A final read at 03:00:41 UTC returned HTTP 404. No terminal result was saved. The dedicated project dashboard for 16–22 December UTC showed zero requests, tokens and web searches and USD 0.00 spent after the window. Execution and final billing remain unconfirmed.

The retained HTTP log contains 56 successful reads and 24 HTTP 404 responses. The probe binds retrieval to the original project, request body and receipt. The [OpenAI background guide](https://developers.openai.com/api/docs/guides/background) explicitly supports temporary retrieval with `store: false`. The [data controls guide](https://developers.openai.com/api/docs/guides/your-data) gives a roughly ten-minute figure for the default window. It gives no equivalent guarantee there for the eight-hour window. A missed retrieval during the disconnect is possible. The evidence cannot distinguish it from a provider-side issue. Preserve the receipt and reservation. Ask provider support privately whether the response completed, when it became unavailable and whether any usage was metered. Never send the project key. On 22 December at 03:20 UTC the provider accepted one separately authorized second test. The project settings showed an enforced USD 0.50 limit and USD 0.00 reported spend. The local monitor matched the project and original receipt, reserved USD 0.345 in aggregate and preserved the first attempt. The second test uses the same synthetic request, a separate exclusive attempt file, private request IDs, two-minute GET polling and no resubmission. The initial response and the first GET at 03:22 UTC matched Luna and Standard without a window echo. Both were pending. All 56 scheduled GETs through 05:12 UTC succeeded and reported pending. At 05:14 UTC, 114 minutes after acceptance, the same response returned HTTP 404. The longest interval from submission to the first 404 was 120.492 seconds between consecutive responses. All 191 scheduled GETs from 05:14 through 11:34 UTC returned 404, including seven after the requested eight-hour window. The longest interval across all scheduled responses was 120.522 seconds. The monitor stopped without a terminal result or a second POST in this run. Final project spend has not been verified. A diagnostic GET confirmed `invalid_request_error` with no code or explanation beyond the missing response. The second test reproduces loss of retrieval without a connectivity gap. It does not prove expiry, cancellation, execution or billing. A private unsent support draft and the request identifiers are in the ignored test directory. On 22 December at 19:43 UTC, after the owner replenished API credits, a third separately authorized submission with the identical request body returned HTTP 200 and pending status. The first GET succeeded. The three estimated reservations total USD 0.5175 against the revised cumulative USD 0.75 ceiling. The project limit stayed at USD 0.50. No further submission is authorized.

A separate offline replay on the native VM used the committed provider adapter and worker with a synthetic queued response. The first GET encountered a simulated network interruption. After a fresh database client resumed the job, the second GET returned HTTP 404. The job entered UNCERTAIN with reason EXPIRED, retained the same response ID, active target and full reservation, and stayed idle on the next wake. There was no duplicate submission, additional spending, success timestamp or unread receipt. A separate in-memory regression in `security-artifacts/watch/second-provider-test/verify-missing.ts` exercised the shared deferred poller with a synthetic 404 at 114 minutes for Curator, collection briefings and image checks. Each made one GET, deferred the next read, retained the reservation, active key and provider reference, and entered REVIEW after the simulated age exceeded 12 hours. No delivery callback or POST occurred. This test used simulated persistence. Watch differs by holding the job immediately on a missing response. EXPIRED is the adapter’s classification of a missing response. It does not establish why the actual provider returned 404. The generated fixture and log are retained on the VM under `~/axildb/candidate/security-artifacts/queued-retrieval.ts` and `~/axildb/logs/queued-retrieval`.

 At 21:47 UTC, the dedicated project’s Usage dashboard for 15–21 December UTC showed zero requests, tokens and web searches across all sources. Spend displayed USD 0.00 against USD 0.50. These interim figures cannot establish whether the job ran or whether a charge will post later. The requested window extends into 22 December UTC. Include both UTC dates when reconciling. Structured results, relevant sources and discounted billing remain unverified. Do not resubmit. Local receipts are private and excluded from the repository.

### Expanded background processing

The [operating guide](README.md#other-background-ai-work) maps the provider call sites and exclusions. The [offline regression](../../scripts/check-deferred-ai.ts) used six simulated background submissions, seven reads and two safety screenings. A separate simulated manual refresh tested redaction, truncation and restore holds before initial submission and retry. The spend regression measures the increase over existing fixture costs. It checked that deleting the plant and usage events retained the charge without counting it twice. A mismatched handle, a crash during settlement and two competing readers produced one usage event after recovery. Other cases included a lost acknowledgement, stale botanical context, changing Watch timestamps, a zero budget, shared briefing privacy, independent consent, caption edits and replacement image bytes. The [restricted-role test](../../scripts/check-watch-restricted.ts) exercised both Curator and automatic briefing results on the upgraded database. The [rendered settings](examples/deferred.png) were inspected in Chromium. Saving Curator settings preserved the Watch budget. No live photo, briefing or general Curator request was authorized or made.

## Acceptance and review

All 26 scenario groups passed locally with synthetic data. The [offline suite](../../scripts/check-wishlist-watch.ts), [browser suite](../../scripts/check-wishlist-watch-ui.ts), [integration fixture](../../scripts/check-integrations-watch.ts) and [restricted-role recovery](../../scripts/check-watch-recovery.py) establish different parts of the result.

| Scenarios | Result observed |
| --- | --- |
| A, B, C | Initial discovery, calendar boundary and a deferred request with later polling and completion. |
| D, E | Distinct monthly ledger, concurrent hold protection, exhaustion and subsequent recovery. |
| F, G, H | Prior listings, sold-out to stocked transition, broader discovery and zero-hit searches. |
| I, J | Equal and above thresholds, alternate currencies, known and unknown shipping. |
| K, L | Contradictory botanical and tissue-culture results suppressed. |
| M, N, O, P | Offer details and badge, individual and bulk review, persistent dismissal after an unchanged check. |
| Q, R, S, T | Loss of stock, expiry, changed cap and fulfilled target removed invalid events. |
| U, V, W, X | Consolidation, duplicate prevention, invalidation at send, independent account state and uncertain delivery handling. |
| Y | Interrupted polling resumed, uncertain submissions remained reserved, restricted restore disabled outbound work. |
| Z | Scope, grant, MFA, personal data, approval, URL and request validation through REST and MCP. |

The independent read-only review led to changes in authorization rechecks, approval binding, preservation of concurrent edits, seller rotation, source evidence, controller packaging and retry limits. Regression cases include a pot measurement mistaken for price, a conflicting CAD suffix, a blocked seller alongside healthy offers, a search with no hits and a daily watch spanning five eight-hour responses. All 15 leads in that last case were checked once and the worker became idle. The final synthetic eligibility reads across two members and a nonmember with 31 historical rows per plant took 10, 15, 33 and 135 ms at 10, 50, 150 and 501 plants respectively. A second-page Playwright action reviewed all 21 eligible events, and the 501-event database check rejected stale and cross-account snapshots while preserving prior delivery state. These are individual local measurements.

## Rendered evidence

Chromium exercised the actual Next.js application with synthetic accounts, including badge changes, a manual URL save, monitor changes, budget and preference saves, and loss of MFA. The test checked horizontal overflow and browser errors. The unavailable-provider label is expected with the API key removed. Standalone mode was emulated. Physical devices, external mail clients and assistive technologies were not certified.

- [Empty Wishlist](examples/empty.png), [three offers and badge](examples/wishlist.png), [expanded evidence](examples/expanded.png), [after dismissal](examples/dismissed.png)
- [Dark](examples/dark.png), [tablet](examples/tablet.png), [mobile](examples/mobile.png), [standalone system theme](examples/pwa-system.png)
- [Historical stock and URLs](examples/seller.png), [mobile Seller sightings](examples/seller-mobile.png), [monitoring](examples/monitoring.png)
- [Budget and worker diagnostics](examples/budget.png), [account preferences](examples/preferences.png)
- [Desktop digest](examples/digest.png), [mobile digest](examples/digest-mobile.png), [long names and currencies](examples/digest-long.png), [HTML](examples/digest.html), [plain text](examples/digest.txt), [alternate HTML](examples/digest-long.html)

The digest examples contain synthetic shop domains and loopback review links. Safe fixtures exercised multiple plants and offers, absent sizes, unknown shipping, opt-out and retry. No SMTP recipient was contacted.

## Verification record

Node 22.24.0 and npm 11.20.0 were used locally. Strict TypeScript, the production Next.js build (101 static pages), the integration lint command and targeted Watch lint passed. Baseline source copies initially appeared in the compiler glob. They were moved into a private temporary directory and the original project check passed without exclusions. The final local build regenerated the OAuth permission list from active operations. This generated file is included in the tested snapshot.

The typography, Wishlist, AI Curator, Curator responses, job history and inheritance suites passed. Integration inventory, semantic coverage, registry compatibility, relational checks and integration unit tests passed. The deployment-agent suite ran 108 tests with one Linux-root-only skip on macOS. The isolated Linux controller run subsequently passed all eight maintenance tests, including that case. The separate restricted-role fixture applied all three migrations, retried without duplicate effects, retained history through dump and restore, and checked suppression of outbound activity. The disposable Phase II project checked delayed startup, UID/GID 10001, capability drop, no-new-privileges, media writes, read-only paths, secret scopes, hold behavior in all six workers, OAuth signing state and internal readiness.

The inventory contains 533 operations and 504 capabilities. Ten new default-denied permissions and two additive existing contract changes were reviewed. Real loopback HTTP covered the 13-operation Watch fixture, the four research operations, the 78-operation administration suite including the collection Watch cases, and invalid-input rejections across all 533 operations on both transports. This does not recertify every prior positive case. Hosted MCP delivery remains untested. Approval, manager authority, MFA, grant revocation and client ceilings are checked separately. Server budget controls, provider credentials and financial reconciliation remain private.

### Reproduction

Use disposable databases and synthetic accounts only. Keep OPENAI_API_KEY empty and EMAIL_DELIVERY_MODE set to log. Generate Prisma Client first. The acquisition suite requires an empty migrated database named watch_test_ followed by digits on 127.0.0.1 port 55445. The integration and browser suites require a separate migrated axildb_integrations database on the same loopback port. The browser fixture changes global settings inside its database. Use the [VI-D local fixture setup](../integrations/coverage/phase-vi-d-results.md) for REST and MCP.

```sh
npm run prisma:generate
npm run check:typography
npm run check:wishlist
npm run check:ai-curator
npm run integrations:inventory
npm run check:integration-coverage
node --import tsx scripts/check-integration-coverage.ts
node --import tsx scripts/check-integrations-compatibility.ts
npm run check:integrations
npm run lint:integrations
npm run check:deployment-agent
npx tsc --noEmit --incremental false
npm run build
```

```sh
export OPENAI_API_KEY='' EMAIL_DELIVERY_MODE=log
DATABASE_URL="$WATCH_TEST_DATABASE_URL" node --import tsx scripts/check-wishlist-watch.ts
python3 -B scripts/check-watch-recovery.py
export DATABASE_URL="$INTEGRATION_FIXTURE_DATABASE_URL"
export AXILDB_EXTERNAL_API_ENABLED=true AXILDB_MCP_ENABLED=true AXILDB_OAUTH_REGISTRATION_ENABLED=true
export NEXT_PUBLIC_APP_URL=http://localhost:3105
npm run check:integrations:relational
AXILDB_CERTIFY_HTTP=1 node --import tsx scripts/check-integrations-watch.ts
AXILDB_CERTIFY_HTTP=1 node --import tsx scripts/check-integrations-invalid.ts
# Start Next.js on 127.0.0.1 port 3105 in a separate terminal with the same fixture environment.
node --import tsx scripts/check-wishlist-watch-ui.ts
```

### Runtime and recovery evidence

The three pinned migrations are [Wishlist Watch](../../prisma/migrations/20261221180000_wishlist_watch/migration.sql), [recovery](../../prisma/migrations/20261221193000_watch_recovery/migration.sql) and [deferred AI](../../prisma/migrations/20261221210000_deferred_ai/migration.sql). The controller validates exact blobs, checksums and ownership, displays the SQL for owner review, applies it with restricted grants and verifies the 167-table result. A Watch transition requires a reviewed 163-table Workflow baseline or an already migrated retry. The previous application must boot on the additive schema. Image rollback retains that schema. The restore procedure quarantines uncertain charges and deliveries, invalidates stale evidence and requires an explicit opt-in before resumption.

Before the additional deferred work, with the original local image fingerprint in AXILDB_WORKFLOW_REHEARSAL, both `python3 -B scripts/deployment-agent/phase2.py` and `python3 -B scripts/deployment-agent/web_rehearsal.py --watch` passed. The latter used a disposable 163-table baseline, created a backup, upgraded the restored copy to 166 tables, started the candidate and previous application, then repeated on the upgraded copy without applying DDL twice. OAuth state and the source fixture remained intact. This exercised the shared migration and recovery functions. It did not exercise native owner approval through a running hardened Updates installation.

Original local Linux ARM64 Docker image digests, listed as SHA-256, follow. The worker input inventory SHA-256 is `79218437b2f429553d7160df66a312e5ca8c74e43916203a6352c7dda878d9c1`.

| Stage | Candidate | Recovery |
| --- | --- | --- |
| Runner | `705229462f227012edb7955056b68c672f2be168f14feadbc3c3ffc6546b8ae6` | `5efb586ba7496312503e75c5c991c8c20cecac884fb9567bcc0be5d48fbfc8a6` |
| Worker | `0c7eab008840cf020fe41ed8279ca3e0e1caed2a21e1a036d4f82335595627b7` | `d9e96ebd4261b7a12260752e46776726d8e0e52ad26c219c40002abd0a138976` |
| Backup | `97f2a1fa1a58edf6e031f9aff3ba3802ce56abc0358ce8a2e5607ff341bdb691` | `1b65171722570601af53afe56323d3c19780a013834e61f8f6398aa3925e908c` |
| Builder | `b417fd67a638c538657ff7aea7ef157f1bc32dcbb80b0949080a07fb2373bf31` | `aa24ffb03f3a3fdc64c5b7509e4f85344bedbf9b9c6d930efc988565082c331e` |

The initial cached-image assessment at `security-artifacts/watch/scan-1797876390` reported 15 advisory/package matches across busybox, busybox-binsh and ssl_client at r32. Those images are unsuitable for reuse. Refreshed builds installed 1.37.0-r35. The final `npm run security:scan` used a temporary Git index to include new sources, a refreshed advisory database and all eight images above. It reported zero package/advisory candidates and zero execution failures. The npm audits, dependency tree, Trivy reports, CycloneDX SBOMs, exception review and secret scan are retained locally under `security-artifacts/watch/scan-1797877956`. No finding was suppressed or new exception accepted. Local build logs, the actual input hashes, worker bundle inventory and tests are in `security-artifacts/watch/bulk`. These artifacts are intentionally outside the release tree.

### Expanded candidate verified on Linux ARM64

The local image input fingerprint is `aa232227fa8ccbcb982790e083f853dc6bc5e61a`. The 1,822-file hash manifest, build and rehearsal logs, digests and worker input inventory are retained under `security-artifacts/watch/latest`. The inventory SHA-256 is `a27c028b1c89c5eea4aea16a13b5d2046d5cf65e56185bf4035578e2f5e5502b`. The application source matches the snapshot. Only documentation was updated after capture.

| Stage | Candidate SHA-256 |
| --- | --- |
| Runner | `acd13e3ac152220626a8792d034d4684346ee1e969181f2072292c010bd04cae` |
| Worker | `7e0fa28c1fe818e8d4787545e802b65f8a0cdbc8770fcfc98fc6b5b2a920dff3` |
| Backup | `3239d41a1f4bbe2a2ccbc87ce0009f9b0166254860e4f503ce119fa189d17ec5` |
| Builder | `420e82bd928780ddef378122391f740b6d08a97d02287342e5613354f06263ae` |
| Worker bundles | `5eb8874f971aac70d816fa75859ff0fc74936412b3f61149ac3b9f942f2bf287` |

The updated Phase II isolation rehearsal and `web_rehearsal.py --watch` passed against the recovery images above. The disposable 163-table database upgraded to 167 tables, the previous application started, and the subsequent retry preserved the schema and OAuth state. The Linux controller test passed with two identical package hashes. The repeated security scan examined source, runner, worker, backup and builder for the candidate and the four recovery images. It refreshed advisory data and recorded zero advisory candidates and zero execution failures. Reports, exception review, dependency inventory and SBOMs are under `security-artifacts/watch/scan-1797880944`. No exceptions were added. The worker bundle inventory and image digest are recorded separately.

Independent review identified legacy photo settings that blocked the new model, lost spend after deletion, briefing privacy and restore checks, and limits absent from the hardened environment. The reviewer confirmed the fixes and documented limits on a second pass. The offline test, integration, UI and separate database recovery logs are in `security-artifacts/watch/deferred`. These results do not certify native amd64 or the installed Updates interface.

### Native amd64 evidence

The feature branch has one local commit, `64d0314f250ef6aee0e2b0a475f0d18f7e01c70e`, on parent `32e132fea698b88dfcd81be2be083e6839decff2`. Production was not accessed. The recovery input is the previously documented ready revision `e7a04a41ad5d3954b48ed1f1f887f5688ff0cc33`. The tested candidate retains the locked environment example and the baseline OAuth registry file. The build regenerates active permissions. The legacy photo configuration is handled in code. No deployment guard was relaxed.

Native x86-64 Ubuntu 26.04.1 on the isolated development VM ran Docker 29.1.3, Compose 2.40.3, Buildx 0.30.1, Node 22.24.0 and npm 11.20.0. Both builds passed. The direct TypeScript check, Prisma generation, Curator, Wishlist, integration unit, integration coverage, integration lint, typography, npm toolchain, security and synthetic Watch and deferred processing suites passed. The disposable database verified 163 → 167 tables, retry, restricted worker operation, backup, restore and outbound quarantine. The previously missing Phase I history fixture passed with the two pinned Git records. Root-owned retention and controller fixtures passed inside a networkless container. The controller rejected a group-writable test tree. Repeating with a private umask passed and the committed review archive matched both fixture packages at SHA-256 `b0687888f4b0e6fe09aaaba4e0d9ff6da63b38c925e51931b12102b9f4bedffa`. No controller was installed.

| Native SHA-256 | Candidate | Recovery |
| --- | --- | --- |
| builder | `04942fcfe377db57deb9fe2144f78ac364f11811d9572392ccf2fdf06a2cf406` | `7103a0ffeb772fbcd0bc906c883066a417dcaf65eaf7975873578b0f153500a7` |
| runner | `e99e5e0116a7a92c22ad779aa9e5ba4565735f57f9333d11ef04544ef45a9270` | `78c34ee7d733989c1af89cfa697bd10948639a1980776c13049e72fc7f1fbe30` |
| bundles | `1232c820204110c1361ad4201dc418a82f96549f2e46c2bed32d9a6a7725225d` | `078a3afa134b40098e077f0373ff55a8a4ff36fce59784d30a51f9288d4d930e` |
| worker | `baa938f291bce54093986abaeaf08969f78028e98f4c4eec496ccd5314d68a2b` | `0dffefb87901cb545e5b5423d15b615ab55d6c944b76c9a8f80beae3775d3ec4` |
| backup | `f7a69fe0057e1a0e84072d032034a93536ef96a2fc4c936b901b257198c7b534` | `26ead916ddfb3b3462c8ff8a56daa9dffc9b7970d9b962efdccade8d5e333f0c` |
| Worker input inventory | `a27c028b1c89c5eea4aea16a13b5d2046d5cf65e56185bf4035578e2f5e5502b` | `67e5efc84739c3aa3f91052ab8a84d63e65c78fb102c0cbe03f7233ef940435a` |

The refreshed scan covered the exact candidate checkout, both sets of runner, worker, backup and builder images, and the refreshed PostgreSQL image. Zero package/advisory candidates and zero execution failures. The separate bundle images are inventoried above. The private evidence directory `security-artifacts/watch/native-64d0314` contains the reports, dependency inventory, SBOMs, exception review and worker inventories. No exception was added.

Native preflight recognized the three migrations after moving temporary files from a 7.6 GiB RAM filesystem to disk. The first non-root restore could not read the private backup and the separate Phase II rehearsal stopped at restored app startup. The first interactive owner run stopped at the Docker client and timed out. Both owner-run rehearsals passed on 21 December 2026 in a noninteractive session, using a disk-backed temporary directory. Phase II verified delayed PostgreSQL startup, role and network boundaries, internal readiness, signing state and media. The native web rehearsal used `--current-amd64` with the recorded baseline. It verified three migrations at 163 tables, restored the backup with PostgreSQL image `sha256:207579f62bbfe0b4999b3798bb567a50bd5fdfea9fb84a6c6c47b46082948f7a`, started the previous application on the upgraded database and retried at 167 tables with zero pending migrations. The source fixture and OAuth checks passed. No containers remained. See `logs/owner-results` in the native evidence directory. This tests the controller with simulated review. The real installed Updates interface and its owner approval still require a separate representative installation.

### Production baseline comparison

The owner reported that Application Updates showed **up to date** at `32e132fea698`. Git resolved this to `32e132fea698b88dfcd81be2be083e6839decff2`, the exact parent of the local candidate. This supersedes the previous recovery baseline for the release assessment. No production access was used. The new recovery images were built from that revision in isolation. The updated scan of source, both sets of four runtime and build images, and the replacement PostgreSQL image passed with zero advisory candidates and zero execution failures. Raw reports, SBOMs, worker manifests and image IDs are retained in `security-artifacts/watch/native-current-64d0314`. The candidate images above are unchanged.

| Recovery stage | Native SHA-256 |
| --- | --- |
| builder | `0ed8fd2073e7aca2867f191c430af9e646ff22a450a33d67cf1dd7d5c012f566` |
| runner | `55ea63b2dbdc79fbf3405de402ce699d653725a2eed9427cd78a72559638022c` |
| bundles | `43ba857c5e5ab42f4044d464dd209a5a377d8d6a649dd4632c87dffd8b0b43bc` |
| worker | `16ac6e9262fb3c66a532202c03847f9974709f52391e52465ce29bf1610e4be0` |
| backup | `4c7a3230b4069a00b7d9465a1a6aead39db05f49e87994bce19aa58593d59927` |
| Worker input inventory | `67e5efc84739c3aa3f91052ab8a84d63e65c78fb102c0cbe03f7233ef940435a` |

The owner-run native web rehearsal passed from this revision to `64d0314f250ef6aee0e2b0a475f0d18f7e01c70e`. The retained `logs/web-current` identifies both commits and all six runtime image digests. It verified the private backup and recovery database, owner-specific SQL review, three pending migrations at 163 tables, previous application startup, retry with zero pending at 167 tables, role boundaries, signing state, media and readiness. The installed Updates interface still requires separate owner validation.

On 22 December the isolated controller exchange also passed on native amd64 with all eight maintenance tests. The VM shell’s default umask of 0002 produced group-writable fixture directories and the controller rejected them. Running the fixture with the maintenance command’s own umask of 0022 passed without changing the guard. For a repeat rehearsal use the disk-backed fixture directory because the VM’s tmpfs is smaller than the required 24 GiB. The unprivileged repeat reached the 163-table review and verified the recovery image, then failed to read the restricted backup. The disposable services stopped. The privileged repeat subsequently passed from `32e132fea698` to `64d0314f250e` with three migrations at 163 tables and none at 167, recovery image verification, previous application startup, retry, role, signing, media and internal readiness checks. The VM log `~/axildb/logs/web-owner-repeat` has SHA-256 `25f74df3b30bef706aad150fc1e85eb3e2cdf0490058917d0538c8f242655cca`. The installed socket is inactive on `axildb-dev`. The production controller requires the guarded `web-axildb` installation and discovers GitHub main. A local-only candidate cannot pass installed discovery on this VM.

### Browser approval boundary

The local production-mode web application displayed the three actual SQL files on the Updates page. The test verified their full text against the files on disk. The candidate and baseline have identical Updates component and API route code. Chromium checks at 390 and 1280 pixels showed all three risk notices without horizontal page overflow. On mobile, long migration paths can wrap within words. The browser test rejected a foreign origin, a regular member and a server administrator without verified MFA. Confirmation stayed disabled for the wrong revision. The exact candidate prefix and SQL approval allowed submission to an authenticated Unix socket fixture, which verified the actor, candidate and review digest and deliberately returned HTTP 409 without executing an upgrade. The synthetic fixture, checks and screenshots are under `security-artifacts/watch/updates`. This check and the native rehearsal establish the UI and controller boundaries separately. An installed end-to-end owner check is still required.

The offline `security-artifacts/watch/updates/check-release-local.sh` used a disposable bare origin and cache with baseline `32e132fea698` and candidate `64d0314f250e`. The controller’s check handler fetched the temporary main ref and accepted exactly one new commit. The review handler returned all three pinned migrations. Apply rejected a different actor, changed configuration, expired ticket, replay and changed release. Exactly one valid approval reached the simulated deployment boundary. Host runtime, database and image probes were simulated in this test. No production refs or controller settings changed. The installed reconciliation path also checks the public production health URL. It cannot certify this local build on the development VM.

### Controller exchange evidence

The [separately trusted controller package](../../scripts/deployment-agent/workflow_maintenance.py) adds a Watch generation after the legacy-retirement controller. The existing 149-table installer is not the upgrade procedure for a running 163-table installation. The package pins all three SQL files, roles, the Watch module and two release modules. It leaves the application, bridge, guard, units and database in place. It refuses controller exchange and controller rollback on partial Watch columns, Watch relations, migration history drift or an upgraded 167-table installation. A previous **application** can still run on the additive schema.

[The Linux test](../../scripts/check-watch-controller.py) produced two identical fixture archives, compared prior files with `6d691920b242dcfa90038312fafa3bd99d365a4d`, rejected changes in each controller payload file, imported the staged controller, exercised atomic directory exchange and restored the prior controller after simulated readiness failure. It ran in a networkless read-only ARM64 container with no Docker socket or host mounts. Service control and probes were simulated. The database fixture separately exercised the pre-migration, partial and fully upgraded checks against PostgreSQL. The latest logs are in `security-artifacts/watch/latest/linux-verify.log` and `security-artifacts/watch/deferred/recovery2.log`.

The fixture archive is disposable. Trusted packaging reads committed inputs only. After independent review, the packaging entry point is `python3 -IB scripts/deployment-agent/workflow_maintenance.py package-watch OUTPUT`. The archive must have an independently verified checksum and owner authorization. The app cannot install this prerequisite itself. No host installation or privileged action has been performed. See the [assignment evidence map](traceability.md).

## Remaining gates

1. The [fifth live response](#fifth-provider-test) verified one product. See [aggregate billing reconciliation](#aggregate-billing-reconciliation) for the observed discounted rate and attribution limits. See the [current validation status](#current-validation-status) for evidence and unverified billing details.
2. The web rehearsal passed against the owner-confirmed revision. Check for drift before release. Rebuild and revalidate if either input changes.
3. The deployment controller is separately trusted. The candidate contains the prerequisite controller extension. The existing controller cannot acquire new privileged behavior from an application payload. Keep routine rejection and the production hold intact. Before release, a reviewed, supported controller path must be available and an owner must verify backup and recovery, approve the displayed migration and downtime, and validate the entire Updates interface on a representative installation. No manual VM workaround is proposed.
4. Reconfirm access and production recovery evidence before any separately authorized deployment. No production installation, backup, mail or provider configuration was changed.

## Credit protection follow-up

The uncommitted credit changes postdate the earlier candidate. Earlier release evidence does not certify them. Run `node --import tsx scripts/check-ai-credits.ts` on a fresh disposable migrated axildb_deferred_test database at 127.0.0.1 port 55445 with no provider key. The test simulates provider and notification delivery. A local browser check exercised required confirmation, resume and recovery of one legacy job. No production backlog was changed.

## Fertilizer and catalog follow-up

The current candidate adds `20261222160000_curator_catalog_read`. This migration adds no tables. It grants the worker read access to selected scope and ingredient columns and retires old photo blockers. Earlier candidate digests and native release rehearsals do not cover these inputs.

The disposable database upgrade, retry, restricted account and restore check is `python3 -B scripts/check-watch-recovery.py`. For `node --import tsx scripts/check-fertilizer-dependency.ts` use an isolated migrated axildb_deferred_test database at 127.0.0.1 port 55445, Phase II worker privileges, a disposable worker login with the same local fixture password and no provider key. This test uses simulated responses. Browser checks used a synthetic administrator, a blocked proposal and a mixed catalog workflow. No production data was used.

## Native repeat for 6738a90

On 22 December 2026 the isolated Ubuntu amd64 VM tested `6738a9061bf59ea8568cb4930ac50042f6f0d655` against `32e132fea698b88dfcd81be2be083e6839decff2`. The separate VM checkout is `~/axildb/test-6738a90/source`. Local ignored evidence is under `security-artifacts/watch/native-6738a90/`. The five images used the previously reviewed Alpine runtime refresh. The worker input inventory SHA-256 is `bfbe0a082d33bcbcc9ddf47a30fa55accf6cc172daad2680b592aa167e45cc55`.

Native TypeScript, Curator, linked guides, cadence, completeness, Magic Fill, credit protection, restricted fertilizer approval, typography, integration coverage, 13 web release tests and eight controller tests passed. The migration fixture verified selective retirement of old image blockers and restored outbound quarantine. The initial unprivileged Phase II restore failed on private media permissions. The owner-run repeat passed Phase II isolation, recovery, role checks, OAuth signing state, media and internal readiness. The web rehearsal reviewed four migrations at 163 tables, started the prior app on the upgraded database, then retried at 167 tables with zero pending migrations. The owner log SHA-256 is `c24382d8465ce2ecdb55827169c89193bafe0c56eda8da43b7c96fa803707638`. The VM’s shallow clone lacked earlier discovery history. A separate local offline check on the development computer confirmed release eligibility, four SQL files and single-use approval with actor, configuration, expiry and stale-release rejection. Installed production discovery remains untested.

**Release blocked.** The refreshed source and nine-image assessment returned exit 1 with zero scanner failures. Trivy flagged Koa 3.3.0 in both runners and builders and promzard 3.0.1 in both builders. npm also flagged Hono, postcss-selector-parser and the parent init-package-json dependency. See `scan/assessment.json`, raw reports and SBOMs. No exception was applied. A disposable VM experiment updated Koa to 3.3.1, Hono to 4.13.28 and postcss-selector-parser to 7.1.8 and removed init-package-json from a build-only npm copy. The two experimental lockfiles passed npm audit and Trivy. Integrity and build checks passed, but this removes npm init support. These inputs were never applied to the candidate or deployed. A reviewed security change, exact image rebuilds, new scans and renewed rehearsals are required before release.

### Dependency remediation on 22 December 2026

Local security revision `8d2a571` follows `6738a90`. Both image sets use the reviewed dependency inputs, including Koa 3.3.1, Hono 4.13.28 and postcss-selector-parser 7.1.8. The restricted build copy of npm excludes init-package-json and promzard. It supports installation and builds but omits project initialization. Recovery keeps application sources at `32e132fea698` with the verified dependency overlay. On axildb-dev, the original baseline images remain under axil-before-security and the rehearsal aliases point to the patched recovery images.

The refreshed native source, runner, worker, backup and builder pairs and PostgreSQL scan returned zero candidates and zero execution failures. This supersedes the earlier native scan for these inputs only. The separate ARM64 documentation build passed its smoke test and automated gate. Its raw assessment lists 831 medium and 46 low candidates with no fixed versions reported. No new exceptions were accepted. Retain the separate assessment for review.

Native controller reproducibility, restricted database migration and restore, TypeScript, typography, integration coverage, Curator, cadence and fertilizer checks passed. Local production build and relational checks passed. Production correctly rejected HTTP consent on localhost. The isolated development server passed the OAuth browser and official MCP SDK tests over loopback. Private artifacts in `security-artifacts/watch/native-8d2a571/` include scan reports, SBOMs, image IDs, both input inventories and regression logs.

Both privileged native rehearsals passed. The web rehearsal advanced from 163 tables with four pending migrations to 167 with none pending. The previous application started against the additive schema. Retry preserved the restored database and OAuth state. Isolated role, signing, media and readiness checks passed. See owner.log in the private evidence directory.

Release remains blocked pending review of the trusted updater change and remaining acceptance gates. No production changes.

### Security review of 8d2a571

Independent read-only review found no blocking defect in the change. The three dependency files are bound by Git object, mode and SHA-256. Approval includes the reviewed inputs, actor, target and host state. The controller checks both image sets. The application lock changed only Koa and Hono. The separate build-tool lock removed initialization dependencies and updated the selector parser. New versions use the npm registry with SHA-512 integrity.

The reviewer identified a gap in the mocked rebuild test. The supplemental private pair-review.py check passed with the real transition and input preparation against the baseline and target Git objects. It verified the recovery revision and dependency source, unchanged package manifest, dispatch of pair and image checks and rejection of the pre-refresh target. Docker execution and scanning were mocked in that check and covered separately by the native rehearsal and scans. The supplemental check is outside CI. This source review does not attest to the installed controller.

The ARM64 documentation image `sha256:3aa43fd0f45585cd0196b30fead0ca9bc64949c55c54335325567e081b3bf7e1` is a build tool outside the runtime and recovery service sets. The 877 package matches represent 292 advisory IDs, including 43 absent from the prior documentation inventory. None matched the scan’s known-exploited catalog. Seven FFmpeg libraries account for 532 matches. No fixed version was reported. The private docs-review.csv records each match, inventory comparison and package mapping.

A network-disabled Chromium screenshot with read-only filesystem, dropped capabilities and no new privileges succeeded. At sampling time, mapped files belonged to ten flagged packages covering 16 advisory IDs, including glibc conversion advisories CVE-2026-146837 and CVE-2026-146838. Mapping does not demonstrate affected code execution. A single sample cannot exclude other paths. The image defaults to UID 0. Keep it isolated from secrets, production data and untrusted browsing. The installation phase needs registry access and differs from the offline browser test. Prioritize a smaller Chromium-only image and non-root testing at the next tooling refresh. Review weekly and rescan on fixes. No waiver, suppression or risk acceptance was applied.

### Third synthetic provider test

Submitted at 19:43:30.969 UTC on 22 December 2026. The 21:41:42 poll was pending. At 21:43:42.554 the same response was retrievable with HTTP 200 and completed. Actual completion time within that interval is unknown. GPT-6 Luna matched and reported 33,326 input and 1,733 output tokens and five searches. The local estimate was USD 0.0542. The provider echoed the default tier but did not echo the requested completion window. Neither the discount nor final charges are confirmed. Broad search was reported, but no direct product evidence host passed the validation checks. Keep positive listing verification and previous request reconciliation open. No retry was submitted.

### Dashboard reconciliation and minimum rating

Owner-provided project reports for 16–22 December show one Responses completion matching all 35,059 tokens and USD 0.01 total displayed project spend. The report shows one web search request while the receipt counts five tool calls. The counts have different labels and neither provides itemized prices. The reports do not attribute the earlier failures or establish a discount. Preserve conservative reservations and the original usage evidence.

The minimum rating and schedule preview passed the synthetic PostgreSQL Watch checks and production-build browser fixture on 22 December. The four-star preview counted two of three plants and 16 checks per 30 days with one five-day interval and one three-day interval. Five stars selected one. The browser verified persistence across a Curator settings save. Desktop and mobile captures are in the private rating-ui evidence folder. Queue cancellation, manual bypass, preserved stale-listing expiration, usage sampling, bounds and missing-history cases passed. TypeScript, production build, typography, regenerated integration inventory and coverage checks passed. The earlier native rehearsal predates these changes.

### Task-specific models and rating review

The fifth migration, `20261222220000_task_models`, adds a nullable JSON column to the existing global service settings. The updater binds the new migration, schema and manual to their Git objects. The migration and restricted role fixture verified the unchanged 167-table target, rejected partial installation, and exercised retry and recovery. Thirteen web controller tests and eight Linux controller exchange tests passed.

Synthetic project discovery covered loading, refresh, empty and failed responses, a disappearing saved model, partial availability and changes between display and validation. The local production browser fixture saved a Terra cadence override while leaving the service on Luna. Expired MFA and revoked administrator privileges prevented subsequent writes. Desktop and mobile evidence is retained privately under security-artifacts/watch/task-models. No live catalog or paid research was required for this run.

The independent review identified status mismatches below the rating threshold, legacy fertilizer approval failure, model capability and price ordering, preview tool pricing, fixed image reservations, and save errors. The fixes use separate manual and scheduled eligibility, protect legacy recipe approval, compare reviewed model capabilities and rates, account for image reservations per model and redirect failed validation to the settings page. Deferred tests covered model changes during polling and a Terra image request with Luna selected before settlement. The fertilizer fixture verified deferred follow-up after legacy settings were corrected. REST and MCP parity passed for 13 operations, including excluded targets. TypeScript, production build, typography, Magic Fill, Curator and integration inventory checks passed.

Native certification and the provider limitations above remain separate release gates.

## Current validation status

Local candidate `4453ea545b6ee8bf793dc54ce027afca7e390ec7` follows the feature and security commits on baseline `32e132fea698b88dfcd81be2be083e6839decff2`. The native Linux amd64 candidate built successfully. Recovery uses the same verified baseline archive, patched build inputs and Dockerfile as the preceding security assessment. The refreshed scan covered source, candidate and recovery runners, workers, backups and builders, and PostgreSQL. It reported zero advisory candidates and zero execution failures. Digests, worker inventories, raw logs and SBOMs are in the private task-models/new-native evidence folder. The separate documentation tooling advisories remain tracked.

The controller found the new revision eligible, required all five SQL files and rejected stale approvals. The isolated browser checked all five SQL texts at 390 and 1280 pixels and delivered the approval digest to a fixture incapable of deploying. The deployment-agent suite ran 109 tests with one platform skip. The Linux-only controller exchange passed in isolation. Integration contracts, compatibility, Wishlist and targeted lint checks passed. The default Next lint command exits at its first-run configuration prompt. No repository-wide lint pass is claimed.

The third live response contains five web-tool entries. Four completed and the last still reported searching. The three returned product URLs matched none of the three completed page opens. The provider opened Sundance’s shipping information but did not open its returned product URL. A separate manual check of the [public listing](https://sundanceorchids.com/shop/hoyas-dischidias-more/hoya-carnosa/) cannot supply missing provenance to the worker. Replaying the retained response in isolated PostgreSQL yielded PARTIAL, recorded usage once, released the hold and preserved the last successful check. No listings, observations or unread receipts were created. Repeating the poll found no outstanding job. The usage estimate is conservative and the aggregate dashboard cannot verify the discount, line items or earlier failures.

The revised sidebar scopes refreshed counts to the account and collection. TypeScript, typography, Wishlist, production build, rendered browser checks and the native model checks passed. The repository lint command prompts for setup. In isolated copies using the same Next.js strict preset, normalized diagnostics matched the baseline, including the existing link error in `app/splash/page.tsx` at line 163. The Linux controller correctly rejected group-writable fixture directories created under umask 0002. With umask 0022, all eight checks passed without changes to the guard.

On revision `4453ea5`, fresh local PostgreSQL runs of `scripts/check-wishlist-watch.ts` and `scripts/check-integrations-watch.ts` passed with synthetic data. The first checked inclusive four- and five-star thresholds, unrated inclusion by default, a queued item falling below threshold, stale unread expiration, manual requests, forecasts with and without usage, and cross-page review of 501 offers. The second exercised 13 REST and MCP operations, including status for an excluded plant and rejection of a stale approval. The browser fixture also verified that the four-star setting persisted after saving. These runs used no live research or external delivery. Private logs are under `task-models/new-native`.

Both privileged native rehearsals passed for `4453ea5` from `32e132fea698`. The log matched all six runtime digests (runner, worker and backup for candidate and recovery). The updater verified the recovery database and advanced from 163 tables with five pending migrations to 167 with none pending. Previous application startup, retry, role, signing state, media and internal readiness checks passed. The private log is in `task-models/new-native/owner.log`.

The fourth approved public Hoya test was accepted at 22:44 UTC on 22 December. It included a known public product URL. Four conservative reservations total USD 0.69 against the cumulative USD 0.75 limit. No billing conclusion follows from this reservation.

Separate builds of the committed controller archive on macOS and Linux amd64 produced SHA-256 `911f87ac14f91bdf6c6973438cfa98345173e5b87770489fb2d33a76e9f2338c`. The archives were compared without installation. Owner authorization and installed-host checks remain outstanding.

A read-only check on axildb-dev found no AxilDB systemd units, no /opt/axildb-web-v1 controller and no /etc/axildb-deploy/phase2-read-only marker. The isolated rehearsal on this host cannot itself establish installed-controller readiness. Verify the trusted controller separately on a representative hardened installation before release. No production change, outbound mail or Git push was made. The evidence updates after this revision are local documentation only.

### Fourth synthetic provider test and product verification correction

The last pending read was at 00:38 UTC on 23 December 2026. The monitor retrieved the completed response at 00:40 UTC, 116 minutes after submission. The model and standard tier matched. Usage was 34,900 input and 3,451 output tokens. Four completed web actions comprised one search and three page opens. The USD 0.045216 estimate is local. The response omitted the requested completion window and did not confirm any discounted charge.

The model marked its result complete and returned four product URLs. The recorded opens were for two other products and Sundance’s shipping policy. No action included a source list. None of the four returned product pages was corroborated, including the supplied Sundance lead. Replaying the saved response through the worker on a disposable database preserved the unverified lead and produced PARTIAL, zero new observations, zero verified listings and zero unread offers. The usage ledger settled once, a second poll found no work and the success clock did not advance. The live submission and replay used separate processes. No actual account data was involved.

After this result, the working tree prioritizes opening exact known URLs before search, budgets remaining opens for product pages, and asks the provider to leave shipping unknown when it requires a separate policy lookup. A PostgreSQL regression exercises a claimed in-stock result supported only by a shipping-page open. It checks observation count, current IDs, verification times and personal offer contents while allowing the retry schedule to change. The regression passed. The revised instructions have no live validation yet. The native rehearsal for `4453ea5` predates this correction.

Independent review identified a second case where a provider could mislabel the opened shipping policy itself as a product. Shared observation validation now excludes recognizable shipping, return, refund, privacy and terms policy paths from ingestion and personal qualification. This path check cannot classify every retailer page. The fixture covers a matching shipping URL, a mismatched product URL, encoded policy paths and a legitimate product slug ending in free-shipping. PostgreSQL, saved-response replay, TypeScript, typography, Wishlist, integration coverage and the isolated production build passed. No further paid call was submitted.

The follow-up PostgreSQL test inserted an existing shipping-policy record alongside two genuine fixture offers. The worker excluded that URL from its next research request. Both personal and delivery queries returned two offers. Neither digest format included the policy link, no receipt was created for it and its historical observation remained attached. Independent read-only review confirmed the fix. The production build, TypeScript, typography, Wishlist and integration coverage checks passed after the worker change.

### Native verification of the product-page correction

The local feature revision `681dddc30c2c9f4046936d3c7f5c146f2ce53d9e` was rehearsed against `32e132fea698b88dfcd81be2be083e6839decff2` on axildb-dev. The security assessment recorded that revision and returned zero advisory candidates and zero execution failures for the source and nine images. The eight controller checks and npm extraction integrity tests passed. The controller package hash matched the preceding reviewed build. The isolated browser verified the five SQL files, role, CSRF and MFA requirements, confirmation and approval delivery at two viewport widths. The controller rejected stale reuse.

Phase II and web updater rehearsals passed. All six candidate and recovery runtime image IDs matched. Preflight advanced from 163 tables with five migrations pending to 167 with none pending. Recovery database verification, startup of the previous application, retry, role, signing, media and internal readiness checks passed. Private evidence is under `product-verification/native`. The installed-controller prerequisite remains open. No production changes were made.

### Authenticated browser-to-controller exercise

The production build used temporary Unix sockets, an isolated PostgreSQL database, the authenticated agent handler, the Phase II bridge and SQLite job store. The controller discovered `681dddc` on a local test Git remote and validated the browser’s exact five-file migration approval. The test substituted installation state, guard location, readiness, schema and image checks. The deployment function deliberately stopped after the controller consumed the single-use approval. The test verified one failed job at PREFLIGHT, with no deployment. Evidence is in the private product-verification bridge logs.

The controller archive built from this commit is byte-identical to the reviewed archive. The maintenance entry point and installed handler require web-axildb. The real updater follows the fixed main branch. The bootstrap installer requires the older 149-table layout. Do not rename the dev VM, alter these guards or use the bootstrap on the 163-table baseline. The owner-run prerequisite review and post-installation validation are separate checks. No production contact occurred in this exercise.

### Owner-reported prerequisite review

On 23 December 2026 UTC the owner reported “Controller prerequisites checked. No changes made.” for the review-only procedure prepared for `681dddc`. The review path checks the host guard, installed files and service definitions, running revision and schema consistency, idle state and authenticated readiness. It compiles the replacement Python files and exits before staging or switching. The report does not certify a recovery point, installation of the replacement, its post-install verification, current remote release eligibility or authorization to deploy. The installed-host result was supplied by the owner. No production command was executed by the development agent.

### Fifth provider test

On 23 December 2026 the dedicated project accepted one revised synthetic request at 03:13 UTC. It remained pending at 05:15. A manual GET returned HTTP 200 and completed, and the monitor confirmed completion at 05:17. No additional submission occurred. The saved response reported 18,705 input and 1,858 output tokens and four completed web actions. It matched the requested model and standard tier. The eight-hour window was requested but not echoed. USD 0.0428 is an undiscounted local estimate. Cumulative reservations total USD 0.8625 against the USD 0.90 ceiling. No further submission is authorized.

The provider opened the [Sundance product page](https://sundanceorchids.com/shop/hoyas-dischidias-more/hoya-carnosa/) first, searched broadly and opened two additional pages. It returned one supported offer and marked coverage incomplete. Independent product-page inspection matched Hoya carnosa in a 4-inch pot at USD 12 with 18 in stock at inspection. Shipping remained unknown.

The isolated worker replay of that exact terminal response produced one verified historical observation against the seeded listing, one personal unread offer and one in-memory digest across two delivery cycles. The review action cleared the unread offer. A second worker poll produced no extra observation or usage charge in the local ledger. PARTIAL preserved the prior successful-check clock. No external email, production write or purchase occurred. Evidence is in the private fifth-provider-test directory.

### Aggregate billing reconciliation

After refresh, the dedicated project’s Usage view for 17–23 December 2026 UTC showed three default-tier responses with 86,931 input and 7,042 output tokens. The total of 93,973 matches tests three through five exactly. The fifth response accounted for the increase from 73,410. The Spend view showed USD 0.04 rounded, with a project budget indicator of 5.008158% of USD 0.75. The dashboard budget is distinct from the locally authorized cumulative reservation ceiling of USD 0.90.

The three responses reported 15,515 short cache writes and no cache hits. Applying the [published Luna rates](https://developers.openai.com/api/docs/pricing) at 60% of standard to 71,416 ordinary inputs, 15,515 short cache writes and 7,042 outputs yields USD 0.00428496, 0.001163625 and 0.0021126. The corresponding displayed lines were USD 0.0043, 0.0012 and 0.0021. Web search added USD 0.03. The sum of USD 0.037561185 matches the budget indicator exactly. This corroborates the eight-hour token discount in aggregate. The fifth test’s inferred share was USD 0.011758555 assuming one billed search. No invoice by response ID was visible. No separate usage for tests one or two appeared in these totals. Their execution remains unresolved.

The validation exposed a local estimation difference. The pre-correction estimator counted all hosted search actions, including product page opens, and did not separately price cache writes. Preserve conservative reservations and keep these distinct from billed spend.

### Pricing checkpoint

The corrected estimator replayed the three saved responses without network access. At unconfirmed-window standard rates it calculated USD 0.024327, 0.015345 and 0.012931. The first includes a second search still marked searching. Unknown or incomplete actions are conservatively counted. These estimates are distinct from the dashboard reconciliation above. Historical events were not rewritten.

Independent review identified a high cache-write premium and malformed usage risk. New holds allow for the 12-hour rate, giving USD 0.3645 for the four-call Luna fixture. Invalid, empty or excessive usage cannot settle Watch at zero. Offline pricing, both deferred worker and Wishlist PostgreSQL checks, TypeScript, typography, integration coverage and the local production build passed. This pricing revision still needs the native release checks and has not been deployed.
