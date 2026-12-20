> **Historical snapshot** · Coverage notes through 6224b9a. Earlier counts, deferrals and operating instructions describe individual milestones. For current support use the [coverage guide](README.md).

# External integration coverage

The Care Queue shortcuts, inspection overview and intelligence charts are presentation changes. They reuse the existing inspection and intelligence services. Navigation, display grouping and filter state remain browser controls. No operation, grant or external schema changes.

Each inventory operation includes a presentation group and capability. See the [grouping guide and acceptance results](../permission-groups.md). Browser permission management remains intentionally internal. This change adds no external grant-management tool, REST endpoint or MCP scope. MCP diagnostics are available only in the signed-in activity view under existing visibility rules. External tools, discovery responses and permission keys are unchanged. See [refresh troubleshooting](../README.md#diagnosing-an-mcp-refresh). The generated inventory reflects canonical validation. For the one MCP-only genus metadata exception and its regression checks, see [MCP schema compatibility](../README.md#mcp-schema-compatibility). The original coverage baseline follows.

The baseline for this work is commit `74a16ac`: ten read operations covering server/account context, collections, locations, accessions and botanical definitions. Products, recipes, treatment applications and care execution were web-only. OAuth already worked and remains unchanged. This baseline records the initial audit; it does not claim the previous implementation covered application workflows.

`inventory.json` is generated from the authoritative operation registry and every application page, route and action-file surface. It includes exact schemas, HTTP methods, MCP names, default-denied permissions, scope support, risk and dependencies. `domains.json` supplies the human-reviewed classification. A generated surface listing is an index, not proof that every branch of a page has an external equivalent.

Run `npm run integrations:inventory` after reviewing a feature change, then `npm run check:integration-coverage`. The check fails on registry/schema/surface drift. It cannot establish semantic completeness: reviewers must also update the table and workflow guide when behavior changes. The catch-all classification intentionally denotes an uncovered surface, never full coverage.

| Domain | External coverage after this phase | Remaining work |
| --- | --- | --- |
| Connection, account, collections, locations | Existing ten scoped read operations retained | Collection/location creation and configuration deliberately withheld |
| Botanical definitions and accessions | Existing projections; version-checked single movement and approved exact-target bulk movement | Shared definition edits, notes and tags. See the lifecycle rows below. |
| Fertilizer products | Search, read, create, version-checked update; explicit source metadata | Full micronutrient and purchase/inventory fields in external schema; archive/review commands |
| Treatment products | Search, read, create, version-checked update; label/source URLs stored without fetching | Purchase/lot/storage fields and archival commands |
| Fertilizer recipes | Catalog operations; usage, direct/inherited/effective assignments, deterministic comparison, instance set/inherit, explicit activation, guarded archive/restore, approved atomic consolidation | New destination creation inside consolidation; arbitrary definition default/cadence editing; ambiguous legacy formulations require manual clarification |
| Treatment recipes | Same operations using actual TreatmentDefinition records | External editing of tag cautions, condition applicability, PPE and detailed safety flags; existing values survive formulation edits |
| Treatment applications | Exact-target preview → signed-in human approval → atomic commit, including a single target; scoped history | Plan creation/completion, follow-ups, outcome/correction commands, quarantine, reports |
| Inspection schedules | List profiles, read effective schedules, start one watch, preview and commit browser-approved exact instance assignments | Profile edits, definition assignment, individual overrides, ending watches and session scheduling remain web-only or deferred |
| Plant issues | List issues with up to ten latest observations per issue and append a version-checked observation or report one concern | Photos, care and treatment links, multi-issue capture, bulk changes and full observation pagination are excluded |
| Routine care | Canonical queue with occurrence hashes, history, approved scheduled/proactive WATER/FERTILIZE/PRUNE/PEST_CHECK/HEALTH_CHECK | Repotting, reminders, condition/bloom tasks, full forecast/conflict endpoints and schedule mutations |
| Calendar and quiet days | Canonical queue logic, inherited restrictions, conflict status and collection calendar locking reused | No external quiet-day or manual-reschedule modification |
| Acquisitions, provenance, wishlist, transfers | Separately granted source, identifier, label and dated acquisition links | Prices, notes, ownership history, corrections and transfers |
| Propagation and lineage | Scoped graph, event history, outcomes, reviewed creation and single-link correction | Removal, bulk corrections, pollination attempts, pollen inventories and seed lots |
| Sports and identity | Suspected sports, observations, approved cultivar creation and registration projection | Registration verification, shared taxonomy edits and automatic stability conclusions |
| Lifecycle | Milestones and reviewed single retirement with active workflow checks | Dormancy, ownership transfer and batch retirement |
| Bloom management | Distinct event history, opening, peak and closure by ID and version | Corrections and pollination. Approved bloom images appear in the specimen timeline. |
| Substrates and repotting | Not exposed | Versioned recipes and canonical repot transaction services |
| AI Curator and Green Thumb | Job reasons, retry and result projections, reviewed missing cadence jobs and external advice | No arbitrary provider calls, private prompts, automatic application or Green Thumb access |
| [Collection intelligence](../collection-intelligence.md) | Fingerprint drill-down, workload and inspection simulations, reviewed configurations, location pest records and on-demand watches | Daily, weekly, monthly and event watches are configured in the browser. No cross-collection aggregation |
| Photos, gallery, media moderation | Approved specimen and bloom timelines, JPEG retrieval and comparison, documentation gaps, visual suggestions, own captions and reviewed specimen metadata and cover selection | Signed-in browser uploads, moderation controls and original files remain separate. Reviewed documentation links and integration archival are separate from native gallery visibility. No original deletion or reassignment. |
| Labels, exports, graphs, care sheets, sitter/exhibits | [Private reports](../visual-records.md), QR label PDFs, inventory CSV, three-level lineage, care guidance, 21-day sitter projections and manager-approved temporary exhibit links | Seven-day private document queue. No permanent export store, automatic delivery, private photo sharing or arbitrary templates. |
| Notifications, reminders, following, workflows | Not exposed | User ownership, schedule semantics, bounded event contracts |
| User/member management, site settings, backups, maintenance, permanent deletion | Excluded | Separate security-focused assignment |

[Botanical lifecycle implementation and limits](../botanical-lifecycle.md) covers the scoped botanical operations, their review requirements and their remaining gaps.

Historical limitation: new fertilizer care and treatment batches capture formulation/product snapshots. Records created before snapshot support cannot be reconstructed reliably after prior edits; no fabricated historical values are backfilled. Individual legacy web treatment recording retains its existing snapshots until separately consolidated.

The next collection-management stage adds 13 operations (40 total, including the draft-activation correction). See [the stage report](../collection-management-report.md) and [permission/workflow guide](../collection-management.md). Dependency analysis is bounded at 250 potentially affected plants, requires complete collection authority, and blocks hidden or malformed references. Pending care approvals are resolved before consolidation. Treatment recipe consolidation remains unsupported; fertilizer recipes do not reference treatment plans.

Production-test correction: catalog search/read and dependency usage share `active`, `draft` and `lifecycleStatus` semantics. `recipes.activate` explicitly publishes a structurally complete fertilizer draft or enables an inactive recipe; it is default-denied and does not restore archived recipes. Consolidation distinguishes draft, inactive, archived and incomplete destinations. See [the activation workflow](../collection-management.md#publishing-an-existing-draft).

## Managing permissions

In Account → Integrations, expand a registered client to change its ceiling, then edit an individual authorization. Site policy is a separate global limit. The same editor serves OAuth consent and personal tokens. Selection alone never grants access. Select all replaces selection across the registry shown. Select filtered replaces it with the current results. Category buttons add or remove visible rows. Hidden selected rows count toward bulk actions. Use the widest action only when future accessible collections should be included. Specific scopes skip incompatible rows and preserve their old grants. Review skipped rows and dependencies. Revoking all grants leaves an empty draft. Use Revoke authorization to retire a token.

Review the pending changes before confirming. Saved grants are still constrained by the deployment, site policy, registered client, scope, live membership, roles and MFA. Human approvals still apply. A client ceiling does not grant new tools. New permissions require separate consent. Refresh the client tool list after changing grants. On a stale revision conflict reload and review the latest settings before retrying.

## Operational workflows

See [Phase V capability review](../operations.md) for the initial operational release, including concrete scope limits, acceptance scenarios and unresolved work. The inventory grows from 121 operations at c4159b1 to 152. The 31 new operations are default-denied. Review the individual permissions and their dependencies before enabling them.

Phase V adds six approval operations for personal reminder state, treatment plan decisions and watering date corrections. The accession query includes issue and historical care filters. See [operation limits](../operations.md) for excluded records and remaining gaps.

## Longitudinal workflows

Watering guidance is private Workflow prose. Only an authorized internal care view receives it. The routine connector projection continues to omit this text and exposes no new field. A temporary feeding cadence cannot replace a paused or unavailable recipe. The queue withholds that feeding task and directs members to the accession for review. Neither setting creates a physical record.

The Care Queue, plan and batch forms and the shared regimen preparation service check current enrollment authority before offering linked treatment steps. A revoked initiator causes an immediate review item for an authorized queue reader. The background hold and the transactional recording check remain independent. Standalone treatment plans retain their existing permission boundary. This uses existing grants and adds no connector operation.

Report previews recheck the current visit, action, accession status, enrollment authority and eligibility time. The server rejects a future report, a report before eligibility, a paused or disputed task and a required occurrence whose missed window needs review. Revalidation also runs when reading an outstanding approval and at commit. Authorization to correct, retry or resume a workflow does not attest to the physical action.

For an interrupted connector request, use `mutations.preview.read` with the original preview ID under the same authorization and user. The status distinguishes pending, approved, committed, expired, denied and invalidated reviews. To recover the command result, retry the identical commit with the original idempotency key and current permissions. Never create a second request just to retrieve a receipt. Check `protocols.progress.read` for pending work, attention and next wake time, then `protocols.history.read` for recorded decisions. A committed request does not imply that a later physical action occurred. Raw receipts and processing diagnostics remain private. Use the manager review interface for disputed evidence.

The web editor and enrollment form search collection references through a membership-checked server action. This internal picker adds no external operation or permission. REST and MCP use validated IDs. Linked application preparation checks the original initiator’s current authority for every enrollment at preview and again on execution. Connector permissions and approval remain independently required. Repeats require a documented interval even for a new single-application plan.

The shared resume preview reports a hold for incompatible open destinations. REST and MCP use the same activation and retry checks as the browser. A manager must resolve the conflicting requests before both can proceed. No additional permission is granted.

The shared progression service checks the enrollment initiator’s continuing authority independently of REST and MCP caller permissions. An approved request cannot override a hold. Resolving competing evidence stays in the manager interface. A connector cannot select among ambiguous records or grant itself authority to retry a blocked enrollment.

Botanical enrollment previews in REST and MCP count a temporary inspection profile as overlapping an existing general or pest inspection interval. The reverse applies when the incoming protocol sets an interval. Overlap identifies settings to review. Activation checks the actual stage and blocks incompatible contributions without choosing a winning interval. The shared preview and approval inputs changed together. No new operation or permission is required.

The workflow branch registers 23 default-denied protocol operations across REST and MCP. Published revisions expose the permitted evaluation answers and photo requirement. For an observation without a photo, use `protocols.evaluate.preview` and `protocols.evaluate.commit`. These reject photo IDs.

All evaluation requests can include `measurement` with a finite numeric `value` and a nonblank `unit` of at most 20 characters. A zero reading is distinct from an omitted measurement. The history read returns the value and unit with the answer. It excludes observation IDs, issue notes and photo IDs.

To link a health observation, get its ID from `care.issues.read`. Use `protocols.observation.preview` and `protocols.observation.commit` with browser approval. The preview accepts `protocolObservation` with the evaluation fields, required `observationId` and optional `photoId`. The pair requires issue and visual reads even without an image because the operation supports both. Other evaluation permissions cannot submit an observation ID. The issue must belong to the same accession and collection. Its observation must fall between stage entry and evaluation. A changed observation severity invalidates approval. Native treatment outcomes remain separate.

For an observation with a photo, grant both `protocols.evidence.preview` and `protocols.evidence.commit` in the same collection. The pair also requires visual timeline, bloom and accession read access alongside the protocol dependencies. Use the approved accession photo ID from visual history. A matching image must belong to this accession, have been uploaded during the current stage by the observation time and still be approved and unflagged at commit. Upload time alone does not prove when a photo was taken.

Send a POST to `/api/v1/protocols/evidence/preview` or use `protocols_evidence_preview`. Supply the collection ID, a fresh idempotency key and the following nested object.

```json
{
  "protocolEvidence": {
    "enrollmentId": "enrollment-id",
    "version": 3,
    "taskId": "evaluation-obligation-id",
    "photoId": "approved-accession-photo-id",
    "answer": "Uncertain",
    "observedAt": "2026-12-17T15:24:00Z"
  }
}
```

Use only the observed answer and time reported by the user. After browser approval, submit the collection ID, preview ID and a separate idempotency key to `/api/v1/protocols/evidence/commit` or `protocols_evidence_commit`. A retry uses the same commit key. Neither operation uploads photos, changes moderation, diagnoses a plant or records a treatment. Treatment-linked evaluations still require native review. The archive and correction adjudication remain restricted to the web application.

### Recording a shared regimen preparation

Use `POST /api/v1/treatments/regimen/preview` or `treatments_regimen_preview` only after the user explicitly reports preparation and physical application. Include one mix and the exact set of 1–100 accessions. Each item in `applications` identifies its `plantInstanceId`, `enrollmentId`, enrollment `version` and pending `stepId`. Set `preparedAndApplied` to true only for confirmed work. Omit untreated plants. The recipe must have one active product and a documented reference volume. Conflicting quantities require review.

After browser approval use `POST /api/v1/treatments/regimen/commit` or `treatments_regimen_commit` with the approved preview and a separate commit key. Reuse that key for retries. One preparation records product consumption once. For a measured amount of prepared mixture, include individualVolumeMl on that application. Omit unmeasured amounts. The preparation read returns each recorded amount or null, without dividing the batch or estimating leftovers. Approval does not attest to physical work. Standalone preparations cannot advance a regimen. The browser batch form can also record a measured product dose in the shared dose unit. The regimen API accepts measured mixture volumes only. Do not derive individual doses from those volumes. A changed product or intervening application can invalidate the reviewed preparation. Recheck the recorded facts before submitting a new preview.

The protocol progress response includes `applications` for treatment enrollments. The planned count comes from the reviewed enrollment, including future applications whose dates depend on earlier work. The completed count excludes voided records. Other protocols return null. Counts alone establish neither effectiveness nor issue resolution. A disputed plan step retains its history and no longer identifies a voided record as an active application.

### Inspection evidence across protocols

A combined Quick Care submission records health and pests separately. The external care operations retain separate canonical dimensions and their existing approval rules. No integration acquires the native browser’s permissions. To inspect progression, use the separately authorized protocol progress and history operations after event processing.

One eligible inspection can satisfy matching obligations in distinct enrollments for the same accession and collection. The dimension, local due day, time zone, action title, action instructions and stage instructions must agree. Repeated obligations within one enrollment, differing requirements and previously ambiguous matches require review. An inspection never counts as the other dimension. Snoozing routine care does not defer a protocol deadline or create evidence.

Manual schedule synchronization remains a browser-only review. It changes routine scheduling, preserves workflow deadlines and provides no evidence of physical care. No REST or MCP write is enabled for this review.

Revision migration previews use the same stage mapping, visit history and parameter compatibility rules for browser and external approvals. Template version changes invalidate pending reviews. Incompatible proposals cannot proceed through REST or MCP.

### Reviewing a protocol migration

A manager opens the approval link issued for the requesting account. The review identifies the accession, old and proposed protocol names, revision numbers, stage mappings and existing obligations. The complete review remains available under **Exact migration details**. A changed accession identifier or template version requires a fresh preview. Opening the page requires current collection authority and two-factor authentication. Approval and commit each recheck the live authorization and reviewed state. Approval alone leaves the enrollment unchanged. A migration never attests to a physical action.

### Responsibility changes

Use the existing manager-only protocol control preview and commit with the ASSIGN command. Supply the eligible member’s user ID, or null to remove responsibility. The preview checks current collection membership, account availability and role. Membership changes invalidate the review, even if the original role is restored. The approval identifies the accession and a collection member code. A manager can match codes in Collection Members without putting staff email addresses in connector summaries. Assignment changes no permission or membership. Enrollment through the website also supports selecting responsibility up front. External enrollment and assignment remain separate operations.

### Workflow dashboard

The browser groups enrollments by campaign and distinguishes enrollment totals from distinct accession counts. Its date range uses the viewer’s timezone and covers pending tasks and timed transitions. Existing scoped progress reads remain available externally. The dashboard’s aggregate counts, member-code search, milestone filters and sorting are still browser-only. No new grant or write authority is implied.

### Existing campaign participation

The campaign view links current and historical participants, shows activation dates in the viewer’s timezone and groups stages by each participant’s pinned revision. Gardeners use explicit accession checkboxes and the existing enrollment preview and activation services. The server reloads the original campaign parameters and title, and activation rechecks the selection. REST and MCP progress can filter by campaign ID. To add explicit participants to a botanical campaign, pass campaignId in enrollProtocol alongside the original revisionId, title and values. Browser approval and exact participant checks still apply. Treatment enrollment requires native safety review. Aggregate campaign summaries remain browser-only.

### Campaign administration

Browser selections use an actor-bound review and a single transaction for up to 25 explicitly selected enrollments. Pause uses gardener authority. Cancellation and assignment require manager authority. Existing individual REST and MCP controls retain their own preview, scope and approval checks. The multi-enrollment administrative review is not yet available externally. No permission has been expanded.

### Accession workflow summary

The member-only accession card reuses enrollment and obligation state. REST and MCP clients can filter protocol progress by plantInstanceId. The UI links to existing enrollment and history controls without introducing additional permissions or write paths.

### Workflow links on accession timelines

The accession view attaches links only to already visible source records. It uses a bounded list of significant protocol events for members. It does not publish administrative activity as new care or change access to the underlying records. The existing scoped protocol history operation reads individual enrollments. The combined timeline and historical stage labels remain browser-only.

### Typed protocol fields

The editor and enrollment form use the existing protocol definition and enrollment services. External enrollment keeps the typed key and value list, including explicit false and zero. The browser’s parameter authoring controls do not expand the external draft editing contract. Interactive simulation remains a browser feature.

### Accession-aware draft simulation

The manager editor can check a hypothetical plant or one active accession in the current collection in a read-only transaction. This uses the shared reference, temporary setting and regimen validators. It does not call enrollment preview or issue an activation receipt. REST and MCP enrollment preview still operates on published revisions. Unsaved draft simulation is not exposed externally.

### Treatment recipe drafts

The contextual draft action uses manager authorization and the existing protocol creation service. The ordinary schedule is a view of the shared definition. No additional schedule or application counter is stored. Recipe-to-draft creation is a browser operation. Generic protocol enrollment excludes treatments. Use the dedicated care plan operation below for a single accession. Existing treatment recording permissions are unchanged.

### Starting a linked treatment plan

The Treatment Management form enrolls one plant using a published treatment revision. An optional condition is checked at preview and activation. Plan creation and condition linkage emit the corresponding domain events within activation. The existing care.plans preview and commit operations now require a revisionId and the corresponding protocols.enroll grants, template and progress reads and location access. Clients must submit a fresh preview using a current published standard series with follow-up. A fixed initial delay in days, application instructions and a custom follow-up question are supported. Review the instructions and question in the preview. Pre-treatment assessments, omission of follow-up, different answer choices, routing, additional effects and condition linkage require the native form. The duplicate-plan check includes plans awaiting their first assessment, even before an application step exists. A committed activation retains the approval reference and timestamp. No application or outcome is recorded by that approval. Approval covers the single accession, safety and product snapshot, schedule, projected dates and warnings. The receipt identifies a Treatment Plan backed by a workflow enrollment. Only legacy plans without enrollment support the old step controls.

The follow-up link on a closed plan opens the same single-accession form with the plant selected. This navigation needs no extra REST or MCP operation. No ability to clone historical steps or record applications is granted.

### Late regimen applications

The regimen preview compares reported application time with each selected obligation in its enrollment time zone. A later local date adds a warning for that accession with its scheduled instant and number of calendar days late. The authenticated approval and commit cover the selected targets, schedule, versions and reported time. Timing review cannot override the minimum interval or replace explicit physical attestation.

### Retirement and transfer

The existing single-accession retirement preview and commit reject ongoing workflow enrollment and unresolved treatment plans, including plans created before workflow enrollment was available. Prior approval cannot override enrollment started later. Review and resolve active work in AxilDB before obtaining a fresh preview. The transfer safeguards apply to the existing native owner-to-owner process. Its preview and copy exclude notes tied to checklist receipts. Potting together stays in the native interface and checks each constituent’s active work and each chosen source before committing. No cross-collection transfer permission or new external operation was introduced.

### Workflow approvals after recovery

Protocol REST and MCP configuration changes, shared regimen preparations and treatment plan enrollment now include the database review generation in their preview comparison. After a logical database restore, request a fresh preview and browser approval for outstanding work. A stale review cannot be committed even while unexpired. Reconcile physical work before submitting a replacement request. The normal permission and exact-target checks still apply. No operation or grant was added. Other integration domains require their own recovery review.

### Workflow diagnostics

The collection manager view summarizes event processing and links to existing enrollment and historical review actions. Raw worker errors, payloads and administrative retry controls are excluded from REST and MCP. Protocol progress and history remain subject to their existing grants. The diagnostic view grants no additional mutation rights.

The manager library’s unfinished draft form and revision comparison are native views. They add no connector permissions or new REST or MCP operations. Browser form validation accepts incomplete descriptive fields only for drafting. Publication still uses the shared definition and domain checks.

Deleting an unused workflow draft requires confirmation in the manager library. REST and MCP keep the existing limited edit operations (add example, rename, duplicate, archive and restore). They cannot delete a draft. Repeated requests retain their original receipts even if the draft has since been removed.

The browser and connector report contract share the six directly reportable milestone kinds with the execution service. This does not expand any connector grant. Treatment defaults are validated in the shared publication transaction for browser and connector requests. Actual dose, safety and accession checks still apply at enrollment.

Protocol parameter bounds are checked in the shared definition validator. The same enrollment resolver handles explicit false, zero, omitted optional values and revision defaults. The browser’s labeled enrollment review adds no API permission. Machine keys and values remain unchanged in the connector contracts.

Enrollment review now binds the normal care snapshot to the same approval as the exact accession list. The native comparison view requires gardener or manager access. Connector summaries do not expose the additional profile, location and substrate details. The registry and permissions are unchanged.

The enrollment approval comparison includes assigned inspection profile identifiers, revision numbers and archive status. A changed revision requires fresh review even when the cadence is unchanged. A tied first-ranked substrate recommendation resolves to no selected version. The workflow does not authorize editing recommendations or substitute one recipe for another.

Recurring protocol obligations use the same server-side timing and evidence checks for native and connected reports. A new request key does not make a previous timestamp eligible for the next occurrence. A missed-window review leaves the task outstanding. Manager review does not attest to physical work. No connector grants were added.

Matching events delivered during a missed-window hold remain candidates for explicit manager selection after retry. The connector cannot convert a retry into approval of that evidence. This uses the existing native evidence selection service and does not grant an external link operation.

Exit actions are authored in the browser and stored on the published definition. Existing stage reporting, authorization and evidence rules apply after a task opens. A connector cannot submit an exit action before the server creates the obligation or before the initial delay elapses. No new integration operations are granted.

The existing REST and MCP template read exposes the optional stage field `reviewEvery`. It counts answers to that question for a single accession on the same revision. Progress reports a blocked enrollment when review is due. A manager must authorize retry before another answer can be recorded. Review never supplies an answer. Waiver reasons remain in the manager’s accession view and are excluded from connected history. Manual confirmation and waiver remain native controls.

For a paused botanical enrollment, use the existing control preview with `RESUME`. Review the unchanged deadlines, overdue occurrences, elapsed waits, potential holds and temporary settings in the approval summary. Commit uses the same review as the accession page. A stale preview needs fresh review and approval. Treatment plan decisions remain in the native interface.

### Workflow history pagination

For REST and MCP, request `protocols.history.read` with the enrollment ID. When `more` is true, pass `nextBeforeId` as `beforeId` on the next request for that same enrollment. Omit the offset when using a cursor. Existing offset requests still work. The cursor is scoped to the collection and enrollment. An unavailable anchor returns no rows. Entries can include `stageTitle`, `revisionNumber` and `visitNumber` where the recorded visit supplies them. An evaluation belongs to the specific evidence entry, even when an obligation appears more than once.

Manager postponement of a treatment application is available only on the active accession under Workflows. The generic REST and MCP protocol controls exclude treatment enrollments to keep decisions changing eligibility with the manager reviewing the treatment history. Existing treatment preparation approvals become stale when the enrollment version changes. No connector permission grants postponement.

### Workflow attention counts

Use `campaignId` from Workflow progress with `collectionId` in POST `/api/v1/protocols/campaigns/read` or `protocols_campaigns_read`. The new `protocols.campaigns.read` permission defaults to denied and requires the same collection grants as insights for progress, templates, treatment history, plant instances, definitions, locations, recipes and products. The caller needs active gardener or manager access with MFA. Campaign settings, individual evidence, identities of assignees and private notes are excluded. Use the native campaign overview to review shared settings.

The response reports distinct accessions, total enrollments, stage and status counts by revision, dated activations in the caller’s time zone, due tasks and exceptions. Start at `page` zero and increment while `more` is true. Each page returns up to 25 groups and 25 dates. Totals cover the whole campaign. Treatment counts exclude voided records. Each application contributes its latest recorded outcome or null when no assessment exists. An unknown assessment remains distinct from an absent one. Schedule completion alone implies no botanical outcome. Use `RETIRED` in Workflow progress to retrieve enrollments closed after a dispute.

POST `/api/v1/protocols/insights/read` or call `protocols_insights_read` with `collectionId`. The operation requires the new default-denied `protocols.insights.read` grant, Workflow progress and template access, treatment history, plant instances, definitions, locations, recipes and products for the collection. An active gardener or manager with MFA is required. A general intelligence grant alone cannot read Workflow counts.

The response records the comparison time in `asOf`. Each measure counts enrollments, so a plant may occur in multiple protocols. Compare `blocked` to `open` (all ongoing enrollments, including paused). Compare `conflict` and `substrate` to `blocked`. The latter identifies missing or tied primary recommendations. Compare `lateEvaluation` and `lateTreatment` to `active`. A pending task counts only after its due time in a current visit. Counts may overlap. No identifiers, notes or member information are returned. Consult scoped progression and history before drawing conclusions. Overdue work alone provides no evidence of treatment, observation or outcome.

For a shared regimen preparation, REST and MCP review each selected plan’s linked condition. An application for a plan with no condition stays unlinked. A closed or unavailable linked condition requires review before recording. The application and its batch item retain the same condition as the plan. Finishing a regimen leaves the condition and quarantine unchanged.

The signed-in Care Queue and weekly checklist display Workflow eligibility times. Browser forecast and checklist reads require active membership for Workflow data. These display changes add no external operation or grant. Integration clients must still use the scoped protocol and treatment operations to review obligations and submit evidence.

### Historical checklist review

Archive reads and manager decisions stay in the signed-in application. REST and MCP grant no operation to run an old step, retire a historical run, acknowledge an interruption or read a manager’s review note. The protocol history operation covers longitudinal enrollments only. Publishing an exhibit does not grant access to checklist notes copied into botanical records. Existing collection membership, MFA and review requirements apply even when a user follows an old link. These safeguards add no external permission.

The existing `care.history.read` operation returns the event type, time and identity within its approved plant scope. Both REST and MCP return `notes: null` for records identified as legacy checklist outputs. Independent care notes and pagination keep their existing behavior. An absent note does not imply that no observation was recorded.

### Factual application details

The shared treatment service records only a supplied product ID. An unlinked application without one leaves the product unknown. A regimen with a reviewed product requires that exact product. The REST and MCP shared preparation path supplies the product from the approved mix. A free-text strength label cannot override the reviewed dose or concentration. Corrections to one member of a batch cannot rewrite the shared measurements or method. These checks add no permissions or operations.

### Treatment plan visibility

Linked plans carry internal protocol details. Web treatment pages, reports, inspection links, dashboard counts and the Green Thumb context limit those plans to active collection members. Server administration alone retains ordinary treatment permissions. The care queue and forecast check the member’s role and session before returning Workflow items or temporary cadence contributions. A digest has no browser session and checks current membership and required MFA enrollment.

The existing REST and MCP routine care projection filters out treatment plan steps. Regimen operations keep their independent protocol, recipe, product and application checks. This change adds no operation or grant.

### Bloom and propagation inspection milestones

The protocol definition accepts BLOOM_CHECK and PROPAGATION_CHECK. An inspection records only that the check occurred. Neither marks a bloom as opened nor a propagation as successful. The signed-in enrollment form uses the existing Care Queue service. REST and MCP progress can display these obligations. External physical reporting remains restricted to its published action list. The new checks require the canonical care record and cannot be submitted as generic milestone reports. No new external write permission is granted.

Accession note and quarantine references on evaluations are signed-in web controls. The existing external evaluation, photo and observation contracts exclude these fields. A protocol grant does not authorize reading private accession notes or quarantine information. External history continues to project only the approved evaluation fields.

Treatment plan and regimen preparation previews include the reviewed recipe’s recorded precautions, incompatibilities and disposal instructions. Both require recipe access as well as their existing plan and application permissions. The application safety snapshot retains the values at recording time. Preparation history and generic Workflow history do not expose the raw safety snapshot. No permission or operation was added.

Protocol publication review includes the validated defaults and any default treatment’s recipe, safety details and product versions. A changed default requires fresh review. This uses the existing publication permissions and collection-scoped dependencies. Both REST and MCP check both write permissions and every required read permission at preview and commit.

Treatment plan review and linked regimen preparation reject a second open plan using the same recipe or registered product on the same accession. The check includes the original product saved at enrollment. A conflict on one participant prevents the whole reviewed preparation from proceeding. The connector receives no other plan’s title, instructions or participant details. Ordinary historical treatment recording remains separate.

Workflow control review includes the resolved recommended substrate for a pending repotting step during resume and retry. A changed selection requires fresh review. The existing insights substrate count also includes changed recommendations and conflicting substrate destinations. No permission or operation was added. Resume and retry cannot record repotting.

Bloom and propagation confirmation from a Workflow stage uses the server’s pending obligation time to distinguish a fresh inspection from an earlier check. This is a signed-in form decision. No external parameter can select the eligibility time. REST and MCP retain their existing factual record operations and the shared event consumer. Queue grouping does not confer permission to record or resolve evidence.

### Workflow review and effective care

The existing resume operation now includes automatic transitions, temporary settings, work opening on entry or exit, and any immediate conflict in its reviewed state. A changed projection requires fresh approval. The same check applies to REST, MCP and the web form. Routine schedule projections recheck initiating authority before using temporary care. A plan awaiting correction continues to reserve its products. These changes add no operation or permission. Linked applications cannot be used to authorize a quarantine move.

## Server storage

Host inventory and deployment retention are intentionally limited to the signed-in server administrator interface. Inventory, legacy Docker image IDs, stopped container IDs, Phase I retirement decisions, cleanup reviews and destructive approvals stay outside REST integrations and MCP. Only the host controller selects tags from deployment history. The existing application update route retains origin checks and the authenticated host channel. There are no new external permissions.

### Application Updates

Deployment status, account labels, logs, release approval, recovery and retention remain exclusive to the verified server administrator interface. The requester label is resolved only for jobs already visible there. No REST or MCP operation, permission or discovery schema changed.

### Quiet Days in REST and MCP

Both `care.queue.read` and `care.tasks.read` report `scheduledDate` in the returned timezone, `actionableToday` for due work at an available location and `schedulingConflict` for unresolved timing. A conflict has a null scheduled date. The compatible `dueAt` field can represent an unresolved deadline or a past due date. Check the flags before presenting work as due today.

Scheduled recording rechecks the current occurrence and rejects Quiet Days and conflicts. Reporting care actually performed remains available through the separate proactive path, with the same approval and scope requirements. `care.schedule.read` reports base dates and `care.reminders.list` reports stored reminder settings. Neither is a daily work list. This change adds no permissions or external rule editing.
