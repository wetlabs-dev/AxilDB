# Security candidates for the Workflow release

**Hold promotion to main and production changes.** These are build and rehearsal inputs on `codex/workflow-security-fixes`. The application target stays on `codex/longitudinal-workflows`. The [original assessment](../workflows/acceptance.md#installed-proxy-and-remaining-security-decisions-december-19) still describes the live infrastructure.

## Why these components changed

- **Database.** Keep PostgreSQL 16.16, the pinned Alpine base and data layout. Apply signed Alpine updates. The Dockerfile checks the exact upstream entrypoint before substituting Alpine’s su-exec for its single gosu privilege drop. This removes the affected Go runtime from the final filesystem. Verify the PID 1 user, clean shutdown, initialization, use of an older data volume, restore and rollback. The smoke fixture operates on generated volumes and no production data. The separate Phase II rehearsal checks roles, worker startup, hold, backup, signing state and recovery.
- **Caddy.** Keep the v2.11.9 server, existing Caddyfile and modules. The certificate library and its crypto dependency both need releases using go-jose v4. Check the resulting binary’s inventory for v3 and exercise HTTPS with a disposable CA. The loopback fixture checks method, host, forwarded scheme and paths for readiness, OAuth and MCP. It does not contact the public tunnel or prove external certificate renewal.
- **Tunnel.** Test the digest-pinned Cloudflared 2026.12.2 in the security workflow. The candidate uses the existing non-root account and supports the token environment option. Only version and local configuration compatibility are tested here. Live token use, routing and sustained connectivity require an authorized maintenance window.
- **Build tools.** tar 8 consumes an input or file and returns a promise. The repository’s npm 11.20.0 expects the older writable stream. The adapter checks the exact source hashes and stages each package in a private temporary directory until npm finishes verifying its integrity. It preserves pacote’s entry filtering and installation options. The node-gyp download path passes the checksummed stream as an input. Use this toolchain only for the locked repository install, build and pruning commands. Unrelated npm publishing, pack, diff and source builds of native addons are outside this validation. The only application lockfile changes update three development-only semver 6.3.1 copies to 6.3.2. npm regenerated their integrity values. No production dependency changed.
- **Manual screenshots.** Use the pinned Node 22.24.0 runtime in place of the Playwright image’s unsupported Node 24 and remove the optional GStreamer bad plugins. The manual uses Chromium. Do not rely on this image for WebKit multimedia tests.

## Reproduction and evidence

On the isolated branch, dispatch the repository Security assessment workflow on native Linux amd64. The workflow builds the application, workers, backups, documentation and proxy, checks the proposed database image, and exercises both the original and replacement database with disposable data. It runs the repository security scanner with refreshed advisories. Preserve the complete assessment artifact including the worker bundle input inventory, direct reports, component inventories and comparison files.

The root assessment retains the original database and connector pins. The separate `candidates/` assessment uses the candidate pins with the same application, builder, worker, backup, proxy and documentation images. Examine both exit statuses and all failures. A completed baseline scan with findings remains visible. Never treat an incomplete scanner run as evidence of remediation.

## Deployment boundary

The installed web controller checks the Dockerfile hash and requires identical incoming and recovery recipes. This branch changes that recipe and its npm inputs. It cannot be delivered directly by the installed controller. Do not change its hash check in place, authorize arbitrary build input, or move this branch onto main.

Before releasing these fixes, prepare and review the exact replacement build inputs for both the baseline and target. Rehearse both image sets through the paired upgrade and rollback path, including both scans and database recovery. Any controller or infrastructure change needs separate owner authorization, a fresh verified recovery point and rollback using the actual retained assets. The database, Caddy and connector remain independently managed. Do not run a project-wide Compose replacement. Verify existing services, TLS, sign-in, OAuth, MCP, worker activity and a new restorable backup before closing the security hold. Leave the Workflow application upgrade to the web interface after clearance.

## Targeted validation

The local Linux amd64 image checks on December 19 used the same database timestamp as the native Workflow rehearsal. Direct and component-inventory results agreed. The patched PostgreSQL and Caddy images had zero matches. Alpine reported BusyBox 1.38.0-r13 and su-exec 0.3-r0 in the database, and BusyBox 1.37.0-r35 in the proxy. The proxy inventory contained go-jose v4.1.9 with no v3 entry. PostgreSQL startup, old-volume reuse, dump restoration and image rollback passed. The isolated Caddy test passed with a locally trusted certificate and synthetic endpoints.

The tunnel candidate had five medium and eight low matches. Medium cases were CVE-2026-145112, CVE-2026-146837, CVE-2026-146838 and CVE-2026-148716 on libc6 and CVE-2026-95690 on libssl3t64. No fixed versions were listed. The earlier owner decision was tied to a different digest and offers no approval for this candidate.

The first candidate scan [50534390416](https://github.com/wetlabs-dev/AxilDB/actions/runs/50534390416) flagged 25 potential secrets. Manual inspection of the reported source locations found the following.

| Count | Location | Finding |
| ---: | --- | --- |
| 21 | Historical December 12 JSON assessment | Adjacent Kerberos package names in component arrays |
| 1 | .env.example | Two consecutive empty credential fields |
| 1 | QR scanner assessment | Printed label test instructions |
| 1 | Collection management guide | Example idempotency key |
| 1 | Protocol API test | Synthetic request identifier reused across a restore |

No usable credentials were identified in these matches. Do not remove historical evidence or suppress these rules. Review any changes in subsequent results. This source review does not address credentials shared outside the repository.

An independent read-only review identified that the initial Chromium fixture used host dependencies. The revised test installs the real lock with the documentation image’s npm, checks integrity rejection, generates the manual and captures a synthetic page without live credentials. The review also identified the remaining limitations on npm commands outside the locked build path. Keep these images private to that purpose.

## Native validation and decision

[Run 50536248562](https://github.com/wetlabs-dev/AxilDB/actions/runs/50536248562) built `8fd55c3ffaa20d81129c34cf14c15e43be10c246` on Linux amd64. It supersedes the intermediate run cancelled when the documentation runtime and development lock changed. The scanner used the December 19 database updated at 19:08 UTC. Direct and component-inventory reports agreed by package, installed version, advisory and severity on every candidate image. The worker inventory covers 377 inputs and six outputs.

| Candidate | Recorded image ID | Critical | High | Medium | Low |
| --- | --- | ---: | ---: | ---: | ---: |
| Application | `sha256:7a17cb6c942ccf9a06ac8661b84e9e78aff9aadd08e9dbb21fca32c9943dc924` | 0 | 0 | 0 | 0 |
| Builder | `sha256:5886dc0a3c1665d48ac1d398554ebbc7fa9c925b4bdedc813aadcde9b34c5e48` | 0 | 0 | 0 | 0 |
| Worker | `sha256:9dba16362614159aeb1f053e6ea0dbce0fbbba40d0b6a04e4b8b9ba23c43ab60` | 0 | 0 | 0 | 0 |
| Backup | `sha256:177f1c0732be164f4cbf203d06ae34c30a4bb7c584ab5bc9630a8da68608ab2e` | 0 | 0 | 0 | 0 |
| Caddy | `sha256:3f03dd15e2b24896d6822d9d6e0289bd6829f96caa0231647f3203924e758d95` | 0 | 0 | 0 | 0 |
| PostgreSQL | `sha256:462a531290d589f0b539bc330f63171af9bf3703affd31a94b469dbd7f02b295` | 0 | 0 | 0 | 0 |
| Documentation | `sha256:93211fef6a3dd9b978e388102dc08df942eaf9bc554438615d14f029d2fb049c` | 0 | 0 | 863 | 48 |
| Tunnel | `sha256:1984c699f48667554b8249e4f4953bf3d217ec20a9f6974a3770fb79712087e4` | 0 | 0 | 5 | 8 |

The 924 remaining package matches represent 311 advisory IDs. No candidate matched the known-exploited catalog in this assessment. All three npm audits returned zero findings. The full candidate assessment exited 1 solely because the same 25 source locations listed above triggered secret review. Both scans completed without execution failures. The separate comparison retained the installed database and tunnel pins and reported one critical and 45 high matches. Its proxy was rebuilt, so it does not describe the installed Caddy image. Preserve the earlier direct assessment for that image.

The builds, npm integrity rejection, manual generation, Chromium screenshot, synthetic HTTPS routes, database volume reuse and rollback, application runtime and both Phase II recovery rehearsals passed. The independent review identified limitations on the npm commands supported by this build-specific adaptation. No live token, certificate or production data was used. Evidence is in the private `security-artifacts/workflow-security-50536248562.tar.gz` archive, SHA-256 `9691391cbc3bb5ff7b2d0958df6b4c0751e1a9143766d60722c2150f12788ad8`.

The release hold remains. Offline discovery rejected the security candidate as expected. The existing controller accepts the separately rehearsed feature branch, but it cannot build the changed security recipe. These results authorize neither an exception nor a rollout.
