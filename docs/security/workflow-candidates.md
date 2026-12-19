# Security candidates for the Workflow release

**Hold publication and production changes.** These are build and rehearsal inputs on `codex/workflow-security-fixes`. The application target stays on `codex/longitudinal-workflows`. The [original assessment](../workflows/acceptance.md#installed-proxy-and-remaining-security-decisions-december-19) still describes the live infrastructure.

## Why these components changed

- **Database.** Keep PostgreSQL 16.16, the pinned Alpine base and data layout. Apply signed Alpine updates. The Dockerfile checks the exact upstream entrypoint before substituting Alpine’s su-exec for its single gosu privilege drop. This removes the affected Go runtime from the final filesystem. Verify the PID 1 user, clean shutdown, initialization, use of an older data volume, restore and rollback. The smoke fixture operates on generated volumes and no production data. The separate Phase II rehearsal checks roles, worker startup, hold, backup, signing state and recovery.
- **Caddy.** Keep the v2.11.9 server, existing Caddyfile and modules. The certificate library and its crypto dependency both need releases using go-jose v4. Check the resulting binary’s inventory for v3 and exercise HTTPS with a disposable CA. The loopback fixture checks method, host, forwarded scheme and paths for readiness, OAuth and MCP. It does not contact the public tunnel or prove external certificate renewal.
- **Tunnel.** Test the digest-pinned Cloudflared 2026.12.2 in the security workflow. The candidate uses the existing non-root account and supports the token environment option. Only version and local configuration compatibility are tested here. Live token use, routing and sustained connectivity require an authorized maintenance window.
- **Build tools.** tar 8 consumes an input or file and returns a promise. The repository’s npm 11.20.0 expects the older writable stream. The adapter checks the exact source hashes and stages each package in a private temporary directory until npm finishes verifying its integrity. It preserves pacote’s entry filtering and installation options. The node-gyp download path passes the checksummed stream as an input. Use this toolchain only for the locked repository install, build and pruning commands. Unrelated npm publishing, pack, diff and source builds of native addons are outside this validation. The application lockfile does not change.
- **Manual screenshots.** Remove the optional GStreamer bad plugins from the Playwright image. The manual uses Chromium. Do not rely on this image for WebKit multimedia tests.

## Reproduction and evidence

On the isolated branch, dispatch the repository Security assessment workflow on native Linux amd64. The workflow builds the application, workers, backups, documentation and proxy, checks the proposed database image, and exercises both the original and replacement database with disposable data. It runs the repository security scanner with refreshed advisories. Preserve the complete assessment artifact including the worker bundle input inventory, direct reports, component inventories and comparison files.

The root assessment retains the original database and connector pins. The separate `candidates/` assessment uses the candidate pins with the same application, builder, worker, backup, proxy and documentation images. Examine both exit statuses and all failures. A completed baseline scan with findings remains visible. Never treat an incomplete scanner run as evidence of remediation.

## Deployment boundary

The installed web controller checks the Dockerfile hash and requires identical incoming and recovery recipes. This branch changes that recipe and its npm inputs. It cannot be delivered directly by the installed controller. Do not change its hash check in place, authorize arbitrary build input, or move this branch onto main.

Before releasing these fixes, prepare and review the exact replacement build inputs for both the baseline and target. Rehearse both image sets through the paired upgrade and rollback path, including both scans and database recovery. Any controller or infrastructure change needs separate owner authorization, a fresh verified recovery point and rollback using the actual retained assets. The database, Caddy and connector remain independently managed. Do not run a project-wide Compose replacement. Verify existing services, TLS, sign-in, OAuth, MCP, worker activity and a new restorable backup before closing the security hold. Leave the Workflow application upgrade to the web interface after clearance.
