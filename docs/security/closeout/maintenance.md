# Owner maintenance plan

Damon owns alert triage, exception decisions, infrastructure and dependency updates, backup checks, release approval and incident response. No new application permission or external deployment method was created.

## Routine

| When | Action |
|---|---|
| Immediately | Investigate relevant KEV additions, working exploits, reachable critical findings, privilege drift, suspect credentials, repeated failures or loss of recoverability. Contain the affected service, retain evidence and seek approval for disruptive recovery. |
| After a change | Read the live revision, compare image IDs, MFA, API, MCP, worker outcomes, media, labels and the latest backup. Observe 24–48 hours. Do not delete original volumes as part of closeout. |
| Weekly | Review the Monday 09:23 UTC GitHub Security assessment, Dependabot, vendor releases, scan freshness, changed findings, approval expiry and backup history. Investigate a missing run or failed artifact upload the same day. |
| By 20 December 2026 | Review all remaining tunnel and proxy matches plus fallback and build risks. Replace, narrow, reject or explicitly renew each justified decision. The tunnel approval expires at the end of December 20 Eastern. Retain the owner’s prior Phase II approval separately. No automatic renewal. |
| Monthly | Rebuild and test compatible pinned runtime, database, ingress and dependency updates. Refresh the SBOMs. Verify access to encrypted off-host copies and remove superseded recovery assets only after verified restoration, stable operation and owner approval. |
| Quarterly | Retrieve a protected off-host copy and restore to an isolated network. Review risk decisions, privilege needs and provisioning drift. Record elapsed restoration time and data age. |
| Major exposure changes | Test authorization and negative cases for new public routes, shared services, upload handling and external actions before release. |

### Monitoring

The scheduled workflow runs from the default branch. It also handles manual dispatch, release tags and selected PRs. PR coverage is source-only. Full runs build Linux amd64 images, verify cold startup and recovery, run restricted Curator jobs against a mock provider, scan packages and secrets, create CycloneDX inventories and compare the eight image positions with the reviewed CSV. Order is defined in scripts/security/compare.py and security.yml. Change them together. A digest mismatch means the evidence is for a different artifact. An absent version can mean a package change. Neither proves deployment.

On the development Mac, from the checkout, use the following after integration.

```bash
gh run list --workflow security.yml --branch main --limit 5
gh workflow run security.yml --ref main
gh run list --workflow security.yml --branch main --event workflow_dispatch --limit 3
```

Check the selected run and its security-assessment archive. Preserve assessment.json, findings.json, raw image reports, CycloneDX files, KEV data, worker inputs, runtime image IDs, delta.json and exception-review.json in a restricted location before GitHub’s 30-day expiry. Raw private VM evidence stays off GitHub. Distinguish a review result (exit 1) from incomplete execution or an overdue review (exit 2). Never override scanner failure. No approved record suppresses a raw finding or converts a red release gate into a green one. Compare against the exact image, package, version, exposure and dates in [exceptions.json](../exceptions.json). Require a fresh decision for changed scope. A previously reviewed non-applicable path must be rechecked on binary or use changes.

## Supported routine release

**Do not run this just to close the project.** The web agent guard is intentional. Its original deployment engine targets the old Compose project. The guarded status reads the real revision from the Phase II app and permits only monitoring operations. A stale Phase I update would target the wrong services. Leave the systemd identity, socket permissions, key, existing job history and guard intact. Use the owner action in the same deployment-agent directory. This is manual, with the Phase II lock, manifest, state, roles and storage. No manual source editing, web shell or broadened sudo grant is required.

The [read-only discovery and operator bootstrap](operations.md) must pass first. The trusted checkout remains at 98afa22. The initial runtime baseline is 1ce9419 with the existing deployed grants. Only a reviewed descendant of the current release at the exact fetched main tip is eligible. The controller accepts routine application and component code, libraries outside the protected OAuth path, the six existing worker scripts and selected documentation. It rejects changes to migrations, Compose, credentials, dependencies, privileged code or infrastructure. A rejected change requires separate maintenance review. Review code semantics even when paths qualify. Reject incompatible writes, changed secret needs or any data conversion that would break rollback.

### Prepare a real reviewed patch

Use this only during a planned maintenance cycle, from Ubuntu. The release image build runs code from main. Confirm the diff, CI, target and owner trust before building. Preserve the existing release, credentials, off-host copy and tested recovery evidence. The command requires 24 GiB free and will not change live containers. If replacing an earlier successful patch journal, explicitly acknowledge retention only after recording that previous recovery directory.

```bash
(
set -eu
d=/root/axildb-ops-98afa22
test "$(sudo git -C "$d" rev-parse HEAD)" = 98afa2275e5d84b75b4d096e82b62ff0e2d1660d
test -z "$(sudo git -C "$d" status --porcelain)"
sudo git -C "$d" fetch --no-tags origin refs/heads/main
target=$(sudo git -C "$d" rev-parse FETCH_HEAD)
current=$(sudo python3 -I -c 'import json; print(json.load(open("/root/axildb-phase2/state.json"))["revision"])')
sudo git -C "$d" diff --stat "$current" "$target"
printf 'Exact target %s\n' "$target"
read -r -p 'Enter the independently reviewed full SHA to prepare it: ' approved
test "$target" = "$approved"
sudo python3 -IB "$d/scripts/deployment-agent/routine_release.py" prepare "$approved"
)
```

Inspect the private assessment without exposing environment variables. Review each raw report and matching SBOM locally as necessary.

```bash
sudo python3 -I - <<'PY'
from pathlib import Path
import json,collections
root=Path('/root/axildb-phase2')
record=json.loads((root/'routine.json').read_text())
assert record['step']=='review'
folder=root/record['folder']/'assessment'
print(record['next']['revision'],record['inventory'],record['expires'])
for image,item in json.loads((folder/'inventory.json').read_text())['images'].items():
    report=json.loads((folder/(item['services'][0]+'.json')).read_text())
    findings=[v for row in report['Results'] for v in row.get('Vulnerabilities',[])]
    print(item['services'],image,collections.Counter(v['Severity'] for v in findings))
    for v in findings:
        print(v['VulnerabilityID'],v['PkgName'],v['InstalledVersion'],v.get('FixedVersion','unavailable'))
PY
```

Validate the exact candidate images on an isolated host before authorizing downtime. Use the same source revision, confirm the scan IDs and test backward compatibility. The controller checks the production image stamps and scan hashes. Operator evidence is required for candidate testing, recovery and risk disposition. No automation independently certifies the operator’s evidence. Stop if there is no tested recovery point, the scan is incomplete or the available window is too short.

### Authorize, publish and check

The following operation briefly stops the application and its workers. No PostgreSQL or tunnel restart is intended. Enter the owner, validation and review references, verified recovery reference and downtime approval. Never paste a credential. Confirm with PATCH followed by the full reviewed SHA exactly as prompted. A stale approval, image change, altered manifest or database replacement must stop the operation.

```bash
sudo python3 -IB /root/axildb-ops-98afa22/scripts/deployment-agent/routine_release.py apply
```

After success or interruption, inspect the journal before acting.

```bash
sudo python3 -IB /root/axildb-ops-98afa22/scripts/deployment-agent/routine_release.py status
curl -fsS https://app.axildb.com/api/health/ready
echo
```

For live or restored state run the operator checkout’s assurance.py status and repeat the [observation checks](operations.md) using this newer checkout. A review state means no cutover. A handled switch failure attempts recovery against the same database. For applying, recovering or live with a confirmed regression, obtain owner approval and type RESTORE IMAGES when prompted.

```bash
sudo python3 -IB /root/axildb-ops-98afa22/scripts/deployment-agent/routine_release.py rollback
```

If the database ID, prior image, manifest or credentials fail verification, stop. Preserve the journal, do not initiate another patch or an old-volume rollback. Recovery cannot undo data written by incompatible code. The real host patch was deliberately deferred. The disposable integration test used separate image tags for the same binaries, a mocked public health failure and agent probe, real Compose operations and unchanged database identity.

## Deferred backlog

1. Review supported connector, Caddy and PostgreSQL releases weekly. Require a patched official build or renewed scoped decision by December 20. Where no compatible fix exists, document the exact remaining exposure. Keep Caddy, tunnel, database and schema changes separate.
2. Test the next real image-only release using the owner path. The worker startup fix retries only a read-only SQL probe for at most a minute. It never replays a completed or partly executed job. The live app still has the prior behavior.
3. Before upstream maintenance ends, plan Next.js and Node upgrades. Reassess Prisma support, deprecated transitive media dependencies and npm tar compatibility. Keep package manifests and lockfiles synchronized. No major version change is part of this closeout.
4. Evaluate a separate Curator role once the complete workload, secret provisioning, role rotation and fallback have been rehearsed. Validation candidates and disputes provide only identifiers and status. Recommendations and recipe metadata support completeness. Authority matches and acquisition research supply context. Observation and acquisition record IDs support counts. Other workers inherit the role, including access to research titles and bodies. This warrants separate review. No evidence justifies breaking working jobs by revoking the grants immediately.
5. Schedule an application-level authorization, OAuth, media and external-service assessment separately. Keep host and Hyper-V modernization separate as well.

## Lifecycle review and target dates

Version snapshot from the lockfile, pinned image definitions and npm registry on December 13. Support dates are vendor dates where stated. All other dates below are review targets. No major-version migration or unverified toolchain override is included.

| Priority and target | Component and decision |
|---|---|
| 20 December 2026 | Recheck [Cloudflared](https://github.com/cloudflare/cloudflared/releases) 2026.12.0 and [Caddy](https://github.com/caddyserver/caddy/releases) 2.11.9 against stable vendor releases. Test official replacements as released. No promise of a patched build by this date. |
| 5 January 2027 | Validate the 19.2.9 patch against installed React and React DOM 19.2.6 as a pair, and npm 11.21.3 against the current 11.20.0 isolated graph. Neither change is credited as resolving a present production advisory. [React releases](https://react.dev/versions) and [npm releases](https://github.com/npm/cli/releases). |
| 15 January 2027 | Prioritize Next.js 15.5.29 migration planning and compatibility validation on the supported successor. [Next.js 15 security coverage](https://nextjs.org/support-policy) extends through January 31, 2027. Finish migration before then or escalate immediately if blocked. |
| 31 January 2027 | Review Prisma and client 5.22.0 and PDFKit 0.15.2. Both are behind the current lines. No continuing security commitment was verified for those versions. Test a supported stable ORM upgrade and a PDFKit migration separately, including existing labels, fonts, images and deprecated image parsing dependencies. Avoid release candidates. [Prisma releases](https://github.com/prisma/prisma/releases) and [PDFKit releases](https://github.com/foliojs/pdfkit/releases). |
| Monthly from January 2027 | oidc-provider 9.16.1, MCP SDK 1.32.2 and Sharp 0.35.6 matched registry latest in this review. Verify compatible upgrades and security advisories for [OIDC](https://github.com/panva/node-oidc-provider), [MCP](https://github.com/modelcontextprotocol/typescript-sdk) and [Sharp](https://github.com/lovell/sharp). Retest PKCE, consent, token rotation, revocation, scopes and media. A registry tag does not guarantee continued support. |
| 31 March 2027 | Move Node 22.24.0 to a supported LTS after native and toolchain tests, before [April 30, 2027](https://github.com/nodejs/Release/blob/main/schedule.json). |
| Monthly, major planning by May 2028 | Stay current on [PostgreSQL 16](https://www.postgresql.org/support/versioning/) minor patches. Version 16.16 is in the supported major line, which ends in November 2028. Test dump and restore before any major change. |
