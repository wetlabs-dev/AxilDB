# Infrastructure maintenance for web-axildb

**Production remains on hold. Run only preparation until the VM evidence has been reviewed.** This procedure is for the installed e584e88 security controller, application revision `a06d2c1bb892ec3596aca3c267992ff26d0c073b` and the original 153-table database. Stop if those assumptions change. No application upgrade, schema migration, agent replacement or credential change belongs in this procedure.

## 1. Prepare while the site is online

Use Bash on web-axildb as damon. Use a quiet period for CPU and disk activity. Avoid simultaneous builds, cleanup, backups initiated by hand, restores and web updates. The script checks the maintenance lock, updater jobs and recovery journals. It needs more than 32 GiB free before building and more than 24 GiB afterward. It downloads reviewed recipes and a checksum-verified scanner, pulls pinned images, builds locally and saves private assessments on the host. It uses network access during preparation. No external storage or additional running service is required by the application.

```bash
(
  set -eu
  test "$(hostname -s)" = web-axildb
  test "$(uname -m)" = x86_64
  tool=/root/axildb-infra-af5c87b.py
  sha=fb2019428842ef670a2933574280101abe7b5ac117296e25838123fdd7d17491
  if ! sudo test -e "$tool"; then
    tmp=$(sudo mktemp /root/axildb-infra.XXXXXXXX)
    sudo curl --proto '=https' --proto-redir '=https' -fsSL --max-time 90 \
      'https://raw.githubusercontent.com/wetlabs-dev/AxilDB/af5c87b59d39972eed5ddda04e602724c839cf02/scripts/deployment-agent/infrastructure.py' \
      -o "$tmp"
    printf '%s  %s\n' "$sha" "$tmp" | sudo sha256sum -c -
    sudo mv -n "$tmp" "$tool"
  fi
  printf '%s  %s\n' "$sha" "$tool" | sudo sha256sum -c -
  sudo python3 -IB "$tool" prepare
)
```

Save the 16-character ID from the final **Prepared** line. A review directory by itself does not mean preparation succeeded. If the tool exits early, stop. Share the failed check or package findings without environment files, Compose output, tokens, database content or raw logs. Keep old and new images, protected files and the review directory. Do not prune during the rollback window.

## 2. Review the evidence

Use this block after preparation and again in any new Bash session. It defines the command used below. Enter the ID from step 1 when prompted.

```bash
axil_infra() {
  test "$(hostname -s)" = web-axildb || return 1
  [[ "$review" =~ ^[0-9a-f]{16}$ ]] || return 1
  local tool=/root/axildb-infra-af5c87b.py
  local sha=fb2019428842ef670a2933574280101abe7b5ac117296e25838123fdd7d17491
  printf '%s  %s\n' "$sha" "$tool" | sudo sha256sum -c - || return 1
  sudo python3 -IB "$tool" "$1" "$review" "${@:2}"
}
read -r -p 'Paste the 16-character Prepared ID: ' review && axil_infra status
```

Expect `prepared` with no completed replacements. The private record and scan files are under `/root/axildb-phase2/infra-e584e88/<ID>/`. Only share the sanitized preparation summary. Record the actual IDs from the VM. Local and CI builds have different identities.

| Service | Proposed change | Review requirement |
| --- | --- | --- |
| PostgreSQL | Keep 16.16, refresh Alpine packages and replace the gosu privilege drop with su-exec | Zero reported package matches. Use the same data volume. |
| Caddy | Keep 2.11.9, rebuild Go dependencies including go-jose v4 | Zero reported package matches. Preserve Caddyfile, TLS data and config volumes. |
| Cloudflare Tunnel | Pin Cloudflared 2026.12.2 by digest | Compare every match with the exact candidate inventory. Do not carry over a prior digest’s exception. |

A new, changed, fixable or higher-severity tunnel match outside the reviewed list blocks preparation. The known candidate has five medium and eight low matches. No exception is granted by preparing the upgrade. For nonzero matches the operator must separately authorize a documented seven-day decision for the exact scan, or leave the tunnel unchanged. The prompt records an expiry for review. It does not automatically roll the service back. Assign responsibility for rescanning before expiry.

Obtain a fresh verified recovery reference covering the database, Docker volumes, media, Caddy data and keys, host configuration and updater state. Record a safe reference, never a password. Confirm an owner-authorized maintenance window and separate approval for each service. Do not assume a checkpoint taken before intervening writes can recover those writes.

## 3. Exchange one service at a time

Run these commands separately. Stay at the console. The tool repeats the image, release and state checks. It prompts for the owner and recovery reference followed by an exact confirmation including the ID. Use the phrase displayed by the tool. A refusal or an error means stop and check status.

### PostgreSQL

```bash
axil_infra apply db
```

An online restore drill precedes the interruption. The tool stops the application and workers, verifies a second backup with writers stopped, then stops PostgreSQL and checks for a clean exit. It reuses the reviewed volume, checks cluster identity, schema, roles and OAuth signing state, updates the protected database image inventory and starts the application followed by the workers. Allow time for both backup drills. Keep user writes paused until verification succeeds. Run the following before continuing.

```bash
axil_infra verify
```

This checks the active service set and restores a new backup into an isolated project. Confirm sign-in with MFA, existing media and recent successful worker activity in Server Management.

### Caddy

```bash
axil_infra apply caddy
```

Expect a brief routing interruption. Confirm HTTPS, existing public exhibit links, authenticated pages, OAuth discovery and the ChatGPT connection. Stop here if the tunnel risk decision is outstanding.

### Cloudflare Tunnel

```bash
axil_infra apply cloudflared
```

Acknowledge residual findings only with explicit owner approval. Expect a brief tunnel reconnection. Validate the external route from outside the VM, MFA, MCP and sustained routing. Finish with the protected backup and restore drill.

```bash
axil_infra verify
axil_infra status
```

Expect `live` with all three names. Confirm the public revision remains `a06d2c1`. Keep the security and Workflow release decisions separate. This procedure does not publish to main or start a web update.

## 4. Rollback and interrupted maintenance

Use the same pinned script, ID and Bash helper. Begin with `axil_infra status`. A failed application of a service attempts automatic recovery of that service. A successful automatic reversal removes its name from the completed list. Do not revert it twice.

For `applying` or `recovering`, run the rollback command matching the interrupted service first, even if it is absent from the completed list. For `live`, revert only the most recently completed service. Proceed in reverse order only as far as necessary. Check status after each command. Do not paste all three commands together.

| Last service to revert | Command |
| --- | --- |
| Cloudflare Tunnel | `axil_infra rollback cloudflared` |
| Caddy | `axil_infra rollback caddy` |
| PostgreSQL | `axil_infra rollback db` |

Confirm each reversal when prompted. Cloudflare and Caddy reuse the previous configuration and images. Planned PostgreSQL reversal includes another stopped-writer backup and restarts the old binary on the **current** volume. If the initial exchange fails before verification, the interrupted operation can reuse the stopped-writer backup evidence. If the replacement fails later, after verification, the planned rollback requires a running database for a current backup. Stop for incident recovery if it cannot start. Preserve the volume and later writes. No reversal imports a dump, rewinds the VM or discards intervening writes. Restoring the entire VM is a separate incident decision that may lose later records.

After reversal run `axil_infra verify` and repeat the affected checks above. Expect `restored` with an empty list after a full reversal. The older images reintroduce known findings. Keep the release hold.

- For a stale review before the first exchange, repeat step 1 and use the new ID. Between completed exchanges use `axil_infra refresh` to rescan the same images and review the new output. Approval for changed evidence is separate.
- If a terminal operation was interrupted while removing its own hold, `axil_infra clear` verifies the terminal state before removing that specific marker. Never remove a hold by hand.
- If rollback fails, keep the lock files, review evidence, volumes and containers. Stop and investigate before retrying. Do not run project-wide Compose commands, delete volumes, force an image change, edit release journals or start a second upgrade.
