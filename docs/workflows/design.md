# Workflows design and migration record

## Implementation status

**Release blocked.** The feature branch replaces the checklist editor with versioned Botanical and Treatment protocols. It tracks each accession separately and uses the existing Care Queue and treatment records. A campaign groups participants for review. No participant inherits another plant’s evaluation, treatment or completion. Timing and approvals alone cannot establish that physical work occurred.

The last confirmed live revision and remote main are `a06d2c1bb892ec3596aca3c267992ff26d0c073b`. The published feature checkpoint is `5ed32dae3f325e316735f66760c3741cbb61cd1a` on `codex/longitudinal-workflows`. The separate security branch `codex/workflow-security-fixes` includes the feature and the revised recovery controller at `e584e88a1d2cd4d1224fbdbb7a6ee848c498c908`. No final production target has been approved. Unrelated updater cleanup changes, the prior assessment draft and local TypeScript build state remain outside the feature commits.

The [acceptance record](acceptance.md) tracks each requirement and scenario. [Native rehearsal](https://github.com/wetlabs-dev/AxilDB/actions/runs/50530282580/job/155915013348) tested application revision `22b4814` against the confirmed baseline. Changes through `6c2a493` were confined to controller maintenance, test harnesses and documentation. Upgrade, recovery, rollback, retry and six runtime image scans passed. The broader security assessment failed. The [installed proxy review](acceptance.md#installed-proxy-and-remaining-security-decisions-december-19) separates host findings from those in the rebuilt images.

### Execution model

```mermaid
flowchart TD
  P[Protocol draft] -->|publish| R[Immutable revision]
  R --> C[Campaign with reviewed participants]
  C --> E[Enrollment per accession]
  R -->|pinned revision| E
  E --> V[Stage visit]
  V --> O[Obligation]
  V --> T[Temporary care contribution]
  T --> Q[Existing Care Queue]
  O --> Q
  O -->|treatment occurrence| S[Treatment plan step]
  S --> Q
  D[Canonical domain service] --> F[Physical record and event]
  F -->|eligible match| B[Evidence]
  B --> O
  O -->|transition guards| V
  E --> H[Enrollment history]
  A[Authorized command] --> I[Transaction and request receipt]
  I --> E
```

The migration adds ten protocol tables. Protocol and ProtocolRevision separate editable state from published content. ProtocolCampaign and ProtocolEnrollment distinguish group selection from individual progress. ProtocolVisit, ProtocolObligation and ProtocolContribution own the current schedule and temporary changes. ProtocolEvidence links a specific occurrence to its source. ProtocolHistory retains the sequence of decisions. ProtocolReceipt protects committed request retries. A restore-specific review identity invalidates unused approvals separately from those receipts.

```mermaid
stateDiagram-v2
  [*] --> ACTIVE : reviewed activation
  ACTIVE --> ACTIVE : eligible transition
  ACTIVE --> PAUSED : pause
  PAUSED --> ACTIVE : reviewed resume
  ACTIVE --> BLOCKED : conflict or required review
  BLOCKED --> ACTIVE : authorized resolution
  ACTIVE --> COMPLETED : final guards passed
  ACTIVE --> CANCELLED : cancellation
  PAUSED --> CANCELLED : cancellation
  BLOCKED --> RETIRED : retire disputed execution
```

The diagram shows the usual enrollment paths. A transition can stop immediately in review. A correction can require review of an earlier completed occurrence. Inspect the recorded facts and the linked review before deciding how to proceed. Consult `lib/protocols/engine.ts`, `corrections.ts` and `retention.ts` for the guards on individual decisions.

### Ownership, retention and query paths

A collection owns each template. Publishing validates the draft and creates a numbered revision. Its definition keeps the stage graph, typed parameters, actions, recurrence rules, evaluations and transitions together. Later edits affect only the draft. Each campaign references its original revision. Each participant has a separate enrollment with its own revision, parameter values, timezone, status, version and next wake time. Visits retain the revision used at entry, even after a reviewed migration.

Composite foreign keys bind an enrollment to its collection, accession, campaign and protocol. The optional treatment plan belongs to that same accession and can belong to only one enrollment. The treatment interface reads the enrollment’s execution state. Pause and resume update both records in one transaction. A restricted database trigger projects blocking and completion onto the plan. A scheduled step alone cannot supply application evidence.

The worker scans by status, wake time and ID. Campaign membership is indexed by campaign, status and ID. Accession review uses collection, accession and status. A visit ordinal is unique within an enrollment. Each materialized occurrence is unique by visit, action key and occurrence number. The queue reads due work by collection and status. Temporary care queries use the visit or collection and dimension with the end time. Neither schedule previews nor future campaign projections create physical records.

Source lookups use collection, source type and source ID. The worker checks the original care actor and time, movement actor and move key, or approved photo uploader and creation time. Evidence review rechecks the accession and original reference before offering a choice. Evaluation answers and observations are retained as evidence. Corrections preserve history and can reopen review. Enrollment history pages use creation time and ID to break ties. Request receipts are unique by collection, actor and request key. Restore invalidates unused reviews while retaining completed receipts. Restrictive relations protect historical enrollments and revisions from deletion.

### User interfaces and external operations

| Entry point | Responsibility |
| --- | --- |
| Workflows | Review current work, open campaigns, inspect blocked enrollments and reach the library or historical checklists. |
| Editor and enrollment preview | Validate the definition and parameters, simulate timing and review explicit targets before activation. |
| Accession and timeline | Show personal progression and link existing care records to the visits they satisfied. |
| Care Queue and Quick Care | Carry out real care once. A compatible inspection can satisfy more than one obligation. |
| Treatment Management | Start a linked regimen, record actual preparation and applications, and review the same progression as Workflows. |
| Historical templates and runs | Read old links under collection authorization. Managers can document disposition. Legacy execution and upload completion are disabled. |

The [integration inventory](../integrations/coverage/README.md) and `lib/integrations/registry.ts` define the transport contracts. REST and MCP share the following operation families.

| Family | Scope |
| --- | --- |
| `protocols.templates.read`, `progress.read`, `history.read` | Published definitions, accession state and scoped historical entries. Incidental media and private review notes are not general history output. |
| `protocols.edit`, `publish`, `migrate`, `enroll`, `control` | Reviewed administrative operations. Each family has preview and commit operations. |
| `protocols.evaluate`, `observation`, `evidence`, `report` | Reviewed observations and physical reports. Issue and photo links require their own read permissions. Physical reports require explicit attestation. |
| `treatments.regimen.preview` and `treatments.regimen.commit` | An explicitly treated set of plants and corresponding pending plan steps. Reuses treatment preparation, recording and history permissions. |

Protocol permissions start denied. The registry requires accession, definition, location, recipe and product reads. Progress and history depend on treatment history. Writes also require template and progress access. An authenticated browser review does not grant an integration additional permissions. The service checks current scope and authority at commit. There is no external general-purpose step dispatcher, arbitrary script execution or grant for an AI system to attest to care.

## Starting point

On 17 December the local branch codex/operational-care and origin/main pointed at a06d2c1bb892ec3596aca3c267992ff26d0c073b. The read-only public readiness response showed c4159b15a356. No production records were inspected. Compared with the assessment at 2b31a94, a06d2c1 adds reminder controls, treatment plan state changes, watering corrections and historical filters. The new branch codex/longitudinal-workflows retains those changes. Keep the uncommitted deployment controller, bridge, cleanup installer and tests, updater documentation, assessment and TypeScript cache separate.

## Ownership and boundaries

| Concept | What it owns | How it works with the other features |
|---|---|---|
| Workflow | Published protocols, campaigns, individual visits, timing, evaluations and evidence links | Tracks a finite process for each accession. A timer can open a stage or request an observation. It cannot record physical work. |
| Composite operation | A bounded set of reviewed changes with exact targets, permissions, transaction or execution record, retry identity and receipt | The resulting domain events can satisfy matching obligations. A composite request does not schedule later stages. |
| Routine care | Ongoing husbandry, occurrence identity, due dates, snoozes and care history | Existing scheduling applies active temporary contributions alongside defaults, overrides and inspection settings. The shared queue presents outstanding work. |
| Treatment plan | Recipe, safety rules, targets, preparation, applications and outcomes | New plans use workflow visits and obligations for timing and progression. Linked steps reflect those obligations. Legacy standalone controls are limited to plans without an enrollment. |

The legacy WorkflowTemplate, WorkflowStep, WorkflowRun, WorkflowRunStep and WorkflowRunPlant tables provide archival evidence. Remove server action dispatch, read-time seeding and photo completion. Keep old URLs behind membership and MFA checks. A manager must record an explicit reason for retiring an open run. Retain step state and evidence even for interrupted work. Never generate factual records from a checklist. Block lifecycle operations until unresolved membership is reviewed.

A protocol owns drafts and immutable revisions. Each revision owns a validated finite stage graph. A campaign freezes the selected IDs and parameters. Each enrollment pins a revision and tracks exactly one accession. Stage visits retain their own occurrence number, evaluation evidence, transition reason and timing anchor. A terminal enrollment cannot advance. Index outstanding work by collection, status and due time. Restrict deletion of referenced botanical records.

Use serializable transactions with expected versions and durable request receipts. Recheck active collection membership, MFA and operation authority before mutation. Lock the enrollment before transitions. Match canonical records by scoped identity and qualifying interval, guard duplicate associations and escalate ambiguous evidence. Route corrections to reconciliation. Preserve the care queue’s local date rules and adjustments. Layer temporary contributions over current settings at read time and expire them with their owning visit.

Treatment plans use shared visits and obligations. Existing TreatmentApplication and TreatmentApplicationBatch records own factual evidence. Project treatment steps into the unified queue once. Keep composite operations in lib/integrations/composite.ts as reviewed atomic records. Use lib/events/emit.ts and the existing event processor for bounded reconciliation and elapsed-time checks. No physical effects on timer expiry.

## Release constraints

The original Phase II updater pinned the inspection migration. The owner installed the reviewed replacement after confirming protected recovery. Authenticated discovery reported the current revision and no eligible update because main still matched production. The [live verification record](acceptance.md#controller-installed-and-checked) supersedes the earlier installation hold. The application and schema remain at the baseline.

The [controller maintenance procedure](#maintenance-and-recovery-of-the-installed-controller) is retained for recovery. Do not repeat installation. After security disposition and separately authorized publication, use Application Updates. The rehearsal found one migration at 153 tables and zero pending migrations after rollback at 163 tables. Stop if the observed inventory differs. Production deployment requires separate authorization.

## Treatment and correction review

Each pending treatment occurrence creates one TreatmentPlanStep with the same identifier. A database trigger derives its target, recipe snapshot and time from the active enrollment and visit. The clock has no direct write grant on TreatmentPlan or TreatmentPlanStep. A second trigger projects blocked and completed states onto the scoped plan. Both functions restrict the triggering relation, fix the search path, qualify table names and revoke public execution. Native cancel and retirement close pending projections explicitly. Restore tests must include the projection functions and verify their owners.

Application submission acquires the collection catalog lock and validates the actual application time. Batch review binds an explicitly selected step per accession. An unselected step stays open. Shared volume is stored once, while an unmeasured allocation remains unknown. A logger cannot satisfy a regimen step. The existing external shared-preparation contract does not authorize advancing plan steps.

When a linked record is corrected, historical evidence stays immutable. The affected obligation enters review, active progression stops and temporary care ends. The history records prior enrollment and plan states and the affected visits. A manager can accept a changed watering date in the current visit only when it still qualifies and no later occurrence in the series has been resolved. A completion-based recurrence is rescheduled from the corrected fact. A calendar-based recurrence keeps its original series. If the corrected time reaches or passes the next date, that next occurrence needs a strictly later record. The manager sees the proposed date before accepting it. Resuming requires the initiator to retain active access and two-factor authentication. A changed deadline invalidates the previous missed-window acknowledgement for that occurrence alone. Accepting a stale date fails. Retirement closes remaining work and marks contested steps disputed. It preserves both observed facts and their original associations. Retirement does not itself void a physical application.

In Recent history, expand Evidence flagged for review to see which visits had occurred when the record changed. Open the resolution to check the accepted watering date or retirement decision. Managers can see the reason. New date reviews preserve the original time and any recalculated next watering alongside the corrected time. This is a snapshot of the schedule at review. Check the current obligation before performing work. Older resolutions without a timing snapshot show only the stored decision and available date.

## Regression reproduction

Use Node 22.24.0 with the locked dependencies and generated Prisma client. Run from the repository root with Docker available and ports 55445 and 3105 free. Use a disposable build checkout for the browser run.

```sh
npm run check:workflows
npm run check:treatments
npm run check:events
bash scripts/check-protocol-upgrade.sh
npm run build
PROTOCOL_UI_BUILD="$PWD" bash scripts/check-protocol-upgrade.sh
```

The fixture creates an isolated loopback database, migrates through inspections, seeds legacy records and compares the restored baseline. It runs the protocol migration with the migration identity, exercises restricted app and worker paths, then compares a second restored database. The optional browser pass requires Chrome. It uses a synthetic session. These checks do not exercise the deployed web updater.

### Reviewing care after a restore

Keep workers and public routing on hold while reviewing the restored collection. Record the backup cutoff, restore time and the period of potentially missing work. Check the restored revision, active enrollments, pending obligations, temporary settings and treatment applications against the backup inventory. Review integration grants, revoked shares and outstanding approvals before releasing access. A whole-machine rollback also restores the local revocation state captured at that time.

For each uncertain accession, compare the original care record and application history with any retained labels, notes and operator reports. A saved care record may still be waiting for its event to reach the workflow. Allow that event to reconcile after the recovery checks pass. Do not record the same work again to clear a pending item.

An event committed after the backup can be missing even if the plant was watered or treated. A pending task alone cannot establish that physical care is due. Keep uncertain work paused and require an authorized person to reconcile it before repeating care. Record verified missing facts through the relevant care or treatment form using the actual time. If the event cannot be verified, preserve the uncertainty and seek a manager’s decision. After workers resume, check the evidence links, next eligible time and treatment totals before resuming routine work.

### Reviewing interrupted checklists

Open Workflows → Historical checklists → Needs review. Inspect the original accession records before repeating any work. A manager can retire an active run or acknowledge an interrupted step on a closed run. Both actions require a review note and confirmation. Acknowledgment retains the original run status, timestamps, step details and linked records. It removes the run from Needs review while preserving the link in All runs. Neither action confirms an uncertain physical event. Enter any missing facts separately through the applicable care, movement or treatment record.

Open **All runs** and select the checklist to see the review date. Managers can also see the original review note. A missing, repeated or unknown decision is rejected. An unverified manager session must sign in again and complete two-factor verification before continuing. A server administrator needs active collection membership to open the archive.

Legacy checklists sometimes copied step notes into care records, specimen notes, movement and quarantine history. The public view checks primary and secondary receipt references and the origin fields saved with care events. It retains the botanical facts while omitting linked notes. Do not infer origin from matching text, dates or plant names. For interrupted steps without provenance, inspect the underlying records before sharing a collection or enabling exhibit notes. Review earlier exports separately because a new display rule cannot recall a downloaded copy.

### Enrollment authority

Both scheduled and event-driven progression check the initiator’s current collection membership, role, account state and MFA. If authority has lapsed, the worker blocks progression and ends temporary configuration. The underlying botanical event remains intact. Restore legitimate authority before retrying. A manager may cancel the enrollment instead. Reviewing a block cannot confer the initiator’s former permissions on another user.

The care queue excludes settings from an unauthorized initiator immediately. Each domain event worker pass checks up to 25 active enrollments with lost authority, including those waiting indefinitely for physical work. The clock locks each candidate, checks the version and revalidates the member who initiated that particular enrollment. It records a hold as `system:protocol-clock` and ends only that enrollment’s contributions. Restoring access does not resume a held enrollment automatically. A manager must retry. Check the domain event worker run for failed checks.

Managers review competing matches in pages of 25. A link claims a factual record once. Other obligations stay open. An alert remains while another eligible, unclaimed match exists for that enrollment. The original ambiguous matches remain in history.

### Conflicting destinations

Open move requests for one accession must agree on the location. Open repotting requests must agree on the substrate version, including a version selected from a recommendation. Future stages and unopened exit actions do not reserve a destination. Compare active Workflows on the accession before acting. If targets differ, the enrollment opening the conflict is blocked and its temporary settings end. Resolve the other request or cancel the conflicting enrollment. A manager can retry with a reason. Resume previews also check the open destinations. A retry does not move or repot a plant. Matching targets still require the normal evidence checks.

### Managing a campaign

Open Workflows, then select a campaign heading. The overview covers the whole campaign, including past participants. The list below it reflects the selected filters. Open **Stage and activation distributions** to drill into a stage on a specific revision. Activation dates use the viewer’s timezone. Each distribution row uses the database end marker to open current records or history. **History** includes retired enrollments and a separate review filter for corrected evidence. For gardeners and managers, a treatment campaign groups the latest observation for each nonvoided application on a linked step. Equal observation times are ordered by entry time and then record ID. No outcome recorded is separate from an explicitly unknown assessment. The default-denied [campaign summary operation](../integrations/coverage/README.md#longitudinal-workflows) shares these counts with REST and MCP. A completed application records an action and does not establish a treatment outcome.

To extend an existing campaign, choose **Add accessions**, check the individual plants and preview the selection. Review the original settings, exclusions, temporary care overlaps and any treatment warnings before activation. Published revisions can diverge after enrollment. Adding a participant uses the original campaign revision and leaves existing enrollments in place. An archived protocol cannot accept new participants.

### Managing selected participants

On a campaign’s current participant list, check up to 25 individual enrollments on the page. Gardeners can review a pause for active participants. Managers can also review cancellation or reassignment. Enter a reason for a pause or cancellation. Review the accession identifiers, current stages, linked plans and affected temporary settings before confirming.

A selection expires after 15 minutes. If any participant has changed, return to the campaign and review a fresh selection. The change applies to all reviewed rows in one transaction. Retrying a saved confirmation returns the original per-accession results. No administrative action records physical care or advances a participant to a later stage.

### Following one accession

Active workflows shows up to six ongoing enrollments with a link to the full filtered list. Open a protocol name to inspect temporary settings, perform an eligible action or review an evaluation. Workflow history opens past participation for this plant. Paused participants retain their stage and progress while action prompts are hidden.

The member timeline uses the latest 200 significant protocol records. It resolves names from recorded revision IDs and omits scheduler retries. Existing visible care records can link to multiple enrollments. A missing or hidden source record is never reconstructed from workflow metadata. Plant health metrics are calculated before adding administrative milestones.

### Editing named values and stage timing

In the protocol editor, expand a parameter to change its label, default or bounds. A stage can use a fixed quantity or a required parameter of the matching type and unit. Changing a bound parameter’s label retains its connections. Disconnect it from stages before changing its type or deleting it. Choose hours for elapsed time and days for calendar intervals.

Open Timing and transitions to review the clock anchor and wait. Open each stage in Earliest schedule to inspect projected actions, temporary settings and alternative paths. A projection assumes immediate responses and does not record work or reserve appointments. Required inputs without defaults need values before a schedule can be calculated.

### Checking a draft without enrollment

In Earliest schedule, leave the accession blank to model a hypothetical plant. Enter an exact active accession ID from this collection to compare current temporary care settings, check treatment history and resolve a recommended substrate. Choose **Try other parameter values** to test a different interval or recipe without changing the draft. Choose **Check references and conflicts** after changing any value.

The clock starts at the editor’s initial timestamp. Minimum duration is elapsed time, with one day representing 24 elapsed hours in that summary. Stage dates use the selected timezone and calendar units. Future stages are compared with settings active at the time of the check. The comparison flags potential conflicts even when an existing setting might end before the projected stage. Enrollment and execution recheck current data.

### Creating a reusable treatment schedule

A collection manager can choose **Create treatment protocol** on an active recipe in Treatment Management. The draft uses the existing recipe reference. A configured repeat count excludes the first application, so two repeats produce three applications. Missing timing defaults remain unset. Check the original label before choosing values.

The ordinary schedule editor keeps the first delay, interval from actual application, total count and final evaluation in one place. The initial delay is in calendar days from activation. Enter instructions and early stopping criteria for the operator. Those notes do not automatically cancel work. Check the projected dates and run the reference and conflict review. Publishing creates a reusable revision. Previewing enrollment does not start a plan or record an application.

### Starting a plan for one accession

In Treatment Management, choose **Start a plan**, select a published treatment schedule and choose the plant, its open condition, or both. The two selections must agree. Configure the plan, review the projected dates and recipe, then confirm activation. The resulting Treatment Plan links to its workflow enrollment. An application is recorded only after a separate physical action report.

A condition with an active, paused or blocked plan cannot silently receive a replacement through this form. Review the existing plan before proceeding. If the condition changes after preview, repeat the review. The web form no longer accepts free-form step lines or a separate start date. Timing and any first delay are controlled by the selected protocol.

For a completed or cancelled plan, choose **Configure follow-up plan**. Check the plant selection and choose a current schedule. Select an open condition if appropriate. The original plan remains in history. Its condition, recipe, instructions, timing and application records do not carry forward automatically.

### Reading treatment progress

Treatment Plans and the accession workflow show the same regimen card. The next scheduled application is a planning date. Check current recipe and product safety before applying anything. A full application count may still leave an evaluation pending. An earlier evaluation stays in history and cannot establish the response to a later application. The linked condition has its own status. Recording an observation does not automatically resolve the condition.

### Individual volumes in a shared treatment

Enter the total prepared volume once. Under **Individual application details**, enter the volume of mixture applied in milliliters only when measured. Leave it blank for unmeasured plants. Product dose and applied mixture volume are separate measurements. Enter the individual product dose in the same unit as the shared dose. If you enter both measurements for a plant, their ratio must match the batch concentration. They describe a single portion. The preparation check combines dose-only and volume-only entries without storing any inferred measurements. The sum of measured portions cannot exceed the preparation. If any treated plant has an unknown volume, the measured portions must leave some mixture for it. AxilDB does not divide the mixture equally or infer how much was left or discarded.

The individual application snapshot keeps the reported amount. Voiding that application removes it from the current preparation read while retaining its history. The original preparation amount stays unchanged.

### Late treatment applications

Use the actual application time. Review the schedule and product instructions if an application occurred on a later calendar date in the enrollment time zone. Confirm the timing review separately from the physical application. This conservative review rule flags any later local date because a product-specific maximum delay cannot be inferred.

The next application is scheduled from the actual application time. It must also satisfy the recipe’s minimum elapsed interval. Across a spring clock change, seven calendar days can be only 167 hours, so a seven-day minimum can move the next eligible time one hour later. Check references in the draft editor to include that minimum. Enrollment checks the selected recipe again. No missed application is filled in automatically.

### Archiving or transferring an accession

Open **Active workflows** on the accession. Expand **Review before archive or transfer** for each enrollment to see its campaign, temporary settings, outstanding application steps and pending evaluations. Follow the enrollment link to inspect its history. For a transfer, loss or death, a manager can cancel each unfinished enrollment and record the actual reason. Pausing leaves the enrollment open. Do not mark an application or evaluation complete merely to remove a blocker.

Resolve any active historical checklist separately. Request or accept the transfer only after these reviews. Acceptance checks again because new work may have started while a request was pending. The receiving collection sees a generic request for source review. The source retains its history, including cancellation reasons. The receiving accession does not inherit pending workflow work. An accession with workflow history cannot be hard deleted, including through its plant definition.

### Outstanding workflow reviews after recovery

A logical PostgreSQL restore refreshes the single-row materialized view `public.protocol_review_epoch`. Its random UUID distinguishes restored reviews from current ones. The workflow migration creates the view. The application reads it when comparing pending enrollment, campaign, resume and revision migration reviews, protocol integration approvals, treatment plan enrollment and shared regimen preparations. A missing or unpopulated view blocks these comparisons. No network service is involved.

After restoring, discard old review pages. Recheck what actually happened and request fresh previews for any remaining changes. Completed request receipts retain their original identity for safe retries. A service restart or whole-machine checkpoint restore preserves the captured database generation. This mechanism does not invalidate credentials, replace a host recovery hold or protect against rollback of the entire machine.

### Diagnosing delayed work

Collection managers can open Workflows → Diagnostics. Each filter counts enrollments in this collection. A blocked enrollment can also have a care conflict, so the counts overlap. Transitions due shows administrative checks whose scheduled time has arrived. A human task can still be waiting even when there are no transitions due.

Open a listed accession to resolve ambiguous evidence, review a correction or address a temporary care conflict. Check the original records before retrying. A retry evaluates the workflow again. It does not attest to an application or another physical action. Use Historical checklists for interrupted legacy work.

After an automatic transition fails, the worker schedules up to four more attempts with delays of two, four, eight and sixteen minutes. A fifth failure blocks the enrollment and ends its temporary care settings. Select Transition failures, expand Recent transition history and open the affected accession. Once the cause is resolved, choose Manage enrollment, enter a reason and select Retry enrollment. The original enrollment authority must still be valid. Check the resulting stage and any outstanding manual decision.

Collection event counts include care, movement and photo events that may have no workflow association. The claim age uses the event worker threshold configured for the web process. A worker that stops after recording evidence can leave an unacknowledged event. Let the worker reclaim it. If failures persist, a server administrator can review failed deliveries in Server Management → Events. Do not repeat a treatment because an event is late.

### Authoring and revision review

In Protocol library, a collection manager can create a botanical draft with one manual stage or start from an editable treatment schedule. Review the example schedule before use. Category, description and intended outcome may remain blank while drafting. The editor also accepts optional applicability guidance and an estimate in days. Estimates do not determine when work becomes due.

Saving changes the draft. Publishing checks the full definition and collection references and creates an immutable revision. The library keeps the published name on enrollment links when a draft is renamed. Managers can open Revision history to compare the published definitions, publication dates, actor identifiers and enrollment counts. Existing enrollments keep their revision.

### Retiring or deleting drafts

Archive a published workflow to prevent new enrollments. Restore it to make it available again. Existing enrollments keep their revision in either case. To discard an unpublished draft, open **Delete unused draft**, check the confirmation beside the draft name and select **Delete draft**. The server checks manager access, the current version, archive status and revision history. A stale edit requires a fresh review. The audit entry and retry receipt survive deletion.

Adding the same example twice returns the existing protocol. Adding it after deletion creates a distinct record, so an old tab cannot save over the replacement. Duplicate makes an independent draft from the current draft content.

### Required records and treatment defaults

Open **Permissions and required records** in the editor or before enrollment to see the actions that may occur across branches. A manual decision cannot substitute for a care record. Report deflasking, rinsing, planting, venting, uncovering and observation only after they happen. Movement, care, photos and treatment applications use their own records.

When a draft selects a treatment recipe by default, publication checks the recipe, dose, product availability, application count and minimum interval. For an unset count or interval, the check uses the lowest allowed count and longest allowed interval to detect an impossible schedule. A draft without a selected recipe must be checked against the actual selection at enrollment. Enrollment repeats the checks with the supplied values and accession history.

### Resolving parameters

Use a stable parameter key to connect a value to more than one stage. Renaming its label preserves those connections. A supplied value takes precedence over the revision default, including zero and an explicit No. An omitted optional value without a default remains unset. Missing required values without defaults prevent enrollment. Adding an accession to a campaign reuses the campaign’s settings.

Integer bounds must be safe whole numbers. Durations use positive whole days or hours. Decimal measurements retain the unit’s capitalization. A measurement unit describes the value and does not convert it. Date and time values require an explicit offset. Before activation, check **Enrollment settings** for the resolved values. Changing a simulation value does not change a draft or enrollment.

The reference types accept identifiers, then check availability within the collection. An identifier alone does not establish that a location, treatment, substrate version or inspection profile is available.

### Comparing normal care

Open **Normal settings before enrollment** during review. Activation rechecks the selected accessions and saves the resolved routine settings in each enrollment. If a location, normal cadence or substrate recommendation changes the reviewed values, preview again.

On an accession workflow, gardeners and managers can open **Compare normal care settings**. The enrollment snapshot stays fixed. The current column resolves the accession’s own overrides, plant definition, applicable inspection profiles and active inspection watches each time the page opens. Both columns exclude contributions from all workflows. Older enrollments without snapshots show that gap explicitly. No historical values are inferred from current settings.

A recommended substrate in this comparison is informational. A repotting stage resolves the recommendation at entry. Missing or tied primary recommendations require review. Only the actual recorded repotting establishes which substrate was used.

Enrollment records the identifiers and revisions of assigned accession and definition inspection profiles. An assignment can coexist with an overriding interval or monitoring watch. Use the health and pest frequency lines to see which settings actually apply.

For a stage that uses the primary substrate recommendation, the accession workflow shows the selected recipe and version separately from current recommendations. Managers can open **Review substrate recommendations** to resolve missing or tied priorities, then retry the blocked enrollment. Changing a recommendation does not replace a version already selected by the stage. If that version is no longer appropriate, cancel and explicitly review a new enrollment. Record the substrate actually used even when it differs from the recommendation.

### Recurring work

In the advanced stage editor, select **Repeat this action**, set a total count and interval, then choose the timing anchor. The first occurrence starts at stage entry unless you set a first-action delay. Actual completion starts the interval when work happens. Previous scheduled date keeps the original calendar series. If an observation arrives late, the next occurrence still requires a distinct later record. Treatments always use actual application time and the recipe’s minimum interval.

The missed window begins one full repeat interval after the actionable due time. The clock worker, incoming care records and direct reports use the same deadline. A late record can arrive before the next worker check. For outstanding work, the system records the missed window once alongside the resolution. For work requiring review, it retains a matching care record for manager selection. Direct submissions requiring review are refused until the worker places the hold and a manager retries. By default the work stays outstanding. For required actions, **Hold for manager review** pauses progression and removes temporary settings until a manager reviews the schedule and retries. Retry leaves the original task pending. The missed-window history remains after resolution. A delayed worker cannot infer a missing physical action from elapsed time.

For a fixed recurrence, the accession shows the original schedule when the previous completion pushes the next actionable time past it. A separate record must follow the previous completion. Later nominal dates still follow the original series.

Required occurrences gate stage exit. Unfinished optional work is superseded on normal exit. Cancellation retains outstanding occurrences as cancelled. A waiver records a decision separately from physical completion. Do not add doses to compensate for missed treatment.

### A care record arrives while work is held

A missed-window entry means the workflow had no linked record at the check. It does not prove the care never happened. If a matching care event arrives during that hold, a manager sees a notice on the accession. Review the schedule, retry the enrollment and compare the existing record’s identifier and time with the occurrence. Select **Link this record to this obligation** only when they match. Do not perform or log care again just to advance the stage.

Retry alone does not link a record. The link rechecks current authorization, enrollment version, the source record, timing and any required recipe or destination. An already linked record cannot advance the next occurrence. Completion-based intervals use the recorded time of care.

### Stage exit actions

Choose **Action timing** in the advanced editor. Entry actions open when the stage begins. Exit actions open after required entry work and the stage wait, before evaluation or a manual transition. The first-action delay for an exit action starts when the worker or a user action actually opens it. The projected schedule assumes the worker runs on time.

Exit actions are required. To offer optional work, use an entry action and clear **Required**. Unfinished optional actions become superseded when the stage advances. Treatments use the treatment schedule from stage entry. A stage anchored to completed actions needs at least one required entry action. No exit action can start its own waiting period.

If a corrected watering date would have moved the opening of exit actions later, review the dependent work before retiring the enrollment. A date correction cannot silently leave an exit action open early.

### Manual progression and repeated evaluations

Choose **Manual** under **Timing and transitions** to require confirmation after the stage prerequisites, wait and exit actions. Use a separate stage if a manual confirmation must follow an evaluation. A manager can waive an eligible milestone with a reason only when the editor allowed it. Treatments always require an application. The waiver resolves one occurrence without recording physical work. A wait anchored to required actions includes the time of that decision. Managers can read the reason in the accession’s recent history. Other readers see the milestone and occurrence only.

For a question that can repeat, set a manager review interval of 1–1,000 answers or leave it blank. For example, with an interval of two, if the same accession returns to the question after two answers on that revision, the next evaluation waits for review. A final answer that exits the loop needs no further review. While blocked, temporary settings are withdrawn. A manager can cancel or retry with a reason. Retry checks for conflicts and reopens the same question without answering it.

### Evidence for an evaluation

On the accession’s Workflow page, choose the observed result. Select **Include a measurement** to enter a number and its unit together. Use observation notes to describe what was measured. Leave the box clear if no reading was taken. A zero reading is saved as zero.

**Link an issue observation** lists up to 24 recent observations of this plant from the current visit. Selecting one links the existing record without changing its severity, status or care history. A stage that requires a photo still needs a separate approved photo. Gardeners and managers can expand an evaluation in recent history to see when it was observed, the evaluator’s membership label when available, the measurement, notes and linked observation. A link that no longer belongs to this accession and collection is shown as unavailable.

### Pausing and resuming an accession

A pause removes the accession’s temporary settings from this Workflow and stops automatic advancement. The clock keeps running. Existing due dates, including dates on linked treatment steps, stay fixed. Other accessions in the campaign continue independently.

Open the paused accession and read **Review before resuming**. Check the deadlines, overdue work, elapsed wait and temporary settings. Settings marked **After required entry work** stay off until the required entry actions are resolved. A conflicting interval or missed recurrence that requires manager review can block progression on resume. Resolve the conflict or review the missed work before retrying. The original occurrence remains pending. No watering, inspection or treatment application is inferred.

Resuming checks the reviewed state again. If an interval crosses a review threshold or another active Workflow introduces a conflict, read the refreshed preview and confirm again. Elapsed waits can advance the accession immediately when no further human decision or required work is outstanding.

### Reading long histories and projecting due work

The accession workflow page opens at the latest 50 entries. Older and newer links use the timestamp and ID of an entry in the same collection and enrollment, so identical timestamps have a stable order. Return to the latest entries to see newly recorded work. The history query resolves a visit and its revision and matches evidence by obligation, source type and source ID.

The staff Care Queue reads Workflow enrollments in pages of 250 for groups of up to 250 accessions. It gathers the full group before matching shared inspections so a page boundary cannot separate obligations for one accession. Published definitions are reused within that request. This bounds individual reads. The complete queue response still grows with the number of tasks.

### Reordering stages in the editor

Use Move earlier or Move later to reposition a stage. Keyboard users can tab to either button and press Enter or Space. After a move, focus returns to the stage heading. Adding a stage focuses its heading. Removing a stage focuses the following stage, or the previous one if the last stage was removed.

The first stage is the entry point. Reordering preserves the existing destinations on each transition. Review the entry point and follow the progression in the schedule preview before publishing. If a stage points to a removed destination, open Timing and transitions on the stage with the warning. Select a replacement for each affected answer or choose Finish protocol only where completion is intended.

### Postponing one treatment

From the Treatment Plan, open **Review regimen, timing and outcome**. A manager can select **Postpone this application** for a pending application on an active accession. Use the displayed enrollment time zone, choose a later time and give a reason. Avoid skipped or repeated clock times. Review any missed interval first. The same step stays open and cannot be recorded before the new time. History preserves the previous date, replacement date and manager attribution. Only managers see the reason in this view.

The transaction checks the current enrollment version, authority, pinned recipe and products, expiry at the proposed time, recorded applications, interval and count. The Treatment Plan mirrors the obligation date and the worker recalculates its next review. Other participants keep their schedules. Actual recording still requires separate evidence and another safety check.

### Collection intelligence

Open **Care → Collection intelligence → Workflow review** to see counts for ongoing enrollments. Each link opens the matching Workflow filter. Counts can change between viewing the report and opening the list. Temporary care conflicts and missing or tied substrate recommendations are subsets of blocked enrollments. Overdue treatments and evaluations count only active enrollments, once per category. A pause removes the enrollment from overdue counts while preserving the original dates.

The report reads current records without generating recommendations or changing AI Curator authority. No AI service, observation inference or background write is involved. The existing permission checks apply to the linked records. Connected clients need the separate Workflow insights permission.

### Care Queue projection

Routine schedules use one last completion time per accession and activity. Tied timestamps give the same anchor. Current temporary settings come from active enrollments, open visits and contributions that have already started. The existing inspection and care cadence resolver still chooses the effective value.

The queue groups 250 accessions at a time and pages enrollments by ID before joining their pending obligations. A review can remain visible without an open visit. The queue combines compatible inspections only after loading all pages for the group. Treatment Plan steps remain the source for treatment applications. The request caches immutable revision definitions and discards them after projection.

### Where to find Workflows

Use **Workflows** in the sidebar for the protocol library, campaigns, bulk enrollment, current progress and history. A protocol defines the stages. Publishing creates a revision. Each accession follows its own enrollment, even when a campaign groups several plants. An evaluation records a decision and a transition moves the enrollment between stages.

- On the collection dashboard, **Blocked workflows** opens the filtered list. Only active staff with verified two-factor authentication see this review count, and only when there is work to review.
- Open an accession to enroll it or review progress. During quarantine, the quarantine card links to an active enrollment or to the accession’s filtered list when several are active. The link establishes no relationship between a protocol and the quarantine decision. Use the quarantine controls to record release.
- Plant Instances and location pages have no bulk Workflow launchers. Moving a plant does not enroll it in a campaign.
- The Care Queue and its location board share the same cards. Review an obligation from its card or follow the Workflow links on a matching routine task.
- **Treatments → Start a plan** uses a treatment protocol. Review the selected recipe and dates before activation.

A composite integration operation submits a reviewed set of changes. It does not create a botanical Workflow by itself. An actual care record submitted through such an operation can satisfy an eligible milestone through the same event matching used for the web interface.

### Selecting across searches

In **Workflows → Protocol library → Enroll accessions**, choose **Checked accessions**. Search by accession identifier and check the plants you want. Search again to find other plants. Earlier choices stay under **Selected outside these results**, where you can uncheck them. Each result list shows up to 100 plants. A single preview accepts up to 100 explicit selections.

Changing the selection method changes which targets are submitted. For example, **Location** submits the selected location and the optional descendant setting. It does not add previously checked plants to the location. Review the names, exclusions, overlaps and timing before activating. If the reviewed membership or settings change, prepare a new preview.

### Reviewing who did what

A template change produces an audit entry for the acting user, operation, protocol and version. A preview produces a collection- and actor-scoped receipt. Activation consumes that preview once and records its key on each enrollment. A preview alone cannot establish that care took place.

Follow the enrollment history from activation through stage entries, transitions, decisions and completion. Match each visit to its revision and stage. The clock uses `system:protocol-clock` for timed progression. The event processor uses `system:protocol-events` for administrative holds and ambiguous matches. For a care milestone, follow the evidence link to the original record and its reporter. Do not interpret the time a worker processed the event as the time the work occurred.

Older development builds could record the preceding stage in the fallback `recordedStage` field of an entry written during a transition. Use the explicit stage key and linked visit for those entries. The correction applies to new entries and leaves stored history intact.

### Reviewing enrollment and treatment limits

Use the preview to compare the selected plants with their existing enrollments. Open the numbered links to check any overlap. The estimate counts each required occurrence, optional action and required decision for one visit to the stage. The group estimate assumes every selected accession reaches that stage once. Different answers may send accessions down different branches, and some stages repeat. Temporary care settings affect the existing Care Queue and are outside this count.

If the form flags a selection, assignment or interval problem, correct it and preview again. Recheck the exact plants and their exclusions. A change in the resolved set after preview requires a fresh review. A search, a preview and an approval are all separate from a physical care record.

For a treatment, compare the saved reference dose and volume with the approved recipe and current product label. The reference describes a preparation. The quantity actually applied to any one plant must be recorded separately if known. **Recipe at enrollment** preserves the reference used when starting the plan. Later restrictions still apply. The application check reads the current recipe, product and plant tag cautions. An interval override note cannot lift a blocking plant tag on a linked plan. Leave the step pending and review the restriction.

Only confirm **I applied this treatment to the selected plant** for an application that occurred. The application record supplies evidence for that step and the next interval is calculated from the recorded time. Review any delay before submitting. A completed step alone provides no evidence that the plant recovered.

### Choosing an enrollment group

Use **Select by** to switch from checked accessions to a location or tag. Compare the location code or tag slug when names look alike. **Next page** and **Previous page** show up to 100 choices at a time. Changing pages clears the choice. Select **Include child locations** only when the whole active subtree is intended. The preview resolves at most 100 accessions and rejects larger groups. It never enrolls the first 100 on your behalf. Later moves and tag edits do not add campaign participants.

### Checking responsibility

On an accession’s Workflow page, gardeners and managers can expand **Workflow participants** to compare the creator, revision publisher, campaign starter and the person who enrolled that accession. The last two can differ for later additions. Member codes identify current eligible members without publishing contact details. A role describes current access. An unavailable member label never transfers credit to the current assignee. Assignment history records who changed responsibility and shows the previous and new assignments. Clock and event worker labels identify automated entries where the history explicitly records a worker.

### Reading evidence and approval history

A manager who chooses which obligation a watering record satisfies can be different from the member who recorded the watering. **Recorded by** identifies the source recorder. **Evidence linked by** identifies the deciding manager or event worker. Automatic transitions following the link use that execution identity. The original care record and its date remain unchanged.

**Reported by** identifies the person who submitted the physical report. It makes no assumption about who carried out the work. **Applied by** requires a personal application confirmation in the native form. Integration confirmations and older applications without that evidence show **Recorded by**. An assignment alone establishes neither role.

For a Workflow enrollment, migration, evaluation, physical report or control committed through an integration, the history retains the approval time and member from the locked preview alongside the decision. The same account may have multiple roles. Approval alone cannot create physical evidence. History without recorded approval data is left unlabeled. The internal preview reference stays out of the history display and external history response.

Enrollment review writes a **PREVIEW_ENROLLMENT** audit entry with the revision, selection method, included and excluded counts and review hash. **ACTIVATE_ENROLLMENT** records the campaign, revision, number added and matching hash after activation. The review hash identifies a set of reviewed inputs. Identical reviews can share a hash. The original receipt and per-accession activation history retain the exact linkage. Failed activations roll back with their audit entries. A retry with the same request key reuses its receipt.

### Checking a treatment draft

In Treatment Management, choose **Create treatment protocol** on an active recipe. Managers can edit the initial delay, application count, interval, follow-up question and instructions. Include reasons to stop early in the instructions. Stopping requires an explicit decision. The recipe supplies the method and reference formulation.

Choose **Check references and conflicts** to see the recipe, its precautions and the projected dates. An unchecked or rejected treatment schedule shows no dates. Changing a field or test value clears the previous check, even if you later restore its original value. Use an accession ID to include plant-specific cautions. Publishing and enrollment each recheck the current records. If the recipe is archived or its dose is incomplete, review the draft before publishing again.

**Duplicate** creates a separate unpublished draft. Changing its timing leaves the original revision and enrolled plants unchanged. A single-accession external care plan can use the ordinary series with customized instructions and follow-up question. Review the full wording when approving the plan. The external operation still requires the standard application sequence, evaluation choices and completion routes.

### Assessing readiness for treatment

The standard treatment editor offers two independent choices.

- **Require an assessment before treatment** adds a question and a wait before reassessment. The one-day starting value is an editable reminder interval. It does not describe a safe application interval. Choose a review cadence appropriate for the collection. **Ready** opens the application schedule for that accession and starts its initial delay. **Not ready** and **Uncertain** both wait for a new assessment. Elapsed time cannot answer the question. Pause or cancel the regimen if it should stop. The same recipe cannot start a second ongoing plan on that accession during the wait.
- **Require a follow-up evaluation** keeps the enrollment open after the series for an observation. When disabled, the final recorded application can finish the regimen. An assessment made before treatment cannot establish a response to treatment. Neither setting resolves a linked issue automatically.

A treatment preview assumes an immediate positive readiness assessment when projecting the earliest dates. Review the actual question and branches before activation. The editor stores these choices as ordinary versioned stages and obligations. It leaves custom stage rules in the advanced editor. The dedicated external care plan operation still supports only the reviewed standard series with follow-up.

### Keeping treatment records linked

A scheduled treatment uses the condition selected on the plan. If the plan has no linked condition, the recorder leaves the application unlinked even when another issue has a matching category. If a linked condition is no longer open or improving, review the regimen before continuing. Cancellation preserves the existing application history. Recording the last application neither closes the condition nor releases the plant from quarantine.

A correction to an individual application removes that application from the shared preparation’s plant count. The original prepared quantity remains a fact about the mixture. It does not establish how much was applied to each plant or how much remained.

## Operating Workflows

### When progress appears stuck

Start with one accession. Record the collection, accession identifier, revision, stage, displayed time zone and last known fact. Compare the event’s actual time with the current visit and the next eligible time. A scheduled date, a checked approval or an empty queue cannot establish whether someone performed care.

A collection manager can open **Workflows → Diagnostics**. Check the same view after the next event worker runs. Counts for the whole collection can include events unrelated to this accession.

| What you see | What to check | Safe next action |
| --- | --- | --- |
| Transitions due | Compare the oldest due time and current stage across worker runs. Each pass selects up to 25 due enrollments. | Allow a backlog to drain. If nothing changes, ask an administrator to verify the domain events worker, database access and migration hold. |
| Transition failures | Read the accession history and attempt count. The worker delays retries by 2, 4, 8 and 16 minutes. The fifth failure blocks automatic advancement. | Correct the cause. A manager can retry a blocked enrollment with a reason. Verify one transition and the next obligation. |
| Blocked enrollments | Check the accession’s active status, enrollment authority and any unresolved evidence or configuration conflict. | Restore the prerequisite through its normal controls or review cancellation. A retry rechecks authority. |
| Temporary care conflicts | Compare the affected stage requirements and current underlying care. | Resolve the conflict with the responsible manager. Verify the effective setting after retry and after leaving the stage. |
| Evidence to match or Corrected evidence | Compare the source record, accession, occurrence, time and subsequent visits. | Link only verified evidence. If a correction invalidates later work, preserve the disputed history and review retirement before starting again. |
| A care record exists but progress is unchanged | Check pending, failed and stale claims. Look for delayed approval of photo evidence. | Let the worker reclaim interrupted deliveries. Inspect persistent failures under **Server Management → Events**. Never resubmit physical work just to move the workflow forward. |

A successful worker run can include a failed individual transition. Check the affected history and diagnostic counts as well as the worker status. A migration hold stops the worker before it examines due transitions. Resolve the recovery operation before releasing the hold.

### Release and recovery checks

This branch is pending release validation. Check the [acceptance record](acceptance.md) for outstanding gates. The web updater must recognize the exact migration, runtime and database privileges. If it rejects the candidate or scan, leave the current release in place. Do not substitute a manual feature migration, broaden the worker role or clear a hold to get past preflight.

Before a separately authorized update, verify the running revision and a fresh recoverable backup. Review the target, changes, downtime and recovery information in **Application Updates**. The proposed controller tests both incoming and recovery images against a restored database. After an interruption, compare the update job and readiness revision. If the controller cannot confirm either a live or restored state, stop further updates and have the host administrator reconcile the recorded job. Retain the backup, job identifier, revision, times and sanitized logs.

Image rollback reactivates the previous application against the current database. It retains the additive schema and is distinct from restoring the backup. An older release may lack Workflow controls. Keep affected work on hold until an authorized manager can verify progression. After a database restore, follow [Reviewing care after a restore](#reviewing-care-after-a-restore).

Before returning to routine operation, verify the expected revision, worker progress, active and paused enrollments, retained historical checklists, pending treatment steps, temporary care and authorization. Compare a previously completed application against its source record and confirm its count did not increase. Check that revoked access remains denied and that old pending approvals cannot be reused after logical restore. Confirm a new backup can be read in isolation.

### Workflow notifications and responsibility

The existing Care Queue digest includes due milestones, evaluations, treatment steps and review items such as blocked enrollments and conflicts. It counts work through the end of the recipient’s local calendar day. Matching routine care and compatible Workflow inspections share a digest item even when the inspection becomes actionable later that day. The interactive queue and evidence checks retain the exact eligibility time. Opening a digest never records work.

Assignment identifies who is responsible. It does not subscribe or unsubscribe anyone, confer access, or create a second personal reminder. Each active member controls their own email and push preferences, timing and push quiet hours. A change of assignee appears in enrollment history. The next digest reflects the member’s current collections. There is no separate immediate assignment alert.

The worker reserves each channel on the member’s preference row before delivery. It checks active membership and the relevant preferences again when claiming. An ambiguous provider response keeps the claim for that day to avoid duplicate messages. A confirmed push skip can release it. The restricted worker tests use in-memory deliveries and verify reassignment, retries and membership changes without contacting a provider.

### Reviewing a simulation

In the editor, review the test values and select **Check references and conflicts**. Leave the accession blank to try a hypothetical enrollment. Supply the exact accession identifier to check current treatment plans, existing enrollment, temporary care conflicts and the preferred substrate. A tie for the primary substrate requires review. The simulation never selects one arbitrarily.

Expand a projected stage to review the earliest dates, temporary settings, repeated obligations and possible branches. The minimum duration assumes immediate responses and the earliest available path. An uncertain evaluation may extend the process. A treatment projection uses the recipe’s minimum interval and never proves that any application took place. Publication and enrollment recheck the relevant constraints.

### Historical text and public displays

Historical steps sometimes copied staff instructions into botanical records. The accession view and public exhibits, including print and PDF, use step receipts and care origin metadata to withhold linked private text while retaining factual care history. REST and MCP care history return a null note for those linked events. Independent notes still follow normal visibility rules. The archive retains the originals. A write interrupted before either provenance marker was stored requires human review. Matching by wording alone cannot reliably establish its origin.

The browser rehearsal requires Chrome and Poppler’s `pdftotext` on the test machine to verify the generated exhibit PDF.

### Archiving an accession

On the accession edit page, select **Active · Review before archiving**. Follow the review link in **Archive** to check active campaigns, pending evaluations, temporary settings and outstanding applications. Resolve the relevant enrollment or treatment plan before returning to archive the plant. Record why it left the collection. An ordinary edit keeps the current status. Only an archived accession offers **Restore active**.

### Historical checklist preflight

On the first upgrade to protocols, **Historical checklists** in Application Updates reports aggregate counts from a read-only snapshot. Built-in templates can exist without intentional use. Check for unexpected runs, interrupted steps and possible partial effects before approving. A change in these counts during the build requires a new review. The migration keeps original records and does not replay steps. Record any unresolved decision inside the protected archive. The preflight requires the reviewed Workflow controller and no separate export.

### Potting together and transfer

**Pot together** starts with the specimens you selected. A specimen with active work can survive the merge. To merge it into another specimen, first review its active work on the accession page. The panel links to active historical checklists as well as current protocol enrollments. A manager must explicitly retire an active historical checklist. Resolve the remaining work on the original accession before trying again.

Current values default to the survivor. Choose another selected specimen to supply a particular field. A source outside the selection stops the merge. For substrate and local husbandry, only specimens with recorded settings can supply a replacement. Confirm again after reviewing changed choices. Historical care stays on the original accession. The original accession link opens its read-only record and links to the survivor.

Transfers exclude receipt-linked checklist notes from the receiving collection. The source retains the originals. Deletion checks inspect actual effects as well as enrollment and participant lists because earlier checklists could target plants outside those lists. An interrupted care write can retain its origin even if no step receipt was saved.

### Recording a treatment from the web

Choose the product actually used. A regimen with a linked product requires a matching selection. Leave the strength label blank unless it matches the recipe. Enter the total dose and prepared volume once per batch. Corrections to an individual batch application can document notes and reactions while preserving the original measurements and method.

A blank application time means now. A supplied local minute must identify one real instant in the user’s time zone. Skipped, repeated and malformed local times are rejected. The external preparation contract continues to use a timestamp with an explicit offset.

### Collection boundaries in treatment records

A treatment plan linked to an enrollment inherits Workflow read restrictions. The plan list, reports, pending step selector, direct detail, dashboard, issue links and Green Thumb context use the same plan filter. Server administration alone still permits ordinary treatment administration under the existing collection policy. It cannot grant access to linked plans. The generic step completion action accepts only standalone plans.

Workflow items in the care queue and forecast require active collection membership. For gardeners and managers, the interactive read requires both enabled MFA and a verified session. Omitting Workflow work from a response keeps the user’s own reminders and ordinary care items available. Background digests recheck the account and required MFA enrollment without relying on an interactive session.

## Repeating the two-release amd64 rehearsal

Use an isolated development checkout and Docker engine. Keep the repository history back to `a06d2c1bb892ec3596aca3c267992ff26d0c073b`. Build that recovery revision and the candidate from separate clean trees using the reviewed controller’s runtime recipe, a fresh refresh argument and each revision’s full commit as GIT_COMMIT. Tag each local image as `axil-workflow-test:<full revision>-<target>` for runner, worker, backup and builder. Preserve both sets of image IDs and assessments. Run from the reviewed candidate checkout with its own .git directory. On native Linux use the controller’s root identity inside the disposable VM for the restore exercise. The backup is intentionally private to the backup container user and root. Do not change the backup permissions to let an unprivileged runner read it. The controller must trust only that checkout and have more than 24 GiB free during each preflight.

```sh
export AXILDB_WORKFLOW_REHEARSAL="$(git rev-parse HEAD)"
AXILDB_TEST_ROUTINE=1 python3 -B scripts/deployment-agent/phase2.py
python3 -IB scripts/deployment-agent/web_rehearsal.py --workflows-amd64
```

The first command after export tests fresh provisioning, worker startup and recovery with the candidate. The second one checks the two image sets, exercises owner preflight on a synthetic baseline, restores a backup and starts each release on the same upgraded copy twice. It checks that the second preflight offers no duplicate migration. Both use disposable projects. Neither establishes what code is installed on a production host. Verify release discovery separately with `python3 -IB scripts/check-workflow-discovery.py` and retain the security assessment even when it fails.

### Bloom and propagation inspections

Choose a bloom check or propagation check as a stage action. On the enrolled accession, select the confirmation only after performing the named inspection, then choose Record inspection. The form uses the Care Queue service for this accession. The next event processing pass links the record. Check the accession history before repeating work. Record bloom timing, propagation success and establishment separately through their existing controls.

A same-day routine check can carry the Workflow link when it matches a single eligible inspection. A plant with multiple open blooms keeps separate bloom entries. The application never chooses a particular bloom for a plant-level milestone. The existing external care action list excludes these two types. Extending the list would broaden existing grants and would require a separate review of occurrence identity and physical attestation.


### Delayed moderation of evidence

If a safety flag arrives after a photo has been accepted, review the image in moderation and the affected enrollment in Workflows. The evidence link remains in history. A moderation decision does not replay a milestone. Check all later work before resolving the enrollment. A delayed ordinary moderation result cannot restore a removed photo or replace an approval. A conflicting flag against a changed upload leaves an audit entry for review.

## Selecting references and reviewing repeat treatments

In the editor or enrollment form, search by name or by location code. Browse 100 results at a time. Changing pages or narrowing the search preserves the selected record. Check the location code or recipe version before approval. If a saved reference becomes unavailable, select an active replacement and review it again. The server checks scope and availability independently of the displayed options.

Review past applications on the accession before starting a plan. A first single application can proceed without a minimum interval if the other checks pass. A repeat of the same recipe requires a documented positive minimum interval, including when another application was recorded after enrollment. Postponement and recording recheck the history. Resolve missing timing information against the product instructions before proceeding. The treatment plan links to the enrollment for pause, cancellation and timing decisions. A paused or blocked enrollment cannot be used to record an application.

## Working with temporary watering and feeding settings

Read **Workflow guidance** on the watering task before watering. It describes what the operator should check. It cannot establish current soil moisture, supply a sensor reading or record watering. Identical concurrent contributions share the same guidance. The current visit shows the source and removal condition.

A temporary feeding interval still needs an active recipe assigned to the accession or its plant definition. **Review fertilization** appears in the Care Queue when a recipe is unavailable or feeding is paused. Follow the accession link, compare its active workflows and check the permanent feeding settings. Resolve the recipe assignment or review the pause with the responsible manager. Do not feed solely because a review is due. Once the assignment is usable the normal feeding task uses the current interval. Ending the workflow leaves the underlying assignment and pause unchanged.

### Access after logical recovery

Keep writers and public routing stopped while verifying a restored archive. The full-instance migration tool checks the archive before merging the destination’s retained exhibit denials into the restored journal. Preserve the previous uploads directory until release succeeds. A missing recorded directory, unsafe journal or failed credential reset requires investigation with the hold intact. Never remove the hold by hand.

Release revokes restored integration authorizations, discards OAuth artifacts and consents, and denies restored temporary document shares even if a user later reconnects. Reauthorize integrations and issue new temporary shares after review. Ordinary web upgrades and image rollback keep the current database and journal. A whole-machine recovery returns all local state to the snapshot boundary. Reconcile later revocations before reopening access. A raw database import alone does not perform the logical release checks.

The disposable upgrade test seeds a grant, an OAuth artifact and a consumed share before the backup, then revokes them on the source. It verifies that the restored copy still has the older state, interrupts release with an unsafe marker, and retries after correcting the journal. It checks both sets of denial markers and the restored access records before considering release successful.

### Accession records as evaluation context

On the accession’s evaluation form, select an existing note created during the visit or an active quarantine for that accession. The choices show up to 24 records of each kind. A saved evaluation identifies the records and their versions at that time. If a record changed, refresh the form and review it again. To enter or release a quarantine, use the accession’s own quarantine controls. An evaluation never starts or ends quarantine.

The history keeps the note’s date, the quarantine start date and its status at evaluation, together with the source identities and version times. It does not copy private notes, reasons or checklists. Later changes to the source cannot rewrite the original evaluation. These links are optional context. Neither one satisfies a required photo or attests to an application.

### Temporary care audit

A visit records TEMPORARY_CARE_STARTED when it adds settings and TEMPORARY_CARE_ENDED when it closes them. Each entry identifies the enrollment, visit, revision, stage, effective time, actor and affected contribution IDs and dimensions. Resolve private values through the retained contribution. The history does not duplicate instructions. A second check with no change produces no entry.

The actor is the person or process that changed the setting. A care event may have been recorded by a gardener and processed later by a worker. The evidence retains the gardener’s identity and the original occurrence time. The administrative entry identifies the worker that applied or removed the temporary care. Neither entry records additional physical care.

### Treatment safety text and historical records

Review the recipe’s recorded precautions, incompatibilities and disposal instructions along with its dose, method and safety restrictions. The editor review, enrollment review and saved regimen use the same recipe snapshot. The saved application also captures the safety text at recording time. Later recipe changes do not rewrite either record. Older records that lack these fields remain unchanged. Missing text does not imply the absence of a hazard.

A schedule cannot authorize a change in concentration. The current workflow supports the documented reference dose or a proportional preparation at the same concentration. A different formulation requires separate recipe review. The current recipe model provides a minimum interval and a maximum application count. It does not define a maximum interval. The system does not derive one from the planned cadence.

### Publication approval

A manager can save an incomplete draft. Publishing requires a valid definition and available defaults in the current collection. Connector review includes the resolved defaults and the default treatment’s composition and safety information. If the definition, reviewed recipe or product changes, request a new preview and approval. Publication establishes a revision only. Enrollment separately resolves the selected parameters and checks safety for the actual accessions.

### Overlapping treatment instructions

An active, paused or blocked plan reserves its recipe and registered products on that accession. The check uses both the original formulation in the enrollment and the configured products on linked treatment steps. This covers pre-treatment evaluations before the first step exists. It also catches a different preparation using the same product. Closing or cancelling the competing plan ends that reservation. Historical applications still count toward their own recipe’s limits.

Review existing plans in Treatments. A manager can resolve an obsolete plan explicitly. No plan is cancelled automatically. A preparation covering several plants must pass for every participant. If the selection changes, preview it again. The check uses recorded identities. Different product IDs cannot establish chemical compatibility, and the operator must still review precautions and incompatibilities.

### When Workflow write permissions differ

If Application Updates reports Workflow write privilege drift, leave the update on hold. Compare the effective worker and backup permissions with the reviewed role script and migration, including inherited and column-level permissions. The updater makes no automatic repairs. Only the reviewed triggers project plan status and scheduled steps from Workflow transitions. An unexpected direct write or a missing required worker permission stops the migration transaction. Restore the approved role configuration through a separately reviewed security procedure and run preflight again.

### Repotting after a pause

Check **Substrate for this stage** against the current recommendation. A change to the recommended version invalidates the previous resume review. If the stage requires repotting, resuming with a missing or changed recommendation leaves the stage blocked and temporary settings off. A manager can restore the original selection and retry, or cancel and review a new enrollment if that version is no longer appropriate. A withdrawn optional recommendation can instead skip the optional task. Neither path records repotting.

The **Substrate review** filter includes missing or tied recommendations, changes to a selected version and competing substrate destinations. Review movement conflicts separately under **Needs review**.

### Same-day inspections and blocked work

A bloom or propagation inspection from earlier in the day can predate the opening of a Workflow task. After performing a fresh inspection, confirm it from the accession’s active stage. The server checks the task time against the latest check of that type on the same local day while holding the accession lock. An eligible check already recorded that day prevents duplicate recording. The durable event consumer still determines which obligation can use the evidence. Ordinary Care Queue and Quick Care duplicate rules are unchanged.

An enrollment blocked by conflicting care remains visible for review. Its pending tasks cannot take evidence away from active enrollments. A missed recurrence held for explicit resolution can still receive a candidate record, so the queue keeps that occurrence separate from automatically shared inspections.

### Existing Phase II controller maintenance boundary

The initial installer in `scripts/deployment-agent/install-web.sh` requires an empty installation destination and the earlier 149-table baseline. It cannot upgrade a host with the web service already installed. Do not uninstall the current service to meet those checks.

Before approving any controller maintenance, the operator needs a read-only comparison of installed service, bridge, controller, role and migration file digests with their reviewed versions. Include local security rebuild and cache cleanup changes. Check for a live release journal, no active or unresolved job, no migration hold, healthy services, adequate reserve and a fresh verified recovery copy covering both controller and application state. Keep host credentials and configuration private.

The verified deployment at `a06d2c1` has the secure rebuild and cleanup controller. It lacks the Workflow verifier, the pinned migration and the cadence grant file. Hold publication until the one-time controller upgrade has been approved and verified. Rehearse it on an isolated copy of the installed configuration. Verify rollback to the saved controller, authenticated agent access, socket ownership, release discovery and refusal of unexpected migration or privilege changes. Require separate owner approval before touching the live controller. After maintenance, repeat the service and discovery checks before making the feature available through Application Updates. The feature migration, backup, application replacement and verification must remain within that interface. A failed compatibility check leaves the feature blocked.

### Logical restore release

Keep services stopped while reviewing the restored accounts, disabled users, roles, collection memberships, password changes and MFA enrollments against current owner records. A database snapshot can rewind these settings. Verify that an authorized owner has a working authenticator and correct any access changes before releasing the hold. Reissue recovery codes after sign-in. Reconnect approved integrations separately.

Release verifies the job identity and hold, merges local exhibit revocations, then invalidates browser sessions, email tokens, outstanding challenges, recovery codes and external credentials in one database transaction. It retains authenticator enrollment. A prepared release can restart services again after interruption without invalidating fresh credentials. An already released job cannot be recovered or restarted through release. A whole-machine snapshot restores its captured local state, including its revocation history. There is no external revocation service.

### One-time host evidence for the security review

The standalone `scripts/check-workflow-host.py` inspection is for the owner of the existing web-axildb installation. It does not install the controller, perform a migration, call an update endpoint, change privileges or authorize a release. It has no web or MCP route. Feature deployment remains in Application Updates.

Use a reviewed copy pinned to its Git commit and independently supplied SHA-256. Check the hash before running it with `sudo python3 -IB`. It takes a nonblocking shared lock on the existing deployment lock. If it reports incomplete evidence, stop and resolve the local condition. Never treat absent evidence as a passing result.

- Compare the reported revision with the live readiness response. Check the actual image IDs against scan evidence. Rebuilt IDs alone cannot identify a deployed image.
- Compare file hashes against the reviewed controller, including any local rebuild and cleanup changes. An absent Workflow migration or module requires the controlled maintenance review above. File presence alone cannot verify compatibility.
- Look for queued or unresolved jobs, open journals, a migration hold, service trouble or inadequate disk reserve. Review any nonzero unexpected worker MFA access count. This limited check does not replace preflight’s effective privilege checks.
- Compare the aggregate counts with the owner’s expected nonuse. Built-in templates alone do not prove that staff ran a checklist. Review any active, interrupted or partially recorded work before approval. Repeat the protected inventory in Application Updates at cutover.

The output is limited to operational state, image identifiers, file hashes and aggregate counts. Keep this information in the owner’s private review. Do not post it in a public issue.

### Maintenance and recovery of the installed controller

The owner must approve this separate security maintenance after verifying a current protected recovery copy. The application, database and its roles must remain unchanged during controller maintenance. A controller update alone cannot deploy Workflows.

1. Use a clean checkout of the reviewed maintenance commit `2424d17c1bdf50ec7e624e12bf3e93138aefb570` on a development machine. Run `python3 -IB scripts/deployment-agent/workflow_maintenance.py package workflow-controller.pyz`. This constructs a deterministic package from committed files. Its reviewed SHA-256 is `e4784a52bf1ef919be1b211b9186a518d9f14b32a904f4d5b1977f444c7f87d5`. Compare both the local and transferred copies against that independently reviewed value before execution.
2. After authorization, the owner places the package directly under `/root`, root-owned and private. Use isolated Python with bytecode writing disabled. The `review` command checks the installed tree, original schema, jobs, guard, unit files, socket, available space and authenticated readiness. It does not stop services. Stop on any discrepancy. The script deliberately supports only the reported secure rebuild version with cleanup and the original 153-table application revision.
3. The `install` command requires interactive confirmation. It stages the complete controller in a sibling directory, checks imports and SQL digests and stops only the updater service and socket. It rechecks the idle state, then atomically exchanges the directories and checks the restarted service. The retained bridge and controller cleanup operation must match their pinned versions. The package does not run grant or migration SQL.
4. Before any application upgrade, verify the signed-in Updates screen, available cleanup review, authenticated checks, discovery, current release and public readiness. If maintenance was interrupted or the controller fails, use the same verified package’s `rollback` command. Keep both directories. It recognizes the original and replacement from their digests even when stopped. It refuses rollback after migration or an application change. Resolve active jobs and holds first. Unknown files, a changed schema or missing recovery material require owner review.
5. After security disposition, release approval and publication of the reviewed revision, use **Application Updates** for discovery, preflight, SQL review and deployment. Reconcile the checklist counts, backup and fresh recovery image scan. The application rollback path retains the additive schema and all intervening records. It requires the new controller even when the earlier application is running. Never roll the controller back after that schema change.

### Security controller candidate after the first exchange

The procedure above records the first controller exchange at `2424d17`. Keep its original package for that exchange only. The installed controller rejects the changed security build files by design. The separate package built from `e584e88` expects that first exchange to have succeeded. It preserves the cleanup extension and updates the release handler and recovery checks. It cannot update PostgreSQL, Caddy or the tunnel.

Reproduce the candidate from a clean checkout of `e584e88a1d2cd4d1224fbdbb7a6ee848c498c908` with `python3 -IB scripts/deployment-agent/workflow_maintenance.py package /tmp/security-controller.pyz`. Verify the package SHA-256 against the [release record](acceptance.md#database-recovery-compatibility). The expected handler changes from `86222d06f0c3bbd88f71718551f6a95acac8a71338b240ae4f722925e03eee76` to `c5c65a21529ea0a8e57d322e53ce652484a16e4cb61799693b47c6d47060a493`.

Preserve `d016eb6f68e46af4f5ff321d137a32b95e570923` in the release history. Squashing or rebasing away this commit breaks discovery. The controller compares protected paths against this commit and checks the five build inputs by digest. For recovery from `a06d2c1` it replaces only those five files in a disposable archive. Both the recovery and incoming images must pass scanning. All later source revisions must descend from the approved security commit.

Keep the release on hold. Before any exchange, obtain separate owner approval for host review, verify current recovery coverage and repeat the idle, service, schema and disk checks. Installation needs its own approval. Keep the first rollback directory intact. The security package retains the immediately preceding controller under `/opt/axildb-web-security-exchange`. Its rollback is valid only on the original application and 153-table schema. After migration use application recovery through the updater. Recheck authenticated discovery, cleanup availability and readiness after an exchange. Review infrastructure maintenance separately and repeat discovery against the final authorized release before using Application Updates.


### Database maintenance and recovery compatibility

The database, proxy and tunnel remain outside the application release. The web controller preserves the database configuration. Changing only a running database container would leave its protected image inventory and Compose configuration inconsistent. Require a separately approved, freshly scanned local image, a verified recovery point and a coordinated maintenance procedure covering the service definition, protected state, rollback and any outstanding release journal. Preserve the database volume. Do not rewrite an interrupted deployment record to force a pass.

For both the pre-downtime and stopped-writer backup, the proposed controller checks the protected database image ID against the running container and local amd64 image. The isolated project uses that ID with pulling disabled. It checks the restored image, verifies the source again and records the ID with the backup evidence. New installations retain the existing provisioning pin. During rollback keep the additive schema and check its actual migration history, even when the previous application is running.

To reproduce the database comparison in a disposable native amd64 checkout, follow the two-release rehearsal above. Build the replacement with `docker build --pull --no-cache -f docker/security/Postgres.Dockerfile -t axil-security-pg:review docker/security`. Scan the exact image and retain its SBOM before the second rehearsal. Append `--replacement-db` to the `--workflows-amd64` command. This substitutes only the fixture source database. Compare the second verified recovery image ID with the scan and confirm the retry preserved the same database. Never use the test tag as a production pin.
