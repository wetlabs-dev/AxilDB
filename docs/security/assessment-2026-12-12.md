# Vulnerability assessment and remediation — 12 December 2026

## Executive decision

**Conditionally ready pending owner review of the residual risks and production-equivalent x64 verification. This is not a clean security sign-off or a production deployment.**

The assessment started from clean `main` at `d8cb65126411d822b4d94f5368493b3579285169`. The historical 19 npm findings had already been fixed before this assignment. Fresh application npm audits and an independent source scan returned zero application-package findings. Image scanning found a substantially broader inventory: **891 unique advisory IDs**, deduplicated across packages and images. The remediated local candidates eliminate **504** of those IDs from all scanned occurrences. **321 potentially applicable IDs remain open**, including **23 high** and **zero critical**. Another **66 remaining IDs are non-applicable to PostgreSQL’s gosu helper**, with source-specific evidence below. No residual risk was accepted and no vulnerability suppression was installed.

One initial CISA KEV match, **CVE-2026-111497 in the documentation image’s Brotli package**, is absent from the rebuilt image. Its retrieved EPSS probability was 0.99987 on 12 December. No final candidate matches the retrieved KEV catalog. No new advisory IDs appeared after remediation. These statements concern the scanned candidates, not the unknown production images or undiscovered vulnerabilities.

The final server image has **zero Trivy findings**. Worker/build tooling retains 22 tar advisories; Caddy retains three go-jose v3 advisories; the optional documentation image retains unpatched Ubuntu-library findings and the same tar findings. This distinction matters: a single clean npm result does not describe the whole deployment.

## Scope, inventory and evidence

Assessment artifacts are at `/tmp/axildb-security-20261212/`. Preserve them in approved artifact storage before temporary-directory cleanup. The committed [compact register](findings-2026-12-12.json) retains every advisory/status/alias/component/version group; `findings-full.json` retains occurrence paths, PURLs, fixed versions, CVSS/CWEs, dates, references, EPSS and applicability evidence groups. `summary.json` and `image-inventory.json` provide machine-readable comparisons. The `final/` directory contains six CycloneDX SBOMs, six SBOM rescans, five image scans, source scans, root production/all audits, the independent npm-toolchain audit, a redacted secret scan, KEV catalog and execution metadata. No credentials, source uploads or database backups are included in these report artifacts.

Baseline audit artifact creation and scanner records establish the UTC timeline; the first Trivy database download was 2026-12-12T17:10:29Z. Final complete scan ran 2026-12-12T20:59:26Z–21:00:01Z. Database `UpdatedAt` was 2026-12-12T13:08:19Z; KEV catalog was 2026.12.11, released 2026-12-11T20:18:40Z. Raw logs retain their actual timestamps. Scanners: **Trivy 0.77.0**, **Gitleaks 8.30.1**, npm 11.20.0. Official scanner archives were SHA-256 verified. The assessment orchestrator ran on macOS ARM64/Node 26.12.1; application/OAuth regressions used supported Node 22.24.0 and production images used Node 22.24.0. The scanner policy unit tests also pass; runtime differences are not concealed.

The original repository had one npm manifest/lockfile, no vendored JS manifest, no Python requirements or GitHub Actions workflows, and one multistage Dockerfile. The root lockfile has 700 dependency entries, including platform-optional packages; not all are installed simultaneously. Every resolved root package uses registry.npmjs.org and has integrity metadata. The explicit JOSE tarball is registry-hosted and integrity-locked. Prisma, esbuild, fsevents and unrs-resolver installation scripts were inventoried; required generation/native installation was preserved. No lifecycle scripts were globally disabled for application installation. The new independent npm-toolchain manifest/lockfile is audited and monitored separately.

Application architecture verified from source: Next 15.5.29, React 19, Prisma 5.22, PostgreSQL 16, MCP SDK 1.32.2, oidc-provider 9.16.1, JOSE 6.2.3, pg 8.23.1, Sharp 0.35.6, Nodemailer 10.6.6; REST/MCP uses the unchanged 40-operation registry. OAuth remains a supervised loopback child with a restricted database role. Reminders, image moderation, AI Curator, events, metrics, backups and migrations use the builder image. Caddy is separate. Cloudflared is documented as externally managed and is absent from checked-in Compose. No actual Ubuntu VM, kernel, Docker Engine/containerd, Windows/Hyper-V, firmware, production Cloudflared version or production image digest was available.

Trivy independently covered npm packages, Alpine/Ubuntu distribution packages and identified Go binaries. CycloneDX records dependency relationships and available package metadata; unavailable licenses/suppliers are not invented. Native Sharp/libvips component versions were captured in `native-image.log` and a real decode/resize/encode test passed. Prisma engines, browser binaries and statically linked native codecs are not guaranteed exhaustively covered by scanner package matching. Caddy’s build image and npm toolchain add build-only components; the worker SBOM covers the application build environment. Scanner binaries themselves are checksum-pinned, not recursively certified.

## Before and after

Counts below are **unique advisory IDs across all five images**, using the highest reported severity where sources disagree. GHSA aliases are retained rather than counted again. “Remaining” means potentially applicable, not proven exploitable. The non-applicable column describes the final remaining occurrences; some of those IDs also had a separately repaired Caddy occurrence.

| Severity | Initial | Eliminated from candidates | Mitigated only | Remaining potentially applicable | Final non-applicable |
| --- | ---: | ---: | ---: | ---: | ---: |
| Critical | 3 | 2 | 0 | 0 | 1 |
| High | 75 | 27 | 0 | 23 | 25 |
| Medium | 729 | 419 | 0 | 279 | 31 |
| Low | 76 | 54 | 0 | 19 | 3 |
| Unknown | 8 | 2 | 0 | 0 | 6 |

Raw scanner entries include duplicate packages and must not be added to the unique totals:

| Image | Initial entries | Final entries | Interpretation |
| --- | ---: | ---: | --- |
| Application/OAuth | 51 | 0 | Removed unused package managers; supported pinned runtime/OS. |
| Workers/migrations/build | 60 | 22 | Patched tooling; residual tar 7 extraction findings. |
| Caddy | 47 | 3 | OS, Go, compression, networking and telemetry fixes; go-jose v3 remains. |
| PostgreSQL | 66 | 66 | All matches are in gosu, not the PostgreSQL server; reviewed below. |
| Optional docs/browser tooling | 1,938 | 952 | Ubuntu backports and npm repair; 930 remaining OS package entries have no distribution fixed version in the retrieved database. |

The final root npm audits remain zero. The new npm-toolchain audit reports four affected package records caused by tar and its dependent packages; those are propagation counts, not four independent CVEs. Trivy identifies 22 distinct residual tar advisories. No vulnerability is called fixed merely because an ignore rule was added.

## Implemented remediations

| Change | Before → after | Evidence and compatibility |
| --- | --- | --- |
| Runtime/base | Floating `node:22-alpine` → Node 22.24.0/Alpine 3.24 pinned by digest, with distribution security upgrades | Baseline app resolved Node 22.24.0/npm 10.9.9, but cached worker resolved Node 22.22.3/npm 10.9.8. Pinning eliminates this observed drift. Clean installs, builds and runtime checks pass. |
| npm toolchain | Inherited 10.9.x bundles → npm 11.20.0 with independent reviewed lock | Updated brace-expansion, glob, minimatch, ip-address, selector parser and undici, plus compatible parent resolutions. tar 7.5.22 → 7.5.24. Exact versions/dependency paths are in `docker/security/npm/package-lock.json`. This is a local patched toolchain, not an official patched npm release. |
| Server attack surface | npm/npx/Yarn present → removed | Next and OAuth supervisor start through Node. Production startup, TLS proxying, discovery and negative authentication checks pass. |
| Backup client | Floating PostgreSQL client, baseline 18.7 → PostgreSQL client 16.16 | Same major as server; real synthetic database and media backup/restore passes. No database schema migration. |
| PostgreSQL image | `postgres:16-alpine` → explicit 16.16/Alpine 3.25 digest | No major upgrade or production volume touched. Current candidate has no PostgreSQL/Alpine advisory matches; gosu entries remain separately assessed. |
| Caddy | Floating 2-alpine, 2.11.9/Go 1.27.3 → upstream 2.11.9 rebuilt with Go 1.27.5 | Patched x/net 0.65.0, x/crypto 0.61.0, klauspost/compress 1.20.2, OpenTelemetry core/sdk/log 1.47.0; Alpine package upgrades. No added plugins. Build, original Caddyfile validation, local trusted TLS and proxy tests pass. |
| Docs | Unpatched Playwright 1.60.0 Noble → same pinned browser image plus Ubuntu upgrades and patched npm tree | Removes KEV Brotli match and compatible OS findings. Does not change Playwright/browser versions. |
| Database exposure | `5433:5432` → `127.0.0.1:5433:5432` | Low-risk bind hardening; requires host deployment to take effect. Existing credential is not rotated. |
| Continuous security | No workflow → scheduled/manual/PR/release checks, Dependabot, SBOMs and strict failure handling | Actions pinned to immutable commits, read-only permissions, bounded execution, no automatic merge/deployment. Repository alerts, security-update proposals, private reporting and secret push protection enabled and verified. |

Application dependency versions and OAuth architecture were not changed. The root manifest adds the supported Node/npm range and security commands. Existing Next/postcss and brace-expansion overrides remain; their earlier rationale is in the December 11 review. The UI regression gained unique fixture names and correct recipe-join cleanup after the reusable test exposed stale-fixture/foreign-key failures; no application authorization behavior was changed.

## Applicability, discrepancies and unresolved blockers

**npm tar: 22 open IDs (21 high, one medium).** These occur in workers/build tooling and the optional docs image, not the final app image. Examples include CVE-2026-140118 and CVE-2026-140240. Package extraction is relevant during installation/build; transitive or build-only placement is not a non-applicability argument. The proposed tar 8.0.2 override failed an actual clean npm installation. It was rejected, and tar 7.5.24 retained. The current upstream npm 12.2.3 manifest/release notes still describe the affected bundled family; a blind major npm upgrade was not treated as a fix. Safe completion requires an upstream-compatible repair or a separately validated package-manager migration/backport. Proposed owner: repository maintainer; review by 19 December 2026, proposed exception expiry 11 January 2027, **not approved**. Restrict build inputs/registry sources and do not build untrusted branches with secrets; these reduce exposure but do not remove the vulnerability.

**Caddy go-jose v3: three open IDs, one high.** CVE-2026-116587, CVE-2026-116585 and CVE-2026-116586 affect JWK/JWE processing; the vendor fixes are in v4.1.6, with no v3 release beyond 3.0.5 available. A cross-major import-path substitution is not a safe drop-in repair. The checked-in Caddyfile only reverse proxies and does not expose a JWK/JWE API, but complete transitive call-path exclusion was not established. These remain potentially applicable, not suppressed. Proposed review by 19 December and expiry 11 January; await an upstream Caddy dependency migration or perform a separately validated backport. EPSS for the high finding was 0.00441, which is not a reason to dismiss it.

**Optional docs OS: 296 open advisory IDs.** These include high CVE-2025-3887 in GStreamer and many medium/low media-library issues. All remaining OS entries have no fixed version in the current Ubuntu-aware scan. The image is not a long-running public service, but browsers and media codecs can consume untrusted content; no blanket “development only” exclusion was made. Keep the profile off production serving paths, use synthetic data and no production secrets, and evaluate removing unused browser/media components or a supported browser-image migration. Proposed weekly review starting 19 December; no accepted exception. The initial KEV Brotli issue is fixed and absent after the supported Ubuntu updates.

**PostgreSQL gosu: 66 non-applicable advisory IDs.** The exact installed binary is gosu 1.20, built with Go 1.24.6. Trivy matches its Go module/runtime metadata against TLS, HTTP, URL, mail, ASN.1, archive, template, `os.Root` and Windows-only advisories. Version-specific upstream `main.go` and `setup-user.go` were reviewed: the program reads local user/group data, changes groups/GID/UID and executes the requested process. It is not an HTTP/TLS/URL/archive/template parser and does not invoke `os.Root`; Linux does not execute the Windows APIs. This is code-path evidence, not an assumption that containers are safe. Raw findings remain visible in CI. Its old Go compiler remains a lifecycle concern: prefer a future official PostgreSQL image with a rebuilt helper; do not replace the database binary or change major versions to hide these matches.

**Scanner discrepancy resolved.** An intermediate symlink replacement of npm caused Trivy to retain old paths from lower layers even though runtime resolution returned patched versions. The final image uses a physical directory replacement; those stale entries no longer occur. The tar 8 candidate also briefly introduced a low matcher finding; the final matcher is 11.0.12 and no new final advisory ID remains. Neither discarded candidate is represented as a successful remediation.

**Secret scanning.** Full available Git history and tracked current source each produced three generic-rule candidates: an empty docs/OIDC-secret example field, an idempotency example string and a manual QR-testing checklist line. They were inspected and are not credentials. No complete secret was printed, no credential was rotated, and no blanket suppression was installed. Redacted raw reports remain available. The gate still reports candidates for review.

**Lifecycle/configuration risks.** Next 15 is in extended security maintenance through 31 January 2027; Node 22 maintenance ends in April 2027. Plan upgrades before those dates. Prisma 5 has no verified long-term security-support commitment in the retrieved release policy; do not equate “old” with a proven CVE. PDFKit 0.15.2’s jpeg-exif 1.1.4 dependency is explicitly deprecated; plan and regression-test a maintained PDFKit/fontkit migration instead of silently replacing label rendering during this patch. App/workers run as root, and Compose retains the historical known database credential/superuser. Bind-mount ownership and coordinated credential/role changes require owner action. Root execution and credential findings are separate from CVE counts. No Docker socket is mounted into application services; deployment-agent host Docker authority remains an administrative trust boundary.

## Validation actually executed

- Clean dependency installation, production Next builds and final runner/worker/proxy/docs Docker builds passed. Final local architecture is ARM64; CI x64 and deployed VM verification remain required. Builds use the working tree and report revision `unknown` unless a release SHA is supplied; they are not falsely labeled as a deployed release.
- TypeScript, integration ESLint, typography checks, collection-scope guard, integration coverage regeneration/check, 40-operation contract tests and security-policy tests passed. Coverage inventory is unchanged semantically: no new permission or application operation.
- OAuth suite passed on Node 22.24.0: discovery/JWKS, restricted DB role, login/session/consent, CSRF, PKCE, code/token replay rejection, refresh rotation, revocation, permission reduction, user/client disablement, key persistence/rotation and official MCP SDK.
- Care/treatment and relational REST/MCP suites passed: cross-collection denial, scopes/roles, idempotency, strict inputs, recipe activation/consolidation, stale/denied/expired approvals, transactional rollback and history/cadence preservation. Synthetic 50-plant movement preview/commit measured 184/453 ms; 250-plant dependency usage 43 ms. These are observations, not a controlled production before/after benchmark.
- UI consent, scope editing, revocation, CSRF and human approval passed at desktop/mobile widths in light/dark themes with no overflow/page errors. Initial runs exposed fixture-name ambiguity and cleanup ordering; after fixing the test harness, the whole suite including cleanup passed. Screenshots are in `/tmp/axildb-integration-ui/`.
- The final app and Caddy containers passed locally trusted HTTPS readiness and OAuth discovery; unauthenticated MCP/REST returned 401. The original Caddyfile validates. Public ACME, Cloudflare Tunnel, real ChatGPT and production redirect/cookie behavior were not tested.
- Native Sharp image decode/resize/JPEG encoding passed inside the final app image. Exhaustive malicious-upload testing is outside this dependency assessment.
- Event worker processed 50 synthetic events with zero failures. Backup worker started with no requests; reminder worker had no due jobs, image moderation skipped without configuration, AI Curator was disabled, and metrics collection succeeded on an internal network with no external delivery. These are startup/idle checks, not real SMTP/AI-provider integrations.
- Real routine backup plus PostgreSQL 16 restore into a new disposable database and synthetic media archive restoration passed; the temporary restore database was removed. Deployment-agent tests: 32 passed. Migration/backup unit tests: 29 passed. Production backups/data were never read or restored.
- Complete five-image `security:scan` executed successfully with **zero scanner execution failures**, generated/rescanned all six SBOMs, and exited **1 as designed** because unresolved candidates remain. The four affected npm audit package records and image candidates are not suppressed. No claim is made that the first hosted GitHub workflow has already passed.

## Deployment, rollback and owner actions

Follow [deployment.md](deployment.md). Review the 23 potentially applicable high findings and the default credential/root-execution risks before release; this assessment does not authorize their acceptance. The normal agent updates app/workers only; Caddy, PostgreSQL and Cloudflared need separate owner-controlled rollout. Validate exact x64 image digests, public TLS/tunnel/OAuth/MCP paths, worker health and backup recovery before declaring production remediation complete. Record prior image IDs and preserve the existing verified backup. No schema migration is introduced. Rollback to the baseline or old images can reintroduce vulnerabilities and the public database port; retain containment and re-remediate promptly.

Host inventory remains an explicit blocker to any claim about Ubuntu/kernel/Docker/containerd/Windows/Hyper-V security. No production credentials, collection records, host settings or running services were changed. GitHub repository security settings are the only remote configuration changes.

## Authoritative references

- [Node.js release support](https://github.com/nodejs/Release) and [Next.js support policy](https://nextjs.org/support-policy).
- [PostgreSQL security advisories](https://www.postgresql.org/support/security/), [Alpine security database](https://secdb.alpinelinux.org/) and [Ubuntu security notices](https://ubuntu.com/security/notices).
- [CISA KEV feed](https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json) and [FIRST EPSS](https://www.first.org/epss/). EPSS was retrieved for 861 initial CVE IDs; absent records remain null, never zero by assumption.
- [Caddy 2.11.9 release](https://github.com/caddyserver/caddy/releases/tag/v2.11.9), [go-jose JWK advisory](https://github.com/go-jose/go-jose/security/advisories/GHSA-mgcc-cww5-fp2q), [tar extraction advisory](https://github.com/advisories/GHSA-343g-5v7x-x325).
- [gosu 1.20 main](https://github.com/tianon/gosu/blob/1.20/main.go) and [user-switch implementation](https://github.com/tianon/gosu/blob/1.20/setup-user.go).
- Every individual scanner source/advisory URL and modification date available from the scanners is retained in the full register; source availability or missing metadata is not fabricated.
