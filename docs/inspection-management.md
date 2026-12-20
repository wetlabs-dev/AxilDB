# Inspections and plant health

## Using the feature

Open **Today’s Care → Inspections & plant issues** as a collection logger or higher. Use **Overview** to see scheduled work and current concerns side by side. The two counts can overlap. A plant can have several issues and more than one check due.

- **Inspections** shows each plant once, oldest checks first. Health and pest checks retain separate dates. Select only checks you performed. For example, recording a health check leaves a due pest check in the list.
- **Plant issues** lists the most severe concerns first. Filter by plant, issue, location, category, severity or trend. Include resolved and dismissed issues to look back at older records. Select a plant to add an observation.
- **Report an issue** opens the plant picker. Select a plant and describe the concern. Leave both checks blank if you did neither.
- **Monitoring** shows current and upcoming periods of extra checks. Resolving an issue leaves monitoring in place. Gardeners can change monitoring from the plant record.
- **Profiles** defines repeat intervals. Open a plant to see its effective schedule, issue history and temporary monitoring. Editors can also follow links from the cadence panel to a specific plant or definition.

A gardener can add the four starter profiles without overwriting profiles of the same name. Running provisioning again skips existing starter keys, including renamed starters. No assignments are made by provisioning.

| Starter | Health interval | Pest interval |
| --- | ---: | ---: |
| Establishment | 7 days | 14 days |
| Sensitive | 14 days | 14 days |
| Standard | 28 days | 28 days |
| Resilient | 42 days | 28 days |

Profiles support day, week, month and year intervals from 1 to 3,650 units. Duplicate to create an independent profile. Archive to prevent new assignments while keeping existing schedules. A version check and a fingerprint of the reviewed target set protect edits. The review estimates checks per 30 days based on inherited intervals. Explicit overrides are excluded. This is an average workload estimate before temporary monitoring and calendar adjustments.

## Data and scheduling

Migration `20261213190000_inspections` adds InspectionProfile, InspectionWatch, PlantIssue and IssueObservation. Collection gains an opt-in grouping preference. PlantDefinition and PlantInstance gain nullable profile references and activation timestamps. No historical events, cadence rows, assignments, observations or treatment plans are inferred or rewritten.

The queue and schedule integrity check use the resolver in `lib/inspections.ts`. Explicit instance decisions, including disabled schedules, take precedence over the instance profile. Explicit definition decisions then take precedence over the definition profile. Without a profile the existing cadence resolver applies. An active watch can introduce a check or shorten its interval. Overlapping watches are compared by calendar due date from the evaluation date, then by stable ID. Start is inclusive, end exclusive. The review date is advisory. Manual termination and expiry uncover the remaining effective settings. An issue and a watch end independently. The audit log retains configuration decisions.

The existing forecast uses the queue. Last completion, manual dates, snoozes, quiet-day rules and existing condition follow-ups remain authoritative. On the inspections page, opt-in grouping combines due routine checks for one accession, retaining each due date and overdue marker. It never moves an upcoming check. This avoids schedule drift caused by early completion. The normal care queue and forecast continue to count obligations separately.

A logger explicitly selects each completed check. The care operation receipt wraps the existing queue completion service and issue writes in one transaction. Two selections create separate HEALTH_CHECK and PEST_CHECK events unless a same-day record already exists. Replaying the request cannot add duplicate events. Reporting a concern alone records no physical care. The transaction links newly created events to each reported issue.

## Issue management

The searchable catalog has 139 entries in ten groups covering foliage, hydration, growth, roots and substrate, arthropods, other organisms, pest evidence, suspected disease, environment and physical damage. Free text is supported. Several concerns can share an observation during intake. Use separate submissions when severity or evidence differs.

An active issue is unique per accession and case-insensitive title. An update requires its ID, title and current version. Each observation preserves status, observer, observation and recording times, severity, trend, assessment, extent, affected structures, evidence and notes. Set Open, Monitoring, Recurring, Resolved or Dismissed explicitly. Recording a healthy check does not close anything. The list supports location, category, severity, trend and text filters, severity-first ordering and sequential plant review.

The web form checks approved, unflagged existing photos against the same collection and plant. Treatment plans and care events must also belong to that accession. Associations store identifiers, never copied files or public media URLs. Treatment and quarantine actions remain independent.

Curator calibration can supply counts from up to 100 recent active issues with the two latest recorded observations per issue. No free text, photo paths or issue IDs enter this summary. Instance profiles and temporary monitoring are excluded from inherited inspection calibration evidence. Existing cadence proposals still require review. There is no automatic diagnosis, closure, treatment or assignment.

## REST and MCP

The registry contains 47 operations. Each new permission below is default-denied. MCP tool names replace dots with underscores. Paths are relative to `/api/v1/`. Site or collection grants must cover the requested collection, including each dependency. All seven require an active gardener or higher with live MFA checks. Writes require an idempotency key.

| Permission | HTTP | Behavior |
| --- | --- | --- |
| care.profiles.read | GET care/profiles | Page through profiles and versions |
| care.inspections.read | GET care/inspections | Read effective settings and watch dates for one active plant |
| care.inspections.monitor | POST care/inspections/monitor | Start one watch with dates and reason, optionally related to a same-plant issue |
| care.inspections.assign.preview | POST care/inspections/assign/preview | Preview assignment or clearing for 1–50 exact accessions |
| care.inspections.assign.commit | POST care/inspections/assign/commit | Commit an approved, unexpired preview with live authorization and state checks |
| care.issues.read | GET care/issues | Page through issues with up to ten latest observations per issue |
| care.issues.observe | POST care/issues/observe | Open one issue or append a version-checked observation |

The assignment uses the existing integration review page, expires after 15 minutes and requires the signed-in owner of the grant to approve those exact record changes. Approval does not attest to physical care. The generated integration inventory is checked separately from the data tests.

## Validation

The local build used Node 22.24.0. Production compilation, TypeScript, typography, care scheduling, cadence, calendar, queue operation, calibration, integration contract, generated inventory, workflow and relational checks passed. The disposable PostgreSQL suite covered migrations, duplicate intake, scope isolation, stale updates, overlapping watches, expiration, combined rollback and replay. The relational fixture rejected duplicate IDs and stale approvals after profile edits. It tested rejection before approval and assignment of exactly two plants after simulated human approval.

The headless browser fixture submitted a profile assignment and two checks with one linked issue at 390 pixels and checked page width again at 1,280 pixels. The extended run checked light and dark themes at both widths and confirmed that explicit resolution leaves a linked watch active until separately ended. Initial navigation took 213–253 ms across two local runs with one accession. Calibration repeated reads took 71–77 ms in the isolated suite. These are smoke measurements. Production-scale latency and memory remain unmeasured.

### Container validation

The local ARM64 rehearsal passed on the application from `e770fd3`. It exercised database migration, restricted role provisioning, delayed PostgreSQL startup, migration hold, worker runs and isolated recovery with OAuth signing state and sample media. The new disposable schema has 153 tables. The existing host path remains pinned to the original 149-table check. A schema-aware host transition is required before production.

The refreshed scanner returned **exit 1** with no execution failures. The app, worker and backup reports contained zero package vulnerability matches. The source and builder each matched the same 22 tar advisories, 21 high and one medium. Secret scanning flagged 24 candidates in existing examples and documentation, including 21 in the earlier findings inventory. No findings were suppressed or newly accepted. The raw reports, exception review and CycloneDX SBOMs were retained locally under `security-artifacts/inspection-management/`. This does not assess the live host or establish native amd64 readiness.

| Local ARM64 image | SHA-256 |
| --- | --- |
| Runner | `3bab085e5952b84731b9228ec1283b9628cc274e0a281e632b65cb45828b4a69` |
| Worker | `e682c05b9a888755f3450b82de66734c6ac2e5447346b94bf515592bc12a94cb` |
| Backup | `e239d5c45cb9462658d178196a110890145752e3b19cc78f8a53d0ad593fc17f` |
| Builder | `f178a3ce4a5d14a4c67d995278434f9b22a6448a371995c5a8bf79a85514b6f4` |

## Release requirements

Keep the Phase II guard enabled. Use only read-only discovery on the VM at this stage.

```sh
(
  set -eu
  test "$(hostname -s)" = web-axildb
  sudo systemctl is-active axildb-deploy.service
  sudo cat /etc/axildb-deploy/phase2-read-only
  sudo python3 -IB /root/axildb-release-77b05ef/scripts/deployment-agent/phase-two-host.py status
  df -h /
  curl -fsS https://app.axildb.com/api/health/ready
  echo
)
```

Compare with [the current production baseline](security/closeout/operations.md). Before any upgrade obtain explicit approval and a fresh off-host recovery point covering PostgreSQL, media, agent state, configuration and secrets. Rehearse the exact native Linux amd64 images, migration and new grants on a restored copy, including existing OAuth state. Review scan results and retain digests and SBOMs. New tables require app access, backup reads and restricted worker reads in `docker/phase2/roles.sql`. The worker uses selected issue columns only. Schema-owner default grants alone do not provision all worker reads.

A reviewed schema-capable release procedure must stop writers, apply the migration once as the migration owner, install the reviewed grants and replace the application and six worker containers together. Verify readiness, existing MFA and OAuth, the pre-existing schedule baseline, inspection capture, reminders, Curator, media and a fresh isolated restore. Keep the previous images and recovery point. Rehearse rollback before opening writes. After writes, preserve changed records and reconcile them before any snapshot restore. The upgraded web service handles the reviewed migration and grants during the first update. No production mutation commands are authorized by this report.

## Outstanding work

- The dedicated inspections page groups already-due checks. Early coordination, grouped forecast projections, guided-round changes, bulk editing in the web UI and a full workload dashboard remain open.
- Curator uses aggregate issue evidence during existing cadence calibration. Dedicated profile and watch recommendations with approval and application remain open.
- External profile editing, definition assignments, individual overrides, ending watches, bulk issue changes, full history pagination and evidence attachments remain outside the exposed API.
- The catalog supports free-text additions per issue. Collection-wide custom catalog maintenance, new photo capture inside the form, dedicated recurrence links and nearby-plant pest analysis remain open.
- Large collections need pagination and performance testing. Browser verification covered both themes but did not cover every workflow. Publishing to main leaves the production schema and running images unchanged until the owner deploys through Application Updates.
