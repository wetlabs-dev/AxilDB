# AxilDB — Comprehensive Workflow Redesign: Longitudinal Botanical Protocols and Treatment Orchestration

Read and retain this complete assignment. Do not begin implementation until I establish the associated Goal.

## 1. Primary objective

Fundamentally redesign AxilDB's existing Greenhouse Workflows feature into a persistent, accession-centric system for managing longitudinal botanical processes.

The existing implementation focuses on manually initiated, short-lived operational checklists. This is no longer the intended product direction.

The revised feature must allow users to define reusable, parameterized botanical protocols, enroll individual plants or groups of plants, coordinate activities over extended periods, temporarily influence husbandry configuration, evaluate readiness and outcomes, and track each accession's progression through a process.

The feature must be suitable for processes lasting days, weeks, months, or longer, including processes whose completion depends on observed botanical outcomes rather than fixed elapsed time.

Representative use cases include:

- Tissue culture acclimatization.
- Bare-root plant establishment.
- Propagation establishment.
- Seed germination and seedling development.
- Plant rehabilitation.
- Gradual environmental acclimatization.
- Longitudinal quarantine.
- Dormancy preparation and recovery.
- Multi-application treatment regimens.
- Extended botanical monitoring and evaluation.

The feature is not intended to be a generic automation platform, a short-lived checklist runner, or an alternative interface for performing ordinary care activities.

Implement the complete revised feature, including the underlying architecture, database changes, scheduling, domain integrations, user interfaces, authorization, REST and MCP coverage, migration, testing, documentation, and operational readiness.

Do not stop after implementing a scaffold, visual prototype, architectural proposal, or partially functional engine.

## 2. Authoritative product direction

This assignment supersedes the original product direction of Greenhouse Workflows and the future-direction recommendations in the December 17, 2026 Workflow assessment.

The assessment remains authoritative evidence of the implementation examined at that time, its architecture, existing behavior, and identified defects. Its recommendations to retain a predominantly staff-led checklist system do not represent the new desired product direction.

The new product definition is:

> AxilDB Workflows provide reusable, parameterized, longitudinal botanical management protocols that can be assigned to individual accessions or groups of accessions. Workflows coordinate timed stages, recurring obligations, temporary husbandry configurations, physical actions, evaluations, and conditional progression. They integrate with existing care schedules, treatment records, task management, and accession histories to maintain accurate individual progress until a defined outcome is achieved.

Retain Workflows as the primary feature name. Use protocol to describe a reusable botanical process where appropriate.

Do not preserve existing design decisions solely because they have already been implemented.

## 3. Repository baseline and discovery

Work in the existing AxilDB repository, `wetlabs-dev/AxilDB`.

The December 17, 2026 assessment examined repository baseline:

`2b31a94082ee7d8a222154dbf93089481d2c6994`

The assessment also examined working-tree changes involving integrations, treatment plans, and reminders.

This is a historical assessment baseline, not an instruction to reset the repository to that revision.

Before implementation:

1. Determine the actual current branch, commit, working-tree state, remote main revision, and applicable repository instructions.
2. Locate the Greenhouse Workflows assessment, if retained in the repository.
3. Inspect current Workflow, treatment plan, care cadence, inspection, reminder, composite operation, domain event, authorization, REST, MCP, background worker, and deployment implementations.
4. Identify changes introduced since the assessment.
5. Identify concurrent or recently completed development affecting these domains.
6. Preserve unrelated changes and coordinate overlapping implementation work.
7. Establish an evidence-backed implementation and migration plan.
8. Maintain a persistent requirements and validation checklist throughout execution.

Relevant historical source locations include:

- `prisma/schema.prisma`
- `prisma/migrations/20260616190000_greenhouse_workflows/migration.sql`
- `lib/workflows.ts`
- `app/workflow-actions.ts`
- `app/workflows/page.tsx`
- `app/workflows/templates/[id]/page.tsx`
- `app/workflows/runs/[id]/page.tsx`
- `components/workflows/WorkflowStepBuilder.tsx`
- `app/api/photos/route.ts`
- `lib/collections.ts`
- `lib/plant-movement-service.ts`
- `lib/care-queue.ts`
- `lib/inspections.ts`
- `lib/care-cadence-service.ts`
- `lib/reminders.ts`
- `app/treatment-actions.ts`
- `lib/collection-watch.ts`
- `lib/timeline/plantTimeline.ts`
- `lib/events/event-types.ts`
- `lib/integrations/registry.ts`
- `lib/integrations/workflows.ts`
- `lib/integrations/retirement.ts`
- `lib/integrations/mcp.ts`
- `app/api/v1/[...operation]/route.ts`
- `scripts/check-workflows.ts`
- `scripts/check-quick-care-ui.mjs`
- `scripts/check-integrations-workflows.ts`
- `docs/integrations/coverage/README.md`
- `docs/integrations/workflow-implementation-report.md`
- `docs/USER_MANUAL.md`
- `README.md`

Verify actual paths and symbols rather than assuming these remain unchanged.

Pay particular attention to the unrelated use of the term workflows in integration services. Do not inadvertently replace or remove composite integration functionality while redesigning the native Workflow feature.

## 4. Mandatory remediation of assessed defects

The assessment identified the following material defects in the existing Workflow implementation:

- Public collection visibility can expose internal Workflow templates, run history, staff email addresses, assignments, and operational notes.
- Viewer requests can cause starter template creation.
- Run target membership can be replaced by submitted step targets.
- Empty target submissions can expand to all linked plants.
- Assignee membership is not consistently validated.
- Quarantine location references lack sufficient collection validation.
- Confirm-only output settings are persisted but ignored during execution.
- Generic step completion can create physical-care records without sufficiently explicit attestation.
- Interrupted requests can strand steps in `COMPLETING`.
- Partial domain effects can survive a failed step and be repeated on retry.
- Concurrent completion, skip, finish, and cancellation can produce inconsistent state.
- Collection-scope starts can silently capture zero plants.
- Descendant-location selection is broken in some launch forms.
- Some offered photo targets are rejected by the upload service.
- Movement and care paths bypass or duplicate canonical domain services.
- Workflow actions can interfere with care queue, snooze, and reminder semantics.
- Run history lacks complete immutable template revision provenance.
- Active run queries and target expansion have inadequate bounds.
- Role requirements differ between displayed controls and actual server actions.

Eliminate these defects in the revised architecture.

Do not leave exploitable legacy endpoints or routes accessible merely because the replacement interface no longer links to them.

Treat internal Workflow data as private collection operational data, regardless of whether the associated collection is publicly viewable.

## 5. Explicit feature boundaries

Establish and document four distinct product concepts.

### Workflows

Persistent, finite or outcome-driven botanical processes.

Workflows own:

- Protocol definitions.
- Versioned stages and transitions.
- Accession enrollment.
- Process-specific state.
- Progression.
- Time-based gates.
- Recurring stage obligations.
- Evaluation requirements.
- Temporary process-specific configuration.
- Process history.

### Composite operations

Bounded groups of related domain operations executed within a single request, session, or explicitly managed execution.

Composite operations own:

- Exact affected-record previews.
- Grouped mutations.
- Applicable human approvals.
- Transactional execution or durable partial execution.
- Idempotency.
- Receipts.

Composite operations do not own long-term accession progression.

A composite operation may satisfy obligations across multiple Workflow enrollments through canonical domain events.

### Routine care

Generally indefinite husbandry obligations derived from collection defaults, plant definition defaults, accession overrides, inspection profiles, temporary monitoring, and factual care history.

Routine care owns:

- Effective care configuration.
- Recurring husbandry calculations.
- Routine care occurrence identity.
- Scheduling and overdue semantics.
- Care completion.
- Care history.

Workflows may temporarily influence effective care configuration but must not create a competing routine-care scheduler.

### Treatment plans

Specialized longitudinal treatment processes.

Treatment plans own:

- Treatment-specific configuration.
- Recipe and product selection.
- Concentration and application instructions.
- Treatment safety requirements.
- Treatment-specific target selection.
- Application history.
- Treatment outcomes and follow-up.

Treatment plans use the shared Workflow engine for progression, timing, recurring obligations, and individual accession state.

Do not maintain two independent execution engines for the same treatment plan.

## 6. Workflow types and classification

Implement two first-class Workflow types.

### Botanical Workflow

A configurable longitudinal botanical protocol supporting:

- Sequential stages.
- Entry and exit actions.
- Timed gates.
- Temporary care configuration.
- Recurring obligations.
- Physical milestones.
- Observations.
- Evaluations.
- Conditional progression.
- Bounded or explicitly controlled reevaluation loops.

Provide configurable classifications such as:

- Acclimatization.
- Establishment.
- Propagation.
- Germination.
- Rehabilitation.
- Quarantine.
- Dormancy.
- Environmental transition.
- Botanical evaluation.
- Other.

Classifications are organizational metadata, not separate engines.

### Treatment Workflow

A specialized Workflow type using treatment recipes and canonical treatment application records.

Provide a purpose-built treatment editor rather than requiring users to manually construct a generic stage graph for ordinary treatment regimens.

Treatment Workflows may use the shared stage and transition model internally.

Type-specific validation must prevent invalid combinations and bypasses of treatment safety requirements.

Do not introduce arbitrary additional Workflow types without a demonstrated requirement.

## 7. Logical data architecture

Design a normalized, durable architecture consistent with existing Prisma conventions.

The following are logical entities, not mandatory database model names:

- Workflow template.
- Immutable published Workflow revision.
- Stage definition.
- Typed action definition.
- Recurring obligation definition.
- Evaluation definition.
- Transition definition.
- Parameter definition.
- Enrollment campaign or group.
- Individual accession enrollment.
- Stage execution or visit.
- Materialized actionable obligation, where necessary.
- Evaluation result.
- Transition history.
- Temporary configuration contribution.
- Domain record association.
- Execution receipt.
- Recovery or reconciliation record.

Reuse existing models where they genuinely satisfy these requirements.

Do not force reuse of the existing checklist-oriented WorkflowRun and WorkflowRunStep models if doing so would produce a confusing or fragile design.

Document:

- Ownership and cardinality.
- Lifecycle states.
- Referential integrity.
- Immutable versus mutable records.
- Collection and accession boundaries.
- Version provenance.
- Historical retention.
- Indexing and query patterns.
- Migration strategy.
- Interaction with treatment plan records.

Ensure that a group enrollment never substitutes for individual accession state.

Avoid pre-materializing an unbounded number of future obligations.

## 8. Workflow template lifecycle

Implement collection-local Workflow templates with:

- Name.
- Description.
- Workflow type.
- Category.
- Intended botanical outcome.
- Optional applicability guidance.
- Configurable parameters.
- Stages and transitions.
- Expected minimum duration, where calculable.
- Optional estimated duration.
- Required permissions or capability dependencies.
- Creator and modification attribution.
- Draft, published, and archived lifecycle.
- Revision history.
- Duplication.
- Archive and restore.
- Safe deletion of genuinely unused drafts.

A draft may be incomplete.

A published template must pass structural, semantic, parameter, domain, and safety validation.

Enrollment must reference an immutable published revision.

Editing a published template creates a new draft revision rather than modifying the definition underlying active enrollments.

Archived templates cannot receive new enrollments but remain available for historical interpretation.

Prevent concurrent edits from silently overwriting changes.

Do not automatically seed or modify templates as a side effect of a read request.

## 9. Template revisions and active enrollment migration

Active enrollments remain pinned to their original published revision.

Provide a controlled mechanism for migrating an enrollment to a newer revision.

Migration must:

- Be explicit.
- Preview the current and proposed stage mappings.
- Identify completed and outstanding obligations.
- Identify changed parameters and care configuration.
- Identify changes to timing and future milestones.
- Preserve factual records and historical progression.
- Detect incompatible stage removal or changed evaluation semantics.
- Require appropriate authorization and approval.
- Produce an auditable migration receipt.

Do not silently reset elapsed time, completed applications, stage history, or completed milestones.

If safe migration is impossible, explain the conflict and offer an appropriate supported alternative, such as continuing the original revision or ending and explicitly enrolling in a replacement protocol.

## 10. Parameterized protocols

Support typed parameters that can be defined by a template and resolved at enrollment.

Relevant parameter types include:

- Integer.
- Decimal.
- Duration.
- Date or date/time.
- Boolean.
- Enumerated choice.
- Short text.
- Structured instructions.
- Supported care activity.
- Treatment recipe.
- Supported treatment application method.
- Substrate recipe.
- Inspection profile.
- Authorized collection location.
- Other explicitly supported domain references.

Parameters must have:

- Stable identifiers.
- Human-readable labels.
- Type-specific validation.
- Optional defaults.
- Required or optional designation.
- Bounds where applicable.
- Clear units.
- Explicit resolution semantics.

Example treatment parameters:

- Treatment recipe.
- Application concentration.
- Application interval.
- Total application count.
- Follow-up interval.
- Whether outcome evaluation is required.

Example acclimatization parameters:

- Initial establishment duration.
- Initial watering interval.
- Subsequent watering interval.
- Inspection intervals.
- Ventilation stage durations.
- Readiness reevaluation interval.

Do not support arbitrary executable expressions, SQL, JavaScript, shell commands, unrestricted URLs, or unvalidated object references.

## 11. Contextual domain references

Support a restricted, typed mechanism for resolving contextual values from the enrolled accession and its plant definition.

Initial supported references should include, where present in the actual application:

- Normal effective watering cadence excluding Workflow-owned contributions.
- Applicable plant definition watering default.
- Normal effective inspection cadence.
- Applicable inspection profile.
- Recommended substrate recipe.
- Current substrate.
- Current location.
- Current accession identity.
- Selected treatment recipe and revision.

Clearly distinguish:

- A value captured at enrollment.
- A value resolved upon entering a stage.
- A value resolved immediately before a human-approved action.
- A value inherited dynamically from the normal configuration.

Do not silently substitute an arbitrary substrate, cadence, treatment concentration, or other value when the required reference is missing.

Missing required references must produce a visible blocked or attention-required state with an appropriate resolution interface.

For actions involving a resolved substrate or recipe, retain the actual resolved reference and revision used in the factual event.

## 12. Stage-based execution model

Make stages the primary organizing concept.

A stage may contain:

- Entry actions.
- Immediate milestones.
- Minimum elapsed duration.
- Recurring obligations.
- Temporary configuration contributions.
- Exit actions.
- Required evaluations.
- Conditional transitions.
- Optional informational instructions.

Stages may be instantaneous or persist over time.

Support simple linear progression as the default.

Support conditional transitions when a protocol genuinely requires them.

Do not require a user to construct a low-level execution graph for ordinary protocols.

The engine must enforce dependencies and transition eligibility server-side.

A user must not be able to complete a future stage prematurely through a manipulated request.

Stage visits must retain distinct identities so that reevaluation loops do not overwrite prior evaluations or completion history.

## 13. Supported execution primitives

Implement a small, coherent, typed set of primitives.

### Administrative action

A permitted application operation that does not assert that physical work occurred.

Examples:

- Establish a temporary care configuration.
- Assign an inspection profile contribution.
- Create an actionable obligation.
- Update an authorized administrative status.

### Physical action milestone

An action requiring a human report that physical work occurred.

Examples:

- Deflask and rinse a tissue culture plant.
- Plant in acclimatization media.
- Partially uncover a grow cup.
- Remove a humidity cover.
- Move a plant.
- Repot a plant.
- Apply a treatment.

### Wait

A time-based eligibility gate.

Elapsed time makes a transition eligible; it does not attest to a physical action.

### Recurring obligation

A finite or stage-bounded obligation recurring at a configured interval.

Examples:

- Inspect weekly during establishment.
- Evaluate root development every two weeks.
- Apply a treatment every seven days for three applications.

### Evaluation

A structured observation or human decision with typed results.

Examples:

- Ready for normal substrate: Yes, No, Uncertain.
- Root establishment: Insufficient, Developing, Established.
- Treatment outcome: Improved, Unchanged, Worsened, Unknown.

### Conditional transition

A validated transition based on an evaluation result or another explicitly supported typed condition.

### Completion

Conclude the enrollment after its required exit criteria are satisfied.

### Informational instruction

Display guidance without implying an action occurred or requiring unnecessary record creation.

Only expose primitives with actual implemented runtime semantics.

Do not repeat the legacy pattern of presenting configuration controls that have no effect on execution.

## 14. Timing semantics

Implement explicit timing anchors.

A duration may begin from:

- Enrollment activation.
- Actual stage entry.
- Actual completion of a required milestone.
- Actual treatment application.
- An explicitly selected calendar date.
- Another supported and unambiguous execution event.

Default longitudinal botanical stage timing to actual stage entry or actual milestone completion, as appropriate.

For example:

If a plant is scheduled to have its humidity cover partially removed on day 56, but the action occurs on day 60, a subsequent four-week acclimatization stage should normally begin on day 60.

Do not silently advance the next stage based on the original projected date.

Distinguish:

- Earliest eligible transition.
- Nominal due date.
- Actionable due date.
- Projected future date.
- Actual completion date.
- Actual transition date.

Use the existing application timezone conventions and ensure correct behavior across daylight-saving transitions.

Represent calendar-day durations and elapsed-hour durations explicitly where their behavior differs.

Provide deterministic clock-controlled tests.

## 15. Recurring stage obligations

Support recurrence during a stage or for a finite number of occurrences.

A recurrence definition must specify:

- Activity or obligation type.
- Initial due-date policy.
- Interval.
- Timing anchor.
- Maximum occurrence count, if applicable.
- Stage exit behavior.
- Missed occurrence policy.
- Completion requirements.
- Whether outstanding occurrences block stage exit.

Distinguish an initial application at activation followed by two weekly applications from three applications beginning one week after activation.

Avoid ambiguous wording such as every week for three weeks without showing the resulting application schedule.

Do not create duplicate care tasks where the same obligation is already represented by routine care.

Where an obligation corresponds to ordinary watering, fertilization, or inspection cadence, use effective care configuration and canonical occurrence handling.

Where it represents a protocol-specific milestone or evaluation, expose it through the unified actionable task projection.

A missed occurrence must remain distinguishable from a completed, waived, superseded, or cancelled occurrence.

Do not automatically mark missed occurrences as completed when a stage advances.

## 16. Stage transition policies

Support at least:

- Automatic transition after elapsed time when no human action or evaluation is required.
- Transition after required factual actions are recorded.
- Transition after required evaluation.
- Explicit manual transition with validated prerequisites.
- Conditional transition based on a typed result.
- Controlled return to an evaluation stage.

Automatic transitions may perform only authorized administrative effects.

Automatic transitions must never assert that a plant was watered, inspected, treated, moved, repotted, uncovered, pollinated, propagated, or otherwise physically manipulated.

A stage requiring a physical milestone must wait for an explicit report.

Allow a manager to waive or override a requirement only where the domain permits it, with a reason and audit trail.

Waiving a requirement must not create a factual event.

## 17. Evaluations and reevaluation loops

Implement structured evaluations as first-class objects.

Support:

- Required evaluation questions.
- Enumerated answers.
- Optional notes.
- Relevant measurements where supported.
- Optional or required photographic evidence.
- Linked observations and existing botanical records.
- Evaluation date.
- Evaluator attribution.
- Explicit uncertainty.

A template may route an evaluation to different stages based on its result.

For example:

- Yes: proceed to final repotting.
- No: wait seven days and evaluate again.
- Uncertain: remain in evaluation-required state or follow a configured reassessment path.

Support time-delayed reevaluation loops without permitting unbounded immediate execution.

Validate that every loop has an appropriate human or time-based gate.

Provide warnings for potentially indefinite protocols and allow explicit owner-configured escalation or review thresholds.

Do not fabricate a completion percentage or expected end date for an outcome-dependent process.

## 18. Enrollment campaigns and individual accession state

Allow a user to enroll one accession or an explicitly selected group of accessions in a published Workflow revision.

An enrollment campaign may share:

- Template revision.
- Parameter defaults.
- Enrollment date.
- Treatment recipe.
- Assignment.
- Operational notes.
- Campaign-level reporting.

Every accession must retain independent:

- Current stage.
- Stage entry date.
- Stage visit history.
- Actual completed actions.
- Outstanding obligations.
- Evaluation results.
- Treatment application count.
- Temporary configuration.
- Pause or cancellation state.
- Completion outcome.
- Domain record associations.

Do not use one shared stage counter for all plants in a campaign.

A group of 68 plants may have 67 completed applications and one outstanding application. The system must represent that accurately.

## 19. Enrollment target selection

Provide a centralized enrollment interface accessible from Workflows and contextual accession detail.

Support selection by:

- Individual accession.
- Explicit multi-selection.
- Collection location.
- Location and descendants.
- Supported plant definition filters.
- Supported tags or collection filters.
- Other existing bounded selection mechanisms.

Selection by location or filter is a convenience for producing an exact accession set.

It must not imply continuously changing membership.

Freeze the resolved target set during enrollment preview.

Show:

- Exact count.
- Selected accessions.
- Excluded accessions and reasons.
- Existing enrollments.
- Potential configuration conflicts.
- Missing required references.
- Estimated obligations and workload.
- Applicable parameters.

Do not allow silent empty selection, partial resolution, or fallback expansion.

Dynamic future enrollment based on arbitrary collection events is outside the initial scope.

Provide explicit addition of new accessions to an existing campaign when appropriate, with independent enrollment dates and state.

## 20. Enrollment lifecycle

Implement a clear state model covering the equivalent of:

- Pending activation.
- Active.
- Waiting.
- Action required.
- Evaluation required.
- Blocked.
- Paused.
- Completed.
- Cancelled.

Avoid redundant persisted states when they can be derived reliably from canonical execution state.

Support:

- Start.
- Pause.
- Resume.
- Cancel.
- Review blocked state.
- Resolve supported conflicts.
- Retry recoverable administrative execution.
- Inspect history.
- Complete when valid criteria are met.

Define legal state transitions and enforce them atomically.

Cancellation must preserve actual botanical records and prior progression.

Pausing must have explicit semantics for elapsed time, due dates, recurrence, and temporary configuration.

Do not silently shift treatment schedules when pausing a treatment plan.

Provide a resume preview showing overdue obligations, proposed timing adjustments, and any configuration changes.

## 21. Enrollment assignment and responsibility

Allow optional assignment to eligible collection members.

Validate active membership and applicable role.

Distinguish:

- Protocol creator.
- Enrollment initiator.
- Responsible assignee.
- Person who performed an action.
- Person who recorded an observation.
- Person who approved a consequential mutation.
- Worker execution identity.

Assignment must not grant additional privileges.

Assignment should primarily coordinate responsibility, unless the application already has a deliberate enforced assignment policy.

Allow authorized reassignment with an audit trail.

Do not expose staff email addresses or other personal information unnecessarily.

## 22. Concurrent Workflows

Allow multiple active Workflows on an accession.

For example:

- Tissue culture acclimatization.
- Fungus gnat treatment.
- Plant rehabilitation monitoring.

Prevent accidental duplicate enrollment in the same active protocol unless explicitly supported and justified.

Detect incompatible temporary configuration requirements and overlapping exclusive actions.

Distinguish:

- Compatible obligations.
- Identical obligations that can share one factual completion.
- Conflicting care configuration.
- Conflicting treatment instructions.
- Incompatible state transitions.
- Conflicting substrate or environmental requirements.

Do not silently resolve conflicting watering intervals by selecting the shortest, longest, or most recently written interval.

Provide an explicit conflict review and resolution interface.

Allow compatible monitoring requirements to combine using an established, documented domain-specific policy where that policy is safe and understandable.

## 23. Temporary husbandry configuration

Implement Workflow-owned temporary configuration contributions.

Do not repeatedly overwrite permanent accession overrides as a mechanism for implementing temporary stages.

Integrate with the existing effective care configuration architecture.

Support the relevant existing configuration dimensions, including where implemented:

- Watering cadence.
- Watering guidance or moisture target.
- Fertilization cadence.
- Health inspection cadence.
- Pest inspection cadence.
- Inspection profile.
- Temporary elevated monitoring.
- Other supported husbandry settings justified by the protocol.

Every contribution must identify:

- Enrollment.
- Stage or stage visit.
- Configuration dimension.
- Value.
- Effective start.
- Effective end or removal condition.
- Conflict policy.
- Provenance.

Expose the effective value and its source throughout the application.

Do not present qualitative instructions such as lightly moist as measured soil moisture or actual sensor data.

## 24. Restoration of normal care

When a stage changes, a Workflow ends, or an enrollment is cancelled, remove or replace its applicable temporary contributions.

Restore the currently applicable underlying configuration.

Do not restore a stale snapshot of the accession's care configuration from the date of enrollment.

For example:

A plant's normal watering cadence is 14 days when acclimatization begins. During acclimatization, the plant definition's normal cadence changes to 10 days. When acclimatization concludes, the plant should return to the currently applicable normal configuration, subject to any other valid accession overrides or active contributions.

Distinguish between:

- Removing a temporary Workflow contribution.
- Restoring the effective underlying configuration.
- Explicitly setting a new permanent accession override.
- Explicitly changing a plant definition default.

Permanent configuration changes must use their own authorized domain operation and must not occur implicitly at Workflow completion.

## 25. Care queue and unified obligations

Integrate Workflow obligations into the existing Care Queue and task architecture.

Do not create a second daily task list that users must independently monitor.

The unified queue must identify:

- Routine care.
- Workflow-specific milestones.
- Workflow evaluations.
- Treatment applications.
- Blocked or attention-required transitions.
- Other existing task types.

Expose appropriate source and context information.

For an inspection required by both routine care and an active Workflow, a single qualifying factual inspection should satisfy both obligations where their semantics and evidence requirements match.

Preserve independent canonical obligations when they genuinely differ.

For combined health and pest inspections, retain the established distinction between the two canonical factual inspection records.

Do not introduce duplicate care events or duplicate task completion.

Ensure existing snooze, deferral, skip, recurrence, and overdue behavior remains coherent.

## 26. Canonical domain event integration

Use existing canonical domain services and durable domain events to connect factual records with Workflow progression.

A qualifying factual event may originate from:

- Accession detail.
- Quick Care.
- Care Queue.
- Treatment recording.
- Repotting.
- Composite operations.
- REST.
- MCP.
- Other authorized native application surfaces.

The user must not have to record a physical action and then separately mark the corresponding Workflow milestone complete.

Match events using explicit and deterministic criteria, including:

- Collection.
- Accession.
- Event type.
- Relevant recipe or product.
- Occurrence identity.
- Applicable timing.
- Required evidence.
- Enrollment and stage context, where necessary.

Do not indiscriminately match an arbitrary historical event to a new obligation.

When multiple obligations could match ambiguously, require explicit resolution rather than guessing.

Use idempotent event consumption and durable associations.

## 27. Physical actions and factual integrity

Maintain a strict separation between:

- Planned work.
- Scheduled work.
- Recommended work.
- Approved work.
- Administratively completed work.
- Explicitly reported physical work.
- Observed botanical outcomes.

A Workflow start, stage transition, approval, scheduled job, or elapsed duration is not evidence that physical work occurred.

Physical milestones must use canonical domain services where a corresponding factual record type exists.

Where a physical milestone has no existing canonical domain record type, implement a narrowly scoped, explicitly attested milestone record rather than inventing a misleading care or botanical event.

Do not fabricate watering, treatment, movement, repotting, inspection, propagation, pollination, bloom, germination, or establishment history.

Require an explicit statement of the action performed, affected accessions, and actual date.

Do not treat a generic Complete button as sufficient attestation for consequential factual writes.

## 28. Canonical action adapters

Implement typed adapters for relevant existing domain operations.

Initial adapters should support, where the underlying domain capability exists:

- Watering and routine care.
- Fertilization.
- Health inspection.
- Pest inspection.
- Propagation inspection.
- Bloom inspection.
- Structured observations and plant issues.
- Notes.
- Photo evidence.
- Temporary care configuration.
- Repotting and substrate assignment.
- Movement.
- Quarantine.
- Treatment application.
- Supported accession lifecycle actions.

Not every domain operation needs to become an automatically executable Workflow action.

Prefer a contextual handoff to the canonical interface where an action requires substantial human input or specialized validation.

A handoff must retain enough context to associate the resulting factual record with the correct enrollment and obligation.

Do not duplicate existing domain write logic inside the Workflow engine.

Do not bypass movement compatibility checks, treatment safety validation, inspection requirements, recipe snapshots, or other domain invariants.

## 29. Treatment Workflow design

Integrate existing treatment plans into the shared Workflow architecture.

A Treatment Workflow must support:

- Selection of an existing treatment recipe.
- Recipe revision or immutable formulation provenance.
- Product and application method.
- Standard concentration.
- Explicit authorized concentration adjustment where supported.
- Application interval.
- Number of applications.
- Initial application timing.
- Minimum permitted interval.
- Optional maximum permitted interval where established.
- Treatment-specific instructions.
- Required precautions and safety information.
- Optional pre-treatment evaluation.
- Optional post-treatment evaluation.
- Follow-up observation requirements.
- Early termination.
- Pause and rescheduling subject to safety requirements.
- Individual application tracking.
- Outcome reporting.

Do not infer product instructions or safe concentration limits.

Use authoritative recipe and product configuration already established in AxilDB.

If safety-relevant information is missing, surface the limitation and require appropriate user resolution.

Do not use the Workflow engine to circumvent treatment-specific constraints.

## 30. Treatment plan interface and engine relationship

Retain Treatment Plans as a specialized domain interface.

A user creating a treatment plan should not need to understand generic Workflow stage construction.

The treatment plan interface should generate or reference a validated Treatment Workflow definition and enroll the selected accessions.

Establish one authoritative execution state for:

- Current treatment phase.
- Application count.
- Next application eligibility.
- Outstanding applications.
- Completion.
- Pause and cancellation.
- Follow-up evaluation.

Do not maintain parallel application counters or independently advancing schedules in both TreatmentPlan and WorkflowEnrollment.

Existing treatment-specific records should reference or project shared execution state.

Where a Treatment Workflow appears in both Workflows and Treatment Plans, both interfaces must display consistent information and operate on the same underlying state.

## 31. Treatment recipe integration

Provide a contextual way to create a Treatment Workflow or treatment plan from an existing treatment recipe.

Allow users to save reusable treatment protocols associated with recipes.

For example:

- Recipe: Magic Gardener standard soil drench.
- Initial application: immediately upon activation.
- Interval: seven days.
- Total applications: three.
- Final evaluation: seven days after final application.

The interval and application count are protocol parameters, not necessarily formulation properties.

Do not conflate a recipe defining what is applied with a protocol defining when and how often it is applied.

Retain the distinction between:

- Product.
- Recipe.
- Recipe revision.
- Treatment protocol.
- Treatment campaign.
- Individual enrollment.
- Actual preparation.
- Actual application.
- Observed outcome.

## 32. Treatment application completion

Advance treatment progression only when a qualifying factual application is recorded.

A scheduled application is not a completed application.

An approved batch is not a completed application unless the canonical factual record operation includes explicit physical attestation.

A skipped or missed application must not increment the completed application count.

Support late applications and recalculate future eligibility according to the configured timing policy and treatment safety constraints.

Do not automatically backfill missed applications.

Do not automatically recommend increasing concentration or applying additional doses to compensate for a missed application.

Provide explicit review when treatment timing deviates materially from the protocol.

## 33. Shared treatment preparation and batch application

Integrate with existing or concurrently developed shared preparation and grouped treatment recording capabilities.

A treatment campaign may involve one prepared mixture applied to many accessions.

Maintain:

- One factual preparation record where supported.
- Exact prepared quantity and concentration.
- Individual application records.
- Known or unknown individual applied quantities.
- Correct consumption accounting.
- Individual Workflow progression.

Do not duplicate the full prepared volume for every accession.

Do not assume equal distribution.

Do not require a separate Workflow completion action for every accession after a qualifying bulk application.

If the existing shared preparation implementation is incomplete, coordinate the required integration with the corresponding domain development rather than creating an independent preparation model.

## 34. Treatment completion and outcome

Distinguish:

- All scheduled applications completed.
- Treatment regimen completed.
- Follow-up evaluation pending.
- Treatment outcome observed.
- Plant issue resolved.

Completing three treatment applications does not establish that the pest problem has been resolved.

A treatment protocol may require an outcome evaluation before the enrollment is considered complete.

A treatment protocol without a required outcome evaluation may complete after all required applications, but its outcome must remain unknown unless separately observed.

Do not automatically resolve linked plant issues, quarantine, or other botanical conditions solely because a treatment schedule ended.

## 35. Historical corrections and reconciliation

Integrate with existing historical correction and voiding mechanisms.

If a factual event satisfying a Workflow obligation is corrected or voided:

- Preserve the original association and correction history.
- Reevaluate the affected obligation.
- Recalculate relevant progression and scheduling.
- Identify downstream transitions that depended on the corrected event.
- Surface inconsistencies requiring review.
- Avoid silently undoing unrelated physical events.
- Avoid automatically replaying subsequent actions.

For example:

If the second of three recorded treatment applications is later identified as erroneous, the treatment plan must not continue reporting three valid completed applications.

Where a correction affects a completed downstream stage, use explicit reconciliation rather than destructive automatic rewinding.

## 36. Background execution architecture

Implement reliable background processing using existing AxilDB worker and scheduling infrastructure.

The engine must support:

- Detection of elapsed time gates.
- Materialization or projection of newly actionable obligations.
- Administrative stage transitions.
- Recurring obligation calculation.
- Temporary configuration activation and removal.
- Evaluation reminders.
- Idempotent domain event reconciliation.
- Recovery of interrupted execution.
- Bounded catch-up after downtime.

Do not introduce an independent background service or external orchestration platform unless the existing infrastructure demonstrably cannot satisfy the requirements.

Do not rely on a user opening the Workflow page to advance time-based state.

Use durable execution records, appropriate locking, bounded claims, leases or equivalent recovery mechanisms, and retry policies.

A worker restart must not duplicate domain effects or lose progression.

## 37. Automatic execution boundaries

Automatic execution is limited to explicitly supported administrative operations.

A published protocol and approved enrollment may authorize bounded, predictable administrative transitions within the established scope.

This authorization must not:

- Grant broader collection privileges.
- Permit arbitrary domain mutations.
- Bypass existing independent approval requirements.
- Permit connector self-escalation.
- Continue after applicable authorization has been revoked without a defined policy.
- Attest to physical work.

Define and document execution identity and authorization revalidation for scheduled actions.

Do not use an unrestricted worker identity as a substitute for authorization.

If an administrative action cannot proceed safely, mark the enrollment blocked and explain the required intervention.

## 38. Transactional integrity and recovery

Design progression and domain effects to be atomic where they share a transaction boundary.

For effects crossing transaction, storage, or service boundaries:

- Use durable execution receipts.
- Persist exact intended effects.
- Track individual effect outcomes.
- Use idempotency keys.
- Reconcile uncertain outcomes.
- Avoid replaying already committed effects.
- Surface partial execution.
- Support safe retry.

Prevent the legacy stranded `COMPLETING` state problem.

Enforce legal transitions under concurrent requests.

Test concurrent:

- Enrollment.
- Stage advancement.
- Evaluation submission.
- Obligation completion.
- Pause.
- Resume.
- Cancellation.
- Worker claims.
- Historical correction.
- Treatment application.
- Template migration.

A cancelled enrollment must not continue executing newly initiated administrative effects.

Previously committed factual events must remain preserved.

## 39. Progress reporting

Provide meaningful progress rather than misleading percentages.

Display:

- Current stage.
- Actual stage entry date.
- Elapsed time.
- Completed milestones.
- Outstanding milestones.
- Required evaluations.
- Earliest transition date.
- Projected future milestones.
- Completed recurring obligations.
- Total expected obligations where known.
- Current temporary care configuration.
- Blocked conditions.
- Current assignee.

For linear, finite protocols, a stage count or bounded progress indicator may be useful.

For treatment protocols, application count is usually the most meaningful indicator.

For outcome-dependent or looping protocols, show the current stage and elapsed duration without implying a guaranteed completion percentage.

## 40. Workflow dashboard

Replace the current checklist-oriented Workflows page with a longitudinal management dashboard.

Provide:

- Active enrollment overview.
- Campaign grouping.
- Active accession count.
- Attention-required count.
- Overdue obligations.
- Pending evaluations.
- Blocked enrollments.
- Upcoming milestones.
- Completed enrollment summary.
- Template library.
- Historical enrollments.

Support filtering by:

- Workflow type.
- Category.
- Template.
- Template revision.
- Campaign.
- Accession.
- Plant definition.
- Location.
- Current stage.
- Enrollment status.
- Assignee.
- Due-date range.
- Attention state.

Provide bounded pagination and useful sorting.

Do not load all historical or active enrollments into one unbounded client-side result.

Distinguish the number of campaigns from the number of individual enrolled accessions.

## 41. Campaign detail

Provide a campaign-level management interface.

Show:

- Shared protocol and revision.
- Shared parameters.
- Enrollment date distribution.
- Participating accessions.
- Stage distribution.
- Individual progression.
- Due obligations.
- Completed applications where relevant.
- Exceptions and blocked accessions.
- Configuration conflicts.
- Relevant aggregate outcomes.

Allow authorized bulk operations where semantically appropriate.

Examples:

- Record a qualifying shared treatment application.
- Reassign responsibility.
- Pause selected enrollments.
- Review a group of upcoming milestones.
- Add explicitly selected accessions.
- Cancel selected enrollments.

Bulk operations must retain exact per-accession outcomes.

Do not advance all accessions merely because most are ready.

## 42. Accession detail integration

Make the individual accession page the primary contextual location for viewing that plant's active Workflow progression.

Add a compact Active Workflows section.

For each enrollment, display:

- Protocol name.
- Workflow type.
- Current stage.
- Current status.
- Meaningful progress.
- Next actionable obligation.
- Earliest or projected next milestone.
- Attention or conflict state.

Allow authorized users to:

- View enrollment details.
- Enroll the accession.
- Complete appropriate milestones.
- Submit evaluations.
- Review temporary configuration.
- Pause or resume.
- Cancel where permitted.
- Inspect historical participation.

Keep the section compact when no active Workflows exist.

Do not overwhelm the accession page with a full protocol editor or duplicated task interface.

## 43. Accession history integration

Integrate significant Workflow events into accession history.

Relevant events include:

- Enrollment.
- Activation.
- Stage entry.
- Significant milestone completion.
- Evaluation.
- Stage transition.
- Pause.
- Resume.
- Configuration conflict resolution.
- Completion.
- Cancellation.
- Template revision migration.

Avoid flooding accession timelines with internal worker retries, scheduler ticks, or routine execution bookkeeping.

Factual care and botanical events should remain canonical timeline records.

Link them to their Workflow context without rendering duplicate factual events.

Preserve historical template revision and stage identity.

## 44. Workflow editor redesign

Replace the current loosely structured checklist builder with an intuitive stage-based protocol editor.

The editor should support:

- Protocol metadata.
- Parameter definitions.
- Ordered stages.
- Stage duration.
- Entry actions.
- Temporary configuration.
- Recurring obligations.
- Exit milestones.
- Evaluations.
- Conditional transitions.
- Completion criteria.
- Validation and publication.

Use progressive disclosure so that simple protocols remain simple.

Provide clear human-readable summaries.

Example:

Stage 2 — Root establishment

- Begins after Stage 1 completes.
- Minimum duration: 28 days.
- Watering: every four days.
- Inspection: every 14 days.
- Exit requirement: partially uncover grow cup.

A user should not need to manipulate a graph of low-level input and output nodes to configure this stage.

A visual progression diagram may be useful as a secondary preview or advanced transition editor.

Do not make an unrestricted node canvas the primary authoring experience.

## 45. Protocol simulation and preview

Provide a read-only simulation before publication and enrollment.

Allow a user to select a hypothetical or actual authorized accession and review:

- Resolved parameters.
- Resolved contextual references.
- Stage sequence.
- Earliest stage dates.
- Recurring obligations.
- Temporary care changes.
- Expected treatment applications.
- Conditional paths.
- Missing references.
- Potential conflicts.
- Estimated minimum duration.

Simulation must not create factual records, active enrollments, reminders, or actual configuration changes.

Clearly label projected dates and outcome-dependent branches.

Validate that a template can reach a legitimate completion state or an explicitly supported ongoing evaluation loop.

## 46. Treatment Workflow editor

Provide a streamlined editor for ordinary treatment regimens.

Example fields:

- Protocol name.
- Treatment recipe.
- Application method.
- Concentration policy.
- Initial application timing.
- Application interval.
- Total applications.
- Timing anchor.
- Follow-up evaluation.
- Early termination criteria.
- Instructions.

Show the resulting application schedule before enrollment.

Use the shared Workflow engine internally.

Advanced treatment protocols may expose additional stages where justified, but do not require advanced authoring for ordinary multi-application regimens.

## 47. Application-wide hook and entry-point redesign

Audit every existing Workflow-related route, component, shortcut, menu, action, and contextual control.

The current assessment identified launch surfaces on:

- Main dashboard.
- Workflows list.
- Workflow template detail.
- Plant Instances.
- Accession detail.
- Location detail.
- Care Queue.
- Care Queue location board.
- Quarantine context.

Search for additional references introduced after the assessment.

Apply the following product decisions.

### Plant Instances

Remove dedicated Start Workflow controls and location-based Workflow launch controls.

Do not retain a prominent Start a Workflow from the plants in this location action.

Bulk enrollment belongs in the centralized Workflow enrollment interface.

A compact optional Workflow status indicator or filter may be appropriate if it adds meaningful value without clutter.

### Main dashboard

Remove generic Workflow launch shortcuts.

Display a concise attention summary only when actionable or useful.

Link to the Workflow dashboard.

### Accession detail

Retain contextual enrollment and active Workflow progress.

Replace generic checklist launch controls with the new accession-centric experience.

### Location detail

Remove generic Workflow launch controls.

Optionally display a compact count or filtered link to active enrollments associated with accessions currently in that location.

Do not imply that moving an accession automatically changes enrollment membership.

### Care Queue

Remove generic Workflow launch controls.

Integrate actual actionable obligations into the existing queue.

### Care Queue location board

Remove generic Workflow launch controls.

Show relevant actionable obligations using existing location grouping.

### Quarantine

Remove generic Workflow launch controls.

Show a contextual link to an active relevant protocol where one exists.

Preserve the canonical quarantine interface.

### Treatment plans

Provide the specialized Treatment Workflow experience.

### Treatment recipes

Provide a contextual action to create a treatment plan or reusable treatment protocol where appropriate.

### Workflows

Make this the central location for template management, campaigns, bulk enrollment, active progression, and history.

Do not scatter redundant Workflow creation controls throughout the application.

## 48. Navigation and terminology

Update navigation, labels, help text, empty states, and documentation to reflect the revised purpose.

Remove misleading terminology inherited from the checklist runner.

Use consistent concepts:

- Workflow.
- Protocol.
- Template.
- Revision.
- Enrollment.
- Campaign.
- Stage.
- Milestone.
- Obligation.
- Evaluation.
- Transition.

Retain existing terminology where it is already coherent with the revised architecture.

Distinguish internal botanical Workflows from composite integration operations in developer documentation and user-facing interfaces.

Do not unnecessarily rename public integration operation identifiers.

## 49. Notifications and attention management

Integrate with existing notification and reminder infrastructure.

Relevant notification events may include:

- Required milestone becoming actionable.
- Required evaluation becoming due.
- Treatment application becoming due.
- Enrollment becoming blocked.
- Significant overdue threshold.
- Configuration conflict.
- Assignment change.

Respect existing notification preferences, delivery policies, and user ownership.

Avoid duplicate notifications when a routine care occurrence and a Workflow obligation represent the same activity.

Do not create a separate personal reminder for every generated obligation unless explicitly requested or required by the existing reminder architecture.

Use durable notification deduplication.

## 50. Starter protocol library

Retire the six legacy short-session starter procedures from the active starter library:

- New arrival quarantine checklist.
- Greenhouse rounds.
- Pest response checklist.
- Seasonal relocation checklist.
- Bloom review checklist.
- Propagation check round.

Preserve historical references.

Replace them with a smaller library of genuinely longitudinal example protocols.

Implement at least:

1. Tissue Culture Acclimatization.
2. Bare-Root Establishment.
3. Propagation Establishment.
4. Plant Rehabilitation and Monitoring.
5. Multi-Application Treatment.

An extended quarantine protocol may be included if it demonstrates meaningful longitudinal progression.

Templates must be configurable examples, not universal botanical prescriptions.

Do not hardcode unverified treatment product instructions or universal acclimatization requirements.

Starter installation must be deterministic, idempotent, authorized, and free from read-side mutations.

## 51. Mandatory tissue culture reference protocol

Implement a complete configurable reference protocol based on the following user-defined example.

This is a functional acceptance scenario and editable starter example, not a universal tissue culture recommendation.

### Stage 1 — Initial establishment

Entry milestones:

- Deflask.
- Rinse thoroughly.
- Inspect.
- Plant in tissue culture acclimatization media in a grow cup.

After required initial milestones are reported:

- Temporarily set watering cadence to every two days.
- Provide lightly moist watering guidance.
- Establish weekly inspection obligations.
- Wait a minimum of four weeks.

### Stage 2 — Root establishment

Upon valid stage entry:

- Change the Workflow-owned watering contribution to every four days.
- Change inspection obligations to every two weeks.
- Wait a minimum of four weeks.

### Stage 3 — Partial ventilation

Require explicit confirmation that the grow cup was partially uncovered.

After the physical milestone:

- Retain the applicable watering contribution.
- Continue biweekly inspection obligations.
- Wait a minimum of four weeks.

### Stage 4 — Full ventilation

Require explicit confirmation that the grow cup was uncovered.

After the physical milestone:

- Retain the applicable watering contribution.
- Continue biweekly inspection obligations.
- Wait a minimum of four weeks.

### Stage 5 — Readiness evaluation

Ask whether the plant is ready to be planted in its normal substrate.

If Yes:

- Resolve the applicable recommended substrate.
- Require explicit reporting of the actual repotting event.
- Use the canonical repotting service.
- Remove temporary Workflow-owned care configuration.
- Restore the currently applicable normal husbandry configuration.
- Complete the enrollment.

If No:

- Retain appropriate current-stage care configuration.
- Wait one week.
- Return to readiness evaluation.

If the required substrate reference is missing, block the relevant action and allow authorized resolution.

Do not silently select a substitute.

The minimum nominal duration is approximately 16 weeks after initial establishment, excluding delayed milestones and additional evaluation cycles.

All durations, cadences, and relevant instructions must be configurable.

## 52. Mandatory treatment reference protocol

Implement a complete Treatment Workflow acceptance scenario based on a user-configured Magic Gardener fungus gnat treatment recipe.

Use synthetic test data only.

Example configuration:

- Treatment recipe: a test fixture representing the user-selected standard recipe.
- Concentration: resolved from the selected recipe.
- Initial application: at activation when actually performed.
- Interval: seven days.
- Total applications: three.
- Optional follow-up evaluation.

Enroll 68 synthetic accessions.

Record one explicitly attested qualifying treatment application for all 68 accessions through the canonical batch or composite recording path.

Verify:

- Each accession has one completed application.
- The campaign reflects 68 completed first applications.
- Future obligations are correctly projected.
- Shared preparation accounting is not duplicated.
- No application is recorded merely because time passes.

Record the second application for only 67 accessions.

Verify:

- Exactly 67 enrollments advance.
- One enrollment remains outstanding.
- Campaign progress accurately reflects the difference.
- Individual timing follows the configured policy.
- The omitted accession is not silently marked treated.

Complete the remaining applications and evaluate the outcome.

Verify that treatment completion does not automatically establish pest eradication or issue resolution.

## 53. Legacy migration and retirement

Investigate actual existing Workflow templates and runs through authorized, non-destructive means.

Do not assume that the feature contains no historical data merely because the owner has rarely or never used it.

Preserve:

- Historical template definitions.
- Historical run records.
- Step results.
- Actor attribution where appropriate.
- Notes.
- Actual factual care records.
- Photo references.
- Movement history.
- Quarantine history.
- Relevant audit records.
- Domain event provenance.

Do not convert legacy checklist completion into new longitudinal progression without sufficient evidence.

Default legacy custom templates and historical runs to a protected read-only archive.

Legacy active runs must receive an explicit migration or retirement disposition.

Provide a review mechanism for any unresolved or partially applied legacy execution.

Do not replay legacy steps automatically.

Do not infer that a stranded step's domain effects did or did not occur.

Disable obsolete write routes and old execution paths after migration.

Maintain safe historical links or redirects where practical.

## 54. Legacy authorization remediation

Apply the new internal-data visibility policy to legacy history and retained routes.

Ensure public collection viewers cannot access:

- Legacy Workflow templates.
- Legacy run notes.
- Staff assignment information.
- Internal accession participation history.
- Historical execution receipts.
- Operational details.

Remove read-side template seeding.

Ensure obsolete photo completion parameters cannot be used to manipulate new or legacy Workflow state.

Review any public collection projection, search index, export, or timeline surface that could expose internal Workflow data indirectly.

## 55. Accession retirement and deletion integration

Update existing retirement guards and lifecycle integrations.

The assessment identified an external retirement guard that refuses retirement when active legacy Workflow membership exists.

Replace or extend this dependency to understand new enrollment state.

Before retiring an accession, identify:

- Active enrollments.
- Outstanding treatment obligations.
- Temporary configuration contributions.
- Pending evaluations.
- Relevant campaigns.

Provide an explicit, authorized resolution path.

Do not silently delete Workflow history or orphan configuration contributions.

Do not fabricate completion of an active protocol when an accession is retired, transferred, lost, or deceased.

Use a truthful terminal disposition and preserve the reason.

Review hard-deletion behavior and existing retention policies to prevent unexpected historical cascades.

## 56. Authorization model

Integrate with established collection roles, membership, MFA, and operation authorization.

At minimum, distinguish permissions for:

- Reading internal Workflow data.
- Reading templates.
- Creating drafts.
- Editing drafts.
- Publishing.
- Archiving and restoring.
- Enrollment preview.
- Enrollment activation.
- Assignment.
- Recording milestones.
- Submitting evaluations.
- Managing temporary configuration.
- Pausing and resuming.
- Cancelling.
- Resolving conflicts.
- Migrating active enrollments.
- Reviewing execution diagnostics.
- Reading historical records.

Use existing roles and permission conventions rather than introducing unnecessary role systems.

Require active membership for internal Workflow reads.

Enforce all authorization server-side.

Do not rely on hidden UI controls.

Validate every referenced accession, collection, location, recipe, template, assignee, and domain record.

## 57. External REST and MCP coverage

Implement meaningful REST and MCP coverage as part of the feature, not as a deferred follow-up.

The assessment found zero registered native Greenhouse Workflow template or run operations at its baseline.

Use the existing shared integration registry and dispatch architecture.

Provide appropriately scoped capabilities for:

- Discovering published Workflow templates.
- Reading template revisions and supported parameters.
- Reading active enrollments.
- Reading individual progression.
- Reading campaign summaries.
- Reading actionable obligations.
- Reading blocked states and conflicts.
- Reading evaluations and history.
- Previewing enrollment.
- Committing approved enrollment.
- Previewing supported template changes.
- Creating or modifying authorized drafts.
- Publishing through the applicable approval mechanism.
- Previewing and committing pause, resume, cancellation, and reassignment.
- Submitting explicit evaluation results.
- Resolving supported administrative conflicts.
- Previewing and committing revision migration.
- Reading execution receipts and reconciliation status.

Where a capability is deliberately withheld from connectors for security reasons, document the exact boundary and native alternative.

Do not expose arbitrary engine commands, raw database mutation, unrestricted expression evaluation, or generic domain action dispatch.

## 58. MCP physical event integration

Do not introduce a generic MCP tool that marks arbitrary physical milestones complete without domain-specific attestation.

Prefer existing canonical care, treatment, movement, repotting, inspection, and botanical recording operations.

Extend their supported context and event associations where necessary.

A connector must be able to record explicitly reported work and have the relevant Workflow progression update automatically.

For protocol-specific physical milestones without an existing domain operation, provide a narrowly typed operation requiring explicit physical attestation and appropriate approval.

Plans, previews, approvals, and agent recommendations do not establish that physical work occurred.

Preserve existing AxilDB MCP instructions and safety boundaries.

## 59. Integration authorization and approvals

All new external operations must be default-denied.

Integrate with existing:

- Site-level operation availability.
- Registered client maximum permissions.
- Individual connector authorization.
- Resource scopes.
- Operation-specific dependencies.
- Current collection membership and role.
- Applicable MFA.
- Browser-based human approval.
- Revocation.
- Audit.

Do not allow a Workflow template or enrollment to expand a connector's effective authorization.

Require relevant underlying domain permissions when an external operation would establish or authorize consequential domain effects.

Bind previews to:

- Exact target set.
- Exact template revision.
- Parameters.
- Proposed administrative effects.
- Relevant resource versions.
- Actor.
- Authorization.
- Expiration.
- Idempotency identity.

Revalidate current authorization at commit.

Integrate new permissions into the existing bulk integration permission management interface.

Do not introduce a separate connector permission editor.

## 60. Composite operation interoperability

Coordinate with the existing or concurrently developed composite operation architecture.

A composite operation may:

- Record qualifying physical actions for multiple accessions.
- Satisfy multiple Workflow obligations.
- Perform explicitly approved administrative changes.
- Return linked Workflow progression effects.

A Workflow may provide context for a composite operation.

Do not make the Workflow engine an alternative unrestricted composite executor.

Do not implement long-running Workflows by retaining an open composite transaction across days or weeks.

Do not implement composite operations as short-lived Workflow enrollments.

Reuse shared canonical domain services, authorization, approval, receipts, and event mechanisms.

## 61. AI Curator and collection intelligence

Integrate Workflow state into existing collection intelligence where useful.

Potential read-only insights include:

- Accessions stalled in establishment.
- Overdue evaluations.
- Repeated failed readiness evaluations.
- Treatment applications overdue.
- Conflicting temporary configuration.
- Missing required substrate recommendations.
- Unusually long enrollment duration.

AI-generated recommendations may propose:

- Enrollment in an appropriate protocol.
- Review of a blocked enrollment.
- Adjustment of a draft protocol.
- Review of treatment outcome.
- Extension of monitoring.

Do not allow AI to fabricate observations, evaluations, physical actions, or treatment outcomes.

Do not allow AI to autonomously alter published protocols or initiate consequential actions outside established approval mechanisms.

Do not create a new AI execution platform as part of this assignment.

## 62. Security threat model

Explicitly assess and test:

- Public collection information disclosure.
- Cross-collection template access.
- Cross-collection enrollment.
- Cross-scope accession references.
- Unauthorized assignment.
- Unauthorized recipe or location references.
- Target substitution after approval.
- Empty-target expansion.
- Stale template revision execution.
- Unauthorized automatic administrative effects.
- Privilege escalation through Workflow definitions.
- Connector self-escalation.
- Revocation during active enrollment.
- Worker overprivilege.
- Concurrent transition races.
- Duplicate factual records.
- Replay attacks.
- Malicious parameter values.
- Unbounded loops.
- Resource exhaustion.
- Excessive recurrence materialization.
- Unsafe treatment scheduling.
- Historical record manipulation.
- Photo association bypass.
- Exposure of personal information in exports or timelines.

Use typed validation and explicit allowlists.

Do not introduce arbitrary code execution, unrestricted network requests, external webhooks, or user-provided executable expressions.

## 63. Performance and scalability

Design for realistic collection sizes and long-lived history.

Validate representative fixtures with:

- 150 accessions.
- 500 accessions.
- 1,000 accessions.
- A larger bounded stress fixture of approximately 5,000 accessions where supported by existing architecture.

Include:

- Multiple concurrent enrollments.
- Large treatment campaigns.
- Long-running protocols.
- Recurring obligations.
- Extensive factual care history.
- Historical evaluations.
- Archived templates and enrollments.

Measure:

- Dashboard query behavior.
- Accession detail query behavior.
- Care Queue projection.
- Worker processing.
- Enrollment preview.
- Bulk application reconciliation.
- Historical pagination.
- Recovery after downtime.

Avoid N+1 queries, unbounded active enrollment reads, repeated full collection recomputation, and unnecessary future occurrence materialization.

Use appropriate indexes and bounded background batches.

Do not arbitrarily increase existing integration batch limits to accommodate campaigns.

Use the established composite or chunked execution mechanisms where appropriate.

## 64. Accessibility and responsive design

Follow established AxilDB design patterns.

Validate:

- Desktop.
- Mobile.
- PWA.
- Light mode.
- Dark mode.
- Keyboard navigation.
- Screen-reader labels.
- Focus management.
- Accessible status indicators.
- Long text.
- Large target lists.
- Touch interaction.

Test representative viewport widths including 360, 390, and 1440 pixels.

Do not require drag-and-drop as the only method of editing stage order.

Provide accessible move controls and clear validation feedback.

Ensure progress indicators have meaningful textual equivalents.

Do not use color alone to communicate stage, treatment, conflict, or completion state.

## 65. Operational diagnostics

Provide appropriate manager or administrator diagnostics for:

- Blocked enrollments.
- Failed administrative actions.
- Interrupted execution.
- Worker backlog.
- Stale claims.
- Retry history.
- Unresolved domain event associations.
- Configuration conflicts.
- Legacy reconciliation requirements.

Diagnostics must identify actionable problems without exposing secrets, raw credentials, or unnecessary personal information.

Support safe reconciliation and retry.

Do not require direct database manipulation for ordinary recoverable failures.

## 66. Audit and provenance

Record meaningful audit events for:

- Template creation.
- Draft modification.
- Publication.
- Archival and restoration.
- Enrollment preview and activation.
- Assignment.
- Parameter changes.
- Stage transitions.
- Evaluations.
- Temporary configuration changes.
- Conflict resolution.
- Pause and resume.
- Cancellation.
- Completion.
- Revision migration.
- Administrative retry.
- Historical reconciliation.

Retain exact actor and execution identity where appropriate.

Link factual domain records rather than duplicating them.

Distinguish worker-generated administrative events from human-reported physical events.

Preserve audit continuity across migration.

## 67. Documentation

Update all relevant documentation.

Include:

- Revised product purpose.
- Feature boundaries.
- User guide.
- Protocol authoring guide.
- Enrollment guide.
- Treatment Workflow guide.
- Care configuration precedence.
- Recurrence and timing semantics.
- Evaluation and conditional progression.
- Pause and cancellation behavior.
- Historical correction behavior.
- Authorization.
- REST and MCP operation inventory.
- Integration approval requirements.
- Background processing.
- Recovery procedures.
- Legacy migration.
- Deployment requirements.
- Backup and restore behavior.
- Known limitations.

Remove obsolete checklist-oriented instructions from current user documentation.

Retain historical documentation where necessary, clearly marked as superseded.

Provide architecture diagrams showing the shared engine, treatment specialization, care integration, event handling, and individual accession state.

## 68. Database migration and deployment

Implement all required database migrations.

Do not avoid necessary schema changes merely to preserve the appearance of a simple release.

Follow established migration, backup, deployment, and database privilege conventions.

Requirements include:

- Production PostgreSQL compatibility.
- Compatibility with supported development database configurations.
- Safe migration from the actual currently deployed schema.
- Preservation of factual and historical data.
- Appropriate indexes and constraints.
- Restricted application and worker database roles.
- Migration-controlled schema changes.
- Documented rollback or forward-recovery strategy.
- Native Linux amd64 build compatibility.
- Existing Docker and deployment architecture compatibility.
- Existing web-based update mechanism compatibility where feasible.

Determine whether a deployment-agent update or one-time controlled maintenance operation is genuinely required.

Do not broaden database privileges unnecessarily.

Do not modify production data or deploy without separate explicit authorization.

## 69. Backup, restore, and recovery

Ensure backups preserve:

- Published template revisions.
- Active enrollment state.
- Stage history.
- Evaluations.
- Domain record associations.
- Temporary configuration contributions.
- Treatment progression.
- Execution receipts.
- Required historical evidence.

Test restoration of active long-running protocols.

Verify:

- Time-based progression resumes safely.
- No factual actions are invented during catch-up.
- Previously completed applications are not duplicated.
- Temporary configuration is reconstructed correctly.
- Interrupted administrative execution can be reconciled.
- Revoked integration access is not improperly restored.
- Restored historical records retain their original revision, factual provenance, and associations.
- Restored approvals, leases, and execution claims cannot be replayed to authorize new effects.
- Recovery does not reactivate revoked credentials or previously revoked temporary shares. Reuse existing restore-safe revocation mechanisms; require a recovery gate before workers and public routing resume if necessary.

Test backup and restoration on isolated production-like infrastructure, including a backup taken between a committed factual event and its Workflow reconciliation. Distinguish events present in the restored backup from events lost after the backup boundary. Do not claim exactly-once physical-world recovery across data loss; require explicit reconciliation of uncertain real-world actions.

## 70. Implementation milestones and coordination

Maintain a durable implementation checklist mapping every numbered requirement to code, tests, documentation, and disposition. Work through the following milestones without treating any intermediate milestone as completion of the assignment.

1. Baseline and design: inspect current repository and deployment contracts; map legacy data, current treatment and care services, integration permissions, composite operations, and concurrent changes. Establish state machines, ownership, transaction boundaries, timing semantics, and migration design.
2. Shared engine: implement schema, immutable revisions, typed validation, enrollment, stage visits, transitions, recurrence, evaluations, temporary contributions, authorization, durable execution, and recovery. Test invariants before exposing mutations.
3. Domain integration: integrate canonical events, care configuration, unified queue, corrections, retirement, notifications, and treatment plans. Prove one authoritative treatment execution state and no duplicate factual records or schedules.
4. Native experience: implement dashboard, editor, simulation, campaign management, accession context, treatment-specific editor, starter protocols, and application-wide hook removal. Validate responsive and accessible workflows.
5. External integration: implement registry-backed REST and MCP operations, exact-target approvals, scoped reads, physical attestation, permission editor integration, and coverage inventory. Preserve unrelated composite operations and existing compatible contracts.
6. Migration and hardening: preserve legacy history, retire unsafe writes, resolve active legacy runs explicitly, test migration and restore, performance, concurrency, security, and deployment compatibility.
7. Independent review and remediation: review implementation against this entire assignment; fix findings, rerun affected tests, and produce release-readiness evidence.

Use parallel agents only for genuinely separable work such as baseline analysis, threat modeling, UI review, and independent test review. Coordinate schema, shared services, and registry changes centrally. Do not allow parallel edits to introduce competing implementations. Preserve unrelated working-tree changes and never reset or overwrite another developer's work.

## 71. Mandatory end-to-end acceptance scenarios

Execute these scenarios with synthetic data in isolated environments. Use deterministic clocks rather than waiting real weeks. Test through actual supported native and integration entry points, not solely mocked service calls. Record expected and actual results, exact commands, and evidence references.

### A. Complete tissue culture lifecycle

Implement and execute Section 51 from initial enrollment through all four timed stages, physical ventilation milestones, a negative readiness evaluation, a seven-day reassessment, a positive evaluation, and actual repotting. Verify no premature progression, no fabricated physical records, correct care contributions, and final restoration of current underlying configuration. Delay a ventilation milestone by four days and verify subsequent timing anchors to actual completion. Test missing substrate resolution and uncertainty.

### B. Individual progression within a campaign

Enroll multiple plants in one protocol. Complete milestones and evaluations on different dates. Verify independent stage visits, due dates, evaluations, configuration, and outcomes. Pause one plant and cancel another without affecting the others. Move a plant between locations without changing campaign membership.

### C. Treatment campaign and shared preparation

Execute Section 52 with 68 synthetic accessions, one shared preparation, three applications, and one omitted accession during the second application. Verify individual counts, exact target membership, nonduplicated consumption, late application timing, follow-up evaluation, and unknown outcomes where not observed. Exercise minimum interval enforcement and reject unauthorized concentration changes. Confirm Treatment Plans and Workflows display identical authoritative state.

### D. Routine care and overlapping obligations

Enroll an accession with an existing watering override and inspection profile. Apply temporary contributions, change underlying defaults while active, and complete a qualifying inspection through Quick Care. Verify one factual record per canonical inspection dimension, shared satisfaction where eligible, no duplicate queue entries, and restoration of current underlying configuration. Test compatible and conflicting concurrent Workflows, snooze, deferral, and cancellation.

### E. Canonical event interoperability

Record qualifying actions from accession detail, Care Queue, treatment interface, composite operations, REST, and MCP as applicable. Verify each updates the same enrollment through canonical event association. Replay an identical request and confirm no duplicate effects. Test ambiguous matching, unrelated historical events, wrong recipes, wrong accessions, and events outside eligible windows.

### F. Versioning and migration

Publish a protocol, enroll plants, edit a draft, and publish a second revision. Confirm active enrollments remain pinned. Preview and execute a compatible migration; reject incompatible mappings without losing history. Archive a template and confirm historical readability and rejection of new enrollment. Test stale concurrent edits and stale approval previews.

### G. Recovery and concurrency

Interrupt workers and requests before and after domain commits, event consumption, stage transitions, and temporary configuration updates. Restart and verify safe reconciliation. Race cancellation against advancement, two evaluation submissions, and duplicate treatment recording. Verify no stranded execution, duplicate effects, or post-cancellation new effects. Test bounded downtime catch-up and daylight-saving transitions.

### H. Historical correction

Correct a factual milestone date and void an application that contributed to treatment progression. Verify truthful counts, recalculated eligibility, retained original associations, visible downstream reconciliation, and no automatic replay or destructive rollback of physical events.

### I. Authorization and privacy

Exercise public viewer, authenticated nonmember, viewer member, gardener, manager, administrator, scoped connector, revoked connector, and worker identities according to actual roles. Attempt cross-collection references, target substitution, empty target expansion, unauthorized assignment, direct legacy routes, photo association manipulation, and privilege escalation through template actions. Verify default denial of new integration operations and enforcement of underlying domain permissions. Verify revocation between preview and commit and during scheduled execution.

### J. Legacy migration

Use fixtures representing unused starters, custom templates, completed runs, active runs, stranded COMPLETING steps, and partially applied domain effects. Verify protected archival, preserved factual records and provenance, explicit active-run disposition, no inferred progression, no replay, and disabled obsolete mutations. Verify historical links and private visibility.

### K. UI and application-wide decluttering

Inspect desktop, mobile, PWA, light and dark mode. Verify the Plant Instances location-based launcher and other obsolete generic launchers are removed, including responsive variants. Verify centralized bulk enrollment, accession-level progress, treatment recipe entry, unified queue obligations, and useful dashboard attention summaries. Test keyboard-only editing and enrollment, accessible errors, and large target lists.

### L. Lifecycle and retirement

Attempt retirement or transfer of an accession with active Botanical and Treatment enrollments. Verify explicit resolution, truthful terminal disposition, removal of temporary contributions, preserved factual history, and no orphaned obligations. Test existing retirement integration contracts.

### M. Simulation and safety

Simulate a protocol with missing parameters, invalid references, unreachable completion, immediate cycles, and a valid delayed reevaluation loop. Verify publication validation, bounded evaluation, clear errors, and zero factual or configuration mutations from simulation. Verify a generic completion request cannot attest to physical work.

### N. Operational readiness

Test fresh installation, upgrade from the actual deployed schema, native Linux amd64 builds, restricted database roles, worker startup, backup and restore, update discovery and preflight, and rollback or documented forward recovery. Validate restored active protocols and revocation safeguards. Do not execute production deployment.

## 72. Automated testing and regression coverage

Add tests at the appropriate unit, service, database integration, API, MCP, worker, and browser layers. Cover all supported execution primitives, transition guards, parameter types, recurrence policies, conflict resolution, pause semantics, event matching, and failure paths. Use PostgreSQL for production-critical transaction and locking tests; validate supported development configurations separately. Test authorization at service and transport boundaries, not just UI visibility.

Run the repository's actual lint, typecheck, build, integration coverage, security, and relevant regression commands. Update existing Workflow checks rather than deleting failing tests without replacement. Verify routine care, inspection, treatment, composite operations, reminders, photo uploads, retirement, timelines, and existing integration clients remain functional. Distinguish mock-provider tests from live provider validation and source inspection from executed tests.

Record performance baselines and measured results for Section 63. Set justified bounds and identify regressions relative to the existing application. Do not invent performance measurements or report unexecuted tests as passing.

## 73. Scope exclusions and architectural guardrails

Do not turn this feature into a general-purpose automation platform. Exclude arbitrary code, arbitrary network calls, unrestricted webhooks, external orchestration services, autonomous physical care, inferred treatment outcomes, and generic cross-domain mutation dispatch. Do not introduce dynamic collection-wide enrollment, a separate routine-care scheduler, a competing treatment engine, or a second daily task queue. Do not expand into unrelated inventory, sensor, breeding, or AI platform development. Integrate existing capabilities and implement necessary dependencies; document genuinely unavailable domain functionality rather than presenting inert controls.

## 74. Release readiness and security review

Perform an independent review against the threat model and all numbered requirements. Prioritize public disclosure, cross-scope access, worker privilege, stale authorization, unsafe treatment timing, factual integrity, duplicate effects, legacy write paths, migration loss, and recovery. Fix confirmed defects and rerun affected tests. Do not suppress security findings or weaken permissions to make tests pass.

Compare security scan findings with the actual baseline and distinguish existing findings from new regressions. Report unresolved findings and their release impact. Verify actual remote main and CI status if accessible; distinguish local validation from published or deployed state. Follow repository conventions for commits and publication, and do not push, merge, or deploy beyond authorization. Provide exact update target and required operator steps only when verified. If the existing web updater cannot safely deliver the migration, document the controlled maintenance path and prerequisites instead of bypassing safeguards.

## 75. Required final deliverables

Produce a durable implementation report in the repository's documentation conventions containing:

- Executive summary of the revised feature and explicit feature boundaries.
- Actual baseline and final commit, branch, working-tree and publication status.
- Architecture diagrams, state machines, schema changes, and ownership of shared execution state.
- Requirements traceability matrix covering Sections 1–76 and each acceptance scenario, with implementation references, test evidence, and disposition.
- Native UI and entry-point inventory, including removed controls and retained contextual hooks.
- Treatment migration and legacy archival results, including unresolved active legacy runs if any.
- REST/MCP operation inventory, permission dependencies, approval semantics, and deliberately withheld capabilities.
- Timing, recurrence, configuration precedence, correction, and recovery semantics.
- Test commands and actual outcomes, performance measurements, security findings, and independent review remediation.
- Deployment eligibility, migration prerequisites, backup/restore evidence, rollback or forward-recovery steps, and operator instructions.
- Remaining limitations, external blockers, and explicit outstanding work.

Use COMPLETE, PARTIAL, BLOCKED, or NOT APPLICABLE with justification for each requirement. A documented limitation does not convert a missing mandatory capability into a completed requirement. Identify external blockers precisely and continue all work that does not depend on them.

## 76. Definition of done

The assignment is complete only when the new longitudinal Workflow feature is operational end to end; Botanical and Treatment Workflows share durable execution mechanics; individual accession state is authoritative; routine care and composite operations remain distinct; all relevant factual actions use canonical services; temporary configuration is correctly applied and removed; timed and conditional progression survives restarts; legacy defects and obsolete write paths are remediated; native interfaces and application hooks are revised; REST and MCP coverage is implemented with default-denied scoped authorization; historical data is preserved; and required validation, documentation, and release-readiness review are complete.

Do not stop at a plan, schema, prototype, partial implementation, or passing build. Continue through integration, validation, independent review, remediation, and retesting. Do not declare completion based on operation counts or UI presence alone. If an external dependency prevents completion, report exactly what remains, why, and how it can be verified later. Production deployment remains a separate owner-authorized action.
