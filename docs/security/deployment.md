# Deployment and infrastructure verification

This assignment does not authorize or perform production deployment, service restarts, credential rotation or database restoration. Repository changes and local candidate images are separate from production remediation.

## Before deployment

Review the residual findings in the assessment report. Take and verify an existing backup, preserve its media archives, and record running image IDs before changing anything. Confirm upload/label/backup mount ownership. Application and workers currently run as root; changing their UID needs a validated bind-mount migration and is not silently included here.

The normal application deployment agent rebuilds the app and configured workers. It deliberately excludes PostgreSQL, Caddy and Cloudflared from routine upgrades. The owner must separately build/recreate the Caddy service and approve the PostgreSQL 16 minor-image update. Keep the database on major 16; never attach a different major to its data volume. The optional docs image is built when that profile is used. Cloudflared is outside checked-in Compose and requires its own inventory and change procedure.

The database port changes from all interfaces to `127.0.0.1:5433`. Check whether any legitimate remote administration depended on that exposure and use an authorized SSH tunnel instead. Compose still contains the historical `plants` database credential and superuser role: coordinate an actual PostgreSQL password/role change and every client’s connection configuration separately. Merely editing an environment file does not rotate an existing database password. No production credential was changed here.

## Verify actual deployed versions

Run locally on the deployment host; do not share full container inspections or environment files:

```sh
git rev-parse HEAD
docker compose ps
docker compose images
docker compose exec -T app node --version
docker compose exec -T app node -p "require('next/package.json').version"
docker compose exec -T db postgres --version
docker compose exec -T caddy caddy version
docker compose exec -T caddy caddy build-info
docker compose exec -T backups pg_dump --version
docker inspect --format '{{.Image}}' <container-name>
docker image inspect --format '{{json .RepoDigests}}' <image-id>
```

Record the exact Cloudflared image ID and `cloudflared --version` using its real service/container name. Verify application health, workers, log errors, uploads/labels, backup creation and restoration into an isolated destination. Verify HTTPS certificate validation, OAuth discovery/JWKS/login/refresh, MCP initialization and a permitted read. A non-intrusive production smoke test must not record care, alter collections or create test users. Use a separate synthetic staging environment for writes and negative authorization tests.

Scan the actual deployed image digests, not only the candidate tags, and compare SBOMs. Validate tunnel routing, streaming and proxy headers against the real Cloudflare configuration. Local HTTP/TLS tests cannot certify the production tunnel or public certificate.

## Rollback

The baseline is `d8cb65126411d822b4d94f5368493b3579285169`. No application schema migration is introduced. Prefer the previously recorded exact app/worker/Caddy image IDs, not a fresh rebuild of floating historical tags. Revert configuration only after checking the data-directory major and host mount ownership. The existing deployment agent retains its normal explicit rollback/backup safeguards; no automatic restoration was added.

Rollback can restore vulnerable npm/OS/Go components and the public database bind. Keep PostgreSQL loopback-only independently if possible, restrict the exposed service, and schedule immediate re-remediation. Do not restore production data simply to undo dependency changes. PostgreSQL major rollback remains outside this assignment; any data-format migration would require a separately tested recovery plan.

## Host inventory required

No reliable production host versions were available. On Ubuntu, collect non-secret version data:

```sh
cat /etc/os-release
uname -r
docker version
docker compose version
containerd --version
apt list --upgradable
pro security-status
```

Have the Windows administrator collect OS build and installed cumulative updates with `Get-ComputerInfo` and `Get-HotFix`, plus Hyper-V host/firmware versions. Compare Ubuntu packages with Ubuntu Security Notices/CVE Tracker and Windows/Hyper-V builds with Microsoft Security Update Guide; follow supported maintenance/reboot procedures. Assess host backup software and Docker access separately. Local Docker Desktop/kernel versions are not evidence of the production Ubuntu or Hyper-V patch state.
