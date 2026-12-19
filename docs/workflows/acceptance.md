# Workflow release evidence

[Source requirements](assignment.md) · SHA-256 `8e684369310676711c9ca0de86071258a63bf3ba952c2a3254bc89bbd32d4b22`

The [web release decision](#web-release-decision) supersedes historical holds in the dated evidence below. The [implementation report](design.md) describes ownership, execution paths and operating procedures. PARTIAL rows still need implementation or verification. A checked row requires reviewed code, executed tests and documented limits.

| Verified | Requirement | Status | Code and documentation | Test evidence |
|---|---|---|---|---|
| ☑ | 1. Primary objective | COMPLETE | design.md, engine.ts, enrollment.ts, applications.ts | Longitudinal Botanical and Treatment scenarios, shared records and native upgrade rehearsal passed. |
| ☑ | 2. Authoritative product direction | COMPLETE | Workflows page, ProtocolEditor, RegimenEditor, AccessionWorkflows | Native Chrome enrollment, timed progression, observation and application flows use the protocol model. Historical checklists are protected. |
| ☑ | 3. Repository baseline and discovery | COMPLETE | design.md, assignment.md | Assignment hash, historical delta, remote revisions and worktree checked again at 70eb98c. See baseline review below. |
| ☑ | 4. Mandatory remediation of assessed defects | COMPLETE | archive routes, legacy.ts, app/api/photos | Legacy writes are retired. Archive, interrupted work, partial output, disclosure, photo and permission checks passed. The live inventory remains a separate §53 gate. |
| ☑ | 5. Explicit feature boundaries | COMPLETE | design.md, care-queue.ts, protocols/engine.ts, integrations/planning.ts | See ownership table, shared inspection, composite regression and linked treatment checks. |
| ☑ | 6. Workflow types and classification | COMPLETE | definition.ts, starters.ts, ProtocolEditor.tsx, RegimenEditor.tsx, check-protocols.ts | Exactly two types. Twelve category projections matched. Chrome edited and published Propagation and exercised the treatment editor. Switching types, waiving, skipping or repeating applications and scheduling independently of actual treatment failed validation. |
| ☑ | 7. Logical data architecture | COMPLETE | schema.prisma, longitudinal_protocols SQL | Disposable PostgreSQL 16 migration and relational regression passed. Reviewed the ten tables, composite keys, visit and occurrence uniqueness, treatment projection, receipt replay and indexed access paths against the ownership section of design.md. Restricted restore preserved the execution graph. |
| ☑ | 8. Workflow template lifecycle | COMPLETE | store.ts, ProtocolEditor.tsx, workflows/page.tsx | Chrome saved and reopened unfinished metadata, blocked early publication and verified published revision duration. Chrome duplicated, archived, restored and deleted a draft. Restricted database checks rejected published deletion, stale edits and replay against replacement examples. Editor and enrollment list permissions and records from requirements.ts. Restricted PostgreSQL rejected unsafe treatment counts and intervals without publishing. Chrome corrected a rejected interval and enrolled successfully. Full rehearsal passed on retry. Earlier React #418 on the batch treatment page did not recur in two full rehearsals. Cause unconfirmed. Reviewed draft isolation, creator and editor attribution, archived enrollment rejection and explicit starter installation against store.ts and enrollment.ts. |
| ☑ | 9. Template revisions and active enrollment migration | COMPLETE | migrate.ts, check-protocols-db.ts | Changed future timing, blocked conflicts and stale review tested. Mobile timing comparison and explicit migration passed. The manager preview compares stage mappings, visits, obligations, parameters and changed stages. Visited changes, changed treatment stages, reference drift and histories over 100 visits require continuing the pinned revision or explicitly re-enrolling. REST rejected stale approval and concurrent retries shared one receipt. |
| ☑ | 10. Parameterized protocols | COMPLETE | definition.ts, starters.ts, simulate.ts | All 15 parameter types passed valid, invalid, omitted and default cases. Chrome confirmed an explicit No in review and storage. Scoped search covered 113 locations, duplicate names, distinct versions, inactive and foreign references. Mobile Chrome retained a saved selection beyond page one. Contextual resolution is tracked in §11. |
| ☑ | 11. Contextual domain references | COMPLETE | context.ts, enrollment.ts, RoutineSettings.tsx | Restricted database rejected stale location and wrong collection, retained original snapshot and distinguished normal 11-day from workflow 2-day watering. Chrome compared both columns. The day 133 fixture rejected stale profile and substrate approvals, blocked ties and verified the actual repotting recipe version. Chrome followed the manager link, added a recipe, retried and verified one pending obligation with no physical care record. Reference resolution and changes during pause are covered in the repotting review below. |
| ☑ | 12. Stage-based execution model | COMPLETE | engine.ts, check-protocol-lifecycle.ts | Day 133 fixture gated progression on recorded planting, ventilation and uncovering. Reusing the previous visit’s task failed with the current enrollment version. Chrome retained exit timing on save and reopen. The worker deferred exit work until the entry record and wait were satisfied. Early reporting and a conflicting correction were rejected. |
| ☑ | 13. Supported execution primitives | COMPLETE | definition.ts, engine.ts, check-protocol-lifecycle.ts, check-protocols-db.ts | The entry, exit and day 133 fixtures exercised administrative contributions, attested reports, waits, recurrence, evaluation routes and final completion. Instructions require no separate record. Canonical movement and repotting require matching facts. |
| ☑ | 14. Timing semantics | COMPLETE | definition.ts, check-protocols.ts, check-protocol-lifecycle.ts | Calendar days and elapsed hours differ by one hour across spring DST. Ventilation on day 61 delayed the next stage until day 89. The queue distinguishes the planned calendar day from the precise eligibility time. Chrome matched the weekly checklist time to a manager-postponed application. Clock-controlled projections verified entry, activation, a selected local calendar date and the last required action across spring DST. A past date never projected exit before stage entry. Restricted worker checks independently verified each timing anchor across spring and fall clock changes. Treatment-specific elapsed intervals and late applications are covered separately. |
| ☑ | 15. Recurring stage obligations | COMPLETE | engine.ts, ProtocolEditor.tsx, check-protocol-lifecycle.ts | Chrome retained the schedule anchor and review policy. Worker tests covered a delayed start, one missed-window entry, manager retry, both anchors, replay, equal-timestamp rejection and cancellation. Delayed watering during a hold required fresh manager selection after retry. Replays created one evidence link and the next date used actual watering time. Chrome confirmed the link was unavailable until retry and counted one watering and one link after selection. The worker recorded the missed window once and superseded unfinished optional work without creating evidence. Delivery before the clock tick at the exact review boundary preserved the original watering and created one hold and one candidate on replay. A late direct report requiring review was refused. An outstanding report recorded one missed window and resolved once on replay. |
| ☑ | 16. Stage transition policies | COMPLETE | engine.ts, corrections.ts, check-protocol-lifecycle.ts | Verified time gates, recorded actions, distinct evaluation loops and delayed exit work. A gardener, blank reason and direct advance over a pending physical task were refused. A manager waiver replay retained one reason and actor, no physical event and a two-day wait. The manual gate waited for confirmation and could not itself be waived. Chrome showed the occurrence, reason and administrative confirmation. Conflicting manual and evaluation policies were rejected. |
| ☑ | 17. Evaluations and reevaluation loops | COMPLETE | engine.ts, check-protocol-lifecycle.ts | No, Uncertain and Yes retained distinct visits and evidence in chronological order. A previous visit’s task, early observation and future observation failed without changing the version or evidence. A repeating question blocked after two and four answers, refused a gardener retry and required a fifth explicit answer to complete. Mobile Chrome showed the interval, indefinite-loop warning and review history. Mobile Chrome excluded an observation before stage entry, recorded 0.25 mm, linked an issue observation and showed the notes in history. MCP and REST rejected wrong-accession and prior-visit links, changed severity and revoked access. Reviewed replay retained a zero measurement and withheld issue details from workflow history. |
| ☑ | 18. Enrollment campaigns and individual accession state | COMPLETE | enrollment.ts, engine.ts, campaign.ts, check-protocols-db.ts | Scenario B compared unchanged peers through independent reports, pauses, cancellation, care, timing and evaluations. The 68-member treatment fixture retained exactly one outstanding step after 203 applications. |
| ☑ | 19. Enrollment target selection | COMPLETE | enrollment.ts, Accessions.tsx, PreviewForm.tsx | Nested and direct locations, definition, tag deactivation, excluded plants, invalid IDs, stale activation and exact selection passed. Chrome traversed 111 same-name locations and 111 tags, cleared the prior selection on page change and previewed the single intended accession without writing an enrollment. Cross-search choices, workload estimates and explicit campaign addition passed. |
| ☑ | 20. Enrollment lifecycle | COMPLETE | engine.ts, check-protocol-lifecycle.ts, check-protocols-db.ts, check-protocols-api.ts | A pause crossing a missed interval invalidated the preview, preserved the due date and held the occurrence for manager review. A new overlapping watering cadence invalidated a second preview and blocked conflicting settings on confirmed resume. The linked treatment plan retained its step, date and pending state. MCP disclosed overdue work and deferred settings. Approved REST resume preserved the deadlines. Chrome showed the seven-day temporary inspection interval and resumed one campaign participant while leaving its partner paused. |
| ☑ | 21. Enrollment assignment and responsibility | COMPLETE | responsibility.ts, Responsibility.tsx, enrollment.ts, engine.ts | Native assignment, removal and history passed. External scope, demotion, stale approval and replay passed. Chrome verified creator, publisher, campaign starter, accession initiator and assignment change labels without email or user ID. REST and MCP history omitted actor IDs. A second manager linked another member’s watering without taking credit. Worker reconciliation retained the source actor. Approved external treatment batches preserved approval identity without attributing physical work to the approver. |
| ☑ | 22. Concurrent Workflows | COMPLETE | engine.ts | Identical contributions, blocked conflicts, cancellation, explicit retry and bidirectional inspection profile overlap tested. See care review below. Shared treatment product checks are documented below. Matching movements and substrate versions stayed active. Incompatible requests blocked, retained no active temporary care and resumed only after manager review. No movement or repotting was recorded. See the concurrency checks below, including the distinction between movement and substrate conflicts. |
| ☑ | 23. Temporary husbandry configuration | COMPLETE | engine.ts, inspections.ts, care-queue.ts | Identical contributions, blocked conflicts, cancellation, explicit retry and bidirectional inspection profile overlap tested. The restricted fixture also exercised temporary feeding, pauses, missing recipes and private watering guidance. See care review below. |
| ☑ | 24. Restoration of normal care | COMPLETE | engine.ts, inspections.ts, check-protocol-lifecycle.ts | Visit closure ends only its own contributions. After the underlying definition and inspection profile changed, completion returned watering and inspection intervals to 10 and 9 days. Cancellation, pause and competing contributions tested. |
| ☑ | 25. Care queue and unified obligations | COMPLETE | inspections.ts, care-queue.ts, schedules.ts | Restricted cadence overlay, current fallback, shared checks and snooze tested. Chrome checked member-only evaluation and treatment links on the weekly checklist. Neither task exposed a generic completion form. Anonymous checklist and forecast responses excluded the linked plan, step and evaluation enrollment. See the final care and concurrency checks below. |
| ☑ | 26. Canonical domain event integration | COMPLETE | events.ts, events/process.ts | Health, pest, bloom, propagation, watering, fertilization, repotting, movement, photo and treatment paths exercised. See inspection record review below. See the adapter inventory below. Restricted database tests verified that resolving one match leaves other alerts intact and that a final shared claim clears both alerts with only one link. At 390 px, Chrome showed 25 then 3 candidates and retained 13 after linking one record. The revoked enrollment hid progression while retaining management controls. See the final care and concurrency checks below. |
| ☑ | 27. Physical actions and factual integrity | COMPLETE | archive routes, legacy.ts, app/api/photos | Archive decisions, indirect disclosure tests and obsolete photo parameter rejection passed. See legacy review evidence below. The physical action review below covers non-factual transitions, canonical records and attested milestones. |
| ☑ | 28. Canonical action adapters | COMPLETE | events.ts, events/process.ts | Health, pest, bloom, propagation, watering, fertilization, repotting, movement, photo and treatment paths exercised. See inspection record review below. See the adapter inventory below. See the canonical adapter inventory and the restricted database and connector results below. |
| ☑ | 29. Treatment Workflow design | COMPLETE | scripts/check-protocol-safety.ts | An intervening application, maximum count, expiry, a newly blocking tag and changed formulation blocked unsafe pending steps. Pause preserved the original schedule. Managers can explicitly postpone the pending application. Chrome preserved optional readiness and follow-up settings after reopening a draft. Two deferred assessments created no steps. A ready answer scheduled one delayed step, and cancellation retained all assessments without recording an application. A single-application plan with prior history required a documented minimum interval. An intervening application stopped postponement and recording when the interval was missing. Safety text, interval and expiry checks and follow-up evidence are listed below. See the final care and concurrency checks below. |
| ☑ | 30. Treatment plan interface and engine relationship | COMPLETE | treatments/page.tsx, protocols/enrollment.ts | Shared Start a plan activation and condition linkage passed. Follow-up navigation and external activation now use reviewed enrollment. Legacy controls exclude linked plans. Both views use RegimenProgress. Chrome compared next timing, outcome and condition in both views. REST enrolled the reviewed custom revision. Both views now have coverage for paused and blocked schedules, withheld recording controls, postponement and pending outcome review. |
| ☑ | 31. Treatment recipe integration | COMPLETE | recipe-draft.ts, treatments/page.tsx | Chrome created and published a reusable recipe draft. A gardener, an archived recipe and an inactive recipe were denied. Manager retry returned one draft. Chrome verified that an independent copy retained the recipe and initial delay. Archiving the recipe or removing its dose blocked publication. |
| ☑ | 32. Treatment application completion | COMPLETE | applications.ts, engine.ts, check-protocols-db.ts | The omitted accession retained one outstanding application. An unreviewed late batch rolled back. The reviewed next dose respected seven elapsed days. Both external targets showed timing warnings. The database fixture verifies individual concentration and recording. Chrome required physical attestation, displayed the saved recipe, recorded one application, one event and one evidence link, and scheduled one next step at least seven days later. Both views showed one of three completed and no inferred outcome. |
| ☑ | 33. Shared treatment preparation and batch application | COMPLETE | volumes.ts, preparation.ts, scripts/check-protocols{,-api,-db}.ts, scripts/check-protocols-ui.mjs | Shared consumption, exact membership, omitted plants and mixed measured and unknown allocations passed. Chrome submitted a measured portion without advancing an unselected plan. Mixed dose and volume tests verify concentration and capacity without double counting. A two-plant MCP preparation committed through REST retained one mixture of 2 mL in 2 L, one measured portion of 125.5 mL and one unknown portion. A third plant stayed pending. A correction reduced the displayed application count to one without changing the mixture. The plan condition stayed with the intended accession only. |
| ☑ | 34. Treatment completion and outcome | COMPLETE | RegimenProgress.tsx, scripts/check-protocols-db.ts, scripts/check-protocols-ui.mjs | Chrome compared both views for an open condition, a scheduled application, three completed applications awaiting evaluation and an uncertain response. The restricted database fixture completed a regimen without follow-up after three earlier assessments. Replaying the application left one fact, no recorded outcome, a null final outcome, the original open condition and an unchanged active quarantine. Closing the linked condition before recording blocked the application and retained the pending step. |
| ☑ | 35. Historical corrections and reconciliation | COMPLETE | corrections.ts, void-application.ts, image-moderation.ts | Scenario H, calendar-based correction, mobile manager review and delayed moderation checks passed. A late flag blocked the linked treatment plan and preserved its pending step. |
| ☑ | 36. Background execution architecture | COMPLETE | worker.ts, process-domain-events.ts, roles.sql, check-protocol-authority.ts | Concurrent clocks passed, worker secret read denied. The recovery suite processed 28 accessions after a month of downtime in batches of 25, 3 and 0, and verified interrupted claims and revoked authority. | Idle holds and concurrent worker tests passed under the restricted worker role.
| ☑ | 37. Automatic execution boundaries | COMPLETE | worker.ts, process-domain-events.ts, roles.sql, check-protocol-authority.ts | Concurrent clocks passed, worker secret read denied |. The queue rejected revoked access before the worker ran. Two concurrent passes after the first 25 holds blocked the last two once each and preserved a separately authorized addition. Restoring access required explicit retry. No botanical record was created.
| ☑ | 38. Transactional integrity and recovery | COMPLETE | store.ts, engine.ts, plan-scope.ts | Linked plan and queue read matrix passed. Concurrent enrollment, migration and historical retirement returned identical receipts. Distinct pause, resume and cancellation requests at the same version had one winner per command. Cancellation retained the original evidence and left no pending obligation on that enrollment. The adjacent enrollment stayed active. See the separate database rehearsal below. See the final care and concurrency checks below. |
| ☑ | 39. Progress reporting | COMPLETE | workflows/page.tsx, protocols/dashboard.ts | VisitProgress.tsx and accession detail show elapsed time, conditional projections, timing, care and responsibility. Chrome verified recurring milestones and waiver separation. Disputed applications were excluded from totals. |
| ☑ | 40. Workflow dashboard | COMPLETE | workflows/page.tsx, protocols/dashboard.ts | All dashboard filters, combinations, negative controls and bounded pagination across four sorts passed. Mobile Chrome verified campaign history navigation. See timing caveat below. |
| ☑ | 41. Campaign detail | COMPLETE | Campaign.tsx, campaign.ts, enrollment and integration services | Verified scoped outcomes, historical groups, additions, bulk pause, reassignment, cancellation and treatment batches. Replayed assignments affected only the two reviewed participants. |
| ☑ | 42. Accession detail integration | COMPLETE | AccessionWorkflows.tsx and instances/[id]/page.tsx | Production Chrome verified public exclusion, timed stage, concurrent and paused enrollment display, and history navigation. Chrome verified treatment progress, pending dose and exact enrollment link. A 360-pixel panel displayed six of seven active protocols and reached exactly seven through the filtered list. |
| ☑ | 43. Accession history integration | COMPLETE | protocols/timeline.ts, PlantHealthTimeline.tsx, engine.ts | Shared care links, stage identity, cancellation and scoped pagination tested. Traversed 5,101 entries sharing a timestamp with a concurrent append in 412 ms locally. Photo, movement, staff application and pre/post-migration labels passed. The four-member campaign, conflict resolution, waiver and migration tests below verified the remaining transition labels. |
| ☑ | 44. Workflow editor redesign | COMPLETE | ProtocolEditor, Parameters, ParameterValue | Chrome changed a parameter-bound delay to 36 hours, saved and published. Chrome verified keyboard reordering, focus, removal of a referenced destination and correction before publication at 360 px. A separate editor rehearsal selected repotting, retained the recommended substrate default, reopened the draft and published the revision. |
| ☑ | 45. Protocol simulation and preview | COMPLETE | ProtocolEditor.tsx, forecast.ts, simulate.ts, definition.ts, check-protocols-db.ts, check-protocol-lifecycle.ts | Chrome verified hypothetical and actual simulations, cleared stale results and unchanged operational records. Read-only PostgreSQL trials resolved a treatment, count and minimum interval, rejected unsafe intervals, unknown recipes and duplicate plans, and distinguished missing, tied and selected substrate versions. Tests cover conflicting settings, unreachable stages, projected branches, care changes, recurring dates and minimum duration. |
| ☑ | 46. Treatment Workflow editor | COMPLETE | RegimenEditor.tsx, ProtocolEditor.tsx | Chrome schedule, interval check and projected applications passed. The editor withheld dates until reference checks passed, displayed the current method, dose and precautions, and cleared stale dates. The copy projected two applications and the original retained three. MCP reviewed custom instructions and a follow-up question. REST rejected altered answer choices and retained approval provenance at activation. |
| ☑ | 47. Application-wide hook and entry-point redesign | COMPLETE | design.md, app/page.tsx, accession detail, CareQueueItemCard, Workflows and Treatments | Source inventory and Chrome verified the contextual entry points, private dashboard review, quarantine link, recipe, enrollment and progress. Standalone display review tracked in K. |
| ☑ | 48. Navigation and terminology | COMPLETE | design.md, SidebarClient, Workflows | The manual distinguishes composite operations from botanical enrollment. Chrome verified the historical Help bookmark, current contents link and generated Markdown target. Reviewed navigation, Help, empty states and the manual. A source search of app, components and the manual found no remaining Greenhouse Workflow, Workflow run, Workflow step or Start a Workflow labels. Historical archive routes and composite operation identifiers remain stable. |
| ☑ | 49. Notifications and attention management | COMPLETE | email-alerts.ts, care-queue.ts, workflow migration, check-shared-inspections.ts | Concurrent digest, preference, retry, restricted worker and restore fixtures passed. A restricted worker combined assigned and unassigned Workflow inspections with matching routine care exactly once per health and pest dimension. Assignment coordinates responsibility and leaves delivery preferences unchanged. Reassignment and replay retained independent opt-in, daily reservations and roles. An active member received the next day’s collection digest after reassignment, then lost delivery on membership withdrawal. In-memory delivery only. The morning digest now combines matching afternoon inspections while the interactive queue enforces the release time. |
| ☑ | 50. Starter protocol library | COMPLETE | starters.ts, store.ts, check-protocols-db.ts | All five examples denied to gardeners. A manager added, edited and reinstalled each without overwriting the draft, duplicating or publishing it. Concurrent creation, deletion and replay passed. Legacy examples remain archived. |
| ☑ | 51. Mandatory tissue culture reference protocol | COMPLETE | starters.ts, engine.ts, events.ts | Scenario A verified the reference schedule, physical records, missing recommendations and restored defaults through day 133 |
| ☑ | 52. Mandatory treatment reference protocol | COMPLETE | regimen.ts, applications.ts, catalog-service.ts | Synthetic 68-member fixture verified first submission, one omission, exact catch-up to 204, reviewed timing and no inferred outcome. See scenario C for the remaining review. |
| ☑ | 53. Legacy migration and retirement | COMPLETE | legacy.ts, archive routes, check-protocol-upgrade.sh, check-protocol-controller.py | Owner-supplied aggregate evidence found one cancelled run. No active, interrupted or partially recorded work was flagged. The matching synthetic archive survived the migration without replay. Keep the mandatory preflight recheck. |
| ☑ | 54. Legacy authorization remediation | COMPLETE | legacy.ts, legacy-outputs.ts, exhibits.ts, integrations/workflows.ts | Archive access, inactive membership, MFA, photo controls, public projections and external history passed. Receipt-linked transfer notes withheld. See provenance limits below. |
| ☑ | 55. Accession retirement and deletion integration | COMPLETE | retention.ts, transfers.ts, accession-deletion.ts, retirement.ts | Transfer and retirement checks, protected history and transactional deletion passed. Concurrent transfer with media and standalone treatment blockers passed. Mobile Chrome verified the authorized plan link and anonymous exclusion. Archive, restore, edit, merge and external retirement reviewed. Concurrent enrollment and merge selection passed. Chrome verified blocked merges and a successful merge preserving the treatment plan, original accession URL and care record. Off-roster receipt and care provenance each stopped both deletion paths. AccessionWorkflows surfaces campaigns, temporary settings, pending treatments and evaluations with links for explicit resolution. Retirement rechecks active enrollment after review. Unresolved history prevents destructive cascades. |
| ☑ | 56. Authorization model | COMPLETE | store.ts, engine.ts, plan-scope.ts | Linked plan and queue read matrix passed. Concurrent enrollment, migration and historical retirement returned identical receipts. Distinct pause, resume and cancellation requests at the same version had one winner per command. Cancellation retained the original evidence and left no pending obligation on that enrollment. The adjacent enrollment stayed active. See the separate database rehearsal below. |
| ☑ | 57. External REST and MCP coverage | COMPLETE | lib/integrations/protocols.ts, protocol-contracts.ts | REST and MCP campaign summaries agreed. MCP proposal through manager browser approval and HTTP migration replay passed. Five read operations and nine paired preview and commit operations are registered. Approval status and command receipt recovery use existing shared operations. All five reads matched across transports. Approved resume returned the same receipt through REST and MCP. MCP retry and cancellation required approval. REST replay changed neither evidence nor sibling accessions. The integration coverage guide records native-only operations. |
| ☑ | 58. MCP physical event integration | COMPLETE | protocols.ts, integration approval page | Browser approval alone left evidence empty. Separate attestation and idempotent commit recorded the reported time and actor once. Pre-eligibility, future and paused milestone proposals returned errors on both transports with no preview or evidence. Existing canonical recording operations remain separate. See the physical action review and canonical event transport rehearsal below. |
| ☑ | 59. Integration authorization and approvals | COMPLETE | registry.ts, configuration.ts | Valid tokens lacking each tested campaign, evidence and enrollment dependency were denied independently on both transports. Revoking the initiator’s role prevented linked application preview and commit after approval with no writes. Both transports also denied missing template, progression and history dependencies individually. Revoking the control commit grant blocked approval status. An unapproved retry and cancellation were refused. Treatment plan and regimen approval dependencies passed individually. All nine protocol write pairs passed the grant matrix below. See the treatment selection and approval checks. Final security review is tracked separately under §74. |
| ☑ | 60. Composite operation interoperability | COMPLETE | integrations/composite.ts, workflows.ts, protocols/events.ts, check-protocols-api.ts | Composite care, scoped MCP proposal, approval gate, REST receipt replay, restricted worker reconciliation and exact membership passed. |
| ☑ | 61. AI Curator and collection intelligence | COMPLETE | insights.ts, care/intelligence/page.tsx, registry.ts | Read-only Workflow counts, dashboard drill-down, mobile substrate review, REST and MCP parity and scope tests passed. No new AI decisions or execution authority. |
| ☑ | 62. Security threat model | COMPLETE | Section 62 control review below | See the control matrix, three independent reviews, remediation evidence and scoped tunnel decision below. |
| ☑ | 63. Performance and scalability | COMPLETE | scripts/check-protocol-scale.ts, lib/protocols/queue.ts, lib/protocols/history.ts | See expanded archive, detail, treatment and queue timings below. The revised 5,000-accession projection returned 6,000 distinct tasks in 506 ms locally. Timing limits are recorded below. |
| ☑ | 64. Accessibility and responsive design | COMPLETE | ProtocolEditor.tsx, workflows/enroll | Dark 360-pixel touch and light 390/1,440-pixel editor checks passed, including keyboard moves, focus and long text. Enrollment errors received focus and retained selections on retry. Chrome app mode at 390 pixels verified standalone display, manifest, icons, worker activation and accessible progress name, value, count, pending evaluation and unknown outcome. No OS install or spoken screen-reader session was performed. |
| ☑ | 65. Operational diagnostics | COMPLETE | Diagnostics.tsx, check-protocols-ui.mjs, check-protocols-db.ts | Manager filters, stale claims, corrected evidence, links and role exclusions verified. Five consecutive failures, backoff, gardener refusal and manager retry passed. |
| ☑ | 66. Audit and provenance | COMPLETE | engine.ts, store.ts, check-protocols-db.ts | Verified visit, stage, revision and human versus worker attribution across clock interruption. Two stale previews created no activation entries. Replaying a successful request created one activation audit entry matching the preview hash. See the audit review below for configuration changes, controls and reconciliation. |
| ☑ | 67. Documentation | COMPLETE | lib/user-manual.ts, design.md | The guide now covers worker backlogs, bounded retry, evidence review, migration holds, release checks and the distinction between image rollback and data restore. See the maintenance boundary in design.md. Installed controller verification is tracked under §68. |
| ☑ | 68. Database migration and deployment | COMPLETE | 20261217200000_longitudinal_protocols, workflow_release.py | Native upgrade from a06d2c1 applied one migration at 153 tables and offered none after rollback at 163. Restricted roles, archive preservation and additive recovery passed. The installed controller passed discovery on the current release. Production migration awaits separate approval. |
| ☑ | 69. Backup, restore, and recovery | COMPLETE | check-protocol-upgrade.sh, check-protocol-recovery.ts | Restored event boundary, temporary care and elapsed timing passed. Pending enrollment, bulk and approved MCP edit replay rejected. Restored event claims and revoked collection membership verified. The disposable restore release gate retained both journals, stopped on an unsafe marker, then invalidated the bearer grant, OAuth artifact and temporary share on retry. See the paired image rehearsal at 4c7640c. Production recovery remains untested. |
| ☑ | 70. Implementation milestones and coordination | COMPLETE | design.md, this execution log | Design, implementation, integration, security fixes, review and the owner’s publication decision are recorded below. |
| ☑ | 71. Mandatory end-to-end acceptance scenarios | COMPLETE | Scenarios A–N below | See the individual scenarios for evidence and the distinction between isolated rehearsal and live controller checks. |
| ☑ | A. Complete tissue culture lifecycle | COMPLETE | scripts/check-protocol-lifecycle.ts | Four timed stages, four-day ventilation delay, No, Uncertain, Yes, missing and tied recommendations, retry and actual repot passed. Effective intervals changed from 2/7 to 4/14 days, then returned to updated 10/9-day defaults |
| ☑ | B. Individual progression within a campaign | COMPLETE | scripts/check-protocols-db.ts | Four members retained through a canonical move. Separate milestone dates, review deadlines, answers, configuration, completion, pause and cancellation verified against unchanged peers |
| ☑ | C. Treatment campaign and shared preparation | COMPLETE | scripts/check-protocols-db.ts | 68 + 67 + 68 exact members, 203 records, shared volume and no invented allocations. A separate catch-up brought the omitted plant to three and the campaign to 204 without inferring outcomes. Uncertain follow-up matched in both views. Omitted plant showed two of three applications. Independent scenario review and follow-up checks below. |
| ☑ | D. Routine care and overlapping obligations | COMPLETE | check-shared-inspections.ts, check-protocols-ui.mjs | Shared checks, snooze, cancellation, configuration restoration and Chrome passed. Manual deferral and stale review rejection passed in Chrome. |
| ☑ | E. Canonical event interoperability | COMPLETE | events.ts | Explicit ambiguous match, stale choice, replay and composite MCP to REST to worker delivery passed. Chrome accession and checklist, treatment UI, composite, worker replay and recipe boundary checks passed. |
| ☑ | F. Versioning and migration | COMPLETE | migrate.ts | Disposable database passed changed timing, visited-stage rejection, narrowed bounds, concurrent archive, historical readability, blocked enrollment and stale review after restore. |
| ☑ | G. Recovery and concurrency | COMPLETE | worker.ts, enrollment.ts | Parallel ticks, duplicate activation, interrupted stage transaction and worker reconnection passed. Worker termination and cancellation contention passed. Competing evaluations and concurrent treatment retries passed. Both restored event interruption windows and bounded clock catch-up passed. Application request exits before and after commit and both daylight-saving transitions verified. See interruption evidence below. |
| ☑ | H. Historical correction | COMPLETE | corrections.ts, check-protocols-db.ts, check-protocols-ui.mjs | Corrected watering shifted eligibility and retained the original association. Voiding one of 203 applications retained all records, disputed one step and retired only the affected enrollment. Chrome verified affected visit history, the accepted date review and two valid applications out of three. |
| ☑ | I. Authorization and privacy | COMPLETE | check-protocols-api.ts, check-protocols-ui.mjs, check-protocols-db.ts | See the scenario I role and target review below. The broader section 62 review remains open. |
| ☑ | J. Legacy migration | COMPLETE | check-protocol-upgrade.sh | Compared complete legacy rows and linked domain facts across migration and restore. Protected historical links, interrupted steps, explicit retirement and obsolete upload rejection passed |
| ☑ | K. UI and application-wide decluttering | COMPLETE | scripts/check-protocols-ui.mjs | Mobile dashboard count matched scoped blocked enrollments and opened the filtered list. Quarantine navigation preserved the entire fixture record. Public responses excluded both links. Desktop and mobile editing, recipe, preview and activation passed. The light and dark mode checks covered keyboard moves, focus and error presentation. The accession progress panel reached all seven enrollments. Queue completion advanced one enrollment once on replay. Keyboard search across 121 extra plants, exact preview and keyboard activation passed. At 360 and 1,440 pixels and in a standalone Chrome app window at 390 pixels, scoped Plant Instances and location pages exposed no obsolete launcher in visible or hidden layouts. |
| ☑ | L. Lifecycle and retirement | COMPLETE | check-protocols-db.ts, check-protocols-api.ts, check-integrations-botanical.ts | See the two-collection transfer, protected deletion and retirement evidence below. |
| ☑ | M. Simulation and safety | COMPLETE | check-protocols.ts, check-shared-inspections.ts | Simulation rejects missing inputs, invalid destinations, unreachable completion and immediate cycles. The publication validator rejects the same invalid graphs. A delayed loop projects each stage once. Actual and hypothetical forecasts passed in a read-only transaction. Generic advancement and milestone reporting both left the inspection obligation and enrollment unchanged. |
| ☑ | N. Operational readiness | COMPLETE | phase2.py, web_rehearsal.py, check-protocol-upgrade.sh | Fresh provisioning, worker startup, restricted role restore, active enrollment recovery and stale approval refusal passed in isolation. Native run 50530282580 verified preflight, backup, upgrade, rollback, retry and six runtime scans. The installed controller verified the current release. See §74 for the separate security hold. |
| ☑ | 72. Automated testing and regression coverage | COMPLETE | Upgrade, Chrome, SDK, worker and regression evidence below | PostgreSQL, browser, MCP, worker and native recovery checks ran. See the lint limitations and separate raw security result below. |
| ☑ | 73. Scope exclusions and architectural guardrails | COMPLETE | definition.ts, events.ts, enrollment.ts, care-queue.ts, catalog-service.ts | The independent reviews covered all sections. Transitions remain typed and bounded. The shared queue and treatment executor remain authoritative. No general automation dispatcher was added. |
| ☑ | 74. Release readiness and security review | COMPLETE | Native run records and independent review below | Review and baseline comparison completed. See Web release decision for findings and mandatory live preflight. |
| ☑ | 75. Required final deliverables | COMPLETE | design.md, acceptance.md | Design, domain ownership, operator instructions and supporting evidence are linked below. The release commit identifies this report. |
| ☑ | 76. Definition of done | COMPLETE | design.md and release evidence below | Implementation and pre-deployment review complete. Live deployment and verification remain operator actions under §71. |

## Execution log

- Disposable PostgreSQL 16 with restricted application and worker identities. Ran migrations, role provisioning, `node --import tsx scripts/check-protocols-db.ts` and a separate relational regression. Corrected Prisma nested create, raw query serialization retries and the missing worker read on the MFA row identifier. Worker secret read rejected. Two concurrent ticks produced one review gate per accession and closed the temporary contributions. Replayed inspection evidence remained unique.
- TypeScript passed with incremental compilation disabled. No production deployment, upgrade rehearsal, release approval or complete acceptance claimed.
- Care cadence and typography checks passed. Replacing underlying watering with eleven days while a two-day contribution was active correctly revealed eleven days on exit.
- Tested the real enrollment form in Chrome. The submit button value was absent from the server action. Moved command selection to dedicated hidden fields and confirmed starter creation, publication and activation.
- Validated an Eastern time zone tissue culture lifecycle using a simulated clock, canonical care writes and restricted worker credentials. Tested day 61 ventilation, day 89 uncovering, day 117 negative review, day 124 uncertainty, day 131 readiness, day 132 substrate retry and day 133 repot.
- Verified that a second activation key cannot reuse an approved preview. Verified that a double-strength preparation was rejected without creating a batch. The 68-accession fixture includes one omitted second application and one historical correction. These are synthetic records.
- The isolated Node 22 production build passed before the legacy foreign key changes. This does not validate the Phase II release controller, scanner, backup, upgrade or rollback.
- `bash scripts/check-protocol-upgrade.sh` passed on Node 22.24.0 against disposable PostgreSQL 16.16. Applied baseline migrations through inspections, seeded active and completed legacy runs with an interrupted step, restored a restricted backup and compared template, run and step rows. The migration under axil_migrate produced identical archive rows and zero inferred enrollments. After the database and integration fixtures, another restricted dump restored identical enrollments, visits, obligations, evidence and history. This verifies database recovery only. Phase II image rehearsal, filesystem and OAuth recovery, production baseline compatibility and rollback through Updates are outstanding.
- The independent reviewer could not start due to a usage limit. No independent sign-off yet.

## Independent review and remediation · 18 December

A read-only review of treatment progression and authorization identified five blocking concerns. This review covered part of §70. A second full-scope review remains open.

| Finding | Changes | Evidence and remaining work |
|---|---|---|
| Treatment branches could repeat or bypass the series | Graph traversal tracks whether treatment was reached | Both negative examples passed in scripts/check-protocols.ts |
| Timing and maximum count could drift | Native and linked writes recheck timing and counts under the catalog lock, including product expiry in linked writes | More intervening-record and expiry tests required |
| A logger could advance a regimen and a batch could auto-select an unreviewed step | Explicit step selection, physical confirmation and in-transaction gardener authorization | Missing confirmation and logger submission rejected before the 68-member run |
| Pending steps and blocked plans could diverge | Plan projection triggers and cancellation synchronization | Restricted worker blocked the linked plan on role downgrade, direct plan mutation failed and cancellation closed the pending step. Timed automatic completion still needs a dedicated test |
| Historical corrections lost prior state | Immutable prior status, timestamps and downstream visit history, explicit manager disposition | Original watering evidence retained after a date correction. Stale date rejected and next eligibility recomputed. Disputed second application excluded from completed steps without deleting any application. Canonical void verified with audit record, domain event and replay |

The isolated production build, TypeScript, typography, integration inventory, coverage, treatment, domain event, relational and external workflow regressions passed at this milestone. Production was not changed.

The combined upgrade and Chrome fixture passed with the standalone production launcher and local OAuth process. The readiness endpoint returned ready. The fixture has no image REVISION file and reported unknown, so this result does not attest a release digest. Verified blank plan selection and unchecked physical confirmation, then selected a real pending step and the canonical ML and OTHER values. Tested an Uncertain follow-up on one regimen, synchronized completion and no invented outcome. The other 65 eligible evaluations remained pending.

## Scenario H · application void

The prior gap in canonical voiding for enrolled applications now has a manager-only web action. The server checks current membership, MFA, enrollment version, plan, application timestamp and the associated occurrence. An explicit confirmation is required that the application did not occur. The transaction marks the batch item void, preserves the application, emits a staff treatment event, records the actor and reason, and holds dependent progression for review. Shared preparation volume is unchanged. Valid application counts, safety history, exports, reports, ordinary accession history and external treatment history exclude void records.

The 68-accession database fixture preserved 203 rows, counted 202 valid applications and left three valid applications on an adjacent accession. It rejected a gardener, missing attestation and stale versions, verified one event on retry and rejected reversal. The restored copy matched the original treatment rows and batch items. A separate Chrome test voided a linked application and verified the remaining count and blocked enrollment. Production build, integration coverage, typography, event, treatment, relational and external workflow checks passed. Broader reporting and browser coverage remain under review.

## Phase II functional rehearsal and release blockers

The Docker Desktop ARM64 fixture used the repository Dockerfile at 5dd959212653eef7ae3454b82aa71cf4eebb5ed3 and local controller changes. The prior runner reported c4159b15a3562c2b4d94f7c5828e9ee03bb82ad7. With AXILDB_WORKFLOW_REHEARSAL set to the full candidate revision, the following passed in disposable projects.

- `AXILDB_TEST_ROUTINE=1 python3 -B scripts/deployment-agent/phase2.py` exercised delayed database availability, an injected routing failure and image recovery with unchanged database identity, fixture media, role separation and OAuth signing state.
- `python3 -IB scripts/deployment-agent/web_rehearsal.py --workflows` restored a restricted backup, migrated the clone from 153 to 163 tables and booted both application revisions on that clone. It checked the source schema and OAuth state again.
- Fifteen controller, rebuild and cleanup unit tests passed with the local working tree. The database harness checked ownership, trigger privileges and restoration before and after migration.

Security build blocked. The ARM64 Alpine 3.24 package indexes offered BusyBox 1.37.0-r32. The secure rebuild requires at least r34 and failed closed. Functional images are ineligible for release. Retain this gate. Repeat on the final tree with fresh packages, native amd64 scans, SBOMs, bundle inventory and image digests. The installed controller has no established trust for the new migration. A successful local controller rehearsal does not establish deployment through the live Updates interface.

## Scenario E · ambiguous evidence

After the image rehearsal, added explicit manager selection on the accession page. The PostgreSQL fixture matched one watering against two obligations. Duplicate delivery recorded only two candidate links. A stale choice failed, a repeated authorized choice returned its receipt and only the chosen occurrence acquired evidence. The adjacent obligation remained pending. Browser verification and the remaining transport matrix are outstanding.

## Scenarios I and J · historical review

The restricted PostgreSQL fixture submitted two concurrent acknowledgments for a cancelled run with an interrupted step. Only one audit entry committed. Stale review and an attempt to acknowledge an active run failed. The run, step, note, linked record identifier and cancellation timestamp matched the pre-review snapshot. The archive still blocks deletion of a linked accession after active-run retirement.

Chrome on the standalone production build checked a public collection. Anonymous requests to the archive and direct run URL returned neither the private title nor the note. A manager acknowledged a completed run at 390 px. It disappeared from Needs review, remained in All runs and retained its exact original rows. The editor, activation and manager void checks also passed. The browser fixture used a synthetic session and a local database.

## Scenario I · authority during asynchronous progression

The restricted PostgreSQL event worker received a second watering after the campaign initiator became a viewer. The enrollment blocked with its remaining obligation pending and no evidence attached to that watering. A separate MFA-enabled manager could not retry a blocked treatment while the initiator was demoted. After restoration of authority the retry created the expected pending step. The database upgrade harness also passed its REST, MCP, controller and restored-copy checks.

## Scenarios E and I · photographic evidence

The event worker now rechecks up to 25 approved accession uploads per cycle when the original event finished before moderation. It uses the original upload identity, collection, accession, actor and timestamp. The restricted PostgreSQL fixture left pending and flagged uploads unmatched, processed the approved image once, then found no candidates on replay. A required evaluation rejected missing evidence, a different accession and an earlier stage timestamp. The accepted photo ID is retained in the evaluation snapshot. The database upgrade and restoration harness and production build passed.

The web editor exposes photo requirements and the accession page offers upload and selection of the latest 24 eligible photos. Browser upload and moderation-provider validation, external photo permissions, removal after use and scale testing of the reconciliation query remain open.

## Photo removal and scoped external evaluation

- In the disposable database, one photo supported two obligations on one accession. A simulated removal marked both for review, changed the enrollment version once and preserved the end date. Repeating the correction had no additional effect. An injected rollback preserved the photo and both original obligation states.
- Chrome deleted the fixture photo through the manager’s confirmation dialog. The enrollment displayed correction review and retained both evidence records. The test used synthetic photo metadata. It did not run a live moderation provider.
- The MCP SDK previewed a photo-backed botanical evaluation. The REST fixture rejected the wrong accession, use through the ordinary evaluation endpoint, a missing commit grant, media grant revocation and removal after approval. The valid approved commit and retry produced one evidence record. The new pair is default-denied. The inventory now contains 177 operations.
- Final browser approval interaction for this pair, treatment-linked external evaluations, provider-level moderation and the full authorization matrix remain open.

## Application Updates discovery and package availability

Remote main was a06d2c1bb892ec3596aca3c267992ff26d0c073b when checked. Its latest listed security assessment was a failure on the earlier c4159b15 revision. No passing result for the new candidate can be inferred from this.

`python3 -IB scripts/check-workflow-discovery.py` exercised a temporary local release channel and the committed controller package. The package discovered 31d708b from both c4159b15 and a06d2c1b, verified pinned files and declined to offer an already installed revision. The controller test suite passed 31 tests, including recovery with distinct original, incoming and rebuilt image identities and rejection of a changed recovery manifest.

A disposable linux/amd64 container using the pinned Node base and the controller’s exact Alpine upgrade and verification commands installed BusyBox, busybox-binsh and ssl_client 1.37.0-r35 and sqlite-libs 3.54.1-r1. The ARM64 index still offered r32. This package check does not establish a clean image scan. The earlier secure-rebuild-v2 controller rejects the four new pinned paths. The local application package cannot change its host’s trust policy. Confirm controller eligibility, native validation, protected recovery, explicit authorization and web rollout before production.

## Native assessment and release decision at 79065ac

[Linux amd64 assessment and artifacts](https://github.com/wetlabs-dev/AxilDB/actions/runs/50393278220) failed with 1,072 package and advisory matches across the assessed inputs and no scanner execution errors. Matches can overlap across images. The runner, worker and backup reported zero each. The builder reported 25, PostgreSQL 85, Caddy 3, documentation 941 and the tunnel 42. The unchanged PostgreSQL image includes a critical match for CVE-2025-68121 in the Go runtime bundled in gosu. The tunnel reported 11 high matches. Prior temporary decisions do not cover this report automatically. No waiver granted. The assessment predates the regimen API changes.

Release remains blocked pending remediation and review, validation of the final candidate and verification of the installed updater. The older secure rebuild controller rejects the pinned migration inputs. A simulated channel with a newer controller cannot establish production eligibility.

## Shared regimen applications

The disposable upgrade suite passed with one product, a documented ingredient quantity and reference volume, no duplicate default dose and explicit per-accession step selection. Tests exercised MCP preview, REST retry, authorization revocation, wrong dose and mismatched membership. Workflow tests reject conflicting references and nonfinite quantities. TypeScript, typography and integration coverage passed with 179 registered operations. Multi-product regimens and browser approval interaction remain open.

## Care queue digest and worker recovery

The worker now reserves each enabled delivery channel once per user and local calendar day before contacting the provider. Existing last-sent times initialize both reservations on upgrade. A confirmed push skip releases that reservation. An ambiguous provider failure leaves the reservation in place to avoid duplicate delivery, so that channel may miss a day. The successful delivery timestamp remains separate. Check the worker’s delivery review log before investigating missing messages. No personal reminders are created.

The restricted worker reproduced a missing read on PlantInstanceCareCadenceOverride. The migration and restored role grant specific scheduling columns for overrides and repotting. Digest queries omit substrate composition, product lists, location type and treatment display details. The fixture verifies the worker has no access to husbandry override notes on a clean baseline. An existing installation may retain earlier broader grants. This migration does not revoke those grants.

The disposable PostgreSQL rehearsal used simulated delivery with concurrent workers, a repeated invocation, an opted-out channel, quiet hours, a skipped push and an ambiguous email error. The restricted digest and application returned identical care keys with one pending treatment. Backup and restore matched the digest timestamps, protocol records and evidence. Actual provider delivery and the full overlapping-care matrix remain unverified.

## Native validation at 59b6060

[Linux amd64 validation](https://github.com/wetlabs-dev/AxilDB/actions/runs/50407161903) passed runtime and disposable database checks. The source and image assessment failed. Comparison with 79065ac found identical sets of 1,072 advisory, package, version and severity combinations and identical per-report counts. No execution failures occurred. The raw reports, SBOMs and image identities were retained. This is not security clearance. Neither this run nor its predecessor covers the subsequent progress and notification changes.

## Scenario D · Quick Care and shared inspection evidence

The disposable upgrade suite (`PROTOCOL_UI_BUILD=/tmp/ax-protocol-build.0qzkmLnv bash scripts/check-protocol-upgrade.sh`) passed on a standalone production build. The PostgreSQL fixture in `scripts/check-shared-inspections.ts` exercised the Quick Care mutation with two active protocols and a third conflicting watering setting. The conflict blocked, cancellation cleared its warning and the two compatible contributions stayed active. Each routine inspection listed two workflow links. A two-day health snooze moved routine care and left one shared protocol item due without crediting either obligation.

Two concurrent submissions with the same receipt and a fresh same-day repeat produced exactly one health record and one pest record at a common timestamp. Replaying each event concurrently through the restricted worker produced two links per record. Both enrollments completed. The underlying eight-day watering override and the updated twelve-day health interval became effective. The browser fixture separately exercised empty selection, both checks together and a single repeat at 390 pixels. No physical care was recorded outside the fixture.

`npm run check:quick-care` passed the separate 25-plant fixture. Care cadence, scheduling, workflow, typography, integration coverage, TypeScript and production build checks passed. The manual calendar test rejected a stale review, deferred only the saved health schedule and preserved both protocol deadlines without recording care.

### Linux release checks at 56ad049

[Native validation](https://github.com/wetlabs-dev/AxilDB/actions/runs/50410341218) passed the runtime and disposable database checks. Security assessment blocked release with 1,072 candidates and zero execution failures. Advisory identifiers, components, versions, severities and per-report counts matched run 50407161903. No waiver was applied.

### Revision migration

The upgrade fixture moved an active accession from revision 1 to 4 after reviewing a future rooting interval of 27 days. The original visit stayed pinned. Obligation identifiers, outcomes and deadlines matched before and after. Replaying the same receipt returned the same result. The earlier proposals changed a visited stage and excluded an enrolled value. Both were refused. Two requests from one manager raced to archive the same version and exactly one succeeded. The template remained readable through the enrolled revision. A new preview was refused during archive, and restoration invalidated the earlier migration review.

The disposable upgrade, restricted role, database restore, API, typography, coverage, TypeScript and production build checks passed. The follow-up browser and external tests are described below.

### Migration approval and transaction recovery

The standalone Chrome fixture reviewed a future change from 27 to 32 days at 390 pixels, submitted a manager migration to revision 5, verified the receipt count and compared all prior visits and obligations. The MCP fixture produced a migration preview. REST refused an unapproved commit and then a stale approval after republication. A fresh REST preview and commit succeeded and replay produced one migration receipt. The fixture simulates approval by setting the approval timestamp directly. The later browser fixture below covers a separate proposal through the actual approval screen.

One Chrome run reported React error 418 at the historical archive after the migration assertions passed. Two subsequent complete runs passed without the error. The cause remains unverified. The fixture retains the page error assertion and adds stack diagnostics.

The restricted clock fixture aborted a transaction after entering the next stage and closing temporary care. It disconnected, verified the exact prior enrollment, visits, obligations, contributions and history, then ran two competing ticks. Only one transition per due accession committed. After reconnecting, the same tick produced no changes. This tests a transaction exception and reconnect. The later before-commit and after-commit process exit tests below cover abrupt termination. TypeScript passed.

[Native Linux checks at 854b2d2](https://github.com/wetlabs-dev/AxilDB/actions/runs/50413065817) passed the runtime and disposable database checks. Source and image assessment failed with 1,072 candidates and zero execution failures. Per-report counts and the set of advisory, component, version and severity combinations match run 50410341218. This comparison covers two branch revisions. Production baseline comparison remains open.

### Protocol review in the browser

A fresh MCP migration proposal for a third accession passed through a 390-pixel Chrome session. Another account could not open the approval form. A demoted manager could not see the proposed accession or approval form. The first test exposed a server error for this denial. A shared role check now withholds the review before rendering, and the rerun verified no server error. The manager checked the accession, revision numbers and exact details. The approval created one audit record and left the enrollment untouched. A separate HTTP commit consumed the proposal. Replay left one migration record.

The browser used the standalone production build with a local PostgreSQL fixture, synthetic MFA-verified sessions and an ephemeral integration token. MCP used the in-process SDK transport. The provider and production were not involved. Production build, TypeScript, typography, integration inventory and coverage passed.

### Historical production revision comparison

The GitHub branch API returned a06d2c1bb892ec3596aca3c267992ff26d0c073b for main. The [historical Linux assessment](https://github.com/wetlabs-dev/AxilDB/actions/runs/49482581162) for c4159b15a356, the last confirmed production revision, failed. The [branch assessment](https://github.com/wetlabs-dev/AxilDB/actions/runs/50413065817) for 854b2d2 also failed. Both completed without scanner execution failures. These are CI snapshots taken on different dates. Neither inventories the current VM.

| Scope | Historical occurrences | Branch occurrences |
| --- | ---: | ---: |
| Source | 22 | 23 |
| Builder | 22 | 25 |
| Application, runtime worker and backup | 0 | 0 |
| Caddy | 3 | 3 |
| PostgreSQL | 66 | 85 |
| Documentation | 951 | 941 |
| Cloudflared | 42 | 42 |

The reports list 1,062 and 1,072 candidates respectively, spanning 420 and 441 distinct advisory IDs. A single candidate can occur in multiple scopes and paths. The additional source and builder match was CVE-2026-137201 on semver 6.3.1. That version already appears under eslint-plugin-import in the historical lockfile. Git shows identical package manifests, lockfile and Dockerfile for the two revisions. Both scans used the same pinned PostgreSQL and Cloudflared images. High-severity occurrences rose from 25 to 34 for PostgreSQL and from 3 to 11 for Cloudflared. Both PostgreSQL scans also reported one critical occurrence. The changed scan results alone do not establish a feature regression. No risk acceptance was applied. Security review, same-database comparison and final release validation remain open.

### Physical report browser test and archive regression

The browser fixture also requested a typed deflasking report for a disposable accession. The browser rejected an attempt with only the record approval and guidance boxes checked. A separate physical confirmation permitted approval. The evidence table stayed empty until the HTTP commit. Replay left one entry with the reported timestamp and actor.

The full browser run failed on an intermittent React 418 error. Rapid navigation reproduced the mismatch on the historical archive and once in the external review. An instrumented temporary build traced the mismatch to the page wrapper and its first child. Removing nested main landmarks improved the HTML structure but did not resolve the race. Route loading boundaries and full browser navigation also reproduced the failure and were discarded. Reproduce with PROTOCOL_NAV_STRESS=1 and PROTOCOL_UI_BUILD pointing to the standalone production build when running scripts/check-protocol-upgrade.sh. The error assertion remains enabled. Review remains open.

### Assignment and authority

The browser now selects an eligible responsible member at enrollment, reviews the assignment and opens the campaign returned by activation. A manager removed responsibility. The audit retained the previous assignee, new null assignment and actor. No evidence of physical work appeared. The assignment selector uses member codes, with a separate lookup on the manager-only members page. The subsequent large collection fixture exercised code lookup beyond the first 100 members.

The disposable REST fixture rejected an out-of-collection target and a demoted assignee with HTTP 409. Restoration of the same role did not revive the stale approval. A fresh preview and replay assigned the member without changing privileges. TypeScript, workflow checks, integration inventory, coverage, typography and production build passed. The full Chrome run failed its error assertion for React 418 on the archive after passing the assignment assertions. Isolating sidebar rendering passed one 36-navigation stress test but failed the second. That layout experiment was reverted.

### Linux assessment at 88c52e3

[Native Linux validation](https://github.com/wetlabs-dev/AxilDB/actions/runs/50417172361) passed the runtime and disposable PostgreSQL checks. Source and image assessment failed with 1,072 candidates and no scanner execution failures. The advisory, component, version and severity sets and per-report counts matched run 50413065817. The assessment artifacts have been retained. This run predates responsibility management and the route rendering change.

### Archive rendering and large collection follow-up

A temporary browser trace recorded the same layout main element being claimed twice during hydration before any click. React had already advanced to its first child. The final layout uses RouteContent to give streamed route children their own component retry point. This renders the original children on the server and client without delaying navigation or suppressing warnings. The diagnostic copy showed no mismatch in 50 navigations. Three subsequent runs of the standalone production build each completed 100 rapid archive navigations and the full Chrome suite without a page error. The fixture still fails on any page error. Run with PROTOCOL_NAV_STRESS=1 and PROTOCOL_UI_BUILD pointing to the production build. Typography, workflow, coverage and type checks passed.

Chrome selected a member beyond the first 100 eligible options by code. It checked the persisted user ID, the displayed member code, the history count and the absence of that member’s email from the page.

### Worker process termination

The PostgreSQL upgrade fixture now launches a separate restricted worker for a single stage transition. It terminates without disconnecting Prisma once before commit and in a separate case immediately after commit. After the pre-commit exit the test waits for the database row lock, verifies unchanged visits, obligations, contributions and history and then runs competing clock ticks. After the post-commit exit it verifies the new stage and compares state again after restarting the clock. Another cancellation holds the row lock while the clock polls, and the fixture checks that no new visit appears and temporary care ends. These fixtures exercise transaction recovery and a skipped locked row. They do not simulate a whole VM restore.

Concurrent application requests used the same 68-plant batch and receipt. Both completed, replay left 68 applications and there was one batch for that date. Two different answers raced for a photo-backed evaluation. Only one committed. Its evidence matched the winning answer and a repeat left one evidence record. These tests use the actual PostgreSQL mutation services with synthetic data.

### Dashboard verification

The production build, TypeScript, typography, workflow checks and integration coverage passed locally. A disposable database upgrade under the application role showed three ongoing enrollments across two campaigns and two distinct accessions. The cancelled enrollment appeared in history. Filtering by paused status excluded upcoming milestones from active enrollments. An unrelated collection returned no rows. Chrome at 390 pixels preserved the campaign and revision when filtering active enrollments and sorting by milestone, with no horizontal overflow.

The native Linux run for 462d148 predates the dashboard changes. Local checks cannot establish eligibility for production.

The 68-accession treatment campaign returned pages of 25, 25 and 18 unique enrollments. Each row showed one recorded application after concurrent duplicate requests. The restricted upgrade and restore suite passed again.

### Campaign verification

The disposable PostgreSQL fixture rejected cross-collection summary access and separated cancelled and active participants. A treatment campaign counted 68 completed applications across 68 accessions. The production Chrome test opened the stage distribution and added one checked participant, preserving the original pair of accession IDs expected after addition and the campaign revision. MCP proposed an addition. REST rejected the commit without approval and replayed the approved result without duplicating membership. The API fixture sets the approval timestamp directly. It does not exercise the browser approval screen for this operation.

The production build, type checks, integration inventory, typography, workflow tests, restricted upgrade and restore rehearsal passed locally. The campaign overview reports counts for the entire campaign separately from filtered results. Conflict counts currently use the engine’s temporary-setting message prefix. Other blocked reasons remain visible on individual enrollments.

### Bulk campaign review

The restricted database fixture enrolled three accessions. Duplicate IDs and mismatched campaign IDs failed. An expired review and a changed assignment prevented the pause. Two concurrent confirmations returned the same results with exactly two pause history entries. A demoted manager could not cancel the selected pair. With authority restored, the selected two ended and the third remained active. The original browser test failed to submit the pause review, prompting a dedicated operation selector and clearer validation messages.

The revised production build passed Chrome selection, preview, confirmation and per-accession results. Both participants remained active at preview and both were paused after confirmation. TypeScript, typography, integration coverage, workflow, upgrade and restore checks passed.

### Linux assessment at 462d148

[Native Linux validation](https://github.com/wetlabs-dev/AxilDB/actions/runs/50419390909) passed the runtime and disposable database stage. The security assessment failed with 1,072 candidates. Comparing advisory ID, component, version and severity with run 50417172361 found no additions or removals. This predates dashboard and campaign work. No findings were waived.

### Accession context and workflow history

The restricted PostgreSQL fixture used the actual plant timeline collector. Two inspection records remained two factual events, each linked to both protocols. The fixture verified two workflow completions, the stage revision label, absence of links for missing facts and collection isolation. The first browser run checked for an enrollment link while the old timeline still contained several links. The corrected test waits for the scoped history route and unmount of the original panel. The complete run passed including public exclusion, concurrent enrollments and suppressed paused actions. The production build, TypeScript, typography, workflow and integration checks passed. The timeline limits protocol context to 200 significant records and calculates plant metrics before enrichment.

### Editor and enrollment

Production Chrome added a boolean parameter, replaced a day-based reference with a 36-hour fixed stage wait, checked that the preview created no enrollment, saved the draft and published it. Enrollment overrode the true default with false. The fixture verified both the saved definition and enrolled value. Desktop and mobile layout checks, restricted database and restore tests, TypeScript, typography, workflow and integration coverage passed. The full parameter type matrix, large reference lists and actual accession simulation remain open.

### Linux assessment at 842fcb3

[Run 50420953715](https://github.com/wetlabs-dev/AxilDB/actions/runs/50420953715) passed native runtime and database checks and failed source and image assessment. All 1,072 advisory, component, version and severity combinations matched run 50419390909. The comparison does not waive findings or cover subsequent commits.

### Read-only draft simulation

The restricted database rehearsal executed the forecast inside a read-only transaction. It rejected an unknown accession, detected a conflicting watering cadence and accepted compatible inspection intervals. Chrome checked a hypothetical scenario and a real fixture accession, cleared stale results after changing the target and an override, and confirmed that enrollment, temporary setting, history, care event, receipt and reminder counts were unchanged. A test-only boolean override stayed out of the published draft. Production build, TypeScript, typography, integration inventory, workflow, browser and restore checks passed.

### Ordinary treatment editor

Chrome created a draft from a synthetic treatment recipe with two repeats, checked three projected applications and an eight-day follow-up interval, edited the initial delay and entered operator instructions. The simulator flagged a five-day interval below the configured seven-day minimum. The corrected draft was published and previewed without creating a plan. Local treatment and workflow checks, TypeScript, typography, integration checks, production build, restricted upgrade, restore and browser tests passed.

At ffd487d the independent Start a plan form still generated standalone treatment steps. The subsequent web integration is recorded below.

### Treatment plan entry

Restricted PostgreSQL rejected a target mismatch, multiple targets, a severity change and a resolved condition with no plan created. The production browser test started a plan through Treatment Management, confirmed no plan at preview, and verified one linked enrollment, one pending step, zero applications, one plan-start event and one condition-link event. Attempting to preview another plan for that condition preserved the original. Build, treatment, workflow, typography, integration inventory, restricted migration, restore and Chrome checks passed.

The form now requires a published treatment schedule. Free-form step lines, arbitrary start dates and implicit replacement are no longer offered. Review schedule coverage for legacy custom sequences before release. The schedule selector currently lists the first 100 published treatment protocols.

### Follow-up planning and Linux validation

[Run 50423239831](https://github.com/wetlabs-dev/AxilDB/actions/runs/50423239831) on 8d08467 passed the native runtime and disposable database checks. The assessment failed with 1,072 findings and zero execution errors. The multiset of advisory, component, version and severity matched run 50420953715. The artifacts were retained. Security review and validation of subsequent changes remain open.

The closed-plan shortcut now selects only the accession in the reviewed form. Chrome verified unchanged historical data, empty schedule and condition selections, no new plan before confirmation and the new enrollment by its actual plan URL when two plans shared a condition. The disposable upgrade, restore, REST, MCP, production browser, treatment, workflow, integration coverage, typography, TypeScript and production build checks passed. External creation remains separate.

### External plan activation

MCP preview and REST commit now require a current published standard series and follow-up. The restricted fixture rejected an interval below the configured minimum, an incompatible date, a stale recipe, missing approval and revoked enrollment permission. Replaying the request returned the same plan. The fixture confirmed one linked enrollment, one projected step, one plan-start event and zero physical applications. Legacy cancellation cannot advance a linked plan. Existing integrations must supply revisionId and obtain the additional scoped grants. More complex schedules require native review.

The production build, TypeScript, typography, coverage inventory, workflow and treatment checks passed. The extended disposable upgrade run included intelligence and relational integration checks, restricted access, restored records and desktop and mobile Chrome.

### Treatment response and issue state

A regimen observation is compared with the most recent completed application by visit order and recorded occurrence time. The evaluation question comes from the revision used for that visit. Unit checks covered missing, later and preceding applications. Restricted database upgrade and restoration, API, MCP, desktop and mobile Chrome, production build, TypeScript, coverage, typography, treatment and workflow checks passed.

[Linux run 50424921946](https://github.com/wetlabs-dev/AxilDB/actions/runs/50424921946) on dfcbfcb passed native runtime and disposable database checks. Source and image assessment failed. All 1,072 advisory, component, version and severity combinations matched run 50423239831, with zero execution errors. Artifacts retained. This run predates the external enrollment and response changes.

### Shared preparation quantities

The 68-plant service fixture recorded one 12.5 mL measurement and left the other 67 unknown. The original 1,000 mL shared volume remained on one batch. The MCP preview showed the measured 125.5 mL portion for one of two plants. REST readback, replay and void retained the two-liter mix without estimating leftovers. Excess allocations and allocations leaving no volume for another treated plant were rejected. Decimal sum, duplicate, missing and invalid quantity checks passed. Chrome verified the blank input and both measured and unknown quantities in plan history. A second Chrome run submitted one synthetic 12.5 mL portion from a 1,000 mL preparation and confirmed no unselected step was linked.

The production build, TypeScript, typography, workflow, treatment, coverage, isolated database upgrade and restore, intelligence, relational integration, REST, MCP and production browser suites passed.

### Timing review

Later enrollment-local dates require explicit review. The service fixture rejected a late batch with no partial records and saved delay and due time in the reviewed evidence. The approval preview showed each delayed target in the two-accession MCP test. The next application used the actual application as its anchor. The spring clock change test kept a seven-day minimum at 168 hours. The integration, relational, restricted database, restore, desktop and mobile browser checks passed on the initial timing change.

[Run 50426352976](https://github.com/wetlabs-dev/AxilDB/actions/runs/50426352976) on 229e9ec passed Linux runtime and database checks. The source and image assessment failed with 1,072 advisory, component, version and severity combinations identical to run 50424921946 and zero execution errors. The assessment artifacts were retained. The run predates individual volume and timing changes.

The recipe-aware draft forecast passed the follow-up production build, browser fixture, disposable upgrade and restore, type, typography, coverage and domain regression checks.

### Accession retirement and transfer

A restricted PostgreSQL fixture created a transfer request before botanical and treatment enrollment. Archive, new transfer preview and acceptance were rejected. One manager cancellation left the second enrollment blocking transfer. After both cancellations the source retained the recorded reasons, both cancelled enrollments and its unchanged watering record. There were no open temporary contributions, pending obligations, pending treatment steps or invented applications. The destination acquired no enrollments. A pre-transfer activation preview was rejected after the source was archived.

The REST fixture rejected both a fresh retirement preview and a previously approved retirement commit after botanical enrollment began. The existing botanical integration suite passed its retirement, authorization and replay checks. Direct and definition-level deletion retained the original note and workflow history. An interruption after deletion of an unrelated disposable accession restored its note and accession in the same transaction. A clean retry succeeded. Chrome exercised the mobile review disclosure. A second test held the accession lock while adding a standalone treatment plan. Transfer acceptance copied a disposable photo before the plan committed. The locked recheck then rejected acceptance, removed only the new copy and preserved the source bytes. Cancellation allowed status changes while historical deletion remained blocked. This test exercises a concurrent standalone plan and a sequential protocol activation. It does not simulate a filesystem failure or a process crash.

### Review of historical corrections and assessment evidence

The restricted database rejected a stale watering date, preserved the original occurrence and recalculated the next eligibility from the accepted time. The stored snapshot matched both timestamps. The second application in one series was voided. All 203 original links remained, 202 applications counted, and the affected enrollment retired with no scheduled wake. A repeat resolution returned the same result. Chrome displayed affected visits, manager reasons, watering chronology and the revised count. Earlier resolutions without snapshots do not reconstruct missing dates.

[Native run 50428840817](https://github.com/wetlabs-dev/AxilDB/actions/runs/50428840817) tested 0ba82c2 before the subsequent standalone treatment and history changes. The runtime and database checks passed. Source and image assessment failed with 1,072 advisory, component, version and severity combinations, unchanged from 50426352976, with no execution errors. The app, worker and backup each had zero matches. The builder had 25, proxy 3, database 85 including one critical, documentation 941 and tunnel 42. Image counts overlap. The assessment and SBOMs are retained under ax-scan-50428840817. No exception was granted. A final candidate still needs validation.

### Restore between factual commit and workflow processing

The restricted backup role captured a pending watering event before reconciliation. The fixture recorded another watering on a separate accession after the dump. The restored database had one event and no evidence links. The held event consumer rejected processing with zero attempt records. After switching to the released test directory, the worker consumed the saved event once. Direct reconciliation replay preserved one evidence link. Both temporary watering settings were present before progression. The clock held both enrollments one millisecond before the two-hour deadline and transitioned only the verified accession at the deadline. Repeating the tick retained one transition and one remaining contribution. The missing watering remained pending with no invented care record.

The comparison covers all protocol tables, treatment plans, steps, applications, outcomes, batches and items before worker processing. The fixture defers unrelated queued events on the disposable restored database. It tests the worker hold with isolated directories and does not prove production hold release, revocation persistence or recovery of physical events beyond the backup cutoff. See the operator review in design.md.

### Pending reviews across logical restore

The unreleased migration now creates a single-row materialized view. A restricted pg_dump and pg_restore produced distinct review identities on the two databases. The release controller verifies the migrated application can read the identity. The fixture replayed a completed activation with its original request key and retained the same two enrollments. An unused enrollment review and an unused campaign pause failed. A synthetic MCP edit preview with an approval timestamp, still unexpired and unconsumed, failed through REST with HTTP 409 and preview_stale. The protocol count was unchanged.

The same comparison covers resume and migration previews, external plan enrollment and shared regimen preparations. The restore-specific assertions directly exercised enrollment, campaign and protocol edit. Whole-machine recovery restores the captured generation. This change does not independently establish revocation safety for other access tokens, leases or temporary shares. The schema and controller pins changed together before initial release. Already migrated development databases must be recreated from a disposable baseline for these checks.

### Restored claims, delayed work and diagnostics

A second dump contained two claimed watering events. One had evidence already committed, and the other had no evidence. After membership was downgraded, the restricted worker respected both unexpired claims, recovered both using the shorter test threshold and processed each once on attempt two. The original evidence was unchanged. Neither the event nor the subsequent timed check progressed the affected enrollments. Both retained their care records, stopped temporary contributions and required review. This tests a membership change on the restored database. It does not establish persistence of token revocation across a database rollback.

A separate simulated month of downtime produced 25, three and zero transitions on consecutive clock runs. Each newly entered stage required a real watering at or after entry. No care or evidence records were invented. The production Chrome fixture verified the manager view at mobile width, a stale claim count, a link to the disputed enrollment, exclusion of a synthetic private processing error and denial of diagnostics to anonymous, viewer and gardener requests. Collection checks, TypeScript, production build, workflow, treatment, typography and integration inventory checks passed.

### Persistent transition failure and manager recovery

The restricted clock fixture injected an exception after the next visit was inserted but before the transaction could commit. Each of five attempts left only the original visit, no transition and one additional failure entry. Retry delays were two, four, eight and sixteen minutes. The fifth failure blocked the enrollment, removed its temporary care and cleared the next wake. A gardener’s retry left the record unchanged. A separate test rejected a manager retry while the originating authority remained revoked.

Chrome opened the failed transition from manager diagnostics, verified the five failures, submitted a reason and retried the enrollment. The database recorded a single retry and one transition, with zero pending retry attempts and one outstanding manual decision. No care event or physical evidence was created. This exercise uses a synthetic transaction failure in the disposable fixture. No fault injection runs in the deployed worker.

### Baseline and ownership review at 70eb98c

The downloaded assignment and retained copy matched the SHA-256 at the top of this checklist. Remote main remained at a06d2c1, one commit beyond the historical assessment. The feature branch was at 70eb98c. The assessment and unrelated agent, cleanup and cache work remained outside these commits. The workflow change leaves the composite service and care queue operation service unchanged from main. The ownership table records the four separate responsibilities. The relational fixture verified complete dependencies, replay, inherited assignments and REST/MCP parity. Shared inspection tests matched two canonical facts to four workflow outcomes. The treatment fixture verified one shared enrollment and no duplicate plan on repeated review. These are boundary checks, not an assertion that all operation types and integrations are complete.

[Native run 50431519296](https://github.com/wetlabs-dev/AxilDB/actions/runs/50431519296) assessed 0a8d02c, before the diagnostics and retry test commits. Native runtime and disposable database checks passed. The source and image scan failed with zero execution errors and 1,072 package/advisory candidates. Comparison against 50428840817 by advisory, component, version and severity found no additions or removals. App, worker and backup each had zero matches. Other image totals were unchanged, including one critical database candidate. The retained assessment, SBOMs and image inventory are in ax-scan-50431519296. No release exception was taken.

### Interrupted event recovery

An isolated restore recovered two expired claims but processed neither in that batch. The original failure did not capture the claimed count, so its precise cause remains unconfirmed. Recovered claims now have no retry deadline, eliminating the dependency on the worker clock being behind PostgreSQL when the same batch claims them. Active lease checks and failed-event backoff are unchanged. Two subsequent isolated restore runs each asserted two recovered, two claimed and two processed, then no duplicate claim. The second run included the domain event rollback and idempotency tests.

## Resume review and Linux validation

The restricted upgrade and recovery suite, domain event checks, browser suite, TypeScript, production build, typography, integration coverage, Workflow and treatment regressions passed for the resume changes. The browser fixture now honors the server’s rate limit and retries once with the same idempotency key. The final run completed the browser approval and replay checks without a rate limit response.

[Native Linux run for e1932c8](https://github.com/wetlabs-dev/AxilDB/actions/runs/50437777475) passed the runtime and database checks. The assessment blocked release with 1,072 package and advisory matches and zero scanner execution failures. The report lists 1 critical, 69 high, 932 medium and 70 low. The critical match was CVE-2025-68121 in the Go standard library bundled with gosu in the PostgreSQL image. Comparing advisory, component, installed version and severity against run 50431519296 found no added or removed tuples. The assessment artifacts were retained. No exception was applied. This run predates the observation and resume changes.

### Scope check against sections 25, 26, 42–43, 55, 58–59, 63, 68 and 73–74

- Workflow work covers the protocol lifecycle, shared treatment execution and migration of legacy records.
- Shared surfaces must serve an identified Workflow use case. Examples include matching one inspection to compatible obligations, retaining evidence through retirement, and excluding voided applications from existing summaries.
- Review deployment changes separately. Support for the protocol schema, grants and rollback is required for delivery. Refreshing vulnerable packages in candidate and recovery images affects other releases too. Track that separately as a security prerequisite. No general updater redesign, unrelated infrastructure maintenance or production change is authorized by the feature request.

### Section 63 local scale results

Run `PROTOCOL_SCALE=1 bash scripts/check-protocol-upgrade.sh` on a disposable database. Each accession has ten care records and one recurring obligation. Every fifth accession has a second enrollment. Preview covers 100 targets. Times are single local observations in milliseconds, with query counts in parentheses.

| Accessions | Obligations | Dashboard | Preview | Care Queue |
| ---: | ---: | ---: | ---: | ---: |
| 150 | 180 | 13 (1) | 50 (22) | 69 (34) |
| 500 | 600 | 38 (1) | 48 (22) | 153 (43) |
| 1,000 | 1,200 | 165 (1) | 30 (22) | 329 (55) |
| 5,000 | 6,000 | 2,996 (1) | 58 (22) | 5,433 (151) |

The initial 5,000-accession queue exceeded the 30-second transaction limit. After removing the repeated nested eligibility query, the same limit held and all expected keys were unique. Each queue read fetched definitions once. The delayed worker processed 25 of 6,000 enrollments in 273 ms with 25 missed windows and zero physical evidence records. Full response size and dashboard latency remain concerns at the largest size.

### Campaign isolation and release evidence

The four-member campaign fixture uses the shared movement service. It compares enrollment, visit, configuration, obligation and evidence records before and after movement and compares the other participants after each decision. The first two plants have separate review dates and answer Yes and No respectively. The remaining plants stay paused and cancelled. The tissue culture fixture changes the underlying watering and inspection defaults after enrollment and checks effective settings through late ventilation, reassessment and actual repotting.

[Native Linux validation for 25a6139](https://github.com/wetlabs-dev/AxilDB/actions/runs/50439259930) passed runtime and disposable database checks. The source and image gate failed with 1,072 matches and zero scanner errors. Counts grouped by advisory, component, version and severity were unchanged from run 50437777475. This comparison is between feature commits. It does not establish equivalence to production. Neither run covers the subsequent history and queue changes in 9273e84.

The synthetic Magic Gardener campaign rejected a shortened interval and a changed concentration. The second submission left exactly one plant at one application and raised the campaign count to 135. A separate application after the third group submission completed all 204 treatment steps, including the missed plant. The test rolled that branch back deliberately to exercise disputes against the original 203 records. A follow-up answer of Uncertain and the remaining unanswered evaluations supplied no evidence of eradication.

The migration fixture rejected both a change to a visited stage and narrower bounds, retained the pinned revision through a concurrent archive and rejected new enrollment. A stale migration approval remained invalid after template restoration. Fresh approval changed only future timing and preserved visit identity and existing obligation dates. The REST and MCP tests covered approval and replay.

### Interruption and archive evidence for scenarios G and J

| Boundary | Evidence |
| --- | --- |
| Application request before commit | A restricted app subprocess wrote 67 treatment items and verified 68 correlated events inside the transaction, then exited. Only the original 68 applications, 68 evidence records and one batch remained visible. |
| Application request after commit | The process exited without a response. Retrying the same request left 135 applications, 135 completed steps, 135 evidence links, 135 application events and two batch events. |
| Clock transition and temporary care | Restricted worker exits on both sides of commit, five injected failures, concurrent cancellation and restart checked visit identity and contributions. |
| Event consumption | Restored two in-flight claims with only one already reconciled. Honored the active lease and revoked authority, then checked evidence after retry. This simulated the two persisted states on a disposable PostgreSQL restore. |
| Timing | Bounded downtime recovery advanced 28 participants. Calendar and elapsed waits differed by an hour across both New York daylight-saving changes. |
| Legacy data | The pre-upgrade fixture includes an unused starter, a custom template with a step, an attributed completed run and an interrupted active run. A factual watering exists even though the interrupted step has no completion receipt. The migration created no enrollments. |
| Legacy provenance | Compared original rows against a restored baseline, migrated source and restored candidate. Included run participants, steps and outputs, care records, movement, quarantine, photo references, audits and domain events. This tests photo references only. |
| Visibility and disposition | Anonymous archive and direct template and run reads omitted private text. Members saw read-only template details. Foreign collection text remained absent. Three obsolete photo submission forms returned HTTP 400. Concurrent review, retirement and read-only historical links preserved the original step and created no care event. |

These are synthetic fixtures. The owner reported no legacy use. The web preflight must still count actual records before cutover and flag unexpected or unresolved runs. No production data was inspected in this rehearsal.

### Section 62 control review

This table maps the required safeguards to implementation and test evidence. An open evidence gap stays open even where the corresponding service has a guard.

| Concern | Safeguard and observed evidence | Remaining verification |
| --- | --- | --- |
| Public access, cross-collection templates, exports and personal details | `workflowMember` protects the archive, protocol and enrollment pages. Chrome checks private template instructions, run notes and accession participation against an anonymous session. It also checks a foreign template and hides member email in assignment search. | Search, export and timeline review recorded under Legacy public projection review. Unattributed historical copies still require human review if present. |
| Cross-collection enrollment, accessions, locations and recipes | Enrollment snapshots include references and selection. Restricted fixtures reject changed location, stale recipe and foreign routine context. | See the scoped references, template, assignment, selection and recipe rejection tests below. |
| Assignment, definition privileges and automatic effects | Role checks run inside mutations. The API fixture rejects out-of-scope and demoted assignees. The engine accepts typed stages, and the worker opens obligations without manufacturing factual reports. | See the operation and authority review. Repeat checks on any changed grants or contract. |
| Connector authority, substitution and empty targets | Registry dependencies, reviewed targets and current grants constrain commits. Scoped tests reject revoked access and changed campaign selection. | See the exact membership, substituted request, stale review and batch tests below. |
| Revision drift, replay and history | Published snapshots, expected versions, review digests and committed receipts bind decisions. Scenarios F–H verify stale reviews, repeated requests and retained evidence. The UI now resolves evaluation notes and waiver reasons through the exact history evidence ID. | See the correction source and delayed moderation reviews below. Logical release gate evidence is recorded in §69. |
| Worker access, revocation and transition races | Restricted worker fixture tests a denied secret read. Event and clock checks stop progression after a membership downgrade. Scenario G covers cancellation contention and duplicate requests. | The baseline grant template digest matched. Native paired migration and retry passed. Verify effective host permissions again through the updated controller before deployment. |
| Parameter bounds, loops and resource use | Validation rejects malformed definitions and immediate cycles. The clock reads 25 due enrollments at a time. Section 63 verifies bounded history pages and 6,000 pending obligations. | See the measured queue, history traversal, batch and outage recovery results below. |
| Treatment safety, duplicate applications and timing | Minimum interval, maximum count and concentration checks run alongside the shared preparation service. Synthetic tests reject an early retry and an altered dose. No eradication is inferred. | The restricted safety fixture and external preview tests cover intervening applications, product expiry and stale approval. See the safety text review. |
| Photo associations | The upload route rejects legacy completion fields. Approval, accession scope, delayed moderation, removal and linked correction checks run in the disposable fixture. | Moderation withdrawal and grant removal tested. History identifies the evidence record without returning a stored image or path. |

### Validation checkpoint at 818f739 and subsequent local changes

[Native Linux run 50440675065](https://github.com/wetlabs-dev/AxilDB/actions/runs/50440675065) passed the runtime and disposable database stages for 818f739. The source and image assessment blocked release. The raw report had 1 critical, 69 high, 932 medium and 70 low package and advisory matches with zero scanner execution failures. Grouping by advisory, component, version and severity found no additions or removals against 25a6139. No finding has been waived. This run predates the subsequent browser and interruption changes.

On the editor and history changes, the local production build, type checks, Workflow and treatment checks, integration inventory and typography checks passed. The isolated browser exercise verified keyboard activation, focus after add, move and removal, long titles, a warning on the affected stage until its transition is repaired, and correct handling of unrelated source IDs for the same obligation. The browser test emulates touch and theme settings. It does not measure real screen-reader output or an installed PWA.

### Manager postponement of an application

- §29–30. The restricted PostgreSQL fixture moved one pending obligation and its plan step together. The enrollment version advanced once. Replay retained one history entry. A stale request and an earlier date failed. No application or evidence was created. Intervening applications, maximum count, formulation changes and expiry blocked invalid dates.
- Chrome opened the active accession from a newly created treatment plan, saved a later date and verified the visible history and reason. The step stayed pending. Separate time tests rejected skipped and repeated local clock minutes.
- TypeScript, production build, protocol checks, treatment checks, typography, integration inventory and coverage passed. The deployment controller passed 31 tests. The manual was regenerated and its approved file digest refreshed. These checks do not establish host readiness.

### Collection intelligence and history at scale

The read-only report counts enrollments once per category. A paused participant dropped out of the overdue application count. One omission remained outstanding after the mixed batch, disappeared inside the catch-up transaction and returned after fixture rollback. One explicit evaluation removed exactly one overdue evaluation. Filters matched the report. Chrome followed the substrate review link to the blocked accession. REST and MCP returned the same counts. Another collection and removal of each of the insights, progress and treatment history permissions were denied.

The expanded scale fixture adds one completed enrollment, recorded evaluation and evidence link per accession under an archived protocol. Each plant also has ten care events and the active recurring enrollments described above. Local times below are milliseconds, measured once per size. Detail measures the core accession enrollment query and its relations, excluding browser rendering and supplemental panels.

| Accessions | Active enrollments | Insights | Archived dashboard | Active detail | Past evaluation | Active dashboard | Care Queue |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 150 | 180 | 1 | 9 | 5 | 2 | 9 | 74 |
| 500 | 600 | 1 | 32 | 6 | 1 | 57 | 152 |
| 1,000 | 1,200 | 1 | 101 | 6 | 2 | 199 | 320 |
| 5,000 | 6,000 | 3 | 36 | 6 | 1 | 49 | 12,722 |

Insights, both dashboards and past evaluation history each used one query. Core enrollment detail used seven at every size and selected just the campaign title. The initial insights query took 2,462 ms at 5,000 accessions without the archived records. The revised query groups only relevant overdue tasks. The stress fixture has observation tasks, so these timings do not characterize thousands of overdue treatments. Queue queries ranged from 34 to 151. At 5,000 accessions the delayed worker handled 25 enrollments in 208 ms without adding evidence. A separate 68-plant third application batch took 1,513 ms including reconciliation. These are disposable fixture measurements, not production latency guarantees.

### Section 63 queue profile and regression

The restricted PostgreSQL fixture used the same sizes, archived evaluations and recurring tasks before and after the query change. The table reports elapsed milliseconds and database query counts from single local runs. The 5,000-accession case retained 6,000 distinct tasks, 5,000 archived evaluations and 50,000 care events.

| Accessions | Original queue (queries) | Revised queue (queries) |
| ---: | ---: | ---: |
| 150 | 69 (34) | 61 (29) |
| 500 | 151 (43) | 102 (32) |
| 1,000 | 330 (55) | 229 (36) |
| 5,000 | 11,960 (151) | 506 (68) |

The original profile attributed 6,677 ms to visit reads and 3,849 ms to care event queries. The revised joined enrollment reads took 68 ms in total and grouped care events took 24 ms at the largest size. PostgreSQL statistics and caching vary between runs. These timings exclude browser rendering and network transfer. The shared transaction timeout and integration batch limits were unchanged.

The two-page fixture put the final accession on both sides of the boundary. It retained all 500 expected tasks and a blocked review without a current visit, excluded the paused enrollment and returned nothing for another collection. A tie in watering timestamps yielded one schedule with the same last completion time. The temporary two-day interval and underlying eleven-day interval remained distinct. The isolated calendar, cadence, view and queue operation checks passed.

### Section 60 composite care

The disposable integration fixture enrolled three accessions. A composite watering and health inspection targeted two of them. The API rejected missing physical confirmation and refused a commit before approval. The fixture simulated approval in the database and verified that no care event existed yet. The REST commit and receipt replay produced four distinct care records. The restricted worker processed each canonical event twice. Exactly four evidence links referenced the original records, both selected enrollments completed and the third remained active. The transaction ended before worker consumption. This fixture does not exercise the browser approval screen for the group.

### Workflow entry points, enrollment and history

The dashboard and quarantine changes reached the feature branch in `b0b01ff`. The following local checks also covered subsequent enrollment and history changes.

- Chrome loaded a production build with 121 extra accessions, verified the 100-result limit and selected two plants from different searches using the keyboard. Both identifiers and the campaign title appeared in preview. The enrollment count stayed unchanged. A separate confirmation used Space, Tab and Enter to activate one reviewed enrollment.
- After an interrupted clock transaction, the two committed entries carried their own visit stage and revision. The first actor was the manager and the next was the clock. Reconnecting the worker added no entry.
- The disposable upgrade run passed migration, restoration, scoped REST and MCP, media, botanical, intelligence, relational and browser checks. The separate Care Queue browser test verified the absence of the obsolete launcher at 390 and 1,440 pixels in both themes. It also exercised task completion and view preferences.
- TypeScript, production build, integration inventory, coverage, typography, Workflow and treatment checks passed. The 31 local controller tests included checking the exact repository overview blob. The reviewed migration permits this specific documentation revision without adding a general exception for root files. These local tests do not establish compatibility with the installed controller.
- [Native Linux assessment of 9de74dd](https://github.com/wetlabs-dev/AxilDB/actions/runs/50444018612) passed the build and runtime/database stages. The assessment recorded 1,072 package and advisory matches with zero execution failures. One was critical, 69 high, 932 medium and 70 low. Comparing advisory, component, version, severity and multiplicity with run 50440675065 found no additions or removals. The raw gate failed. This run predates the dashboard and selector changes and cannot certify them.

### Native validation of 417d95f

[Linux amd64 run 50445262860](https://github.com/wetlabs-dev/AxilDB/actions/runs/50445262860) passed the release image build and native runtime and disposable database checks. Source and image assessment failed with 1,072 matches and no scanner execution failures. The multiset of advisory, component, version and severity matched run 50444018612 exactly. This includes one critical and 69 high matches. The security artifact includes the SBOMs, image IDs and raw findings. No risk was accepted. The assessment predates the enrollment review and treatment tag changes below.

### Scope boundaries for release review

The feature replaces Greenhouse Workflows. Shared care, treatment, accessions, events, permissions, REST and MCP changes must support a Workflow operation, preserve its history or prevent conflicting records. Tests of unrelated integrations check compatibility. They do not authorize expanding those features.

Review these broader changes independently of feature acceptance.

- The signed-in layout uses RouteContent to address the reproducible Workflow archive navigation failure documented above. Its effect extends to every page using that layout.
- The updater verifies the Workflow migration and worker grants. The separate Alpine package refresh affects builds for both release and recovery images, including future releases unrelated to Workflows. Track the refresh as deployment security work. A successful feature test cannot clear the runtime scan or establish compatibility with the installed updater.


### Approval and evidence attribution

The isolated upgrade and browser run passed with restricted database roles. Chrome verified worker attribution, the member who personally confirmed an individual application, and separate report and approval labels. Repeating a migration and a physical report retained one history entry per approved action with the original approval time. No physical evidence existed after browser approval alone. The external batch fixture verified both applications retained the approval reference without a performer claim. A manager selected a different member’s watering twice and the database retained one selection, the original recorder and the deciding manager.

Production build, TypeScript, typography, integration inventory and coverage, Workflow, treatment, relational, recovery and browser checks passed. These tests used disposable data. They do not verify the production updater or clear the native assessment.

### Native Linux evidence for 1318b83

[Run 50449879753](https://github.com/wetlabs-dev/AxilDB/actions/runs/50449879753) built the release candidates and passed the native amd64 runtime and disposable database checks. Source and image assessment failed with 1,072 package and advisory matches and zero scanner execution failures. The counts were 1 critical, 69 high, 932 medium and 70 low. Comparing the multiset of advisory ID, component, installed version, severity and reported fix version with run 50445262860 found zero additions and zero removals. Both were Workflow branch runs. This comparison cannot establish equivalence to production or clear the release gate. The critical match was CVE-2025-68121 in stdlib v1.24.6. The uploaded security-assessment artifact contains the image IDs, SBOMs, scanner results and findings. No risk acceptance or suppression was applied. This run precedes the manual and standalone browser test changes.


### Standalone and concurrent request validation

The browser fixture uses a temporary Chrome app window on loopback and asserts the standalone display mode. It checks the manifest, icons, temporary service worker registration, progress meter and associated text in Chrome’s accessibility tree. This covers the browser presentation without installing an app in the operator’s profile or creating a push subscription. The earlier Help bookmark and the current contents link both reach Workflows. The generated documents match byte for byte. Only the reviewed manual’s file hash changed in the Workflow release manifest.

The separate restricted database rehearsal exercised concurrent activation of the same reviewed enrollment, migration to the same revision, and retirement after disputed treatment evidence. Replays returned the same results. Concurrent pause and resume pairs with distinct request keys rejected the stale attempt, retained the pending application and original date, and recorded no treatment. The database, browser and source checks used disposable records. They do not verify the installed production controller.

### Native Linux evidence for 761e228

[Run 50496764033](https://github.com/wetlabs-dev/AxilDB/actions/runs/50496764033) built the release candidates and passed the native amd64 runtime and disposable database checks. Source and image assessment failed with 1,092 package and advisory matches and zero execution failures. The report lists 1 critical, 69 high, 952 medium and 70 low matches. Compared with run 50449879753 by advisory, component, version, severity and fixed version, all 20 additions were medium Kerberos package matches in the Ubuntu documentation image. No matches disappeared by those keys. The assessment archive SHA-256 is `b5cd6a8776da60ec27466b775e806e4394a92e5b64416bb52436421f92df963b`. This run predates the missed-window changes. No risk was accepted or finding suppressed.

### Recurrence and clock ordering

The disposable upgrade, restore and restricted-role suite passed with the clock checks in sections 14 and 15. Chrome showed the June 24 scheduled date for the second occurrence after the first was reported on June 25. The database refused an equal-time second report. Mobile manager review retained the original late watering through retry and explicit linking. REST, MCP, relational, care schedule, treatment, typography, inventory, TypeScript and production build checks passed locally. No new external operation, role or database migration was introduced. The timing checks apply to the existing shared execution paths. This rehearsal does not establish production updater compatibility.

### Native Linux evidence for 26aa2db

[Run 50497759613](https://github.com/wetlabs-dev/AxilDB/actions/runs/50497759613) passed the image build and native amd64 runtime and disposable database checks. Source and image assessment failed. All 1,092 matches agree with run 50496764033 by advisory, component, version, severity and fixed version. There were zero scanner execution failures. The archive SHA-256 is `1611b8157d48b7b9bc2dc37539d88e285a050b514724f044c08a1dd22ab3437f`. This evidence predates the digest and archive changes. It does not clear the release gate.

## Legacy review and disclosure checks

The disposable PostgreSQL upgrade and recovery rehearsal compared historical rows and linked facts and passed. Malformed decisions, inactive managers and active nonmanagers could neither acknowledge nor retire a run. Chrome verified anonymous, pending, unrelated administrator, nonmember, active membership and missing MFA cases. A session missing MFA now reaches sign-in without a redirect loop. The manager’s decision remains visible in the archive.

The public accession timeline, exhibit, print and PDF fixtures retained watering and independent notes while excluding linked checklist text. REST and MCP care history preserved the original event ID, timestamp and ordinary notes. A secondary receipt and an interrupted write with only origin metadata both withheld private text. The coverage inventory, relational regressions, care views, events, scheduling, treatments, typography, TypeScript and isolated production build passed.

The owner confirmed no legacy Workflow use. The first Workflow web preflight collects read-only counts without an export. Production counts remain unverified until that preflight runs. Review unresolved runs and possible unmarked copies manually. The original template list can seed records on read and is unsuitable for this inventory. No production data was accessed or changed in this test.

### Accession lifecycle and inventory

An ordinary edit previously wrote status directly. Only the dedicated archive and restore controls now offer those transitions on the accession page. The editor checks the status read at save time in its update. Chrome rejected a stale status submission, verified the entire active record stayed unchanged and confirmed the archived date, reason, status and acquisition source survived a stock number change. The isolated upgrade and recovery rehearsal, external and browser suites, location and merge regressions, integration inventory and coverage, TypeScript, production build and typography passed.

The owner reported no use of Greenhouse Workflows. This does not establish that every table is empty. On an isolated pre-upgrade snapshot, the controller counted two templates, one custom, two runs, one active and one completed, and one interrupted step across two steps. The same inventory matched after migration. Tests covered empty results with zero counts, inconsistent counts, nonnumeric data and approval invalidation on changed counts. Raw rows, staff names and notes stay inside the database. The check compares counts, not record content. The fixture separately compares full historical records. No production inventory or deployment was performed.

### Merge and enrollment ordering

The merge transaction locks every selected accession in identifier order before reading metadata. The restricted database test held this lock while a separate transaction tried to activate a reviewed protocol. The activation timed out at the lock with no enrollment. After release, activation succeeded. The same selection then rejected absorption of that enrolled accession and allowed it as the survivor. Transfer also stayed blocked until both enrollments ended and no temporary settings or pending obligations remained. Merge regression checks, production build, TypeScript, integration inventory and coverage, typography and the restricted database suite passed.

A separate clean checkout of 29e5cd0 passed all 71 deployment agent tests, including socket authentication and the inventory approval tests. Offline web discovery passed from c4159b1 and a06d2c1. The clean controller package had SHA-256 `a9fbe13e7946aff055708df5a98cad4baf5995afd96451f6549c2d5f338d1573`. This is a test artifact. The actual host controller and production inventory remain unverified.

### Independent review of archival and accession changes

The independent review identified four issues. Each was reproduced in a fixture or traced to the source write and read paths before remediation.

| Issue | Correction and observed result |
|---|---|
| A transferred note could lose its legacy receipt when assigned a new ID. | A transfer preview excluded the private note. Acceptance rechecked the source, kept the original and copied the independent note just once. |
| An original checklist could block a merge without a link to the reason. | Chrome opened an accession without protocol enrollment and found the link to its exact active historical run. |
| An old step could target a plant outside its participant list. | Both a secondary note receipt and a care origin without a completed receipt independently prevented deletion of the accession and its parent definition. The interrupted cleanup fixture still rolled back and a clean accession remained deletable. |
| A selected value could come from a different plant than the source recorded in the merge. | Unselected sources were rejected before writing. The successful merge retained the survivor’s source and copied the chosen constituent’s stock number with matching IDs in the merge record. |

Opening Pot together from one plant selected only that plant. Attempting to absorb a participant with active treatment left the plan and merge count unchanged. A fresh confirmation with that plant as survivor preserved the treatment, application, next scheduled step and original watering record. Chrome reached the survivor’s page and displayed the merge panel. Its redirected URL omitted the fragment. The test checks the page and visible history separately. The original specimen URL opened the retained record and linked to the correct survivor.

Commands included `node --import tsx scripts/check-protocols.ts`, `node scripts/check-plant-instance-merges.mjs`, `npm run build`, `PROTOCOL_UI_BUILD="$PWD" bash scripts/check-protocol-upgrade.sh` in the disposable checkout with port 55537, `npm run check:integrations:relational`, `npm run integrations:inventory`, `npm run check:integration-coverage`, `npm run check:typography` and `node_modules/.bin/tsc --noEmit --incremental false`. All passed. The rehearsal also ran the media, botanical and intelligence integration fixtures. Native Linux run 50500588821 covers the preceding commit 9dde99b.

### Accession progress and historical identity

In the standalone production build, Chrome showed one of three applications completed, one pending application, its upcoming timing and the exact plan enrollment link. A restricted fixture created seven independent published protocols through the editor, preview and activation services. At 360 pixels the accession panel showed six immediate tasks. The expanded dashboard returned exactly the seven enrolled IDs for that plant. Both steps used the same authenticated member session.

The timeline previously showed the upload event alongside its stored photo. The projection now keeps the photo card for the matching upload identity, with its thumbnail and workflow link. An approved photo appeared once. A staff treatment linked once and was absent from the ordinary member projection. Delivering the same movement twice left one movement and one workflow link. The historical stage entry still displayed revision 1 after migration to revision 4. The migration entry identified both revisions. The restricted database, recovery and browser suite passed after these changes.

Additional commands passed with Node 22.24.0 and disposable local data where required.

- `node --import tsx scripts/check-inspections.ts` and `npm run check:integrations:workflows` exercised inspection retries, scoped permissions, REST/MCP parity, stale approvals and a shared 68-plant preparation.
- `npm run check:photo-form` and the `scripts/check-care-photos.mjs` browser check ran against the isolated production build with a separate database on port 55439 and the app on 3107. Twenty uploads, mobile focus, retry, authorization and the native detail form passed.
- `npm run check:security` passed four scanner tooling tests. This does not clear package findings.
- `npm run lint:integrations` passed. Plain `npm run lint` requested interactive configuration. A temporary checkout with `next/core-web-vitals` ran the same command with repeated `--file` arguments for the 135 changed TypeScript and TSX files under app, components and lib. There were two image performance warnings in Help and the accession view, with no errors. The repository lint configuration was unchanged.
- Production build, TypeScript, typography, integration inventory and coverage, scheduling, treatment, Workflow and merge checks passed. The complete isolated upgrade rehearsal used the commands above with the external media, botanical, intelligence and relational checks enabled.

### Native Linux evidence for 9dde99b

[Run 50500588821](https://github.com/wetlabs-dev/AxilDB/actions/runs/50500588821) passed image build, native amd64 runtime and disposable database tests. The combined source and image assessment failed with zero execution errors. All 1,092 matches agree with 50497759613 by advisory ID, component, version, severity and scanner fix version, including multiplicity. There were 1 critical, 69 high, 952 medium and 70 low matches. The application, worker and backup each had zero matches. The builder had 25, proxy 3, database 85, documentation 961 and tunnel 42. The critical entry was CVE-2025-68121 on stdlib v1.24.6 in the database image. These are scanner results. They do not establish reachability or risk acceptance.

Archive SHA-256 `cce7df074ded09dc8ea2f2202eddea3d682352e185a09f53d6e9368b7ce85730`. The previous branch run is a change comparison only. Remote main was a06d2c1, with no matching main assessment in the available run list. The run predates adf0de9 and the timeline changes. The release remains blocked.


## Treatment reference scenario · independent review

The independent review traced the 68-member campaign through the shared service, the two plan views, and external preparations. Four findings were addressed.

- Both web application paths validate supplied local times using the same clock checks as postponement. The fixture rejected malformed input with no application or batch. The clock tests rejected repeated and skipped local minutes.
- A conflicting strength label failed even with the correct numerical concentration. Both attempts left the original 68-member campaign ready for the first batch.
- Blank product selection no longer substitutes the first ingredient. A linked step requiring a product rejected the missing selection. The separate valid preparation retained the explicit product and measured allocation.
- The correction action rejects shared measurement and method fields for batch items. Chrome verified their absence on a linked application and the separate manager void path.

The restricted upgrade rehearsal exercised the 203 applications, the separate catch-up, the omitted accession, review of late applications, replay, follow-up and unknown outcomes. The isolated production build passed. The inspection, integration workflow, botanical, intelligence, media and relational suites passed. These results apply to synthetic records and do not clear the image assessment.

## Canonical event transport rehearsal

Chrome submitted one health check from an accession and one pest check through the weekly Care Queue. After the first event, the enrollment remained active. After the second it was complete. The restricted worker processed each event twice and replayed the earlier event after completion of the second check. Each care record had one domain event and one evidence link on the correct obligation of the same enrollment.

The repotting fixture used the recommendation selected in the browser. An alternate version of the same recipe, another accession and a record one second before eligibility each left the task untouched. The expected record linked once on repeated delivery. These cases complement the earlier two-candidate ambiguity, historical photo, individual treatment, MCP composite preview and REST commit and retry tests. The full upgrade, restore, browser and integration rehearsal, TypeScript, typography, inventory and coverage checks passed.


## Scenario I · roles, treatment plan visibility and enrollment targets

The treatment plan screens previously used ordinary treatment permissions for plans that also display private Workflow information. A shared database filter now restricts access to linked plans. The initial browser matrix and a second run after extending MFA checks both passed.

| Exercise | Evidence |
| --- | --- |
| Nonmember and server administrator without membership | Neither could see the accession Workflow, enrollment form, editor or archive. The administrator could view an ordinary plan, its report link and overview. The linked plan, report link, batch step and enrollment launcher were absent. |
| Active viewer, logger, gardener and manager | The first two could read Workflow detail. Enrollment required gardener or manager. Only the manager opened the editor. A gardener saw both linked and ordinary treatment plans. |
| Pending membership and expired MFA | Neither session returned private Workflow detail, editor or enrollment content. The queue and forecast withheld the pending regimen step. All four active roles with valid sessions received that step. The archive check verified the expired session’s sign-in destination. |
| Connector scope and approval | REST and MCP rejected empty, duplicate and foreign accession selections without creating reviews or enrollments. A substituted selection on an approved campaign addition failed on both transports. The original approval remained usable and replay preserved exact membership. |
| Other authority checks | Scoped media revocation, wrong photo association, removed media, changed recipe, revoked grant, stale assignment, starter creation by a gardener and obsolete photo fields were rejected. Restricted worker tests blocked clock and event progression after a downgrade and denied access to MFA secrets. |

An overlapping temporary build copy replaced the fixture port settings and correctly stopped one rehearsal. The isolated rerun after build completion passed upgrade, restore, relational checks and Chrome. The standalone API test without worker provisioning stopped at worker authentication. Repeating with the restricted role provisioning from the upgrade fixture passed through worker replay. The production build, TypeScript, protocol checks, integration inventory and coverage, typography, treatment, scheduling, queue, calendar database, care view, inspection and external workflow checks passed. No live collection, forecast service or AI provider was contacted. The AI context and issue link filters were reviewed in code. The browser matrix tests the plan, queue and forecast routes directly.

## Paired release rehearsal at 00886fe

The candidate was `00886fe00ada576de7f862d4ce20b1d626c4b12d`. The recovery build used `c4159b15a3562c2b4d94f7c5828e9ee03bb82ad7`, the last confirmed live revision. The owner confirmed that Greenhouse Workflows had never been used. This resolves the request for a separate historical export. The preflight inventory stays in place. An unexpected run or interrupted step warrants review before approval.

All 71 controller tests passed. A second exercise used Linux amd64 images on Docker Desktop with a local disposable database. Preflight verified the exact migration, historical counts, stable review digest, distinct owner binding and refusal during a hold. A backup restored one upload and one label. Both the candidate and recovery app started against the migrated database. Preflight then reported no pending migration. Repeating the switch on the same restored database preserved the 163-table schema, OAuth query result and legacy inventory. The 153-table source and its OAuth result remained intact.

The paired assessment used the same advisory database for both builds. Each runner, worker and backup reported zero package matches. The three BusyBox packages were at 1.37.0-r35 and both backups had sqlite-libs 3.54.1-r1. Both builders had 21 high and four medium matches. The scanner flagged the API recovery fixture’s fixed UUID. Its only uses are an idempotency value and a lookup for the matching approved test request. No scanner rule was suppressed.

[Native Linux run 50504099768](https://github.com/wetlabs-dev/AxilDB/actions/runs/50504099768) passed build, runtime and disposable database checks. Source and image assessment failed with 1,092 package matches across 441 advisory IDs, including one critical, 69 high, 952 medium and 70 low. No scanner execution failures were recorded. Counts grouped by advisory, component, version, severity and fix matched run 50500588821. The critical match remained CVE-2025-68121 in the PostgreSQL image. Unchanged counts confer no risk acceptance.

| Retained local evidence | SHA-256 |
| --- | --- |
| workflow-pair-00886fe.tar.gz, including image identities, bundle inputs, raw reports and SBOMs | `ac7022ba2740199e1cf074d25e76e06f603513547d5f6a99c4baaa929978cd99` |
| workflow-linux-50504099768.tar.gz | `868bb2c72e9e4e47e98b6c050be0d107d8c7a49258f48bf3f6c569cf0c487e57` |

The test used the candidate controller. The installed controller’s migration allowlist, the raw assessment and outstanding checklist items still block release. No host installation or deployment was performed.

The separate Phase II fresh-install rehearsal passed with the candidate amd64 images. A worker tolerated delayed PostgreSQL startup without restarting. The routine fixture recorded recovery and restoration. The isolated backup drill verified the database, roles, signing state, media and internal readiness. The routine fixture uses a simulated public endpoint and a single application revision. The paired test above supplies the two different releases.

## Accession history and care review

In a restricted PostgreSQL fixture, four accessions in the same campaign took different paths. The timeline matched the expected set of activation, stage entry, reported milestone, evaluation, transition, completion, pause and cancellation records for each accession. A separate trial verified waiver and explicit advancement. The migration entry now gets its stage from the last ordered visit in the saved review. It retained the stage title on the change from revision 1 to 4. No history was rewritten.

The stale resume test caught a rejected request inside a larger transaction. Previously the transaction still contained a resume entry. Eligibility and preview checks now precede history and linked plan writes. The trial verified zero resume entries for the rejected request, one for the reviewed request and one conflict. Cancelling the competing enrollment and retrying restored active status and produced one resolution entry. Internal retries were absent from the timeline.

The enrollment preview and runtime now use the same inspection profile overlap rule. An existing general inspection interval appeared in the proposed profile review. Activation blocked, then succeeded on explicit retry after cancelling the competing enrollment. The reverse preview showed the profile. The trial rolled back before continuing the 133-day care fixture. Its later stage replaced the initial intervals, then the final repot ended the contributions and exposed the updated definition and profile. Permanent settings retained their own sources. The preview change applies to web, REST and MCP through the shared enrollment service. Transport regression and the final combined build remain part of release validation.

## Campaign and progression review

The campaign distribution previously linked retired participants to the active list. The link now follows the enrollment end marker. The historical list offers retired status and an attention filter. The summary includes retired enrollments and historical records needing review. After following a group link, the browser must display the filters it is actually applying. A Chrome run caught a stale status selector after navigation. The filter form now takes its identity from the current URL parameters.

The treatment fixture verified 203 applications, including two observations for a single application, one separate unknown assessment and 201 applications with no outcome. The first attempt at this test used two aliases for the same application. The corrected fixture asserts distinct IDs. Voiding a dose left 202 valid applications and retiring its enrollment preserved two of three applications on its historical row. The original records remained available. The campaign grouping query reports each application once, regardless of the number of outcome observations.

The new REST and MCP campaign operation uses the shared summary and requires its own default-denied grant. Both transports returned matching counts and groups. Tests rejected foreign collection access and missing campaign, progress, template or treatment history grants. Removing individual grants now leaves a valid token, since empty grant arrays had triggered rejection before operation authorization. Tests also passed for individually removed media, observation, plan and enrollment dependencies. The API suite, controller upgrade, restored data comparison and recovery checks passed before browser testing. Integration coverage recorded 183 registered operations. The new read omits shared parameter values, free-text evidence and individual assignment details.

Chrome verified the visit waiver separately from completion and the application outcome panel’s role boundary before the filter failure. Browser coverage after that assertion remains part of the consolidated final pass.

The production build passed. A focused 390-pixel Chrome retest verified that the retired filter survives submission, clears on return to current participants and exposes no bulk controls in history. The active visit showed five remaining observations and the conditional completion milestone. The first browser launch against the separate scale snapshot failed readiness because that fixture omits OAuth grants on restore. The retest applied the repository’s OAuth role provisioning to the disposable database. The host restore already invokes this provisioning.

The restricted database suite passed after adding bulk assignment coverage. Demotion of the proposed gardener between review and confirmation stopped both assignments. A fresh review after eligibility returned changed exactly two participants. Replaying the receipt left the third participant and history counts intact.

| Accessions | Active dashboard (ms) | Archive (ms) | Campaign (ms) | Detail (ms) | Queue (ms) |
|---:|---:|---:|---:|---:|---:|
| 150 | 9 | 9 | 6 | 5 | 55 |
| 500 | 54 | 31 | 11 | 9 | 99 |
| 1,000 | 189 | 96 | 16 | 9 | 227 |
| 5,000 | 3,676 | 1,528 | 65 | 11 | 482 |

These are single local samples. The dashboard and archive each issued one query and campaign detail used four. The 5,000-accession active dashboard took substantially longer than the earlier sample. Review the query plan and statistics in the final performance pass before relying on the earlier timing. Filter combinations and distinct pages passed at that size.

## Inspection record review

The existing queue stored bloom and propagation checks as their own care types but emitted a health event for both. New records emit distinct events. No historical row was reclassified. The workflow consumer checks the canonical care type and the live obligation before linking a fact. The enrollment form requires a specific inspection and explicit confirmation. A check leaves bloom and propagation outcomes unchanged.

The focused restricted PostgreSQL test called the normal care service, verified refusal of missing confirmation, crossed inspection kinds and stale versions, then delivered each event twice through the worker account. Two checks produced two distinct records and exactly one evidence link each. The first left the enrollment active and the second completed it. Reusing the same receipt and making a second same-day submission both avoided duplicate facts. With one open bloom the matching routine item carried the Workflow link. With two open blooms the Workflow stayed separate.

Event registry, integration inventory and coverage, typography, TypeScript and production build passed. A focused Chrome test at 390 pixels against the production build refused both unchecked forms. After explicit confirmation, the two forms created exactly the expected care records and zero direct evidence links before worker processing. Offline discovery from c4159b1 to 41de49e passed with the candidate controller. External care permissions have not expanded. See the integration inventory for the signed-in alternative. The previous discovery check rejected a changed public manual until both manual copies were compared and the exact file fingerprint updated. Offline discovery then passed at 1cbfd05.

### Calendar-based correction review

Review of typed evidence found a difference between first-time reporting and acceptance of a corrected watering date. Only the completion-based schedule had been recalculated. Both paths now share the same recurrence calculation. The restricted PostgreSQL fixture moved a watering from hour 1 to hour 32. Records at hours 28 and 32 could not satisfy the next obligation. Moving the watering back to hour 8 restored the scheduled hour 24. A distinct watering at hour 34 left hour 48 unchanged. Correction after that second record stopped for downstream review. Original evidence timestamps and the two independent records survived. The fixture also rejected acceptance after the initiating manager lost access and verified receipt replay after reinstatement.

Chrome at 390 pixels against the production build withheld the acceptance button while authority was missing. After restoration it displayed the next watering and committed the correction. The database still held one original evidence link and eligibility began one millisecond after the late watering. TypeScript, production build, typography and integration coverage passed. No external grant or schema change was required.

The source review traced watering to the integration correction service, application edits and voids to their respective treatment services, and photo deletion and removal to the protected transaction in the native application. The Green Thumb note deletion action checks its distinct record type. Movement records, inspection results, fertilization and repotting have no corresponding date-edit path in the reviewed native actions. Caption and framing edits preserve photo identity. Review pending image moderation separately because a delayed write can arrive after the selected photo leaves the pending state.


### Delayed photo decisions and Workflow evidence

A pending image can change while moderation is running. Previously a late success or failure could overwrite a newer decision. A normal result now requires the original pending upload, including collection, uploader, entity, path and creation time. A failure must also match its prior retry count. A safety flag against the same image after approval withholds it, opens review and sends existing evidence through correction handling. An unrelated or removed image keeps its state. The worker cannot edit treatment plans directly. The existing database trigger projects an active enrollment block onto its linked plan.

The isolated protocol_moderation restore used separate application and worker roles. The test intercepted every provider call, used synthetic file contents and issued no external request. Delayed success after removal left the image removed and added no caption. A delayed failure preserved approval. A concurrent human caption survived. Current unsafe and uncertain results created review records. A current failure incremented the retry counter once. A conflicting flag arrived after an approved photo advanced an actual test enrollment. The worker withheld the image, created the review and audit entries, preserved the evidence, marked the obligation for review and blocked the enrollment. The two simulated interruption messages were expected. A second test placed the photo before a treatment stage. The approved upload opened the pending application. A late safety flag blocked the linked plan through the existing trigger, preserved its pending step and left zero applications. Provider accuracy was outside this simulated test. The worker bundle, production build, TypeScript, 29 migration tests and service hold checks passed.


### Access, references and recovery validation

- The editor now saves the displayed recommended substrate when selecting repotting. Publication rejects conflicting sources, unrelated reference parameters and missing required destinations. The focused protocol suite passed.
- The first restricted batch test revealed that enrollment authority was checked before the recorder’s own membership. The service now verifies the recorder first and still requires continuing enrollment authority. The original rejection assertion passed unchanged.
- On PostgreSQL 16, queue projection for 150, 500, 1,000 and 5,000 accessions took 52, 111, 243 and 515 ms respectively. The largest fixture included 6,000 active enrollments. Its dashboard took 3,669 ms, archive 1,528 ms, detail 10 ms, campaign 65 ms and preview 49 ms. A worker pass processed 25 in 194 ms. These single local measurements include a slow first dashboard load.
- The restricted database, REST, MCP, restored approval invalidation, migration hold and interrupted claim checks passed. The mobile test initially timed out looking for the Action field by its exact label. The focused Chrome test using the accessible dropdown name passed through publication. This evidence does not validate the installed production controller or clear the raw security gate.
- After rebuilding with the caller check first, TypeScript and the integrated upgrade and browser run passed through the final Care Queue replay check. The desktop and mobile run included editor publication, campaign changes, treatment attestation, migration, merge preservation and rejection of wrong-version, wrong-accession and early repotting events. The separate scale, authority and moderation fixtures passed earlier in the same validation cycle.

### Exclusive movement and repotting review

The restricted database fixture kept matching targets active and blocked a different location or substrate version on the same accession. The blocked enrollment had no current temporary care. Explicit retry restored one contribution after the original and matching requests were cancelled. No movement or repotting was recorded. At 390 px Chrome verified both conflict notices, accession links and manager retry controls. The editor and event worker compiled. The production build, integration inventory, coverage, typography and TypeScript checks passed.

An unavailable optional substrate recommendation superseded that optional obligation and did not prevent completion. The required day 133 path separately retained the hold through tied recommendations and verified the recorded substrate version after retry. The Linux assessment of 45ed772 predates the exclusive destination guard.

### Native Linux assessment of 45ed772

[Run 50511261398](https://github.com/wetlabs-dev/AxilDB/actions/runs/50511261398) built the images and passed native runtime and disposable database checks. The source and image gate failed with 1,092 package matches across 441 advisory IDs and no scanner execution failures. Severity totals were one critical, 69 high, 952 medium and 70 low. Individual image reports showed zero for the app, worker and backup, 25 for the builder, three for the proxy, 85 for PostgreSQL, 961 for the documentation image and 42 for the tunnel. Image reports overlap. Do not sum them as unique findings.

Remote main remained a06d2c1. Its retained assessment had 994 matches across 406 advisory IDs. Comparing advisory ID, component, version, severity and available fix with multiplicity yielded 120 additions and 22 removals. Those scans used different advisory snapshots and cannot establish which changes were introduced by this feature. Both reports identify CVE-2025-68121 in the Go standard library v1.24.6 in the PostgreSQL image. Against the retained Workflow report from run 50500588821, the same comparison had zero additions or removals. No finding was waived.

The local ignored archive `security-artifacts/workflow-linux-50511261398.tar.gz` includes raw reports, image identities, bundle inputs and SBOMs. SHA-256 `9f7b6d24967e1765b192d7a5490110565c114a739c281db1fc18018139883f56`. The later 0bfb3b0 destination checks passed locally and offline discovery succeeded from c4159b1 using the candidate controller. Native validation of that change, final baseline upgrade and rollback, production updater compatibility, security review and remaining mandatory checklist items are still open.

### Reference selection, treatment timing and evidence integrity

The production build, Node 22 type check, worker bundle, typography and integration inventory checks passed. The restricted upgrade fixture compared legacy records, exercised current membership and checked restored reviews and worker leases. REST and MCP rejected stale and unauthorized decisions. A mismatched care actor or timestamp produced neither candidate history nor evidence. A valid record still linked once under review by a different manager. Movement replay, photo moderation and receipt recovery passed.

The first combined run used a port rejected by the disposable API test guard. Subsequent runs used the required port. A browser fixture originally changed only enrollment status. The actual pause command writes the plan and enrollment together, and blocking invokes a database trigger. The corrected fixture verified both projections without changing the production plan page. The production build finished after the database and recovery checks, so the Chrome suite ran separately with its prerequisite fixtures. Desktop and mobile Chrome passed, including later-page selections, weekly care, regimen progress, attestation, manager approval, replay, repotting and movement. The actual pause and resume race is covered in check-protocols-db.ts.

These are local results. The native security gate, production updater compatibility, actual preflight inventory and final paired upgrade and rollback remain open. No deployment or risk acceptance occurred.

### Scoped receipt recovery and proposal eligibility

The isolated REST and MCP tests matched pending, approved, invalidated and committed states on a reviewed control request and a superseded proposal. Only the status, operation, preview ID, expiration and review link were returned. Removing the commit permission blocked both status requests. An MCP retry of a successful REST resume returned the original receipt and unchanged pending dates.

Before review, an early, future or paused report failed on both transports without saving a proposal or evidence. A valid report advanced once. A missing dependency or foreign collection denied access to template, progression and history reads. The fixture checks for campaign and insight reads also passed. No permission defaults changed.

A fixture exhausted the worker attempts on the accession excluded from a three-plant operation. An active accession could not request retry. Once blocked, a reviewed MCP retry reopened both outstanding tasks. A separately approved cancellation ended both without physical evidence. REST replay retained one decision per command and left both completed siblings intact. The connector suite, type check, integration inventory check and production build passed. This pass did not repeat the native image assessment.

### Clock boundaries and treatment availability

The restricted database clock fixture in `scripts/check-protocol-clocks.ts` uses fixed UTC expectations for New York spring and fall. A calendar day measured 23 or 25 hours. A delayed first transition left the activation-based 36-hour deadline fixed. The clock waited until the selected local date plus one calendar day, then opened the observation two hours after actual entry. A report received one hour after the work started its 24-hour wait from the reported occurrence. The worker left the version unchanged one millisecond before each deadline and exited the visit at the actual processing time. All four projected dates agreed with on-time expectations. No calendar library changes were needed.

Removing an initiator’s authority before the worker tick immediately replaced due regimen applications with review items. An independent plan stayed available. Restoring the role before a hold was persisted showed each eligible step once. The normal browser setup restores the manager role after the database fixture deliberately demotes the initiator. An initial abbreviated setup omitted that restoration and correctly hid the step. With the normal starting role, the focused browser check passed for plan visibility, single and batch controls, revocation, restored access and unrelated plans. The API fixture, Node 22 type check, typography, inventory generation and check, worker bundle and isolated production build passed. The later browser checks used the production build with a disposable database.

### Temporary care and routine settings

The isolated care fixture showed one authorized watering task with qualitative instructions. The ordinary connector projection, unverified session and digest omitted the instructions. A missing recipe produced one review item and no feeding task. Assigning an active recipe replaced review with a five-day feeding cadence. Pausing feeding restored review. Cancellation removed the review and private instructions, retained the permanent pause and produced no physical care record.

The restricted fixture, scheduling and cadence checks, typography, TypeScript and integration coverage passed. The care view test first refused to run without its designated fixture. Against a fresh migrated disposable database it passed persistence, isolation, reset and 80 concurrent updates. No production database was used.

The isolated production build and worker bundle passed after these changes.


### Canonical adapter inventory and evaluation context

| Records | Workflow behavior |
| --- | --- |
| Water, fertilizer, health, pest, bloom and propagation checks | Resolve canonical care events in events.ts. Match the accession, collection, actor, occurrence time and visit. Ambiguous matches require review. |
| Repotting, substrate, movement and photo evidence | Match the stored recipe version or destination where required. Require approved photos. Keep the domain service responsible for the write. |
| Observations, issues, accession notes and quarantine | Link records to an explicit evaluation in engine.ts. Never infer a treatment outcome or quarantine release. Private note and quarantine links are limited to the signed-in form. |
| Temporary settings | Apply scoped contributions for the current visit. Retain baseline configuration. |
| Treatment applications | Use the canonical application service and step identity. Recheck timing, product and plan state at commit. |
| Retirement, transfer, merge and deletion | Require explicit resolution and preserve existing history. See scenario L. |

Restricted database tests rejected a note belonging to a different accession and an outdated quarantine version. A repeated submission produced one evidence record with neither private text field. Chrome at 390 pixels linked both records alongside an issue observation, measurement and evaluation note. The original quarantine was unchanged. The production build, TypeScript, event bundle, typography and integration coverage passed. This focused pass did not repeat the full browser suite.

### Audit review

- Template edits, creation, duplication, publication, archive and restoration write the operation, version, identity and published number in the same transaction as the change. Enrollment preview and activation retain the selection digest. Enrollment freezes parameter values. A parameter change requires new enrollment rather than overwriting the original.
- The control path records assignment, pause, resume, cancellation and retry. The engine records stage entry and transitions including completion, conflict review and resolution, and evaluation evidence. Migration retains the reviewed revision mapping. Reconciliation records the affected source, prior state and manager decision. Legacy disposition writes an audit entry without replacing the original step.
- The restricted database test checked the exact contribution IDs and dimensions at activation, worker transition and cancellation. Two accessions started with the same human initiator. One ended temporary care under the clock worker, the other under the cancelling user. A clock restart left both histories unchanged. The fixture also tested revoked initiator access, interrupted writes and disputed evidence.

The consolidated disposable rehearsal passed with the new audit entries, including the restricted authority and moderation fixtures, restore gate, relational Workflow scenarios, REST, MCP, upgrade, recovery and Chrome browser checks. TypeScript, the worker bundle and the production build passed. The 11 web release controller tests passed against an isolated copy of the committed controller and its pinned files.

### Legacy public projection review

Collection search queries botanical fields, location and substrate descriptions, treatment definitions and recipes. It does not query the checklist tables, assignment history or accession Note records. The acquisition and definition exports require collection administration. Treatment and substrate exports require gardener access. The wishlist export has a distinct public projection. None directly selects Workflow runs, assignments or receipts. The plant timeline excludes workflow domain events and the accession page withholds identified checklist outputs before public rendering. The exhibit and external care projections use the same receipt lookup. See the earlier legacy privacy fixtures for coverage and the limitation on unattributed copies. The browser pass also confirmed private archive and accession information remained excluded from the public collection.

### Operation and authority review

| Operation | Enforced boundary |
| --- | --- |
| Browser library, progress, archive | workflowMember requires an active membership, applies the requested role floor and checks collection MFA. A public collection or server administration alone does not grant access. |
| Draft, starter, duplicate, publish, archive, restore and delete | editProtocol rechecks manager authority before looking up an idempotency receipt. The stored version and referenced records are checked in the transaction. |
| Preview, activate and choose an initial responsible member | Gardener authority, explicit bounded selection and an eligible member. Activation recalculates the review and checks its digest. |
| Report, evaluate, administrative advance, pause and resume | Gardener authority and expected enrollment version. Physical reporting has a separate attestation and allowed action list. Resume checks a reviewed snapshot. |
| Reassign, cancel, waive, postpone, retry, link disputed evidence, reconcile history, migrate or retire a legacy run | Manager authority. Campaign pause is available to gardeners. Campaign assignment and cancellation require manager authority on review and commit. |
| External history | The projection includes the event kind, time, stage, revision, evaluation answer and measurement where applicable. It excludes private notes, quarantine context, configuration values and assignment history details. Individual integration grants and scope checks still apply. |

The browser suite exercised accessible labels in the Chrome accessibility tree, keyboard focus during editing, reordering and enrollment errors, and text alongside progress and state indicators. Scenario K records the supported widths and standalone window checks. A spoken screen reader session was not performed.

### Paired upgrade and recovery at 4c7640c

The application candidate was `4c7640c3a958abbf9ead6d8a27b77821b93c516a` on `codex/longitudinal-workflows`. The local rehearsal used linux/amd64 images on Docker Desktop, the reviewed controller recipe and the existing recovery images from `c4159b15a3562c2b4d94f7c5828e9ee03bb82ad7`. This is the last confirmed production revision, not a fresh reading of the VM. All data was synthetic.

- The fresh installation, startup, restart, routing failure recovery and isolated backup checks passed. The paired web rehearsal used the commands in design.md. Preflight found 153 tables and one pending migration. The restored database reached 163 tables. Both revisions booted. Preflight after image rollback reported no pending migration. Retry retained database identity, OAuth state and the legacy inventory. The source remained unchanged.
- The same advisory database, updated 2026-12-19 at 13:11 UTC, covered both sets. The runner, worker and backup had zero matches on each side. Both builders had 21 high and four medium matches. There were zero added and zero removed image matches by advisory, component, version, severity and fix. The overall local assessment exited 1. The production npm scan returned zero. Development, tooling and secret checks returned nonzero. The workflow-related secret match is the recovery fixture’s idempotency UUID. Other matches were in the example environment and documentation. None were suppressed.
- The ignored local file `security-artifacts/workflow-pair-4c7640c.tar.gz` contains image IDs, package reports, SBOMs, bundle inputs and rehearsal evidence. SHA-256 `b20223bec6e5e025979dae1b11422d4950c2b69dd7e2970822ff20efb7fb26a2`.
- Subsequent host-only hardening binds logical release to the recorded uploads destination even when checkouts share a backup root. Wrong-directory release and an unsafe journal both kept the hold intact. Correct release preserved the two marker sets, revoked the restored grant and invalidated its artifact and share. The 11 controller checks passed with the updated file pin. This change affects the host tool and eligibility pin. The application, runtime database migration and worker code are unchanged.

### Native assessment and release decision

[GitHub run 50518862200](https://github.com/wetlabs-dev/AxilDB/actions/runs/50518862200) covered application revision `4c7640c3a958abbf9ead6d8a27b77821b93c516a`. The native Linux amd64 images built successfully. Runtime and disposable database checks passed. The source and image gate failed with zero scanner execution failures. The report contained 1,092 matches across 441 advisory IDs, including one critical, 69 high, 952 medium and 70 low. The multiset of advisory ID, component, version, severity and fix was identical to run 50511261398. This compares two branch assessments. The separate paired rehearsal compares the six runtime images and two builders against the confirmed recovery revision.

| Native image | Direct matches |
| --- | ---: |
| Application | 0 |
| Phase II worker | 0 |
| Phase II backup | 0 |
| Builder | 25 |
| Caddy | 3 |
| PostgreSQL | 85 |
| Documentation | 961 |
| Cloudflared | 42 |

The PostgreSQL image contains the critical scanner match CVE-2025-68121 on stdlib v1.24.6. The counts do not establish exploitability or owner acceptance. No result was waived. The ignored archive `security-artifacts/workflow-linux-50518862200.tar.gz` has SHA-256 `3d1054e2688f37867e473f27e9ee15e607438abf3b3299babc9dd861386dac52`.

**Release remains blocked.** Offline discovery and controller checks passed after the host-only change at `b0317913480e34b38eebebffe13182d54814acfe`. That host revision was not part of the native assessment. Remote main remained `a06d2c1bb892ec3596aca3c267992ff26d0c073b`. The feature branch alone was published. The working tree also contained unrelated updater cleanup files, an earlier review and TypeScript build metadata, all excluded from the release commits.

Resolve the raw assessment, complete open requirement and independent review items, and verify the installed controller’s ability to recognize the approved migration before promotion. Review the actual legacy inventory during web preflight. Owner-reported nonuse is not a database count. Keep the release unavailable if preflight cannot establish the baseline or shows unresolved activity. No production action was taken.

### Safety text and treatment authorization

The canonical recipe snapshot now retains precautions, incompatibilities and disposal notes. New evaluations of a recipe in the editor, enrollment and saved regimen use the captured fields. Chrome checked all three fields in the editor and the saved regimen, then verified them on the individual application. The MCP fixture checked both plan and preparation previews. REST committed the approved batch. After a later recipe edit, the original text was still present on each saved application. Existing application and enrollment records were not backfilled.

The connector fixture removed one grant at a time from a valid token. It exercised 12 permissions on each of plan preview and commit and 15 on each of regimen preview and commit. All 54 cases returned HTTP 403 and MCP errors without the private fixture strings. The commit cases used an already approved request. No application or plan was created until grants were restored. The restored grant set allowed the original reviewed operation and replay returned the original result.

The restricted safety scenarios exercised minimum interval, missing minimum, maximum count, expired or changed product, blocking tag, mismatched dose, missing product, valid preparation and postponement. The Chrome fixture checked the optional readiness and follow-up controls, independent application and evaluation progress, and retained condition state. Dose variation outside the documented concentration and an invented maximum interval remain excluded. See the treatment boundary in design.md.

The treatment checks, integration inventory and coverage, typography, TypeScript, worker bundle and production build passed. A disposable PostgreSQL rehearsal passed the restricted Workflow, REST, MCP and relational tests, including stale and revoked approvals, and the production browser suite passed. The first browser launch reached the standalone output check before the concurrent build finished. The completed build was used for the successful run. The expanded grant matrix also passed in a separate disposable database. Native assessment and paired image results at 4c7640c predate the safety text change.

### Publication and grant review · §§11, 56 and 59

The disposable PostgreSQL fixture removed each required permission separately for edit, publish, enroll, control, migrate, report, evaluate, evidence and observation. This covered 95 combinations across preview and approved commit on both transports, yielding 190 REST denials and 190 MCP errors. With permissions restored, the approved request succeeded and replay returned the same result. The expanded suite initially exhausted its test request allowance. Only the disposable fixture allowance changed.

Changing just the default product or just the recipe invalidated the approved publication on both transports. No revision existed after either attempt. A fresh approval and replay created one revision. The API suite, integration inventory and coverage, typography, TypeScript, worker bundle and production build passed. This change has no migration or permission registration. Final native assessment, independent review and production updater compatibility remain open.

### Concurrent treatment instructions · §§22, 29 and 59

The restricted fixture selected two recipes with different doses of the same product. The second review stopped even after the original recipe’s product changed. A distinct product remained eligible. A paused competing plan prevented postponement, cancellation released that hold and a blocked competing plan prevented a linked application. The existing readiness cases still rejected repeat plans before the first step.

After browser approval in the connector fixture, one of two plants acquired a competing plan. REST and MCP refused both the preview and the approved commit without exposing the competing title. Zero applications existed until the competing plan was cancelled. A successful retry retained exactly two application records and omitted the third plant.

The production build, worker bundle, inventory and integration coverage, typography, restricted database, API, browser and relational checks passed. The first browser launch reached its standalone file check before the concurrent build finished. The completed build passed on a fresh fixture. The in-app help sentence and generated manuals were updated after the build started. No production or installed controller change was made.

### Fertilizer adapter · §§25–28

The restricted authority fixture recorded a fertilizer application through Quick Care using an existing recipe. Submitting the same action again returned one skipped item. The database retained one fertilizer event with the intended recipe. Two deliveries to the restricted worker completed the enrollment with one link to that care record. TypeScript passed with the expanded fixture.

Offline discovery initially rejected the updated manual. Review of the generated public manual confirmed one added warning about overlapping treatments. The candidate controller pins that exact file at `4181fb9fc829c06fc9238210e5db256a44e53b6a`. The migration, grants and runtime policy are unchanged.

### Effective write permissions · §§38, 56, 62 and 68

The web controller’s previous table checks missed a worker granted UPDATE on the status column alone. The candidate checks effective worker and backup access to the protected treatment, factual record, authentication and Workflow tables. It compares each allowed worker update column with the reviewed migration. The controller reads existing grants during first preflight and checks the full policy inside the migration transaction and during verification. No permission was added to either runtime role.

A targeted run of the disposable upgrade fixture through scripts/check-protocol-controller.py used PostgreSQL 16.16. Granting the worker a direct treatment plan status update stopped preflight. Calling migration against that same fixture also failed, retaining the 153-table baseline, migration history and legacy counts. After removing the test grant the controller reached 163 tables. The same checks passed on a separately restored post-migration database. On both copies, seven isolated permission changes were detected individually. These covered worker writes to plans, physical applications, enrollment parameters and history, backup writes to enrollment status, and removed worker permissions to advance status and append evidence. All 11 web controller tests passed. The targeted run omitted the unchanged application suites.

Remote main was a06d2c1bb892ec3596aca3c267992ff26d0c073b. The latest returned main security workflow was a failure on the earlier c4159b1 revision. This does not establish a scan result for main’s current head. Host verification, the final paired rehearsal, security disposition and independent review remain outstanding.

### Release security comparison at 405da4b · §§62, 74–75

**BLOCKED.** Rechecked the retained 4c7640c paired and native reports above. This is a comparison of saved evidence, not a fresh scan of 405da4b. The branch has changed since the scan. Git comparison from c4159b15 to 405da4b shows no changes to the package manifest or lock, Dockerfile, scanner, exception register or CI workflows. The Phase II roles file changed. Those facts cannot establish current image contents or live host permissions.

| Scope | Evidence and action |
| --- | --- |
| Rebuilt application, worker and backup | The three direct image reports for each revision were empty. Each builder reported the same 25 matches including multiplicity, compared by advisory, component, installed version, severity and fixed version. The paired findings file reduced these to 23 entries. All 21 high entries concerned tar 7.5.24. Verify the final images and build toolchain together. |
| Database | The native digest matches the reported host image 38fc304aa5b1. Of 85 direct matches, 66 belong to the gosu helper, including the critical Go standard library entry and 30 highs. See the [earlier applicability analysis](../security/assessment-2026-12-12.md). The other 19 include four high OS package matches across busybox, busybox-binsh, ssl_client and krb5-libs. The helper analysis cannot resolve those packages. |
| Tunnel | The reported host digest a6be94f4f1c8 matched the native scan and 42 register entries by advisory, component and version. The register records three high entries. The scan has eleven. CVE-2026-97044 and CVE-2026-97047 each moved from unknown to high for both stdlib and golang.org/x/net. CVE-2026-97048, CVE-2026-97049, CVE-2026-97050 and CVE-2026-97053 moved to high for stdlib. CVE-2026-146837, CVE-2026-146838 and CVE-2026-148716 moved to medium for libc6. The previous owner decision does not authorize a new decision on this evidence. Reassess before release. The register schedules review on 20 December 2026. |
| Proxy | CI image 73b392f2160e differs from reported host image 2a7de8f9e323. The three CI matches include one high for go-jose/v3. The proposed proxy exceptions cannot establish disposition for a different image. Obtain an exact host image assessment. |
| Documentation | 961 direct matches include the same 21 high tar matches and two high GStreamer package matches. Assess this image separately from the web runtime. |

No finding was flagged in the retained KEV comparison. The exception review artifact reports stored status and dates. It does not reconcile severity changes. No risk acceptance, scanner exclusions, role changes or production operations were performed during this comparison. Reassess against current advisories and the final release before making any release decision.

### Repotting review and concurrent plans · §§11 and 22

The normal settings query in context.ts reads accession and definition profiles, watches, cadence overrides, identity, location, current substrate and ranked active recommendations without reading temporary contributions. Enrollment stores those values independently. The engine resolves the stage’s recommended version when the obligation opens. A factual repotting records the actual version through the care service. Treatment review separately retains the selected recipe, products and recorded application. See the day 133 fixture, the normal watering comparison, the treatment safety tests and the canonical transport rehearsal above.

The restricted lifecycle fixture changed the preferred version during a pause. The old resume digest failed. Both the resume review and the connector review warned about the change. The enrollment remained paused until a fresh review, then blocked with no active contributions. The substrate filter and external summary counted the hold. A retry proposal changed when the recommendation was restored. Retry retained the originally selected version and zero repotting records. The subsequent canonical repotting completed the scenario on day 133. The authority fixture separately verified that a withdrawn optional target superseded only the indicated obligation with zero evidence.

The destination tests compared matching and conflicting location and substrate requests, then resolved conflicting enrollments explicitly. Only competing substrate versions entered the substrate count. Earlier care and treatment tests covered duplicate selection, overlapping profiles and intervals, shared inspections, independent treatment progression and competing products. The transfer check revalidated both workflow types, preserved reasons and removed pending obligations and temporary care. No new conflict resolution policy was introduced.

### Physical action review · §§27, 28 and 58

The signed-in decision handler accepts physical reports only for deflasking, rinsing, planting, ventilation, uncovering and observation. The connector additionally requires the named action to match the pending task. Attestation and actual time are required. Manual advancement only accepts administrative obligations. The integration browser fixture above verified separate approval and physical confirmation. The REST and MCP fixture refused missing attestation, invalid timing and changed authority, then verified replay and the omission of unreported participants.

The restricted database run verified distinct bloom and propagation inspection facts, destination-bound movement, matched repotting, delayed photo approval, typed evaluation evidence, corrected timing and duplicate treatment submissions. Quick Care created two inspection facts for four matching obligations. The separate fertilizer run retained one application and one association after replay. See the canonical adapter inventory for handoffs and exclusions. These outcomes establish the application behavior on synthetic records. Production state and final independent review remain separate gates.

Validation included TypeScript, production build, worker bundle, generated inventory, integration coverage and typography. The restricted lifecycle, authority, API and relational suites passed. The changed recommendation assertions exercise the shared connector review service directly. Existing REST and MCP transport tests cover resume, retry, grant revocation and replay. This pass did not rerun the browser suite.

### Final care and concurrency checks · §§25, 26, 29 and 38

The restricted PostgreSQL fixture preserved the earlier same-day bloom and propagation facts. Neither could satisfy the later task. Two concurrent confirmations with distinct request keys produced one new record for each inspection kind. Redelivery and request replay preserved one evidence link per task. Two active enrollments with matching health checks still shared one routine entry when a third enrollment had different instructions and was blocked by conflicting watering. The third enrollment remained separately visible for review.

The restricted database and queue operation suites passed, including snooze, metadata, transaction rollback and duplicate suppression. Optimistic queue recovery, scheduling and protocol timing checks passed. The focused lifecycle run then raced distinct manual stage advances and distinct correction decisions at the same enrollment version. Exactly one of each succeeded. Timeline and history checks verified one transition and one correction resolution. Replaying the successful correction kept the recalculated deadline. Earlier fixtures cover enrollment, answers, pause, resume, cancellation, competing worker claims, batch application and revision migration. See the interruption and delivery evidence above for effects outside the progression transaction.

The treatment evidence also includes the progression, interval, safety snapshot, overlapping product and individual application tests above. As documented in the design, the authoritative recipe schema supplies a minimum interval and maximum count. No maximum interval is established. A proportional preparation preserves concentration. A schedule cannot authorize a dose change. These functional results do not clear the release assessment.

Integration inventory and coverage, typography, TypeScript, the worker bundle and the production build passed after the queue change. No new permission, operation, migration or host change was required for these fixes.

### Treatment selection and approval checks · §§56, 59 and 62

The additional `scripts/check-protocols-api.ts` cases ran against the isolated production build’s registry and a disposable restricted database. REST returned client errors and MCP returned errors for another collection’s accession or recipe, empty lists, a foreign participant, omitted applications, exchanged step IDs, stale versions, excessive allocations and a changed mix. Invalid proposals created no preview. Both transports rejected empty and substituted participants supplied at commit after approval. Application count remained zero. The original proposal still committed with its reviewed participants after the other holds were resolved. The foreign recipe name stayed private. TypeScript passed.

The preceding fixture exercised every grant dependency of the nine Workflow write pairs, plan and regimen approval gates and revocation. The additional cases cover the participant boundary for the treatment specialization. They make no changes to application behavior, host code or permissions.

### Candidate aad0481 · local upgrade and assessment

Application commit `aad048164f58d81b8724d093c126b288d4298995` was pushed to `codex/longitudinal-workflows`. Offline discovery recognized it from `c4159b15a3562c2b4d94f7c5828e9ee03bb82ad7`, the last reported live revision. The installed controller and current live revision remain unverified. The rehearsal used a clean local clone with the candidate controller, amd64 application images on Docker Desktop and synthetic records.

- The Phase II rehearsal passed delayed startup, migration, restart, injected readiness failure, image recovery, isolated restore, signing, roles, media and readiness checks.
- Web preflight refused insufficient local disk reserve twice, once before migration and once during the rollback check. After temporary validation files were removed, the unchanged 24 GiB guard passed. Preflight verified one migration at 153 tables and none at 163. The previous application ran after rollback. Retry completed without repeating the migration. This does not establish capacity on the production VM.
- The two-release scan refreshed its database and compared matching image roles by advisory, component, version, severity, fix and multiplicity. Each runner, worker and backup reported zero direct matches. Each builder had 21 high and four medium matches. No image match was added or removed. The production npm scan returned zero. The aggregate scan exited 1 with development, bundled tooling and secret scanner findings. The secret scanner reported 25 matches in five files, including the previous test fixture identifier. No exclusion or risk acceptance was applied.
- The ignored local archive `security-artifacts/workflow-pair-aad0481.tar.gz` retains SBOMs, digests, worker inputs, scan reports and rehearsal logs. SHA-256 `887afcefd058dda23c16c53a70d9faea8b1b4203a8dce8953ff2f3bffacea916`.
- With `PROTOCOL_SCALE=1`, the restricted upgrade suite measured 534 ms and 68 queries for the queue at 5,000 accessions and 6,000 expected items. It read the shared revision once. The 5,000-accession archive took 34 ms and one query. These are fixture observations. Restricted authority, moderation, legacy preservation, restore, claim recovery and the 28-accession downtime exercise passed.

### Native assessment and browser validation at aad0481

[Run 50523654266](https://github.com/wetlabs-dev/AxilDB/actions/runs/50523654266) passed the build and native Linux amd64 runtime and database checks. The source and image assessment failed. The downloaded report identified 1,092 normalized matches across 441 advisories, with one critical, 69 high, 952 medium and 70 low matches. Comparing by advisory, component, installed version, severity, fix and multiplicity against run 50518862200 found zero additions or removals. This compares two candidates. Only the local paired assessment above compared application images against the recorded production revision.

The direct runtime reports for app, worker and backup were empty. The CI tag named `axildb-security-worker:ci` is the builder, with 25 matches. Direct PostgreSQL, proxy, tunnel and documentation counts were 85, 3, 42 and 961 respectively. These overlap and must not be summed as distinct vulnerabilities. The critical entry remains CVE-2025-68121. The PostgreSQL helper and OS packages, changed tunnel severities and unverified production proxy digest in the previous comparison remain unresolved. The raw gate stays closed. The local archive `security-artifacts/workflow-linux-50523654266.tar.gz` has SHA-256 `4c8ec86e8a004fb89bd3caeb99b93fcb0c0cb56442545ace4bcfe32784ec034b`.

The first Chrome run selected the completed measurement example sharing the recurring evaluation revision. The fixture now selects accession CULTURE explicitly. On the same production build, the corrected browser suite passed the four-answer manager review assertion, anonymous exclusion, roles, mobile and desktop editing, assignment, approvals, physical attestation, correction, treatment, merge and enrollment scenarios. The relational suite passed movement, dependency, scope, approval, rollback and historical preservation checks. Additional changes after the assessed application revision are confined to tests and documentation. No new application or controller behavior is claimed for those changes.

### Remaining release decisions

The remote main branch was at `a06d2c1bb892ec3596aca3c267992ff26d0c073b` during this review. The workspace also has separate updater and cleanup changes, an assessment and incremental build state outside the feature commits. Keep these separate. No merge, production query, installation, migration, risk acceptance or deployment was performed in this pass.

1. Complete independent review of the full numbered assignment and threat model. The earlier focused independent reviews and fixture evidence cover selected areas. Remaining checks include the installed grants, any unattributed legacy copies and the full authorization and historical evidence review.
2. Resolve or formally disposition the security findings against the actual host images. Verify the proxy separately and reassess the changed tunnel severity. Existing approval cannot be extended by inference.
3. Verify the installed controller against the migration and recovery requirements in design.md. The synthetic rehearsal cannot establish production compatibility. Confirm the actual historical inventory in protected preflight. Owner-reported nonuse does not establish zero rows.
4. Keep release promotion and deployment on hold. A later authorized release must use the reviewed web path, a fresh verified recovery copy and the exact approved revision.

### First migration approval during shutdown · §§53, 68

The controller repeats the approval check after stopping writers and rehearsing the backup, before live DDL. The isolated staged tree passed 12 web controller tests and two rebuild tests. The new test changes the interrupted-step inventory during shutdown, verifies that only the recovery images start and requires fresh approval. A second run substituted a PostgreSQL 16 fixture for the inventory, schema, permissions and migration mocks. It changed a synthetic interrupted step on the restored baseline, retained 153 tables on refusal and reached 163 only after fresh approval. The original fixture archive was unchanged. Container activation remained simulated. The earlier paired rehearsal exercised actual image replacement on the previous controller.

### Independent review of the complete assignment

Three separate read-only reviews covered §§1–28, §§29–55 and §§56–76. They reviewed implementation and evidence without modifying the branch or querying production. This supersedes the pending source review in the preceding release decisions. Production checks remain open.

- Recurring review counts now span compatible revisions. Resume approvals include automatic successor settings and actions. Matching uses the bounded enrollment and stage limits. Effective schedule readers recheck authority even before the worker runs.
- Plans under review retain product conflicts. The legacy review queue includes unfinished steps with output, completion timestamps or record references. Scheduled treatment submissions reject quarantine changes. Standalone quarantine moves require gardener access and use the movement service.
- Logical restore release now invalidates browser and recovery credentials and protects retries. The migration controller checks worker access to MFA markers and rejects unexpected access to private fields.

The isolated PostgreSQL suite passed the 102-obligation ambiguity replay, cross-revision review, effective authority, treatment and archive checks. Restore tests exercised missing and mismatched holds, a failed transaction, interrupted release and repeated release after sign-in. The staged controller passed 12 deployment and two rebuild tests. No production credentials were used.

### Application candidate 09cee06

The reviewed application revision is `09cee063d2b54bf1613cb967ace3a9d5e43b614a` on `codex/longitudinal-workflows`. The candidate controller discovered that exact revision from the reported baseline `c4159b15a3562c2b4d94f7c5828e9ee03bb82ad7`. Remote main remained at `a06d2c1bb892ec3596aca3c267992ff26d0c073b`. The latest main security run found by branch was [49482581162](https://github.com/wetlabs-dev/AxilDB/actions/runs/49482581162), a failure on the earlier baseline. Dependency automation results on main do not validate this candidate. Separate cleanup, updater, assessment and build state stayed out of the commits.

- Node 22.24.0 passed inventory regeneration, integration coverage (186 surfaces and 183 operations), typography, TypeScript without incremental state, the events bundle and production build. The 22 changed application and library files passed `npm run lint` with the temporary Next configuration described above.
- The combined `PROTOCOL_SCALE=1` and `PROTOCOL_UI_BUILD` run of `scripts/check-protocol-upgrade.sh` passed against disposable PostgreSQL and the production browser build. The successor-stage conflict changed the approval digest without creating a visit. The scheduled treatment test submitted a forged quarantine field, observed the expected server rejection and confirmed no application had been stored. The normal submission then recorded exactly one application and event.
- REST and MCP authorization, browser interactions, delayed moderation with provider fixtures, authority changes, recovery, outage catch-up, composite replay and `npm run check:integrations:relational` passed. No live provider, operator data or production writes were involved.
- At 5,000 accessions and 6,000 expected items, the queue used 68 queries and one revision read in 550 ms. Dashboard, archive, campaign and preview took 50, 35, 5 and 48 ms respectively. A delayed batch of 25 took 255 ms. These are single local measurements.

### Paired image and recovery checks at 09cee06

The Linux amd64 images ran under emulation on the local ARM64 Mac. The candidate and baseline runtime images both used BusyBox 1.37.0-r35 and the backup images had sqlite-libs 3.54.1-r1. After the advisory refresh, direct scans found zero matches on each runner, worker and backup. Both builders had the same 21 high and four medium matches. No image added or lost any match when compared by package, version, advisory, severity and fix. The separate secret scan returned 25 flags at the same rule, path and line locations as aad0481. The overall scanner exited 1. Local evidence including image IDs, bundle inputs, SBOMs and scan reports is in `security-artifacts/workflow-pair-09cee06.tar.gz`.

The candidate passed `AXILDB_TEST_ROUTINE=1 python3 -B scripts/deployment-agent/phase2.py` with the full candidate revision supplied in AXILDB_WORKFLOW_REHEARSAL. Delayed startup, isolated database restore, role, signing state, media and internal readiness checks passed.

**Earlier local attempt, superseded by run 50530282580.** The separate `python3 -IB scripts/deployment-agent/web_rehearsal.py --workflows-amd64` attempt stopped before the first migration. About 17 GiB was available locally. The unchanged controller requires more than 24 GiB free. Rerun only this paired rehearsal on a validation machine with the exact candidate and baseline images, the same environment revision and sufficient reserve throughout the rollback and retry. The earlier success at aad0481 does not establish this candidate’s result.

### Native validation and release decision for 09cee06

[GitHub run 50526406027](https://github.com/wetlabs-dev/AxilDB/actions/runs/50526406027) passed security unit checks, builds and native Linux amd64 runtime and disposable database tests. The source and image assessment failed. The report identified 1,092 normalized matches across 441 advisories, including one critical, 69 high, 952 medium and 70 low. Comparison with [50523654266](https://github.com/wetlabs-dev/AxilDB/actions/runs/50523654266) showed no additions or removals by advisory, component, version, severity, fixed version and multiplicity. Both are candidate scans. The paired runtime comparison above uses the last reported production source revision rebuilt with refreshed packages. Neither comparison establishes the full installed host inventory.

The critical match is CVE-2025-68121 in the Go standard library embedded in PostgreSQL’s `usr/local/bin/gosu`. The direct PostgreSQL report has 85 matches. The tunnel has 42, including 11 high package matches across nine high advisory IDs. The proxy has three and the documentation image has 961. These overlap. The direct runner, worker and backup reports have zero findings. The builder, tagged `axildb-security-worker:ci`, has 25. The native reports, image metadata and SBOMs are retained locally in `security-artifacts/workflow-linux-50526406027.tar.gz`. No finding was suppressed or accepted.

**Hold promotion.** Complete the paired rehearsal after restoring the local reserve. Before publishing, compare the actual host revision, installed controller and bridge digests, privilege configuration and image digests with the reviewed candidate. Follow the controlled maintenance section in design.md if the installed updater lacks support. Review the protected historical inventory, reconcile any unexpected records and verify current recovery coverage. Resolve the raw findings or obtain a documented, current, image-specific owner decision. Do not rely on the prior tunnel exception. Repeat affected validation for changed images. This branch does not authorize a production update.

### Corrected live baseline, archive verification and controller preparation

Owner-supplied read-only evidence and public readiness agree on `a06d2c1bb892ec3596aca3c267992ff26d0c073b`. This supersedes the earlier c4159b1 baseline. The owner reported a live release with 153 migration-owned tables, no pending jobs or migration hold and 53 GiB free. All reported containers were running without restarts or OOM kills. These are point-in-time observations. The host check did not expose record text or credentials and did not verify a recovery copy.

The six built-in templates include no custom templates, archived templates or enabled triggers. There is one cancelled four-step run and no active or interrupted run. The aggregate check found no incomplete step with recorded effects. This does not imply that no physical care occurred. The cancelled run stays in the protected archive. No active-run disposition is needed on this evidence. The dedicated fixture at `66eb1ca` recreated these counts with synthetic records, compared the archived rows before and after the controller migration and verified zero new enrollments, care facts or events. The independent active and interrupted fixture still passed.

The installed handler, bridge, schema, grants and unit digests were compared against saved artifacts and Git history. Initial installation would be inappropriate. The verified secure rebuild controller lacks the Workflow support module and SQL. The package described in design.md preserves cache cleanup, pins the host-specific controller, updates the recovery role template and supplies the missing migration and cadence files. It refuses other baselines. No installer has been run on the VM.

A focused independent maintenance review found stopped-service rollback and file durability gaps. Commit `2424d17` addresses both. Seven isolated Linux controller tests passed. The packaged entry point was exercised in an isolated container with the recorded original file versions and synthetic state, including a real directory exchange, failure recovery, stopped rollback on both sides of the exchange, reinstall, denied confirmation, queued jobs, hold and changed schema. Systemd, host identity, readiness and database command responses were simulated. The actual database migration was tested separately. The combined controller also passed 16 web and cleanup tests and two rebuild tests. The tests used the retained bridge from the reviewed security package. Unrelated workspace edits were left out.

### Baseline security comparison

Compared the retained native assessment of `a06d2c1` (December 17 advisory database) with `09cee06` (December 19). Direct application, worker and backup reports were empty in both builds. The builder had the same 25 matches. These rebuilt IDs differ from the installed application images. The live database and tunnel digests match the native reports. The unchanged PostgreSQL image went from 76 to 85 matches, with three additional advisory IDs each affecting three BusyBox packages. The additional high ID was CVE-2026-124747. The tunnel retained 42 matches, with two ratings changing from unknown to medium between these assessments. Its earlier exception register still understates current high severity matches. The documentation image went from 872 to 961 matches, with no additional high or critical matches. The rebuilt proxy retained three matches. The installed proxy digest matches the December 13 closeout inventory, which also recorded three, but differs from the CI rebuild. A current scan of that installed digest is still outstanding.

The earlier review against `c4159b1` passed preflight on the hosted runner and stopped when its unprivileged account could not read a protected backup. No permissions were relaxed. That result does not validate the current baseline.

### Read-only host confirmation

SSH as the ordinary operator confirmed the public revision, active agent, listening owner-only socket and 54 GiB free. The host web release, bridge, Phase II module, update socket, handler and agent override hashes matched the submitted inventory. The root-owned Buildx override uses a separate mode 0700 runtime directory per instance. The effective handler retains strict system protection, read-only home, private temporary storage and no new privileges. Using an owner-configured sudo rule restricted to the checksum command, the protected role template also matched the expected digest `ea0303341187962768ec7551fd1cd1554fdeef35d66098aaef4301bb9561e1d3`. Private state checks rely on the owner’s report. No root shell, package transfer, controller exchange or deployment occurred.

### Native assessment against the confirmed release

[Run 50530282580](https://github.com/wetlabs-dev/AxilDB/actions/runs/50530282580) passed the native amd64 build and disposable runtime checks. The assessment completed with no scanner errors and failed the security policy. All eight image reports and component inventories were present. The December 19 assessment at `25ae20c` reproduced all 1,092 normalized matches across 441 advisory IDs, including one critical and 69 high. Comparison to run 50526406027 showed no changes by advisory, component, version, severity and fix. See the preceding baseline comparison for the differences from December 17. The private evidence archive is `security-artifacts/workflow-linux-50530282580.tar.gz`. Preserve the raw gate. No new risk decision has been made.

### Final paired rehearsal and release hold

[Native paired job 155915013348](https://github.com/wetlabs-dev/AxilDB/actions/runs/50530282580/job/155915013348) passed from `a06d2c1bb892ec3596aca3c267992ff26d0c073b` to `22b48140c23663c1a9b999fe248e41aef26b3baa` on isolated Linux amd64. This resolves the earlier disk and backup access test limitations. Preflight saw 153 tables and one migration. After backup recovery, migration and image rollback, it saw 163 tables and zero pending migrations. Retry succeeded without repeating the migration. Subsequent branch changes through `66eb1ca` only affect the maintenance package and test harnesses. The temporary dispatch change was reverted.

All six rebuilt images had zero raw matches. Independent artifact checks verified the amd64 image IDs, scan counts and SHA-256 digests of the six reports and six component inventories. All had BusyBox 1.37.0-r35 and both backup images had sqlite-libs 3.54.1-r1. The retained archive is `security-artifacts/workflow-pair-50530282580.tar.gz`. The rebuild does not establish the contents of running images.

**Do not promote yet.** Remote main and observed production remain at `a06d2c1`. Resolve or formally disposition the broader assessment, including the current tunnel severity change and installed proxy evidence. The original updater cannot deliver the schema. Verify a fresh protected recovery point and obtain separate approval before the controller maintenance described in design.md. Confirm the installed controller through authenticated discovery, then repeat release checks on the approved target before authorizing publication or production changes. Keep the database ownership, worker permissions, backup verification and scan guards in place.

### Installed proxy and remaining security decisions, December 19

This closes the installed proxy evidence gap above. A read-only export by immutable image digest matched the reported production OCI index `sha256:2a7de8f9e32351d512041c76daddc545044051bc8b08dd67922bfa6115204bcd`. The Linux amd64 manifest, configuration and seven layer hashes were verified against the index. Trivy identified configuration `sha256:7ec1a8e1da27eacbc7985960c6e71c881b531956922d47eb6259d3353f94dbc6`. Direct and CycloneDX scans using the December 19 database agreed on all 18 matches, including versions, severity and listed fixes.

| Installed proxy | High | Medium | Low | Required disposition |
| --- | ---: | ---: | ---: | --- |
| busybox, busybox-binsh and ssl_client 1.37.0-r32 | 6 | 6 | 3 | The scanner lists fixes through 1.37.0-r35 for CVE-2026-124747, CVE-2026-38754, CVE-2026-38753, CVE-2026-38755 and CVE-2025-60876. Review a separately rebuilt proxy, verify routing and rollback, and rescan the exact replacement before any authorized maintenance. |
| go-jose/v3 v3.0.5 | 1 | 2 | 0 | CVE-2026-116587, CVE-2026-116585 and CVE-2026-116586 remain in both installed and rebuilt Caddy. No fix was listed in the report. |

These installed findings are separate from the native assessment. Do not add the two totals. The application updater leaves the proxy unchanged. No live image or service was modified.

| Native assessment scope | Critical | High | Evidence and decision needed |
| --- | ---: | ---: | --- |
| PostgreSQL | 1 | 34 | The Go runtime in gosu accounts for 31, including CVE-2025-68121. The other four are BusyBox packages and krb5-libs. Review a patched database image separately with restore and ownership checks. |
| Tunnel | 0 | 11 | Eight matches previously unknown are now high in x/net and the Go runtime. The six affected IDs are CVE-2026-97044, CVE-2026-97047 through CVE-2026-97050 and CVE-2026-97053. Review the updated exposure before relying on any prior decision. |
| Rebuilt proxy | 0 | 1 | The go-jose finding above remains. |
| Source, builder and documentation | 0 | 21 | These are shared tar 7.5.24 matches from the bundled npm toolchain. Counted once. Test npm compatibility before any major version substitution. |
| Documentation only | 0 | 2 | CVE-2025-3887 affects two GStreamer packages. Keep the optional image outside production. |

Of the 70 native high or critical rows, 67 matched the December 17 baseline by advisory, package, version and severity. Three additional high rows are CVE-2026-124747 on the unchanged database image. The private comparison is `security-artifacts/workflow-decisions-20261219.csv`. The proxy reports and component inventory are in `security-artifacts/workflow-proxy-20261219.tar.gz` with SHA-256 `00b498df47e5f32789f42579a70f38b091ffaefff1cffcfd5bfca54747724c14`. This analysis does not establish exploitability, approve exceptions or authorize changes. The broader release hold remains in effect.

### Live controller prerequisite review

On December 19 the owner reported a Hyper-V checkpoint at 3:02:37 PM and confirmed that a protected recovery copy covering the current VM data and configuration was verified and available. The owner separately authorized controller installation and verification only. This does not authorize publication to main, application deployment or security exceptions. The staged package and its root-private copy both passed the SHA-256 check against `e4784a52bf1ef919be1b211b9186a518d9f14b32a904f4d5b1977f444c7f87d5`. The operator ran the isolated `review` command on web-axildb and reported `Controller prerequisites checked. No changes made.`

This verified the original controller, service files, guard, idle state, disk reserve, migration ownership of all 153 tables, absence of the protocol schema and authenticated readiness at the time of review. The package also reconstructed and checked the replacement controller with cache cleanup in memory. Review does not test recovery media, install the controller, run a migration or accept any security findings. Installation repeats the live checks under lock.

### Controller installed and checked

The owner reported a successful controller exchange. Authenticated discovery returned `a06d2c1bb892ec3596aca3c267992ff26d0c073b` and `eligible update False`, as expected while main and the running application match. An independent SSH check found the agent and socket active, socket mode 0600 owned by axildb-deploy and the same revision ready at the public endpoint.

The active release handler, bridge, Phase II module, Workflow module and cadence SQL matched the reviewed hashes. The original handler remained in the root-owned rollback directory with its pre-exchange digest. The exchange checks the protected SQL files against its manifest. A separate unprivileged repeat of the role-template checksum required interactive sudo and did not run. No application update, schema change or role change was performed.

The earlier controller blocker is resolved. Keep the broader security hold. After a separate decision on the findings and authorization to publish, check the exact approved revision in Application Updates, review the migration and repeat preflight. Do not start deployment without separate approval.

### Targeted security branch, December 19

[Native evidence and image inventory](../security/workflow-candidates.md#native-validation-and-decision) cover the separate security candidate at `8fd55c3`. Both PostgreSQL rehearsals and application builds passed. All eight candidate images had zero critical or high package matches. Raw security checks remain red. The operator requested that the release remain on hold. The changed build inputs are outside the installed web controller’s approval. A paired rehearsal using an approved security build procedure remains necessary before publishing those inputs. The installed database, proxy, tunnel and application were unchanged by this work.

A clean snapshot of the feature at `5ed32da` passed the repository lint command for 169 changed TypeScript files using the temporary Next configuration described above, with two image-performance warnings. Integration lint, security unit tests, type checks and typography checks also passed during security preparation. No lint configuration was added to the application.

### Security controller review

- [x] Independent read-only review of `d016eb6..cc50838` found no blocking defect. Guard tests rejected unapproved ancestry, modified build inputs and an unexpected symbolic link. The installed controller still rejects this security branch. Offline discovery with the proposed handler and retained cache cleanup passed from `a06d2c1` to `1607195`, which has the same tree as `cc50838`.
- [x] Package SHA-256 `86c8c6ea999aa264ca534a813c80ed96adebcddb66c67a5d95ea013cdd2580ad`. An isolated Linux container exercised package review, exchange, stopped-service rollback, repeated rollback and reinstall with a reconstructed controller tree. Pending jobs, a migration hold, declined confirmation and a changed rollback schema blocked the corresponding operations. The fixture simulated systemd, database probes and host identity. Live exchange remains untested for this package.
- [x] [Native paired rehearsal](https://github.com/wetlabs-dev/AxilDB/actions/runs/50539487493/job/155943841513) used the reviewed controller at `cc50838` and the `a06d2c1` baseline. The first run lacked the pinned PostgreSQL image on its independent runner. The corrected job preloaded it before the no-pull rehearsal. Backup, isolated restore, 153-to-163-table migration, application rollback and forward retry passed. The retry retained the restored database, legacy inventory and OAuth state without rerunning the migration.
- [x] Verified the six amd64 image IDs, report and SBOM hashes and zero package matches for both releases. Private evidence under `security-artifacts/` includes `workflow-pair-50539487493.tar.gz` (SHA-256 `426001fe97d16fda7c8aea29b2586d390ffc94c656a5e1af64a26bc905676ff2`) and `workflow-security-50539487493.tar.gz` (SHA-256 `643d1604fa80497f1fd415e15aeea982fd162573c4ae7af83a8931c7a8ffe982`).
- [ ] [Wider assessment](https://github.com/wetlabs-dev/AxilDB/actions/runs/50539487493/job/155943841723) remains red. At dispatch commit `cc2299a`, candidate images had zero critical or high matches, 868 medium and 56 low. All three npm audits returned zero. The same 25 previously reviewed secret locations triggered the candidate gate. The separate comparison with baseline database and tunnel pins still had one critical and 45 high matches. The installed proxy’s seven high matches were assessed separately. Neither scanner reported execution errors. No findings were suppressed or accepted.
- [ ] Keep the owner’s hold. Infrastructure replacement, host verification of the proposed security package, disposition of remaining findings, promotion and deployment are separate decisions. The standard assessment was restored at `64dd0f2` with the exact tree of `cc50838`. Preserve its pinned ancestry. See the [maintenance sequence](design.md#security-controller-candidate-after-the-first-exchange).

### Database recovery compatibility

- [x] GitHub’s 23 open Dependabot alerts on main concerned 22 advisory IDs for `tar` in the build tool manifest and lockfile. Main pins 7.5.24. All returned affected ranges end below 8.0.0 or 8.0.2. The candidate’s dependency, override and only locked toolchain copy select 8.1.10. The repository still reports alerts while main is unchanged. No alerts were dismissed.
- [x] The independent reviewer identified obsolete defaults in the standalone recovery check. The revised check verifies terminal web state, installed revision and migration history. Four assurance tests passed, including wrong image, architecture, unresolved journal, migration hold, changed history and rollback to the earlier application with 163 tables. The reviewer confirmed the correction.
- [x] The `e584e88` security controller package supersedes the uninstalled `cc50838` candidate. SHA-256 `7ccd45ab1279029b1a6ff48c1a4a2091e6e72c7a1e255f8b32ea07155f14c140`. The new `assurance.py` SHA-256 is `13460f5a5857d29f8c83f711a24d91b539e9400ebee81c96c74b0101c347563c`. An isolated Linux exchange with simulated host checks restored both original files, including the original assurance digest, then reinstalled successfully.
- [x] [Paired native Linux rehearsal](https://github.com/wetlabs-dev/AxilDB/actions/runs/50541539780/job/155950290712) pinned `e584e88` from dispatch `c70c4c7`. Both database images passed backup, restore, 153-to-163 migration, application rollback and forward retry without repeating the migration. The second source alone used the replacement. Its recovery ID `sha256:41d67c7903a9a4793751ea405f82319383076b3d3973d0f90aef5f6920b407c9` matched the direct scan and SBOM. The inventory included su-exec and excluded gosu. All six application and recovery reports and the replacement database report showed zero package matches. These IDs identify disposable builds only.
- [x] Archived the scan and SBOM evidence privately. SHA-256 for `workflow-pair-50541539780.tar.gz` is `4388423a80bcce4e78fe9a6cea52bbdbee1d818293687f2f399473f7d29724a6`. SHA-256 for `workflow-security-50541539780.tar.gz` is `c5b88db589b9b2517ec50985735eb5230a67a8fd197a2fd635728d7b294d2496`. Standard assessment configuration restored at `7e9003b` with the exact tree of `e584e88`.
- [ ] [Full assessment](https://github.com/wetlabs-dev/AxilDB/actions/runs/50541539780/job/155950290285) still failed. The candidate’s 868 medium and 56 low matches and 25 previously reviewed secret locations were unchanged. All three npm audits reported zero, with no scanner execution failures. The comparison using baseline database and tunnel pins still had one critical and 45 high matches. Keep the release hold. Live infrastructure maintenance, controller exchange, owner review, final release approval and web deployment remain separate from these tests.

### Production prerequisite review for the security controller

- [x] The owner reported that the protected copy of `security-controller-e584e88.pyz` passed its checksum and returned `Controller prerequisites checked. No changes made.` The review verified the live `a06d2c1` baseline, original 153-table ownership, absence of the protocol migration, idle release state, installed files, service configuration and authenticated readiness. It reconstructed the proposed handler in memory with the retained cleanup extension.
- [x] The owner separately authorized controller installation and verification only and confirmed current recovery coverage. On December 19 at 21:51:18 UTC the VM restarted the updater. Independent SSH verification matched the approved handler and assurance module digests in the active directory and both prior digests in the retained exchange directory. The service reported success with zero automatic restarts, running as axildb-deploy. The socket was active with mode 0600 and the expected owner.
- [x] A single readiness request returned HTTP 503 while the original files were still active. The immediate retry succeeded before the exchange. Four post-exchange responses reported ready at the unchanged revision `a06d2c1`. No cause was established for the transient response.
- [x] The owner supplied the successful exchange and authenticated discovery results. Both active and retained file pairs passed verification. Discovery reported current revision `a06d2c1bb892ec3596aca3c267992ff26d0c073b` and `eligible update False`, consistent with remote main. Public readiness reported the same revision. No application deployment started.
- [ ] The release hold remains in effect. Database, proxy and tunnel replacement, scanner disposition, promotion and application deployment require separate decisions.

### Owner-operated infrastructure preparation

- [x] The [VM procedure](infrastructure-maintenance.md) uses the separate maintenance tool at `af5c87b59d39972eed5ddda04e602724c839cf02` (tool SHA-256 `fb2019428842ef670a2933574280101abe7b5ac117296e25838123fdd7d17491`). The owner commands are outside the web deployment path. Read-only SSH matched all ten installed module hashes, both active updater units, 54 GiB available and public readiness at the original release. Verified all three download checksums. The script loaded in an isolated Linux replica and rejected missing host state.
- [x] [Native Linux validation](https://github.com/wetlabs-dev/AxilDB/actions/runs/50545698934/job/155963352086) at dispatch `e40ddd3` passed seven safety tests, fresh and existing-volume PostgreSQL startup, dump restore, same-volume reversal with intervening data, Caddy exchange and rollback, local HTTPS routes, both tunnel binaries, forward and reverse Compose token configuration and restricted role recovery. The exchange fixture uses synthetic writers and a real dump. The separate Phase II rehearsal covers application workers and isolated recovery. Neither uses a live token or certificate. The two superseded dispatches were cancelled and provide no passing evidence. The final standard workflow was restored at `bc7966a`.
- [x] Independent review prompted tighter command, volume, rollback image identity and manual backup checks. The reviewer found no remaining preparation blocker. Explicit null Compose defaults are accepted while user-supplied database start commands are refused. An interrupted initial exchange and a later unrecoverable server outage have distinct procedures.
- [x] Verified direct scan IDs against SBOMs. PostgreSQL `sha256:7ab904216f21db7b48acee0e1599dc85463810c374c0182daea8406f3b78ba94` and Caddy `sha256:86475962117806c5a19ba629ce3f142a9b9b91e4b32c1ecf0bbb8619a71ffead` each had zero matches. Tunnel `sha256:1984c699f48667554b8249e4f4953bf3d217ec20a9f6974a3770fb79712087e4` retained five medium and eight low matches. The broader comparison retained one critical and 45 high matches on the old database and tunnel. It used a rebuilt proxy. The full candidate inventory retained 868 medium and 56 low matches including documentation. Both assessments returned failure with the same 25 flagged source locations and no scanner execution errors. Private archive `workflow-security-50545698934.tar.gz` SHA-256 `a0c4c9f0794a438e545db872bfbb2a14c7aee5fe988a49294bbd30704f5456bb`.
- [ ] VM preparation, review of actual built images and residual findings, current recovery confirmation, individual service approvals, live routing, authenticated sign-in, worker outcomes and post-exchange restore evidence remain outstanding. No release exception, merge or production change was made during this preparation.

### Remaining advisory review for the infrastructure window

- [x] Compared the direct and SBOM scan multisets for each of the eight images in native run `50545698934`. They agree on advisory ID, package, installed version, severity and reported fix. All 924 candidate matches (311 advisory IDs) also agree with run `50536248562` on those fields and KEV status. The documentation image accounts for 911 matches and Cloudflared for 13. No fixed version was reported and none matched catalog `2026.12.18`. These are dated results. The candidate remains subject to the VM scan.
- [x] Compared all 25 candidate secret flags with the earlier manual review at run `50536248562`. After removing only the randomized checkout prefix, every rule, repository path, line range and actual flagged source line matched in the two Git trees. The raw gate remains red. No rule or result was suppressed.
- [x] Exported the pinned Cloudflared `2026.12.2` image locally with Docker’s Linux amd64 platform selection, without starting a tunnel. Verified platform manifest `sha256:dc11db6ef602e6817b15649c3273ed7f468119fbe90d2879bcac2d2b5b52cf8a`, its config and all 18 layer hashes. The entrypoint binary at `/usr/local/bin/cloudflared` has SHA-256 `14fdecb4dd737b4cc95995a8bce911823110580d75b4c2ee0fa0fa637ff799dd`. Its x86-64 ELF headers contain neither PT_INTERP nor PT_DYNAMIC. The Go build metadata records `CGO_ENABLED=0`. The executable therefore has no startup dynamic dependency on the flagged Debian libc6 (11 matches) or libssl3t64 (2 matches). Both packages remain in the filesystem. This limits evidence of exposure through routine startup and does not rule out other uses.
- [ ] Keep the release hold. Compare the actual VM digest and findings against the reviewed inventory before any exchange. Only the owner can accept residual risk. No exception, VM exchange, promotion or production deployment occurred in this review.

### Production preparation evidence for the infrastructure window

- [x] Owner-supplied VM output showed both maintenance tool checksums passed, the application and all workers running with zero restarts before and after preparation, and a terminal preparation summary followed by `prepared []`. No service exchange was reported. The review remains valid for at most 24 hours from preparation.
- [x] The VM reported zero raw matches for PostgreSQL `sha256:01c4ca50d3d2f99e32d209e11bd6692bb961d513fe54b8c78fdabdf48fe6a3f9` and Caddy `sha256:5b1f98ec18b9bf827c34b6863f1136ac3f52648bda80be9ee3a20af31cad1605`. These VM builds have distinct IDs from the native rehearsal. Compared the reported tunnel digest and all 13 rows with the archived native image 7 report from run `50545698934`. Advisory IDs, components, versions, severity and absence of reported fixes agree exactly. Five medium and eight low findings remain.
- [ ] Confirm fresh recovery coverage and downtime approval before the database exchange. Verify the isolated restore and application behavior before moving on to Caddy. Require a separate owner decision on the tunnel findings and verify external access after any routing change. The release hold remains in effect.

### PostgreSQL exchange on December 19

- [x] The owner provided a current checkpoint reference and confirmed the database interruption. The online, stopped-writer and post-exchange restores passed the isolated database, role, signing state, media and internal readiness checks. Each counted 186 uploads and zero labels.
- [x] The operator transcript showed the prepared database image `sha256:01c4ca50d3d2f99e32d209e11bd6692bb961d513fe54b8c78fdabdf48fe6a3f9` active, status `live db ['db']`, zero reported restarts across all eight services, public readiness at `a06d2c1`, discovery verified and 49 GiB free. No application revision change.
- [ ] Confirm fresh MFA login, existing media and successful worker jobs since startup at 22:29 UTC. Check recovery coverage before the separately authorized Caddy exchange. Tunnel review, authenticated routing checks and release approval remain open.

### Caddy exchange on December 19

- [x] Owner supplied the recovery reference and confirmed Caddy replacement. The maintenance tool verified the exchange and reported `live caddy ['db', 'caddy']`. The subsequent isolated restore passed database, role, signing state, media and internal readiness checks with 186 uploads and zero labels. Independent public HTTPS checks returned ready at `a06d2c1` and the expected OAuth issuer `https://app.axildb.com`.
- [ ] Confirm authenticated use, recent successful worker activity, media, an existing exhibit QR code and the ChatGPT connection. Tunnel replacement needs a separate owner decision on the 13 reviewed matches, current recovery coverage and an interruption window. No exception or release approval is inferred from the Caddy exchange.

### Cloudflare Tunnel exchange on December 19

- [x] The owner explicitly accepted the 13 reviewed matches for seven days and confirmed recovery and downtime. The operator transcript reports all three replacements live. Cloudflared 2026.12.2 at `sha256:1984c699f48667554b8249e4f4953bf3d217ec20a9f6974a3770fb79712087e4` was running with zero restarts. The post-maintenance isolated restore passed database, role, signing state, media and readiness checks with 186 uploads and zero labels.
- [x] The owner confirmed continued application access. Independent external checks confirmed public readiness at `a06d2c1`, OAuth issuer `https://app.axildb.com` and a successful authenticated MCP current-user read. No user identifier was retained.
- [ ] The operator’s temporary decision expires **2026-12-26 22:34:11 UTC**. Rescan before expiry and reassess earlier if exposure, fixes or known exploitation change. Scope is limited to the above digest and these exact Debian packages. The static linkage evidence above limits expected exposure. It does not remove the packages. No findings were suppressed and there is no automatic renewal.
  - libc6 `2.41-12+deb13u6` medium — CVE-2026-145112, CVE-2026-146837, CVE-2026-146838, CVE-2026-148716.
  - libc6 `2.41-12+deb13u6` low — CVE-2010-4756, CVE-2018-20796, CVE-2019-1010022, CVE-2019-1010023, CVE-2019-1010024, CVE-2019-1010025, CVE-2019-9192.
  - libssl3t64 `3.5.10-1~deb13u1` medium — CVE-2026-95690. Low — CVE-2026-121481.
- [ ] Confirm a fresh MFA login, media, an existing exhibit QR code, recent worker outcomes and sustained routing. The owner’s release hold remains independent of the tunnel decision. No merge or Workflow deployment was authorized.

### Web release decision

The owner authorized publication to main for a web update, confirmed MFA, existing photos, apparent worker operation and a new checkpoint. There are no active public exhibits, so a live existing exhibit QR check was unavailable. The isolated exhibit checks above remain the evidence for that path. Production deployment is a separate operator action.

- The candidate descends from baseline `a06d2c1` and feature `5ed32da`. The application, schemas, build recipes and web controller match the paired native rehearsal at `e584e88`. Later changes are operator infrastructure tooling, its tests and documentation. Local uncommitted cleanup work is excluded.
- All 90 deployment tests passed across the two platforms. The private socket test needed local socket permission. The Linux-only exchange and failed-probe recovery test passed in an isolated container. All four security policy tests passed with Node 22.24.0. The previously documented lint limits remain.
- The six paired native reports and SBOM hashes were verified again against the inventory. All six direct scans matched the recorded image IDs and had zero findings. The wider CI assessment remains red. Its candidate secret flags matched the 25 reviewed source locations. The documentation image accounts for 911 medium or low matches outside the production runtime. The remaining 13 are the tunnel findings covered only until 2026-12-26 22:34:11 UTC. The comparison includes the superseded infrastructure. No scanner rule was changed or finding suppressed. Reassess the tunnel before expiry.
- In **Server Management → Application Updates**, check for updates and match the target to the published release commit. Run preflight. The last inventory showed six templates, one cancelled run, four steps, no active runs and no interrupted steps. Investigate differences before approval. Expect one longitudinal protocol migration on the original 153-table baseline. Confirm recovery coverage and downtime before approving. Stop on unexpected grants, failed checks or a changed target.
- After the update, verify the target revision, worker results, protected checklist history, Workflows, Care Queue, photos, MFA and MCP. See [recovery procedures](design.md#release-and-recovery-checks) for a failed or interrupted update. The exact VM build and restored rehearsal run inside the updater. Offline validation does not substitute for them.

### Production deployment confirmation

- [x] The owner reported successful deployment through Application Updates and verified Botanical and Treatment protocols in Workflows and normal Care Queue operation. The public readiness endpoint independently returned ready at `4f90858a9c1e3ce170bbf5442a1e0798418fc4a2`, identical to GitHub main. An authenticated MCP current-user read succeeded after deployment. No application records were modified for this check.
- [x] The deployed requirements document matches the original assignment digest. The checklist covers all 76 sections and 14 scenarios. No existing live exhibit was available for a QR check. The prior isolated exhibit results remain the evidence for that case. No new physical care or treatment was performed for validation.
- [ ] The separate tunnel decision still expires at 2026-12-26 22:34:11 UTC. Reassess before that deadline. This deployment does not extend the decision.
