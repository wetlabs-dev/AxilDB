# Phase VI-D · Certification gates

Phase VI-A established the baseline. [VI-B’s first release](phase-vi-b-01.md) addressed the original blockers. Recheck them against the candidate.

Local regression budgets, set before sampling, allow 3 s and 120 queries for the 5,000-plant queue and 1 s and 60 queries for a 100-member preview (warm p95, 20 reads after first observation). Allow 1.5 GiB peak process RSS and 64 MiB serialized results. Local HTTP should stay under 2 s p95 per transport and 30 s per request, excluding deliberate timeout fixtures. These limits apply to synthetic data on the test host.

## Release evidence

Freeze a candidate SHA and deployed baseline. Record runtime, database schema, OS and architecture, SDK and hosted client versions, fixture seed, exact commands, results, redacted request IDs, dates and responsible reviewer. Preserve review decisions and evidence outside disposable databases. Test a clean installation and an upgrade from the same deployed baseline. Each gate needs independent sign-off with linked artifacts and any unmet requirement explicitly open.

| Gate | Evidence required |
|---|---|
| Inventory | Regenerate [coverage](README.md) twice without drift. Independently trace all native changes, every operation, REST path, MCP schema, handler, group and permission. Every applicable gap resolved or explicitly scoped by the owner. No unknowns in a certified claim. |
| Contracts | For each operation compare successful and invalid calls across both transports with official SDK and actual HTTP. Exercise nested discriminators, omitted, null and zero, units, dates, boundaries, repeated fields, unexpected inputs and redactions. Compare IDs, stored effects, reasons and output. Record intentional discovery differences. |
| Security and authority | Matrix of site, client, grant, user, MFA, role, grant expiry, current and moved resources, descendant limits, revoked dependencies and unrelated collections. Include public reader, absent membership, administrator and archived state. Resolve B-HLT-08. Verify denial in reads, previews, commits, jobs and retry. Repeat future-operation denial. |
| Human review and history | Execute [A–Z](scenarios.md) end to end with synthetic private data. Verify exact membership, changed-input rejection, concurrent edits, consent revocation, stale decisions, human attestations, measured and omitted volumes, event attribution, void and correction chains, no inferred actions and no duplicate effects. Compare native and external histories. |
| Operations | Exercise approval expiry, crash before and after commit, retry from the other transport, worker restart, leases, notification suppression, stalled jobs, moderation and held restores. Verify current keys, external revocation, media isolation, tombstones and time-based progress after restore. |
| Performance | Measure cold and warm latency, query count, peak memory and payload sizes for the [observed scales](validation.md), maximum legal batches, repeated pagination, stale updates, many histories and simultaneous clients. Set budgets before testing. Record p50/p95 and timeout behavior with no incomplete success or silent truncation. |
| Clients | Verify full and restricted catalog refresh in hosted ChatGPT and any supported second client with designated test grants. Demonstrate discovery, consent, token rotation, revocation, binary visibility, report download, review links and interrupted retries. Redact artifacts. Record unavailable clients as unverified and limit any compatibility claim accordingly. |
| Release | Rehearse the web updater, grants, backup, migrations, verification, image rollback and supported restore on isolated Phase II infrastructure. Record native amd64 image hashes, SBOMs, scanner results, residual decisions and rollback evidence. No live deployment as part of certification. |
| Documentation | Cross-check setup, generated counts, role and approval examples, exclusions, migration guidance, domain pages and test limitations against the exact candidate with a second reviewer. |

Keep generation and drift checks, contract and permission matrices, regression fixtures for every P0/P1 defect, default denial, factual consistency, browser confirmation and retry tests on each relevant change. Keep scale, recovery, image, upgrade and hosted evidence as release gates. Never count an unavailable client or unrun restore as a pass. Publish a bounded statement of exactly what was tested. A known integrity or authorization failure blocks sign-off.

## Future native work · P4

Review of the [data model](../../../prisma/schema.prisma), [native surfaces](inventory.json) and [capability records](capabilities/) distinguishes prospective products from missing contracts. Recheck before opening a future workstream.

| Possible native project | What already exists and where the boundary lies |
|---|---|
| Structured breeding programs, parent objectives, pollen inventory and seed lots | Propagation events, children, accession lineage and bloom evidence support recorded relationships. No dedicated multi-generation program, stock or seed-lot lifecycle identified. |
| Repeated quantitative phenotype and growth series | Sport stability, observations, photos and bloom dates provide evidence. No general trait measurement series and experiment schema identified. |
| Sensor ingestion and telemetry | Location conditions, light and environmental fit are inputs or derived reports. No continuous device stream and retention lifecycle identified. |
| Physical inventory and replenishment | Product definitions, purchase details and mixture amounts do not constitute per-lot stock, movement and replenishment accounting. |
| Prospective experimental analytics | Existing bounded intelligence and audits count today. Controlled studies or predictive breeding comparisons would require native design. |

Native photo upload already exists. Treat the external evidence path and hosted delivery gaps as [media findings](gaps-research.md), rather than inventing a missing native feature. Assess new products with the same coverage process when designed.
