# Workflows design and migration record

## Starting point

On 17 December the local branch codex/operational-care and origin/main pointed at a06d2c1bb892ec3596aca3c267992ff26d0c073b. The read-only public readiness response showed c4159b15a356. No production records were inspected. Compared with the assessment at 2b31a94, a06d2c1 adds reminder controls, treatment plan state changes, watering corrections and historical filters. The new branch codex/longitudinal-workflows retains those changes. Keep the uncommitted deployment controller, bridge, cleanup installer and tests, updater documentation, assessment and TypeScript cache separate.

## Ownership and boundaries

The legacy WorkflowTemplate, WorkflowStep, WorkflowRun, WorkflowRunStep and WorkflowRunPlant tables provide archival evidence. Remove server action dispatch, read-time seeding and photo completion. Keep old URLs behind membership and MFA checks. A manager must record an explicit reason for retiring an open run. Retain step state and evidence even for interrupted work. Never generate factual records from a checklist. Block lifecycle operations until unresolved membership is reviewed.

A protocol owns drafts and immutable revisions. Each revision owns a validated finite stage graph. A campaign freezes the selected IDs and parameters. Each enrollment pins a revision and tracks exactly one accession. Stage visits retain their own occurrence number, evaluation evidence, transition reason and timing anchor. A terminal enrollment cannot advance. Index outstanding work by collection, status and due time. Restrict deletion of referenced botanical records.

Use serializable transactions with expected versions and durable request receipts. Recheck active collection membership, MFA and operation authority before mutation. Lock the enrollment before transitions. Match canonical records by scoped identity and qualifying interval, guard duplicate associations and escalate ambiguous evidence. Route corrections to reconciliation. Preserve the care queue’s local date rules and adjustments. Layer temporary contributions over current settings at read time and expire them with their owning visit.

Treatment plans use shared visits and obligations. Existing TreatmentApplication and TreatmentApplicationBatch records own factual evidence. Project treatment steps into the unified queue once. Keep composite operations in lib/integrations/composite.ts as reviewed atomic records. Use lib/events/emit.ts and the existing event processor for bounded reconciliation and elapsed-time checks. No physical effects on timer expiry.

## Release constraints

The installed Phase II updater pins a single inspection migration and checks table counts. The design needs additive schema, worker grants, restore and readiness updates. Rehearse a schema-aware updater and rollback on disposable copies before release. No schema bypass, remote publication or production operation is authorized by this plan. Track each requirement and scenario in [acceptance](acceptance.md).
