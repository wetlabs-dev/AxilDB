# Phase VI-A validation record

> Phase VI-A baseline · `6224b9a`. See the [Phase VI-B release ledger](phase-vi-b-01.md) for subsequent fixes and outstanding limits.

Assessed at source revision `6224b9a` with Node 22.24.0, npm 11.20.0, locked local dependencies and PostgreSQL 16 in temporary Docker fixtures. Synthetic users, private collections, scopes, records, local OAuth and restricted database roles only. No existing grant or live data was used. Tests below exercised selected flows. Most individual field and exclusion judgments in the [inventory](README.md) come from source inspection.

## Reproduction and observed results

Before editing, `gh api user --jq .login` and `npm ping --fetch-retries=0` succeeded with approved network access. `git ls-remote origin refs/heads/main` returned `6224b9a`. Public `GET https://app.axildb.com/api/health/ready` reported `ready` at `645d4d1`. This was the only production check.

Use a clean checkout and disposable local dependencies. Never point these tests at a shared database. They alter policy, create private fixture records and simulate revocation. Require an unused local port, no ambient deployment credentials and a throwaway database. The following reproduces the isolated setup. Stop on setup failure. Run the suites separately so a failure cannot be hidden by a later pass.

```sh
docker run -d --rm --name axil-via-fixture -p 127.0.0.1:55445:5432 \
  -e POSTGRES_PASSWORD=integration-test -e POSTGRES_DB=axildb_integrations postgres:16-alpine
export DATABASE_URL=postgresql://postgres:integration-test@127.0.0.1:55445/axildb_integrations
export NEXT_PUBLIC_APP_URL=http://localhost:3105 NEXT_TELEMETRY_DISABLED=1
docker exec axil-via-fixture pg_isready -h 127.0.0.1 -U postgres
node_modules/.bin/prisma migrate deploy
node scripts/oauth/provision.mjs
```

Wait for PostgreSQL readiness before migrations. The role name and password above are local test values. The following table lists exact suffixes used with `node --import tsx scripts/check-<suffix>.ts`.

| Suffix | Executed evidence |
|---|---|
| `integrations`, `permission-groups` | Passed registry, invalid scopes, body limits, default denial, group uniqueness, role and presentation checks. Synthetic grouping through 500 operations. |
| `integrations-db` | Passed discovery and compilation of 183 SDK tools and 295 patterns in JavaScript and Python. The original ten reads had paired invocation checks. A compilable schema can still omit fields. |
| `integrations-workflows` | Passed authorization, role changes, cross-collection denial, concurrent retry and one shared preparation of two teaspoons in two US gallons linked to 68 applications with unknown individual amounts. |
| `integrations-relational`, `integrations-botanical` | Passed direct and reviewed movement, dependent recipes, lineage, lifecycle, idempotency and scoped parity cases. |
| `integrations-intelligence` | Passed ten reports, permissions, reminders, schedule inheritance, repotting, acquisition, correction and retries. Original watering date retained and due date recalculated. |
| `integrations-media` | Passed local media, artifacts and sharing fixture. Template listing and hosted rendering require separate evidence. |
| `protocols`, `treatments` | Passed domain validation including progression, conditional gates, timing, parameter bounds and mixed allocations. |
| `protocols-api` | First run failed with P1000 because the fixture lacked the worker login. Provisioned the restricted roles and cadence reads using the role block in [check-protocol-upgrade.sh](../../../scripts/check-protocol-upgrade.sh), with the fixture password above. Reran `DATABASE_URL=postgresql://axil_app:integration-test@127.0.0.1:55445/axildb_integrations node --import tsx scripts/check-protocols-api.ts` successfully. Included exact membership, withdrawn permission, changed product expiry, reviewed campaign and retries. Repeated as part of the isolated upgrade below. |

## Focused checks that failed

`node --import tsx scripts/check-integrations-parity.ts` **exited nonzero**. The [test](../../../scripts/check-integrations-parity.ts) compares generated authenticated OpenAPI and actual MCP discovery through the SDK against registry IDs, route selection, top-level fields, titles, grants and declared dependencies. All 183 routes and names matched. Existing grants denied a synthetic operation even after the simulated client maximum was raised. The final assertion reports four operation IDs. It remains a failing regression test until the product defects are fixed.

| Operation | Direct observation | Interpretation |
|---|---|---|
| `products.create` | REST exposed collectionId, fields, idempotencyKey, kind and name. MCP discovery returned no input properties. | Discovery defect. REST succeeded and explicit SDK arguments replayed the stored result. |
| `products.update` | Same issue with id and expectedUpdatedAt also absent from discovery. | Explicit SDK replay also matched. Fresh SDK execution for every product variant remains unproven. |
| `documents.templates.read` | Authorized request produced REST 500 and MCP tool error. Existing label options fail the output validator. | Map value to format in the service. See B-MED-01. |
| `recipes.update` | After an authorized REST treatment recipe update omitting category and sourceUrls, a direct database read showed MECHANICAL changed to OTHER and one source URL became an empty list. | Confirmed data loss in a synthetic record. Both transports use the same parser. No claim of observed production losses. |

B-HLT-05 has different evidence. Read [the actual approval form](../../../app/account/integrations/review/%5Bid%5D/page.tsx), [preparation handling](../../../lib/integrations/preparation.ts) and [the protocol fixture](../../../scripts/check-protocols-api.ts). The required statement asserts unknown quantities while the contract permits measurements. The fixture verifies 125.5 mL and unknown separately. This is a confirmed wording conflict. No false attestation was made on a live record.

## Browser and OAuth

With `node_modules/.bin/next dev -H 127.0.0.1 -p 3105` running against the fixture, `node --import tsx scripts/check-permission-ui.ts` and `node --import tsx scripts/check-integrations-ui.ts` passed in a browser. Covered nine groups, responsive selection and review, consent, CSRF rejection, revocation, care, movement and consolidation. `npm run check:oauth -- --start-service` passed actual local provider discovery, PKCE, consent, password and session login, tokens, refresh, replay, restart, rotation and SDK checks. Shut down the test servers before the independent upgrade.

The original OAuth restore harness names another container and references the obsolete `invalidate_external_credentials` symbol. The first adapted run encountered ImportError. The following temporary substitution exercised the current helper against the dedicated fixture without modifying the installed script.

```sh
sed 's/axildb-mcp-validation/axil-via-fixture/g;s/invalidate_external_credentials/invalidate_restored_credentials/g;s/))`],{stdio/), True)`],{stdio/' scripts/oauth/check-recovery.mjs | node --input-type=module
```

Passed real dump and restore, key preservation, external credential invalidation and restricted grants. This result concerns the adapted invocation. The [Phase VI-C recovery fixture](compatibility.md) supersedes that temporary command.

## Recovery and operational limits

After stopping the dedicated fixture with `docker stop axil-via-fixture`, `bash scripts/check-protocol-upgrade.sh` passed on isolated pinned PostgreSQL 16.16. Existing interrupted and completed records retained provenance. The restore invalidated a still-current approval but kept committed receipts. Worker holds and leases prevented premature execution. A month of simulated downtime advanced 28 accessions in bounded batches without inventing care. This exercised the protocol migration and supported restore logic on test records, not an entire production host rollback.

`node --import tsx scripts/check-protocol-scale.ts` ran separately on the role-restricted `protocol_scale` fixture. The first schema-only copy left `protocol_review_epoch` unpopulated (55000). A fresh copy with `REFRESH MATERIALIZED VIEW protocol_review_epoch` passed. For a clean combined reproduction use `PROTOCOL_SCALE=1 bash scripts/check-protocol-upgrade.sh`. Single local samples follow.

| Plants | Enrollments | Queue ms | Queue queries | Preview ms |
|---:|---:|---:|---:|---:|
| 150 | 180 | 66 | 29 | 51 |
| 500 | 600 | 126 | 32 | 38 |
| 1,000 | 1,200 | 279 | 36 | 43 |
| 5,000 | 6,000 | 719 | 68 | 48 |

Preview used 23 queries at each scale. One worker batch of 25 at the largest scale took 281 ms. Local care preview and commit took 55 and 111 ms at ten targets, 67 and 346 ms at fifty. Movement took 56 and 129 ms at ten, 147 and 442 ms at fifty. This evidence supports bounded batching. It does not establish a production latency guarantee, concurrent throughput or equivalent large-media performance.

## Repository validation

- `npm run integrations:inventory` and `npm run check:integration-coverage` regenerate and verify the route inventory. `node --import tsx scripts/check-integration-coverage.ts --write` and the same command without `--write` generate and verify the semantic indexes. Both pairs passed. Against a temporary copy of the guides the semantic check passed an unchanged control and rejected eight deliberate defects, one at a time. These were a duplicate capability, invalid classification, nonexistent operation, missing exclusion rationale, dangling finding, stale metrics, broken document path and drifted registry inventory.
- `npm run docs:check` has no package script. The companion checker validates relative document targets and evidence paths, not remote URLs or anchor text. No change to the generated user manual.
- `npm run lint:integrations` and `npm run check:typography` passed. TypeScript passed with `node_modules/.bin/tsc --noEmit --incremental false`. Production build passed with `NEXT_PUBLIC_APP_URL=https://axildb.example.test npm run build` and the synthetic database URL. Generated 101 pages. The build generated its own OAuth registry snapshot, which was returned to the checked-in version afterward.

No hosted ChatGPT or Dot refresh, live authorization, deployment, real-world measurement, image scan or production recovery was performed. Earlier owner-reported discovery is historical evidence. No dependency, image or runtime contract changed.
