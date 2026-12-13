# Operations and recovery · web-axildb

Use the Ubuntu VM as damon. Keep the existing agent configuration, key, service user `axildb-deploy`, original Phase I checkout and `/root/axildb-release-77b05ef`. Never paste a raw Docker inspection, token, database dump, private manifest or agent file. The two projects deliberately share only the edge network. Do not run a project-wide Compose upgrade or remove the read-only guard.

## A. Read-only discovery

From the Mac run `ssh damon@192.168.1.150`. Run the following on Ubuntu.

```bash
(
set -eu
test "$(hostname -s)" = web-axildb
test "$(uname -m)" = x86_64
sudo systemctl is-active axildb-deploy.service
sudo systemctl show -p User --value axildb-deploy.service
sudo cat /etc/axildb-deploy/phase2-read-only
sudo python3 -IB /root/axildb-release-77b05ef/scripts/deployment-agent/phase-two-host.py status
sudo docker inspect -f '{{.Name}} {{.Config.Image}} {{.State.Status}} restarts={{.RestartCount}}' axildb-cloudflared-1 axildb-caddy-1
sudo docker port axilp29d489389732a051b-db-1
df -h /
curl -fsS https://app.axildb.com/api/health/ready
echo
)
```

Expect an active service, guard value `axilp29d489389732a051b`, live state, eight running services and no database port output. For the first production release the app revision is `77b05ef618c1cbad5a6f1105b549b655f3b9f726`. Stop on mismatches.

Install the tested operator tools independently of the running app. This creates a private checkout only. Do not reuse a modified directory. Keep this checkout pinned when discovering releases.

```bash
(
set -eu
v=98afa2275e5d84b75b4d096e82b62ff0e2d1660d
d=/root/axildb-ops-98afa22
if ! sudo test -e "$d"; then
  sudo git clone --no-checkout https://github.com/wetlabs-dev/AxilDB.git "$d"
  sudo git -C "$d" checkout --detach "$v"
fi
test "$(sudo git -C "$d" rev-parse HEAD)" = "$v"
test -z "$(sudo git -C "$d" status --porcelain)"
sudo python3 -IB "$d/scripts/deployment-agent/assurance.py" status
)
```

## B. Recovery evidence

On December 13 the owner confirmed the off-host protected VM backup. A separate online routine backup, `assurance-4250ecc0b1216328`, was restored in an isolated native project. Fresh passwords and roles were provisioned. Table ownership, OAuth signing fingerprint, collection access query, worker login, internal app and OAuth readiness and writable media directories passed. The archive contained 177 uploads and zero labels. Synthetic labels also survived a separate fixture. No normal jobs, external services, tunnel or public endpoints were enabled in the recovery project. The operator tool removes the disposable project and volume. It retains the original archive and root-private checksum record.

To repeat the drill, first verify adequate Docker storage and protect the existing recovery points. This creates another backup. Run during low use. A live database dump and subsequent file archives can have different cutoffs. Quiesce writers under explicit downtime authorization for an exact cross-storage cutoff.

```bash
sudo python3 -IB /root/axildb-ops-98afa22/scripts/deployment-agent/assurance.py drill
```

Require the isolated readiness success line. Stop on failure. An interrupted run may leave a disconnected private project. Identify it from the operation before targeted cleanup. Never prune volumes globally. A historical worker restart is reported and allowed for this backup only after ten stable minutes. Repeated worker restarts, recent restarts and app or database restarts block the drill. Review any warning.

The live project uses `/root/axildb-phase2/axilp29d489389732a051b/compose.json` with `--env-file /dev/null`. Media and backups are under its `media` directory. Credential files and the resolved manifest are sensitive. A routine archive alone lacks the full secret set and does not replace a protected off-host VM recovery point.

Before another change, refresh the encrypted off-host VM copy including Docker volumes, the complete Phase II directory, `/etc/axildb`, `/etc/axildb-deploy`, `/opt/axildb`, `/opt/axildb-deploy`, `/var/lib/axildb-deploy`, systemd units, previous pinned checkouts and Caddy data. Retain original tunnel configuration, MFA encryption material, OAuth state, role configuration, media, manual, job history and approved rollback images. Do not place secrets in Git. The owner’s backup product, repository, retention enforcement and off-host retrieval were not independently inspected.

For disaster recovery restore the protected VM into an isolated Hyper-V network with external connectivity disabled. Disable connectors, agent and job execution before reconnecting any network. Validate the private files and expected volume identities. Start PostgreSQL privately, then validate credentials and roles, then storage ownership, OAuth and app readiness. If reconstructing from the routine archive, use the isolated drill first. Rebuild the restricted roles using the reviewed provisioning functions, preserve signing keys and MFA secrets, and reconcile writes after the chosen recovery point. Require separate owner authorization for data replacement. Only one live writer set and connector may resume. A checkpoint or old database restoration can discard later writes.

## C. Connector preparation and deployment record

**Already executed. Do not replay on the December connector.** For the original November installation, the independently pinned controller was `bca10610c595d7ca6c1b18d9c38f69e3be7f046c`. The review directory name reflects its initial clone. The original project is `axildb` in `/opt/axildb`, using `docker-compose.yml`, `/etc/axildb/production.compose.yml` and `/etc/axildb/axildb.env`. The overlay specifies the tunnel and contains the updated image pin. Caddy has separate Phase I overlays. No extra tunnel, DNS changes, credential rotation or database restart was requested.

```bash
sudo python3 -IB /root/axildb-review-b55ae65/scripts/deployment-agent/connector.py prepare
```

The operator reviewed the exact image, native offline version checks, current route, credential consistency, prior pin, scan, recovery reference and brief ingress interruption. The operator then ran the following once and explicitly confirmed `REPLACE TUNNEL 2026.12.0`.

```bash
sudo python3 -IB /root/axildb-review-b55ae65/scripts/deployment-agent/connector.py apply
```

Only the connector was recreated. Preserve `/root/axildb-phase2/connector-review.json`. Future releases require a new reviewed digest pair and a tested controller revision. A changed overlay, missing source, credential drift or new service topology requires review. Do not edit the installed checker.

## D. Verification and observation

Repeat after 24 hours and again at 48 hours. On the current release the original review checkout is sufficient.

```bash
(
set -eu
sudo python3 -IB /root/axildb-review-b55ae65/scripts/deployment-agent/assurance.py status
sudo docker inspect -f '{{.Config.Image}} {{.State.Status}} restarts={{.RestartCount}} OOM={{.State.OOMKilled}}' axildb-cloudflared-1 axildb-caddy-1
curl -fsS https://app.axildb.com/api/health/ready
echo
curl -fsS https://app.axildb.com/.well-known/oauth-authorization-server |
  python3 -c 'import sys,json; d=json.load(sys.stdin); assert d["issuer"]=="https://app.axildb.com" and "S256" in d["code_challenge_methods_supported"]; print("Discovery OK")'
test "$(curl -sS -o /dev/null -w '%{http_code}' https://app.axildb.com/api/v1/me)" = 401
sudo docker exec axilp29d489389732a051b-db-1 psql -XAt -U plants axildb -c 'SELECT status,count(*),max("updatedAt") FROM "BackupRun" GROUP BY status'
)
```

Compare start timestamps and restarts. The six workers each had one startup retry around 16:30:47 UTC on December 13. App and database had zero Docker restarts. Expect no increase, no OOM, successful worker runs, current backup history and active tunnel. An idle Curator wake is not a completed job. Check the next legitimate run. Verify MFA, existing ChatGPT read access, photos and admin functionality without reauthorizing or fabricating records. Record the observation time, outcome and any incident privately.

## E. Targeted recovery

If the December connector breaks routing or authenticated traffic, check its status first. Failed application can restore the previous pinned image automatically. If the journal is deployed or recovery is interrupted with the December overlay still present, use the following and type `RESTORE TUNNEL`. This intentionally reintroduces the six November high findings. Review them immediately.

```bash
sudo python3 -IB /root/axildb-review-b55ae65/scripts/deployment-agent/connector.py rollback
```

Verify both public endpoints and authenticated access again. If configuration drift is reported, preserve the files and review the private state. Do not force a generic Compose operation.

Only for an **application failure on the original Phase II release**, before any subsequent routine patch, the current-storage fallback remains available under the prior owner procedure. Confirm `FALLBACK 77b05ef618c1` only after approval. It restores the previous binaries against current storage and credentials. It does not correct a database or media failure.

```bash
sudo python3 -IB /root/axildb-release-77b05ef/scripts/deployment-agent/phase-two-host.py fallback
```

After an image-only release use [routine image recovery](maintenance.md) instead. Never run the pre-publication rollback after live traffic.
