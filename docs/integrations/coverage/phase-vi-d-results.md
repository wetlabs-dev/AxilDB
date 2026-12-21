# Phase VI-D · Local certification · December 21, 2026

The source baseline is `e096bd7` and the observed ready application is `e7a04a4`. The release commit containing this report is the candidate. Use its full Git object ID to match the Linux assessment, image inventory and release checks. The scope is [local gates](phase-vi-d-certification.md) with synthetic records. **All hosted ChatGPT checks remain pending by owner direction**, including tool refresh, authorization, revocation, binary presentation and download. No live grants, files or collection records were used. No compatibility claim extends to a hosted client.

## Upgrade notes

Use Application Updates with a fresh verified recovery copy. Review the exact target and allow downtime for the release and recovery images. No new migrations, grants, services or controller installation. The rehearsal option is for tests only. If a review spans this change, request a fresh preview for any changed summary or warning. Reconcile an interrupted commit with its original authorization, request and key before creating a new request.

- Retrieving earlier decisions or receipts for watering corrections and definition schedules requires current manager authority. Starting a Workflow treatment plan and recording a regimen require current Workflow membership, including on replay.
- Standalone external treatment records and preparations no longer infer a condition from the nearest matching category. Batch quantities are explicitly labeled. Use the reviewed linked path for intentional attribution. Existing historical links are unchanged.
- Duplicate JSON members, malformed UTF-8 and conflicting body and header idempotency keys are rejected. Omit duplicate values when building a request. Discovery names, versions and default grants stay unchanged.

## What the evidence covers

[Inventory](inventory.json), [capability records](capabilities/) and [compatibility snapshots](compatibility.md) distinguish contract coverage from full native feature equivalence. [Historical results](validation.md) use earlier revisions.

| Area | Total | Applicable | Full | Limited | Partial | Missing | Unverified | Excluded | N/A | Strict | Practical | Partial % | Missing % | Unverified % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| All | 500 | 415 | 46 | 353 | 15 | 0 | 1 | 78 | 7 | 11.1% | 96.1% | 3.6% | 0.0% | 0.2% |

## Journey evidence

The [journey descriptions](scenarios.md) include historical limitations. This matrix identifies the local paths exercised, with suite suffixes for `scripts/check-integrations-*.ts`. Protocol suites use `scripts/check-protocols-*.ts` and permission groups use `scripts/check-permission-groups.ts`. It combines independently seeded journeys and component checks. Only the browser suites exercise real confirmation screens. Other approvals are simulated in the fixture database. No physical care is inferred from approval.

| Journey | Verification | Fixtures |
|---|---|---|
| A | Acquisition, purchase and acquired pot correction | records, acquired-pot |
| B | Identity review, correction and merge dependencies | records, administration |
| C | Location hierarchy, moves, destination and transfer scope | administration, relational |
| D | One accession’s override and competing temporary settings | impact, husbandry |
| E | Definition-wide cadence, stale page and role downgrade | impact |
| F | Actual care, quiet dates, missed work and concurrent replay | calendar, obligations, workflows |
| G | Combined inspection, reported findings and evidence scope | health, obligations |
| H | Conditions, quarantine and follow-up | health, therapy |
| I | Standalone preparation for 68 targets and a separate selected and omitted regimen fixture | workflows, therapy, protocols-api |
| J | Outcomes, corrections, void and retained original records | therapy, protocols-api |
| K | Draft, simulate, publish and enroll | designer, campaigns, protocols-api |
| L | Concurrent stages, independent progression and cancellation | campaigns, protocols-db |
| M | Repot queue, physical attestation and substrate assignment | husbandry, care-browser |
| N | Propagation, child identity and ancestry correction | lifecycle, botanical, workflow-browser |
| O | Bloom dates, sport evidence and reversion | botanical, lifecycle |
| P | Product preservation, recipe lifecycle and versioned mixes | parity, formula, treatment-formulas, mixes, relational |
| Q | Report evidence, research, feedback and watch scheduling | reports, research, feedback, monitoring |
| R | Synthetic upload, moderation, captions and retrieval | uploads, media, gallery |
| S | Report scope, generation, queue recovery and verified local bytes | documents, media, exports |
| T | Handoff, access restrictions and revocation | handoffs, media |
| U | Original watering retained with attributed date correction | calendar, intelligence |
| V | Filtered accessions, permission intersections and pagination | intelligence, contracts |
| W | Narrow grants and moved resources | db, ui, relational |
| X | Interrupted transaction and exact receipt retry | workflows, contracts, protocols-db |
| Y | Revocation and loss of current authority | ui, db, impact, therapy, protocols-api |
| Z | Future permission denial and no implicit expansion | check-permission-groups, compatibility |

## Reproduction

Run only on disposable storage with pinned Node 22.24.0 and `npm ci`. Local runs use macOS 27.0.1 arm64, PostgreSQL 16, SDK 1.32.2 and Chrome. Use the fixture scripts’ synthetic data and generated UUIDs. IDs and timestamps vary. The HTTP harness binds to IPv4 loopback, uses the exported Next route handlers and a synthetic HTTPS origin for application links. It tests the official streaming SDK with JSON responses. Browser tests use a separate local Next server. Hosted routing, TLS and proprietary clients remain outside this evidence.


### Local procedure

Use an isolated checkout with no production configuration. Run these Bash blocks in sequence. Keep the logs private. Use only newly produced logs from successful processes for the evidence index. A failed run invalidates its log even if some requests succeeded. Recreate the fixture on retry. The test-only request limits let the synthetic sweep finish. Rate limiting is tested separately in the database suite.

```bash
set -eo pipefail
out=$(mktemp -d)
npm ci
npm run prisma:generate
AXILDB_CERTIFY_HTTP=1 AXILDB_CERTIFY_PAIR=1 PROTOCOL_SCALE=1 bash scripts/check-protocol-upgrade.sh >"$out/vic-d-protocol.log" 2>&1
export DATABASE_URL=postgresql://postgres:integration-test@127.0.0.1:55445/axildb_integrations
docker run -d --rm --name axil-vic-fixture -p 127.0.0.1:55445:5432 -e POSTGRES_PASSWORD=integration-test -e POSTGRES_DB=axildb_integrations postgres:16-alpine
for x in {1..35}; do docker exec axil-vic-fixture pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done
node_modules/.bin/prisma migrate deploy
node scripts/oauth/provision.mjs
( echo "BEGIN; CREATE ROLE axil_app LOGIN PASSWORD 'integration-test'; CREATE ROLE axil_worker LOGIN PASSWORD 'integration-test'; CREATE ROLE axil_migrate LOGIN; CREATE ROLE axil_backup LOGIN;"; sed 's/ON DATABASE axildb /ON DATABASE axildb_integrations /g' docker/phase2/roles.sql; cat scripts/deployment-agent/cadence-reader.sql; echo 'COMMIT;' )|docker exec -i axil-vic-fixture psql -qX -v ON_ERROR_STOP=1 -U postgres -d axildb_integrations
export DATABASE_URL=postgresql://axil_app:integration-test@127.0.0.1:55445/axildb_integrations NEXT_PUBLIC_APP_URL=http://localhost:3105 NEXT_TELEMETRY_DISABLED=1
export AXILDB_CERTIFY_HTTP=1 AXILDB_INTEGRATION_INCOMING_RATE_LIMIT=100000 AXILDB_INTEGRATION_USER_RATE_LIMIT=10000 AXILDB_INTEGRATION_CLIENT_RATE_LIMIT=10000 VIB_TIMER=1
logs=()
for suite in monitoring db invalid impact therapy workflows relational administration records intelligence botanical media parity acquired-pot calendar campaigns contracts core designer documents exports feedback formula gallery handoffs health husbandry lifecycle mixes obligations personal-day preferences reports research treatment-formulas uploads; do
  pair=0
  case "$suite" in workflows|relational|intelligence|botanical|media|db) pair=1;; esac
  log="$out/vid-$suite.log"
  AXILDB_CERTIFY_PAIR=$pair node --import tsx "scripts/check-integrations-$suite.ts" >"$log" 2>&1
  logs+=("$log")
done
node scripts/check-integrations-evidence.mjs "${logs[@]}" "$out/vic-d-protocol.log" >"$out/evidence.csv"
DATABASE_URL=postgresql://postgres:integration-test@127.0.0.1:55445/axildb_integrations AXILDB_RECOVERY_FIXTURE=axil-vic-fixture node scripts/check-integrations-recovery.mjs
npm run check:upgrade-notifications
docker stop axil-vic-fixture
```

On a second fresh fixture using the same setup, run Next on port 3105 with the local application role. Run the following in a separate shell from the same checkout. Stop the test server and fixture afterward.

```bash
set -e
export DATABASE_URL=postgresql://axil_app:integration-test@127.0.0.1:55445/axildb_integrations NEXT_PUBLIC_APP_URL=http://localhost:3105 NEXT_TELEMETRY_DISABLED=1
export VIB_BROWSER=1 AXILDB_CERTIFY_HTTP=1
for suite in monitoring ui care-browser workflow-browser core-browser uploads acquired-pot records administration; do
  node --import tsx "scripts/check-integrations-$suite.ts"
done
```

Additional verification included a separate empty database for Quiet Days, comparisons against pre-release code, and checks from the repository root.

```bash
set -eo pipefail
(
export DATABASE_URL=postgresql://postgres:integration-test@127.0.0.1:55487/axildb_test
docker run --rm -d --name axil-vid-quiet -p 127.0.0.1:55487:5432 -e POSTGRES_PASSWORD=integration-test -e POSTGRES_DB=axildb_test postgres:16-alpine
trap 'docker stop axil-vid-quiet' EXIT
for x in {1..35}; do docker exec axil-vid-quiet pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done
node_modules/.bin/prisma migrate deploy
node --import tsx scripts/check-quiet-days-db.ts
)
for pass in 1 2; do npm run integrations:inventory; node --import tsx scripts/check-integration-coverage.ts --write; git hash-object docs/integrations/coverage/*.{md,json} > "$out"/vid-generated-$pass; done; diff "$out"/vid-generated-1 "$out"/vid-generated-2
node --import tsx scripts/check-integrations-compatibility.ts
npm run check:integration-coverage
node --import tsx scripts/check-integration-coverage.ts
node --import tsx scripts/check-permission-groups.ts
npm run check:typography
npm run check:security
npm run check:timezone
python3 -B -m unittest discover -s scripts/deployment-agent -p 'test_*release.py'
npm run lint:integrations
node_modules/.bin/tsc --noEmit --incremental false
npm run check:integrations
NODE_OPTIONS='--max-old-space-size=2048' npm run build
```

## Local results and review boundaries

The [sanitized operation index](phase-vi-d-evidence.csv) records one passing example and one unexpected-field rejection per operation per transport. All 523 operations have all four entries. Request prefixes identify fixture responses within these logs. They are not credentials or production identifiers. Count only successful processes. An earlier parallel run interfered with scheduling and request limits. The affected tests were rerun sequentially, with monitoring on an empty fixture. The SDK rejected invalid arguments by tool name. An unavailable tool or internal failure cannot satisfy that assertion.

| Successful loopback calls | Samples | Median (ms) | p95 (ms) | Largest body (bytes) |
|---|---:|---:|---:|---:|
| REST | 1,487 | 43 | 135 | 4,000,125 |
| MCP | 1,366 | 35 | 75 | 8,000,494 |

The harness measures through response body consumption. Initialization and discovery are separate checks. The 30-second request limit held and the deliberate stalled body timed out. Paired calls reuse the exact idempotency key on writes. Independently generated timestamps are checked separately in campaign and insight reads. PDF comparisons verify both hashes before normalizing creation stamps and document identifiers. Semantic tests cover specific boundary cases, permissions, attribution and persistence. This index alone does not establish identical effects for every possible combination of arguments and roles.

### Workflow service measurements

Each row reports the first observation for that size and 20 warm measurements, with distinct keys for 100-member previews. The database and process remain running between sizes. RSS is the process high-water mark. Query maxima include the first observation. Each queue read was independently limited to two revision fetches.

| Plants | Operation | First (ms) | Warm p50 (ms) | Warm p95 (ms) | Max queries | Bytes | Peak RSS (KiB) |
|---:|---|---:|---:|---:|---:|---:|---:|
| 150 | preview | 51 | 26 | 29 | 23 | 85124 | 230736 |
| 150 | queue | 64 | 43 | 45 | 29 | 122503 | 259840 |
| 500 | preview | 37 | 31 | 34 | 23 | 85124 | 262720 |
| 500 | queue | 123 | 137 | 143 | 32 | 409573 | 316400 |
| 1000 | preview | 42 | 35 | 39 | 23 | 85124 | 317088 |
| 1000 | queue | 281 | 402 | 432 | 37 | 819673 | 388704 |
| 5000 | preview | 51 | 29 | 31 | 23 | 85124 | 388704 |
| 5000 | queue | 692 | 606 | 624 | 69 | 4119673 | 877696 |

The same run paged through 5,101 tied history rows during an append. Recovery covered the migration hold, retained signing keys, revoked credentials, rejected stale reviews, preserved replay protection and a simulated month of catch-up without inferring care. Both earlier source revisions passed the Workflow integration fixture on a candidate-written database. These are synthetic service measurements. Production traffic, every possible data distribution and cold machine startup remain unmeasured.

### Review and deployment

Independent read-only reviewers examined authorization and attribution, contract evidence and documentation, and upgrade and recovery safeguards. Findings led to the fixes above, exact retry keys, separate timestamp checks, strict SDK error assertions, malformed input coverage and per-request query limits. The reviewed upgrade test checks the actual revision embedded in each image. Worker execution is exercised separately in the native Phase II job. The local browser suites covered monitoring, permissions and consent, care, Workflows, core access, uploads, acquired pot size, records and administration.

Use the candidate commit and the corresponding GitHub Actions runs to verify release evidence. Require both the stock security assessment with `web_axildb=true` and the separate cross-version rehearsal. Match the checkout SHA in the latter to the release, since the validation-only branch supplies its own job definition. Preserve the assessment inventory, digests, SBOMs, scanner outputs and exception review. No security exception is granted here.

```bash
python3 -B scripts/check-workflow-discovery.py --baseline e096bd7e3dbf22904b374d54c9f7eb17ad77f683
python3 -B scripts/check-workflow-discovery.py --baseline e7a04a41ad5d3954b48ed1f1f887f5688ff0cc33
# On a disposable Linux amd64 host with stamped release and recovery images
sudo -n env AXILDB_WORKFLOW_REHEARSAL="$(git rev-parse HEAD)" python3 -IB scripts/deployment-agent/web_rehearsal.py --current-amd64 e7a04a41ad5d3954b48ed1f1f887f5688ff0cc33
```

This release records bounded local evidence. Hosted checks, including the one unverified file-delivery capability, are deferred. The 15 partial capabilities, restrictions in the 353 limited capabilities and intentional exclusions remain documented. The journey matrix combines fixtures and does not establish a continuous hosted session for each journey. Do not infer blanket native parity or independent sign-off for untested scenarios.
