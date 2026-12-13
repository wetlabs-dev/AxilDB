# Technical assessment · 13 December 2026

The December 13 review and CSV counted 133 production package matches across 125 IDs. Replacing the connector removes 22 matches on balance. The resulting evidence set has **111 matches across 104 distinct advisory IDs**, including one critical, 29 high, 46 medium, 18 low and 17 unknown. Severity is the scanner label. It does not establish an exploitable path.

## Production identities

Docker IDs below came from the VM. An index ID, platform manifest and a freshly built CI image are different evidence. Production preparation review `axilp28243cb10fe58fd95` recorded inventory SHA-256 `3a4258beb0c2631c71f9fb70432ea099c3682599a855bad5eb14f3b1293c0b2f`. The production assessment combines that image evidence, later host checks and the December connector scan. No new scan of the Ubuntu operating system was made.

| Live service | SHA-256 after the prefix | Critical / High / Medium / Low / Unknown |
|---|---|---|
| App and OAuth | `0784183a2cf9974c22232ce0df72fb60c143d65917ef4ee8251f03f3f0a21c77` | 0 / 0 / 0 / 0 / 0 |
| Reminders, image moderation, Curator, events, metrics | `8f7d3744627dcb13e2369323da47738222b1aceee46959bc2549c3944ebf5969` | 0 / 0 / 0 / 0 / 0 |
| Backup | `ef3b974ba71add9234b44f26f537a59231d4ab96f56c1cac988ac995f2eadb13` | 0 / 0 / 0 / 0 / 0 |
| PostgreSQL 16.16 Alpine 3.25 | `38fc304aa5b136f221507ef048367b45c83eb46f171b72bb944de128966a79d6` | 1 / 25 / 31 / 3 / 6 |
| Caddy 2.11.9 custom Phase I build | `2a7de8f9e32351d512041c76daddc545044051bc8b08dd67922bfa6115204bcd` | 0 / 1 / 2 / 0 / 0 |
| Cloudflared 2026.12.0 | `a6be94f4f1c8099e26560097c16155037e23764ac60c1bfb1274a1bf3a01a096` | 0 / 3 / 13 / 15 / 11 |

## Connector

The [official December release](https://github.com/cloudflare/cloudflared/releases/tag/2026.12.0) was the newest stable vendor tag observed. Linux amd64 manifest above, multi-platform index `sha256:cfe98613e211b393c5dd7dfd7adc4d302a16d87d7601b5f193edf343cc1e0254`. The November index `sha256:b94b96edf2c9c4360f8879c8580cfaa99077f19c849ec595ca2f711b27d4f344` selects amd64 manifest `sha256:bf723075c9a1a35e785bdcac0e8420f504e8074cc65784ed03300b8219aafadc`. Both amd64 images were pulled and run offline. The new image was also checked on the native VM. The executable in each is statically linked. No custom rebuild or package injection is justified.

| High match | Change and vendor evidence |
|---|---|
| [CVE-2026-136270](https://security-tracker.debian.org/tracker/CVE-2026-136270) | libc6 deb13u4 → deb13u5. Fixed at 2.41-12+deb13u6. The affected privileged execution scenario is unlikely for UID 65532. |
| [CVE-2026-107494](https://security-tracker.debian.org/tracker/CVE-2026-107494) and [CVE-2026-124709](https://security-tracker.debian.org/tracker/CVE-2026-124709) | libssl3t64 3.5.7 → 3.5.9. Debian fix 3.5.10-1~deb13u1. OpenSSL QUIC resource exhaustion. The presence of QUIC in a tunnel does not establish use of these shared libraries. |
| [CVE-2026-124851](https://security-tracker.debian.org/tracker/CVE-2026-124851) | libzstd1 no longer flagged. Debian fix 1.5.7+dfsg-1+deb13u1. |
| [CVE-2026-85091](https://security-tracker.debian.org/tracker/CVE-2026-85091) | zlib1g no longer flagged. Debian fix 1:1.3.dfsg+really1.3.1-1+deb13u1. |
| [CVE-2026-78661](https://pkg.go.dev/vuln/list?q=CVE-2026-78661) | x/net v0.61.0 → v0.62.0. No longer flagged in the binary. |

The host manages the connector through its production overlay in the original Compose project, outside the Phase II project. It uses a token environment variable, no mounts, no published ports and the original edge network. The image defaults disable in-process updates. No independent host updater was verified. Immediate public routing and discovery passed. The check did not benchmark memory or prove transport failover. No extra connector, DNS or account change was made.

## Other components and evidence

[Current Caddy release](https://github.com/caddyserver/caddy/releases/tag/v2.11.9) still matched go-jose/v3 3.0.5 in the production report and rebuilt CI proxy. CVE-2026-116587 is high, CVE-2026-116585 and CVE-2026-116586 medium. No compatible v3 fix was identified. The reviewed Caddyfile uses reverse proxying. No direct JOSE API was identified. Review indirect usage when modules or routing change. Avoid cross-major source substitution.

The PostgreSQL 16 Alpine tag still resolved to the recorded index. The 66 matches are in [gosu 1.20](https://github.com/tianon/gosu/blob/1.20/main.go), built with Go 1.24.6. Its local identity change and process execution do not exercise the TLS resumption path of [CVE-2025-68121](https://pkg.go.dev/vuln/GO-2026-4337). Retain the [earlier source review](../assessment-2026-12-12.md) as a scoped non-applicability assessment. Re-evaluate binary or invocation changes. No PostgreSQL major migration.

[Native run 49135775337](https://github.com/wetlabs-dev/AxilDB/actions/runs/49135775337) covered b55ae65, Linux x64, Trivy 0.77.0, DB updated 13:00:50 UTC and downloaded 16:52 UTC on December 13. [CISA KEV](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) version 2026.12.11 fetched at 16:53 UTC. No exact matches. 1,068 consolidated package/advisory candidates across 422 IDs, zero scanner execution failures. The gate returned review required. The 24 redacted secret candidates point to 21 historical finding records and three previously reviewed examples. No credential values are reproduced here.

The CSV separates both connector images, live proxy and database, CI builder and optional docs. Filter production-tunnel, proxy and database for production totals. The CI comparison matched advisory, component, version, severity and scanner fix in those rows. Rebuilt proxy identity differs. Raw scan and CycloneDX files are retained privately in the run artifacts and local security-artifacts directories. Do not publish raw artifacts. Archive them before 30-day CI expiry.

Builder tar 7.5.24 has 22 matches (21 high). The previous Phase I worker image `sha256:8e1da191bccd78b2ed5e32cbf67dc0656c9d74dfd6c679371a845c92c96933ab` has 22 retained recovery matches. The old app `sha256:f44ca678975739a74133f4d465977184698cfbda6d1c2d30a18edc167a88b9a3` had zero. The optional docs image has 957 matches across 323 IDs (23 high, 883 medium, 51 low). Root npm production and complete audits were clean. The isolated npm tooling audit identified tar. Prior tar 8 override broke clean builds. Keep the supported lock, isolate extraction and browser inputs and test an upstream-compatible upgrade monthly. These are separate from live runtime exposure.

## Validation record

Local checks used Node 22.24.0. Production build, TypeScript, typography, 175-surface integration coverage, contract tests, security policy, 58 deployment tests, label preferences, QR handling, care calendar and Curator logic passed. The old commands check:two-factor and check:qr-labels do not exist in this checkout. Owner MFA and label confirmation complement the available tests.

A disposable database passed REST and MCP scope, workflow, approval, idempotency, concurrency, movement and relational rollback tests. Running the browser OAuth harness against localhost HTTP with production HTTPS enforcement returned 503. Switching the disposable host to development mode passed browser sign-in, consent, CSRF, PKCE, replay, refresh, revocation, restricted roles and official MCP SDK checks. Production TLS policy did not change.

A rebuilt local ARM64 runner, worker and backup had zero scan matches. The worker cold-start test started reminders before the database, observed it waiting, then verified a successful cycle with zero restarts. Simulated readiness failure restored previous image tags against the same real disposable database. The prior Phase I binary fallback and isolated ingress tests also passed. The updated worker was not rolled out on the VM.

For a repeatable development rehearsal, use a disposable Docker environment with Node and npm versions from the repository. Use an empty local test port 55439. The optional Phase I binary exercise also requires matching axil-phase1-test:runner and axil-phase1-test:builder fixture images.

```bash
set -eu
npm ci
npm run check:security
npm run check:deployment-agent
for image in runner worker backup builder; do
  docker build --target "$image" -t "axil-phase2:$image" .
done
python3 scripts/deployment-agent/curator_fixture.py
AXILDB_TEST_ROUTINE=1 AXILDB_TEST_ROUTING=1 python3 scripts/deployment-agent/phase2.py
npm run security:tools
npm run security:scan -- --output "security-artifacts/review-$(date -u +%Y%m%dT%H%M%SZ)" \
  --image axil-phase2:runner --image axil-phase2:worker \
  --image axil-phase2:backup --image axil-phase2:builder
```

The scan can exit nonzero after writing evidence. Inspect its summary and failures before making any release decision. The native workflow additionally builds and checks the proxy, database, documentation and pinned connector.

## Final native verification

[Run 49137338924](https://github.com/wetlabs-dev/AxilDB/actions/runs/49137338924) on 1ce9419 includes the delayed-start fix, recovery exercise and revised monitoring. The amd64 builds and runtime checks passed. The scanner refreshed its database and fetched KEV at 17:09 UTC. The assessment still returned 1 with 1,068 consolidated candidates, 422 distinct advisory IDs, 24 existing secret candidates and zero execution failures. The comparison and artifact upload succeeded. All eight scopes reported zero new or changed package findings, zero missing prior rows and zero KEV matches. The exception review reported 42 time-limited connector decisions and three proposed proxy entries. Raw findings remain visible.

The operator classification and tests in 98afa22 were subsequently checked locally. The final handoff adds documentation. Neither change was included in the hosted run. No running app or worker image was replaced by the repository fast-forward.
