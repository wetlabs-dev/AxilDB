# Vulnerability management

Start with the [production closeout and operations record](closeout/README.md) for the current two-project topology. Earlier phase documents describe historical deployment states.

The [Phase II host runbook](phase-two-host.md) covers isolated VM preparation, approval, staging, publication and recovery on web-axildb.

For the isolated runtime targets, native results, deployment restrictions and host preflight see the [Phase II candidate review](phase-two.md). The commands below cover the Phase I service layout.

This process covers source dependencies, npm’s separately bundled toolchain, built server and worker images, PostgreSQL, Caddy and the optional documentation image. It does not certify the production VM, Docker daemon, Cloudflared or Hyper-V host.

## Run an assessment

Use Node 22.24.0 from `.nvmrc` and npm 11.20.x. Node 22 is maintained through April 2027; schedule the next LTS migration before that deadline. Next.js 15 security support currently extends through January 2027. Verify both upstream policies again before release.

```sh
npm ci
npm run security:tools
npm run check:security
npm run security:scan
docker build --pull --target runner -t axildb-security-app:local .
docker build --target builder -t axildb-security-worker:local .
docker build --pull -f docker/security/Caddy.Dockerfile -t axildb-security-caddy:local .
docker build --pull -f docker/security/Docs.Dockerfile -t axildb-security-docs:local .
npm run security:scan -- --image axildb-security-app:local --image axildb-security-worker:local --image axildb-security-caddy:local --image axildb-security-docs:local --image postgres:16.16-alpine3.25@sha256:38fc304aa5b136f221507ef048367b45c83eb46f171b72bb944de128966a79d6
```

Scanner downloads use official releases with recorded SHA-256 checksums. Linux x64 and macOS ARM64 are supported by the installer. Other platforms require verified manual installation. Use `--tools /absolute/path` and `--output /absolute/path` to override local defaults. Scanner binaries and raw artifacts are ignored by Git and the Docker build context. Do not put credentials or application data in assessment artifacts.

The script inventories the installed npm graph, audits both root production/all dependencies and the independent npm toolchain manifest, refreshes Trivy’s database, scans tracked files and explicitly listed images, generates CycloneDX SBOMs, rescans those SBOMs, scans tracked files for secrets with full redaction, and checks candidates against CISA KEV. It does not upload source code or images to a scanning service. Package audits send dependency names/versions to the npm registry; public advisory databases and container registries are downloaded locally.

Run history secret scanning separately when appropriate:

```sh
.security-tools/gitleaks git --redact=100 --report-format json --report-path security-artifacts/history-secrets.json --log-opts='--all' .
```

Keep the historical scan report private until reviewed, even with redaction. A real exposed credential requires coordinated revocation; deleting a file is insufficient.

## Gates and review

Exit 0 means the automated gate passed, not that all vulnerabilities were eliminated. Exit 1 means review is required for any high/critical/unknown-severity candidate, KEV match, or secret candidate. Exit 2 means required evidence is incomplete, including scanner failures, malformed audit output, failed database refresh or a database older than 48 hours. Medium/low candidates remain in the register even when they do not fail the gate. npm audit counts and image scanner counts must not be added together as unique vulnerability totals.

The initial gate deliberately has no suppression or exception bypass. It may fail for a proven unreachable bundled library; retain the raw finding and supply evidence for human review. Do not turn failures into `continue-on-error` or ignore all unfixed CVEs. A future exception mechanism must bind an exact advisory/component/version/image to an identified approver, evidence, review date and expiration. No residual risk has been accepted by this assessment.

The workflow runs weekly, on relevant pull requests and version tags, and manually. Pull requests receive source checks; weekly/manual/release runs build and scan all repository-controlled image types. Jobs have bounded time, read-only GitHub permissions, immutable action references, no repository secrets and 30-day artifact retention. GitHub workflow notifications provide failure reporting; no new notification service or automatic merge/deployment is configured. Branch-protection enforcement and artifact archival beyond 30 days remain owner decisions.

Dependabot checks application npm dependencies, the independent npm toolchain, Dockerfiles and GitHub Actions weekly. Security updates are not put into the routine development-update group. Dependabot alerts/security updates, private reporting and secret push protection were enabled and verified during this assessment. Check repository plan/settings before assuming code scanning or other features are enabled.

## Maintain the image repairs

The application lockfile remains independent from `docker/security/npm/package-lock.json`. The latter replaces npm 11.20.0’s vulnerable bundled dependencies in build/worker images. It is a local toolchain patch, not an upstream npm release. Its root npm implementation/version must stay aligned with the `npm@11.20.0` bootstrap in `Dockerfile`. Review both together. tar 8 was rejected after a clean-install failure; compatible tar 7.5.24 retains known findings pending an upstream-compatible repair. Re-run clean `npm ci`, pruning, Prisma generation, build, worker scripts and image scans for every override change. Remove overrides when an upstream npm release passes those checks and contains the fixes. Do not install the patched manifest over a developer’s global npm.

The server image removes npm/npx/Yarn entirely; Node and the OAuth supervisor do not need them. Workers/migrations still use npm and need separate assessment. Caddy rebuilds upstream 2.11.9 with Go 1.27.5 and explicit patched module replacements; no extra plugins are added. Remove replacements once an upstream image contains the fixes and passes routing/OAuth/MCP checks. The documentation image preserves the Playwright browser version while applying Ubuntu security backports. Distribution updates intentionally resolve current security packages at build time; pinned base digests alone do not make builds byte-for-byte reproducible. Record final image digests and SBOMs at each release.

## Review cadence and ownership

Review failed scans and outstanding vulnerabilities weekly; prioritize applicable KEV entries immediately, then critical/high findings. Review proposed exceptions monthly and expire them unless explicitly renewed. Assess actual Ubuntu/Docker/Hyper-V inventory monthly and perform an application-level authorization/OAuth/upload/SSRF assessment quarterly or after major architectural changes. These administrative reviews are procedures, not claims that host automation was installed.

See [the assessment report](assessment-2026-12-12.md), [the findings register](findings-2026-12-12.json), and [deployment and rollback guidance](deployment.md).
