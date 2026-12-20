# AxilDB security closeout · 13 December 2026

**Operating recommendation — continue normal use and resume feature development.** The primary public connector patch is live. A real backup started an isolated application with its signing state intact. The remaining work is to observe the release for 24–48 hours, review residual risk by 20 December and validate the next authorized release on the host. Keep the recovery assets and the agent guard.

**Residual risk — moderate. Confidence — moderate.** Most remaining matches are bundled code with limited evidence of exposure. A failure in the public tunnel can interrupt access. Several workers share access to research and other collection records. A maintenance error could affect a single production VM. Successful health and recovery checks reduce uncertainty but cannot establish absence of vulnerabilities.

Phase I refreshed the runtime, proxy and database, introduced scans and preserved a recovery boundary. Phase II separated images and credentials, restricted processes and isolated the database. Closeout pinned the tunnel, restored an actual backup, verified restricted job execution, added delayed-start handling and exercised current-storage rollback. The worker startup change is in source only.

- [Technical inventory and applicability](assessment.md)
- [Operator runbook, recovery evidence and rollback](operations.md)
- [Maintenance, ownership and deferred work](maintenance.md)
- [Machine-readable matches](inventory.csv) and [scoped decisions](../exceptions.json)

## Decision record

| # | Closeout question | Evidence and decision |
|---|---|---|
| 1 | Production application | Public and local readiness reported `77b05ef618c1cbad5a6f1105b549b655f3b9f726`. The live role correction is in `734742f`. Repository updates do not change that running revision. |
| 2 | Tunnel | Official `cloudflare/cloudflared:2026.12.0@sha256:a6be94f4f1c8099e26560097c16155037e23764ac60c1bfb1274a1bf3a01a096`, Linux amd64. The owner replaced only this service. Docker reported running with zero restarts immediately afterward. |
| 3 | Six previous high findings | Three cleared in the vendor image. The new scan reports three high, 13 medium, 15 low and 11 unknown matches. |
| 4 | Unresolved highs | Debian fixes exist. The reviewed vendor build still contains the affected libc and OpenSSL packages. Both connector binaries are statically linked. Direct use by the main executable looks unlikely. |
| 5 | Caddy | Three remain. Current v2.11.9, reviewed reverse proxy configuration, no compatible go-jose v3 patch established. Time-limited Phase II acceptance and review due 20 December. |
| 6 | PostgreSQL | The same digest and gosu 1.20 support the previous low-exposure assessment. Reopen if binary, invocation, base image or exposure changes. |
| 7 | Reachable critical issue | None confirmed in this review. The one critical inventory entry is in gosu. |
| 8 | Known exploitation | Zero exact ID matches in the fetched CISA catalog. Recheck weekly and on urgent alerts. |
| 9 | Available fixes | No further compatible vendor image resolving the outstanding high production matches was established. Do not substitute scanner package versions into the vendor image. |
| 10 | Application packages | Production preparation and native candidate reports both show zero matches in runner, worker and backup. These are distinct image sets. |
| 11 | Build isolation | No builder or documentation service in the live project. Build and browser processing still carry risk. Keep them off production. |
| 12 | Runtime controls | VM checks confirmed UID 10001, zero effective capabilities, no new privileges, read-only roots, no privileged mode, expected networks and image IDs on the seven application services. Tests covered scoped secrets and mount permissions. |
| 13 | Database exposure | Native VM confirmed healthy database on internal data network only, no published database port. Hypervisor, firewall and public account configuration remain outside this check. |
| 14 | Grant reproducibility | The eight manual grants are in docker/phase2/roles.sql. Repeated provisioning, restoration and restricted-role checks passed. |
| 15 | AI Curator | A synthetic job completed and wrote suggestions using the worker login with a mocked provider. Retries and failures passed. Eight live wakes succeeded with zero completed jobs in the sampled period. No paid or fabricated production job was initiated. |
| 16 | Workers | Five workers recorded 76 successes after startup. The backup container created the tested artifact. Check the next scheduled backup and nonempty Curator run separately. |
| 17 | MFA | Owner confirmed successful sign-in. |
| 18 | Existing integrations | Owner confirmed ChatGPT. Authorized MCP read of collection, recipe and care queue succeeded, including recipe and queue after the switch. Public discovery showed S256. Unauthenticated REST /api/v1/me returned 401. Authenticated REST and grant lifecycle passed in isolation. |
| 19 | Functional checks | Owner confirmed existing photos, upload, PDF/label creation, care calendar and admin pages. The production recovery archive contained no saved labels. |
| 20 | Off-host protection | Owner confirmed protected post-hardening VM backup including volumes, private Phase II state, configuration and agent. Retention and restore of that specific remote copy remain owner evidence. |
| 21 | Recovery | Real routine backup assurance-4250ecc0b1216328 restored in isolation. Database, roles, signing state, 177 uploads and private readiness passed. Full VM failover was not exercised. |
| 22 | Routine updates | Web agent remains deliberately read-only. A locked, owner-operated agent action supports reviewed image-only releases. Tested with a synthetic failure. First real use still requires release-specific validation. |
| 23 | Infrastructure patches | Targeted tunnel maintenance demonstrated. Major changes and database or proxy replacements require separate reviewed maintenance. No general host command or Docker access was added. |
| 24 | Review dates | Operator damon owns December 20 risk decisions, weekly scans, monthly patching and quarterly restoration. |
| 25 | Acceptance | On 13 December damon explicitly accepted the 42 exact connector matches through 20 December and authorized the replacement. Phase II evidence covers temporary proxy and fallback risk. Renewal requires a new decision. No acceptance inferred for CI tooling. |
| 26 | Monitoring | Existing security workflow active. Native manual runs demonstrated scanning, SBOMs and a red review gate. Weekly execution of the new version depends on main and should be checked on the next Monday. |
| 27 | Risk | Moderate. Continue ordinary operations with the documented controls. |
| 28 | Confidence | Moderate. Production tests and exact image IDs support the conclusion. No independent full-stack security audit was conducted. |
| 29 | Still unverified | Sustained operation, full off-host VM restore, actual billable AI processing, future authorized image transition and delivery of scheduled alerts. |
| 30 | Owner actions | Recheck health and scheduled work after 24–48 hours, protect the updated tunnel configuration off-host, review decisions by December 20 and keep the previous images available. |
| 31 | Observation | Pending. Count from the last connector change, not the original app release. Restart observation after material changes. |
| 32 | Development | Resume on normal branches. Continue to gate production releases on reviewed security and recovery evidence. |
| 33 | Reopen | Confirmed exploitable critical issue, relevant KEV, authorization failure, data loss, unusable recovery, repeated worker failures, exposure drift or inability to apply an urgent patch. |

**CONDITIONALLY CLOSEOUT READY**

## December 19, 2026 infrastructure exchange

The table above describes an earlier installation. On web-axildb, exchange `93807e92300a53ca` reached live for PostgreSQL, Caddy and Cloudflared. The owner supplied the terminal verification for all three, including readiness and discovery. The reviewed replacement image IDs were

- PostgreSQL `sha256:01c4ca50d3d2f99e32d209e11bd6692bb961d513fe54b8c78fdabdf48fe6a3f9`
- Caddy `sha256:5b1f98ec18b9bf827c34b6863f1136ac3f52648bda80be9ee3a20af31cad1605`
- Cloudflared 2026.12.2 `sha256:1984c699f48667554b8249e4f4953bf3d217ec20a9f6974a3770fb79712087e4`

[Archived decisions](superseded-20261219.json) preserve the 42 approvals for the replaced 2026.12.0 connector and three proposals for the replaced Phase I proxy, byte-for-byte from 37cf493. Their scope ended with replacement. They do not authorize rollback or establish that any CVE was fixed upstream. Reassess before reuse.

The [active register](../exceptions.json) records the operator’s seven-day acceptance of the 13 exact connector matches through 2026-12-26 22:34:11 UTC. Review one day earlier. The VM assessment found zero matches in replacement PostgreSQL and Caddy. [Run 50570822538](https://github.com/wetlabs-dev/AxilDB/actions/runs/50570822538) independently reproduced those counts and the 13 connector findings on the hardened profile. That run failed due to the overdue register. These findings remain visible and the scanner policy is unchanged.

For the deployed topology, use the manual Security assessment input `web_axildb=true`. This builds and checks the hardened recipes and scans all eight profile images, source, dependencies and SBOMs. CI rebuilds are distinct from measuring the exact running VM. Scheduled, tag and default manual runs additionally assess the legacy Compose and recovery profile, which still carries high and critical findings. Inspect both reports before using that profile. Never substitute a hardened-profile pass for approval of a legacy installation.
