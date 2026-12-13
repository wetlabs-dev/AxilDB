# Phase II host procedure for web-axildb

## Decision and recovery boundary

Run **preparation only** until the host-specific scan, backup and risk decision have been reviewed. Preparation builds images and reads the current database. It creates a sensitive dump, an internal Docker project and additional image layers on the same host. It does not stop production, change the source database or publish a service. Schedule off-peak and use an uninterrupted terminal. Ensure host storage is protected and the VM has adequate free space and memory. The host check requires more than 16 GiB free. That minimum cannot predict the storage needed by future installations.

This is a one-time maintenance transition for the reviewed Phase I baseline. The new project keeps the existing Caddy and Cloudflared containers and attaches only the replacement app to their network. The replacement database is private. Every service sees the same root-controlled hold directory at `/app/backups/.migration`. The host source is the active project’s `hold` directory under `/root/axildb-phase2`. The old host path under `/opt/axildb` is no longer authoritative after publication. The old database and writers remain stopped after publication. The agent is restricted to status, history and notification handling. It refuses routine web upgrades, recovery operations and cache cleanup against the obsolete project. Do not start the old project, use a generic Compose update, or rerun the Phase I deployment script.

The local rehearsal tests a disposable database, mock Unix socket, private ingress and fixture media. It cannot establish actual owner approval, production MFA or ChatGPT continuity, available host capacity, storage recovery or systemd behavior on the VM.

## 1. Prepare with Phase I serving traffic

From the Mac run `ssh damon@192.168.1.150`. On the Ubuntu VM, run the block below. Use the pinned checkout for every action. The checkout must stay in place because fallback containers mount their connection adapter from it.

```sh
(
  set -eu
  test "$(hostname -s)" = web-axildb
  sudo grep -Eq '(^|[[:space:]])app:3000([[:space:]]|$)' /etc/axildb/Caddyfile || {
    echo 'Stop and review the Caddy upstream before continuing.'
    exit 1
  }
  rev=77b05ef618c1cbad5a6f1105b549b655f3b9f726
  dir=/root/axildb-release-77b05ef
  if ! sudo test -d "$dir/.git"; then
    sudo git clone --no-checkout --single-branch --branch codex/phase-two-hardening https://github.com/wetlabs-dev/AxilDB.git "$dir"
    sudo git -C "$dir" checkout --detach "$rev"
  fi
  test "$(sudo git -C "$dir" rev-parse HEAD)" = "$rev"
  test -z "$(sudo git -C "$dir" status --porcelain)"
  sudo python3 -I "$dir/scripts/deployment-agent/phase-two-host.py" prepare
)
```

Expect `Recorded prepared`, an isolated restore success, three image IDs and raw finding counts. Stop if any command fails. A successful restore does not approve the scan. Database snapshots taken online may contain later changes than an earlier backup. This copy is never promoted. A second restore is mandatory during the actual window.

Inspect the review inventory without printing credentials. Return the output of this block for review. Never share the full configuration, database dumps, credential files, review notes or a raw Docker inspection.

```sh
sudo python3 -I - <<'PY'
import collections, json, pathlib
root=pathlib.Path('/root/axildb-phase2')
plan=json.loads((root/'state.json').read_text())
print(plan['step'],plan['revision'],plan['review'])
assert plan['step']=='prepared'
base=root/plan['review']/'assessment'
for image,row in json.loads((base/'inventory.json').read_text())['images'].items():
    report=json.loads((base/(row['services'][0]+'.json')).read_text())
    matches=[v for result in report['Results'] for v in result.get('Vulnerabilities',[])]
    print(row['services'],image,dict(collections.Counter(v['Severity'] for v in matches)))
PY
```

The scanner is checksum-pinned, refreshes its advisory database and reads Docker images by local ID. Counts can differ from CI because builds refresh distribution packages. Review every new finding and preserve the CycloneDX reports. A missing scanner result or failed refresh blocks approval. Any rerun produces a new private directory and invalidates the old review. Keep recovery information protected. Review retention of stopped rehearsal projects, database volumes and dumps with the owner. Do not prune indiscriminately.

## 2. Owner review before any downtime

This section and all later sections are conditional. Do not authorize migration on the strength of a successful build. Require a fresh independent, protected off-host recovery point with restore evidence covering database, roles, OAuth state, credentials, uploads, labels, manual, backups, Caddy state, Cloudflared configuration, deployment-agent files and job history. Verify the backup belongs to the current baseline. A Hyper-V production checkpoint may supplement this backup. Protect all copies as live secrets. Keep the previous recovery artifacts. A rollback to a checkpoint after new writes would lose those writes.

Review the isolated restore, exact candidate images, existing image risks, fallback risks, storage, upstream reports and the effect of pausing web upgrades. The pinned release contains no schema migration. If a finding cannot be resolved, follow the owner exception process and document its scope and expiry. An approval record never suppresses CI findings. If risk remains unapproved, stop here.

The review is valid for at most 24 hours from preparation and requires scanner intelligence less than 48 hours old. Create a private working copy once per preparation. Replacing a previous record requires first archiving it privately.

```sh
(
  set -eu
  root=/root/axildb-phase2
  review=$(sudo python3 -I -c 'import json; print(json.load(open("/root/axildb-phase2/state.json"))["review"])')
  if sudo test -f "$root/review.json"; then
    sudo mv --no-clobber "$root/review.json" "$root/review-$(date -u +%Y%m%dT%H%M%SZ).json"
  fi
  sudo test ! -e "$root/review.json"
  sudo install -o root -g root -m 0600 "$root/$review/review-template.json" "$root/review.json"
  sudoedit "$root/review.json"
)
```

Record the owner, decision and references to recovery and validation evidence in the four corresponding text fields. Do not include secret values. Preserve the review ID, inventory digest, revision and expiry. Only the owner may enable the two booleans for approval and downtime. A local file records the operator's attestation. The software cannot verify whether an external recovery test actually happened.

## 3. Stage while writes are stopped

During the approved maintenance window run the following on the VM.

```sh
sudo python3 -I /root/axildb-release-77b05ef/scripts/deployment-agent/phase-two-host.py stage
```

Confirm with `STAGE 77b05ef618c1` only when ready for downtime. The controller stops the agent, archives configuration and roles, stops the seven writers, checks for other database clients and takes the final dump. It stops the original database, verifies staged media copies, restores into a fresh PostgreSQL volume, provisions roles, compares OAuth secret fingerprints and authorization counts, and checks app and OAuth readiness privately. It leaves the original storage in place. It rejects unexpected links, special files and existing migration state. Do not remove a hold to force deployment.

Expect `Recorded verified`. **The public site remains unavailable at this point.** Continue promptly with publication or rollback. A handled staging failure attempts to restart Phase I. After a lost connection or interruption always inspect state before taking another action.

```sh
sudo python3 -I /root/axildb-release-77b05ef/scripts/deployment-agent/phase-two-host.py status
```

## 4. Publish or roll back

If the state is `verified`, the recovery and risk approvals remain valid and the staged evidence is satisfactory, publish once.

```sh
sudo python3 -I /root/axildb-release-77b05ef/scripts/deployment-agent/phase-two-host.py publish
```

Confirm with `PUBLISH 77b05ef618c1`. The controller installs the guarded agent, records the write boundary, enables database restart, starts the replacement app on the existing ingress network, checks public readiness and starts all six workers. Expect `Recorded live`. No automatic restore is attempted after routing becomes possible.

| Recorded state | Recovery |
| --- | --- |
| prepared | Production is still on Phase I. No rollback needed. |
| stopping, copying, isolated, verified, rolling-back | Use rollback. It stops the isolated project if started and restarts the original database, writers and agent. |
| rolled-back | Verify Phase I readiness. Prepare again before another attempt. |
| publishing, live, repairing | Use fallback if the release fails. The original database may already be stale. |
| fallback | Phase I images operate on Phase II storage and credentials. Use publish only after the fault has been resolved and the new attempt authorized. |

**Before routing**, the rollback command is below. Confirm with `ROLLBACK 14f6de68a9ce`.

```sh
sudo python3 -I /root/axildb-release-77b05ef/scripts/deployment-agent/phase-two-host.py rollback
```

**After routing**, the image fallback command is below. Confirm with `FALLBACK 77b05ef618c1`.

```sh
sudo python3 -I /root/axildb-release-77b05ef/scripts/deployment-agent/phase-two-host.py fallback
```

Fallback retains the current database, credentials, media and agent guard. It reintroduces Phase I worker tooling and its known findings. It cannot repair a database, volume or credential failure. If the active database cannot be verified or fallback fails, keep the original writers stopped, preserve all data sets and obtain a current recovery copy. Reconcile any newer writes before any full restore. Do not restore the old volume or Hyper-V checkpoint automatically.

## 5. Verify the result

```sh
sudo python3 -I /root/axildb-release-77b05ef/scripts/deployment-agent/phase-two-host.py status
curl -fsS https://app.axildb.com/api/health/ready
sudo systemctl is-active axildb-deploy.service
sudo docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
```

Verify revision `77b05ef618c1cbad5a6f1105b549b655f3b9f726` for live or `14f6de68a9cec3ad0b870351dc1ae443a9830080` for rollback or fallback. Check all services after ten minutes, login with MFA, existing media, an authorized upload and label, an existing ChatGPT connection using read-only queries, REST reads, worker completion, a fresh backup and a separate restore. Verify agent status and notifications. Do not re-enable routine upgrades against the previous project. Preserve the root-private Compose file, credentials, release checkout, state journal and new Docker volume as production state. Update off-host recovery coverage before retiring any previous resources.

## Validation and operational limits

The local ARM64 test built the previous runner and builder from the actual Phase I revision. It used separate disposable projects for source and restored data. It verified private readiness after role transfer, started the previous application with the new credentials, ran all six previous worker entry points once and verified the restored OAuth state after a database restart. A separate isolated network test verified app service discovery and database isolation using a Node HTTP client. It did not test the live Caddy or Cloudflare route. The source project remained available to check that the original data was unchanged. Host systemd operations, host lock coordination, agent restoration and release transitions were tested only in part with fixtures. The real production configuration and full data remain specific to the VM.

The ARM64 scanner identified no matches in the three local Phase II targets and 22 tar matches in the Phase I builder. The overall gate failed. Raw reports and SBOMs are in the ignored directory `security-artifacts/transition-f45af53`. No exceptions were granted. The agent tests exercise simulated stage failure, original restart order and a proxy interruption after the publication journal is durable. No hosted production operation was invoked.

To repeat the optional fallback and routing exercises in a disposable development checkout with the Phase II tags already built, use the following commands. The tests require the Phase I Git object and the additional test harness committed with this runbook.

```sh
(
  set -eu
  old=14f6de68a9cec3ad0b870351dc1ae443a9830080
  src=$(mktemp -d)
  git archive "$old" -o "$src/old.tar"
  mkdir "$src/tree"
  tar -xf "$src/old.tar" -C "$src/tree"
  for target in runner builder
  do
    docker build --target "$target" --build-arg "GIT_COMMIT=$old" -t "axil-phase1-test:$target" "$src/tree"
  done
  AXILDB_TEST_ROUTING=1 AXILDB_TEST_FALLBACK=1 python3 scripts/deployment-agent/phase2.py
)
```

## Native release evidence

[Run 49130034424](https://github.com/wetlabs-dev/AxilDB/actions/runs/49130034424) built revision `77b05ef618c1cbad5a6f1105b549b655f3b9f726` and passed native amd64 runtime, two-project database restore and ownership checks. Local tests additionally exercised private routing and Phase I fallback images. The final deployment-agent suite passed 49 tests. The native inventory, raw results and SBOMs are preserved locally under `security-artifacts/native-49130034424`.

The native gate failed with exit 1, zero scanner execution failures and no KEV matches. Runner, worker and backup each had zero reported matches. The builder had 22, Caddy had 3, PostgreSQL had 66 and optional docs had 957. There were 24 secret candidates, not 24 confirmed disclosures. Zero runtime matches cannot establish absence of vulnerabilities. No finding was suppressed or risk accepted. Review the VM’s actual builds separately before authorizing downtime.
