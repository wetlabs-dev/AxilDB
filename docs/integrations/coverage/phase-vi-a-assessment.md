# Phase VI-A · REST and MCP functional parity

> Phase VI-A baseline · `6224b9a`. See the [Phase VI-B release ledger](phase-vi-b-01.md) for subsequent fixes and outstanding limits.

**Disposition · Complete with documented external limitations.** This assessment identifies where an external client can finish work, where the signed-in user must intervene and where recording the wrong fact is possible. Product certification remains open.

## Owner decisions

The shared transport and consent framework is already useful for scoped collection queries, evidence review, reported care, lineage and progression through existing protocols. A client can complete 186 of 417 applicable tasks with at most documented restrictions. It still needs substantial native help to configure the collection, administer treatments end to end, edit definitions, reconcile history and create protocol logic.

| Priority | Observed problem | Immediate guidance |
|---|---|---|
| P0 · B-REC-01 | A synthetic treatment recipe edit that omitted two fields reset the category and erased its source URLs. | Avoid external treatment recipe edits. Preserve the originals and verify sources in AxilDB. |
| P0 · B-HLT-05 | A required regimen confirmation says every individual quantity is unknown even when measurements are supplied. | Use native recording for measured volumes. Never accept an inaccurate attestation or discard known quantities. |
| P1 · B-MED-01 and C-PRODUCT | Template discovery fails. Two product writes advertise empty MCP inputs. | Use known supported label formats and verified contracts. A successful catalog refresh does not validate a call. |
| P1 · B-HLT-08 and B-INT-03 | The predicate for linked treatment reads needs comparison with native membership rules. Outcome aggregates need reconciliation against voided evidence. | Verify before expansion. No unauthorized disclosure or incorrect production total was demonstrated. |

See [reproduction and limitations](validation.md), [functional remediation](phase-vi-b-backlog.md) and [contract changes](phase-vi-c-backlog.md). No confirmed security boundary violation emerged in the exercised cases. This was a functional assessment with defensive authorization checks, not a security certification.

## Baseline and method

The reviewed remote main was `6224b9a770a36bbbc5637ccfdf2c20bb179556c5`. Readiness reported `645d4d1480c7b36cfb3c82510ab74500c86abcdb` on 20 December 2026. The source includes later Quiet Day work. A readiness response verifies neither grants nor task behavior. An unrelated dirty Workflow checkout was left untouched. The assessment branch was based on a separate clean main worktree. [Baseline record](baseline.json).

Start with native outcomes. Trace navigation and forms to actions, data, roles, services, jobs and historical transitions. Compare the accepted fields and projections with the registry, actual dispatch, review and commit code. Include side effects, correction and bulk behavior. Work back from every operation to at least one native task. Assess a cross-domain action once under its primary group, retaining related grants. Count independently useful modes separately where their authority, inputs, outcomes or history differ. Do not multiply a task by REST and MCP, devices, approval steps, UI variants, parameters or individual enum values. A reviewed preview and commit usually form one task. An aggregate view and an actionable member list can warrant separate decisions.

The 186 paths in [inventory.json](inventory.json) index pages, route handlers and action files. The [capabilities](capabilities/) also cite services and background jobs. The page count is a discovery aid. Human judgments remain necessary for newly added fields within existing actions. Source citations establish behavior inferred from code. The [test ledger](validation.md) identifies executed assertions. [Scenarios](scenarios.md) describe complete tasks and distinguish individually tested parts from a full journey.

## Measurement

Use `full` when the meaningful fields, effects, relevant checks and limits match. Use `limited` for ordinary completion within known bounds, `partial` when meaningful steps or fields are unavailable, `missing` for no working equivalent, `excluded` for deliberate safety or authority restrictions, `na` for no separate external task, and `unverified` for unresolved evidence. Ordinary human approval can be part of a supported workflow. Requiring a user to perform the missing business operation in the browser is a gap.

| Area | Total | Applicable | Full | Limited | Partial | Missing | Unverified | Excluded | N/A | Strict | Practical | Partial % | Missing % | Unverified % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| All | 499 | 417 | 46 | 140 | 67 | 161 | 3 | 75 | 7 | 11.0% | 44.6% | 16.1% | 38.6% | 0.7% |

Applicable = 499 − 75 − 7 = 417. Strict = 46/417. Practical = (46 + 140)/417. Partial receives no fractional credit. The three unknowns remain in the denominator. All rates use equal task weights and one decimal place. A frequent watering action and an uncommon amendment have equal weight. These rates measure breadth and cannot predict an individual user’s success rate.

[Generated metrics](metrics.md) break this down by group and subdomain. The [operation crosswalk](operations.md) lists the 183 REST operations and corresponding 183 MCP tools. The nine groups contain 76 reads and 107 writes by registry classification, including review stages. HTTP method counts differ because POST carries some reads. There are 44 GET and 139 POST routes. Discovery and OAuth infrastructure are outside these counts.

## Domain maturity

The practical fractions use each group’s applicable tasks. Follow the linked rows for native files, exact field limits, authorities and test references. The guides give examples. Prefer live contract checks before adding grants.

| Group | Practical | Assessment |
|---|---:|---|
| [Core Access](capabilities/core.json) | 4/16 | Foundational. Scoped identity and review status exist. Self settings, event history and reliable discovery of effective permissions are limited. OAuth browser tests passed. Account administration stays restricted. |
| [Collection Management](capabilities/collection.json) | 13/59 | Foundational. [Movement and consolidation](../collection-management.md) have strong destination and replay tests. General accession edits, purchase corrections, taxonomic reassignment, definition fields and location lifecycle still require native work. |
| [Care & Husbandry](capabilities/care.json) | 26/63 | Operational but incomplete. [Queue and schedule](../operations.md) contracts support reported tasks, reminder controls and reviewed intervals. Configuring Quiet Days, deferrals, history correction beyond watering, complete preferences and matching bulk selections remain gaps. |
| [Health & Treatments](capabilities/health.json) | 31/71 | Operational with integrity hold. [Shared preparations](../workflows.md) preserve a batch and distinct applications. Sessions, linked observation evidence, conditions, quarantine, outcomes and voiding remain incomplete. The measured review defect prevents safe approval. |
| [Botanical Lifecycle](capabilities/lifecycle.json) | 18/25 | Strongest practical coverage. [Lineage and lifecycle](../botanical-lifecycle.md) support scoped propagation, milestone, bloom and sport workflows. Correction, provenance detail and evidence retention vary. Verify native bloom correction wiring. |
| [Products & Recipes](capabilities/recipes.json) | 12/43 | Foundational with integrity hold. [Catalog](../workflows.md) validation and scaling serve common reads. Structured composition, guidance, product lifecycle, substrate versions and lossless writes are incomplete. |
| [Intelligence & Research](capabilities/intelligence.json) | 18/27 | Strong bounded reads. [Reports](../collection-intelligence.md) and history filters were exercised. Aggregate contributors, watch management, asynchronous research and recommendation follow-through are incomplete. Provider controls remain restricted. |
| [Media & Documentation](capabilities/media.json) | 32/62 | Operational but incomplete. [Evidence, reports and private files](../visual-records.md) enforce source access. Direct upload, gallery discovery, history exports, interactive handoffs and template discovery are incomplete. Hosted binary rendering is unverified. |
| [Workflows & Automation](capabilities/workflows.json) | 32/51 | Stronger execution than authoring. [Protocols](../workflows.md) support enrollment, progress, evidence and reviewed decisions. Full graph editing, parameters, conditional stages, temporary settings and responsibilities need native assistance. Downtime and restore tested locally. |

## Transport and client readiness

[Registry](../../../lib/integrations/registry.ts) → [REST](../../../lib/integrations/rest.ts) or [MCP](../../../lib/integrations/mcp.ts) → [shared service](../../../lib/integrations/service.ts) → scoped domain handlers. [OpenAPI](../../../lib/integrations/openapi.ts) describes registered contracts. Tool visibility depends on the connection. Compare current discovery after a grant change or upgrade. The runtime OAuth catalog is generated during build. A previously checked-in snapshot alone is insufficient evidence.

The original ten reads passed paired runtime tests. Broader fixtures exercised selected writes, authorization changes, concurrent use and replay. The official SDK compiled all tool schemas. The field comparison nevertheless found that `products.create` and `products.update` lose the input properties of the product union in tool discovery. REST schemas remain descriptive. Known arguments replayed successfully. `care.accessions.query` intentionally omits a nonportable genus pattern from MCP discovery but enforces it when called. Template options supply `value` instead of the required `format`, causing failure on both transports.

A future native client could use first-party OAuth with PKCE, resource IDs, typed requests, reviewed browser links, optimistic checks, idempotency and private document jobs. It would need better effective-scope discovery, consistent pagination, settings, conflict recovery, upload support and historical synchronization. Treat offline writes as pending proposals. Keep intent and key together, recheck authorization and current state before sending, and never guess whether physical work occurred. Offset pagination under concurrent edits cannot provide reliable offline replication. C-PAGE, C-REVIEW and C-RETRY address these issues.

## Authority, evidence and recovery

- **Access.** [Grants](../permission-groups.md) intersect enabled policy, client ceiling, current user, token, membership, role, resource and dependencies. Scope alternatives union within one permission. A self grant does not confer a collection. Moving a plant changes visibility. Check the destination separately. A graph-wide merge or campaign needs authority over the complete affected set. Do not expand reviewed IDs. A raised client ceiling did not give the synthetic next operation to an existing grant.
- **Deliberate boundaries.** Keep credential handling, grant administration, MFA, site policy, deployment, storage cleanup, raw backups, provider execution, moderation overrides and unaudited destructive changes out of connector tools. A browser confirming a review is separate from reporting physical work. Exclusions and their reasons are in the records. Readable Green Thumb advice remains advice even when present in care history.
- **Facts.** A planned treatment, due task, inspection with no reported issue or recommendation proves no physical action or outcome. Preserve exact event type, actor, time, local day and evidence. A 68-plant preparation is one mix with per-plant applications. Never multiply product consumption by 68 or invent an equal per-plant dose. A skipped participant remains pending. Keep non-measurement distinct from zero. See [journeys F–L](scenarios.md).
- **History.** Movement, recipe dependencies, watering amendments and regimen snapshots preserve significant history in tested paths. The external watering correction retained the original date and recalculated the due date. General amendments, linked application voids, issue evidence and outcome correction are narrower. [Catalog parsing](../../../lib/integrations/workflow-contracts.ts) can materialize defaults before [the update handler](../../../lib/integrations/catalog.ts) checks omission. Review ingredient-role replacement separately in [catalog service](../../../lib/catalog-service.ts). No inferred backfill.
- **Audit and retry.** [Activity](../../../lib/integrations/security.ts) records actor, authorization, client, operation, interface, request ID, time, duration and outcome where available. It cannot reconstruct a missing payload. [Receipts](../../../lib/integrations/mutations.ts) protect retries within an authorization and operation. Reuse the original key with identical parsed inputs. A changed request conflicts. [Retention](../../../lib/integrations/retention.ts) defaults to 90 days for result compaction. Expired bodies return 410 and key/hash tombstones persist. Approval status has a separate media and sharing dispatch gap (B-CORE-06).
- **Background work.** Authorization must still hold when a job runs or a document downloads. A bounded artifact list and timer-driven progression are not a general job feed. Local restore rejected a previously approved edit and preserved committed receipts. Restored claims respected holds, leases and revoked authority. Supported restore invalidates external credentials. Restoring the entire machine returns local state to the checkpoint and cannot preserve later revocations independently.

## Limits and task completion

[Operational examples](scenarios.md) cover acquisition through identity correction, scheduling, care sessions, issue observation, a 68-plant regimen, concurrent protocols, repotting, propagation, evidence, sitter packets, history and authorization recovery. [Permission planning](journey-permissions.md) includes additional direct dependencies. A client should choose the narrowest route for the actual intent. For example, grouping two checks on one plant does not record an issue observation. A sitter report does not guarantee future conditional transitions.

| Boundary | Consequence |
|---|---|
| Default incoming 3,000/min, authorization 120/min, user 300/min, client 1,000/min, request body 65,536 bytes | Respect rate responses. Avoid per-record polling across large collections. Actual server configuration may differ. |
| Original searches up to 100, offset 10,000, text 200 characters. Location descendants bounded by depth 32 and 5,000 locations | Partition large queries, retain stable IDs and scope, do not infer a complete history from one page. Use endpoint-specific bounds for newer queries. |
| Routine reports up to 50 targets, proactive group 2–4 types, single-product preparation up to 100, generic enrollment up to 50 | Use one correct composite operation. Splitting a physical preparation changes its meaning. A whole native campaign may require a different authority or intervention. |
| Photo timeline up to 40, comparison 2–4, reports 1–20 plants and 3,000,000 bytes, saved documents seven days | Check media authority and pagination separately. Use bounded evidence, process downloads privately and refresh expired artifacts. |

[Scale data](validation.md) show queue queries rising from 29 to 68 over 150 to 5,000 plants. This sample did not show one queue query per plant. Client-side detail retrieval after a broad search can still create one additional call per plant. Batch related reads where available. Instrument large histories, repeated aggregates, duplicate work, media payloads and worker contention before increasing caps. No universal bound was established for every internal query.

## Reconciliation, review and next steps

The [guide](README.md) replaces incremental coverage notes. Earlier counts, the original ten reads and earlier provider assumptions remain in [archived evidence](history-6224b9a.md) and labeled historical reports. Active guides now distinguish actual writes, conditional dependencies, limitations and approval steps. The root introduction is pinned by [the reviewed controller](../../../scripts/deployment-agent/workflow_release.py). Its read-only wording is superseded by the current guide. Preserve the pin until a reviewed controller change can accommodate an editorial correction.

Domain review corrected merged registration, evidence modes, grouped care, filters, provenance, definition completeness and treatment distinctions. Independent cross-checks confirmed operation and transport counts, found omitted dossier permissions and media status limitations, distinguished scheduled and proactive checks, separated the report from its CSV and added the restricted Green Thumb deletion. Corrected warnings and recomputed the classification table after review. The [acceptance ledger](checklist.md) tracks coverage. [Contributor rules](../../../AGENTS.md) and the semantic checker require explicit decisions on subsequent changes.

1. [VI-B](phase-vi-b-backlog.md) fixes integrity, read boundaries and blocked workflows, then closes domain gaps with linked acceptance cases.
2. [VI-C](phase-vi-c-backlog.md) restores usable discovery, aligns descriptions, cursors, errors, review and service reuse while preserving clients.
3. [VI-D](phase-vi-d-certification.md) requires candidate-level contract, browser, client, recovery, performance and release evidence. It separates future breeding, stock, phenotype and telemetry products from current gaps.

[Validation](validation.md) records the executed suites, four failing product checks, corrected fixture setup, local browser and SDK evidence and the limits of external testing. The remaining unverified records are linked treatment visibility, native bloom correction and hosted gallery delivery. Earlier owner confirmation that ChatGPT loaded 183 tools does not certify this source revision. No deployment, publication, credential change or new capability is part of this assessment.
