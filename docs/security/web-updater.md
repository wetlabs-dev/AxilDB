# Phase II web updater

The one-time bootstrap targets web-axildb on amd64 at 77b05ef. The package changes the agent entry point and adds a private systemd socket and per-request service. The existing config, group, agent key, SQLite history, app mounts, guard and original executable remain in place. The extra socket belongs to axildb-deploy with mode 0600 and is outside the directory mounted in the application.

## Build and install

Build from a reviewed commit using Python 3.11 or newer.

```sh
python3 -IB scripts/deployment-agent/package-web.py /tmp/axildb-web-v1.tar.gz
scp /tmp/axildb-web-v1.tar.gz damon@192.168.1.150:
```

On Ubuntu, verify a current protected off-host copy including the database, media, Phase II state, agent state and credentials. Check that no deployment is active. Use the SHA-256 printed on the trusted build machine. Copy into a private root directory before verification.

```bash
(
  set -eu
  test "$(hostname -s)" = web-axildb
  read -r -p 'Expected SHA-256 from build machine > ' sha
  [[ "$sha" =~ ^[a-f0-9]{64}$ ]]
  d=$(sudo mktemp -d /root/axildb-web.XXXXXXXX)
  sudo install -m 0600 "$HOME/axildb-web-v1.tar.gz" "$d/update.tar.gz"
  printf '%s  %s\n' "$sha" "$d/update.tar.gz" | sudo sha256sum --check
  sudo tar -xzf "$d/update.tar.gz" -C "$d" --no-same-owner
  sudo bash "$d/scripts/deployment-agent/install-web.sh"
)
```

The installer runs the baseline checks before requesting confirmation. Type `INSTALL PHASE II WEB` only when recovery is verified. The original app continues to serve during the agent restart. If the service verification or discovery test fails the installer attempts to restore the old agent. It retains the reviewed files in /opt/axildb-web-v1. Inspect any existing installation before retrying.

## Release workflow

Use Server → Application Updates as a verified server administrator. Check for Updates reads the fixed HTTPS repository and main branch. The prior main at 7c73eb3 has no eligible web release. The first inspection release must contain c1caeec588a5daad30995a34fea427a94f6a8d1a in its ancestry. Preserve this commit when publishing. Review the full target, build results and native amd64 assessment before approval. Run Preflight and confirm downtime and a fresh verified off-host recovery point. For application-only releases, choose Review Upgrade, then Start Upgrade. If database changes are pending, first inspect the SQL and grants, acknowledge the database changes and enter the short target revision shown in the dialog. Approval expires in 30 minutes and binds actor, revision, runtime, database container and reviewed SQL. The host rechecks eligibility before stopping writers. Confirmations and request IDs use the existing authenticated protocol.

The host builds the application, worker and backup images from the exact main revision. Runtime scan matches block cutover. The checked-out controller is independent of target code. The host never executes a target-supplied installation script. The local pinned migration runs in one transaction as axil_migrate including the migration receipt and narrowly scoped worker grants. Review the backup drill and prior image boot in the isolated environment before allowing that transaction on the live database. Each release pauses writers for the backup, restore rehearsal and switch. The browser may temporarily disconnect. Reopen the same page to follow durable progress and check the terminal job, public revision and worker outcomes.

The host permits the pinned additive inspection migration and subsequent compatible application-only releases under the routine scope. New privileges, dependencies, other SQL or topology changes require a reviewed extension to the controller before release. Do not merge unsupported changes as web-ready or remove the original guard. Keep this release channel separate from the old operator routine tool and Phase I deployment engine. Do not use the pinned 149-table operator drill against a migrated database.

## Recovery

**Phase II is the only supported application recovery architecture for the upgraded host.** This supersedes the initial cutover runbook and all earlier instructions to use Phase I fallback. Never invoke an archived cutover script or start the old Compose project. Keep the original configuration directory because the proxy still uses its overlay. The historical source container IDs are evidence only. Preserve current storage, credentials, agent state, the active deployment and its verified rollback manifest and images, and at least three complete Phase II deployment sets. For resource retirement see the [two separate approvals](../APPLICATION_UPDATES.md#phase-i-application-retirement).

If a database, volume or credential failure prevents image recovery, stop writes under a separately approved outage. Validate a consistent recent Phase II backup on an isolated machine, reconcile newer records, and obtain explicit authorization before restoring data. A whole-VM restore also rewinds local grants and revocations. Recheck them before reopening access.

A failed cutover attempts to reactivate the prior manifest and images without reverting the database. A committed additive migration is retained. The rehearsed previous app must start on the upgraded copy before the live migration. Never automatically restore a snapshot over subsequent writes.

After interruption, verify the job and host state. The following journal is for local owner review. Do not publish host logs or private files.

```sh
sudo systemctl status axildb-deploy.service axildb-phase2-update.socket --no-pager
sudo journalctl -u 'axildb-phase2-update@*' -n 40 --no-pager
curl -fsS https://app.axildb.com/api/health/ready
```

If the controller is still working let it finish. Reconcile in the browser when the journal has a verified live or restored result. If interrupted during stopping, migration, activation or recovery, the owner can restore the recorded previous images using the host lock after reviewing the failure and confirming downtime. This command keeps the database.

```sh
sudo python3 -IB /opt/axildb-web-v1/scripts/deployment-agent/web_release.py recover
```

To undo the infrastructure installation while idle, run the command below. This restores the original read-only agent and does not change the live application or database.

```sh
sudo bash /opt/axildb-web-v1/scripts/deployment-agent/install-web.sh uninstall
```
