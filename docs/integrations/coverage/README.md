# AxilDB integration coverage

[Phase VIII-F](phase-viii-f.md) extends paired enrollment to existing plants. Check the accession and both step numbers before approval. Refresh tools for the updated instructions.

[Phase VIII-E](phase-viii-e.md) lets a purchased plant join a botanical protocol and a condition-linked treatment plan in one review. Refresh tools for updated guidance. Existing permissions still apply.

[Phase VIII-D](phase-viii-d.md) connects an exact purchase position to a new condition report, quarantine and a treatment plan in one review. Refresh tools for updated guidance. No new permissions are required.

[Phase VIII-C](phase-viii-c.md) builds on `f29a4c1`. A condition reported on an existing plant can lead to quarantine and a treatment plan in one review.

[Phase VIII-B](phase-viii-b.md) builds on `19622d0`. A purchase can now feed notes and botanical enrollment in the same approved plan. Existing permission pairs remain required.

[Garbage collection](../../APPLICATION_UPDATES.md#garbage-collection-on-phase-ii) stays in the verified server administrator interface. REST and MCP cannot inventory host files, approve removal or submit cleanup jobs.

Fertilizer approval combines catalog creation, assignment and paid research scheduling. Only the authenticated server administrator review action can perform it. No existing REST or MCP recipe, cadence or review permission authorizes this compound action. Catalog access repair is also internal. The optional photograph checklist uses the existing definition surface.

Provider credit verification, server-wide AI resumption and recovery of credit-blocked jobs remain exclusive to the server administrator interface. These actions can restart spending across collections. REST and MCP grants do not authorize them.

[Manual screenshots](manual-screenshots.md) builds on `5400ac5`. The [change log](manual-screenshots.md#change-log) and personal dashboard dismissal are browser-only. Pairing, rebuilds and publication remain server administrator actions outside REST and MCP.

**[Phase VI-D local certification](phase-vi-d-results.md)** builds on [coordinated care](phase-vi-c-02.md) at `e096bd7`. [Wishlist Watch](wishlist-watch.md) on `32e132f` adds ten permissions. [Phase VII-A](phase-vii-a.md) builds on `23d0412` and adds eight optional acquisition and provenance permissions. [Phase VII-B](phase-vii-b.md) builds on `1086063` and adds seven optional local identity permissions. [Phase VII-C](phase-vii-c.md) builds on `6c84d14` and adds nine optional research and recommendation permissions. [Phase VII-D](phase-vii-d.md) builds on `2c317b1` and adds ten optional search, photo and notification permissions. [Phase VIII-A](phase-viii-a.md) builds on `2196e02` and adds three optional permissions for coordinated changes. There are 570 registered operations across REST and MCP. We assessed 507 capabilities, including native actions that should remain private. [Read the assessment](phase-vi-a-assessment.md) for historical maturity and workflow limits and [metrics](metrics.md) for current rates. A connection only sees the subset its grants permit.

[Phase VI-C release 1](phase-vi-c-01.md) introduced the grant planner, history cursors and retry guidance. [Compatibility checks](compatibility.md) now run on each native release.

[Phase VI-B release 10](phase-vi-b-10.md) adds separate acquired pot reads and reviewed corrections. Hosted file delivery remains unverified.

[Phase VI-B release 9](phase-vi-b-09.md) adds personal preferences, historical observations, calibration evidence and printed plant label resolution.

[Phase VI-B release 8](phase-vi-b-08.md) adds formulation evidence, treatment precautions and versioned substrate mixes. The [Wishlist and Pipeline](wishlist-redesign.md) release remains available.

[Phase VI-B release 7](phase-vi-b-07.md) adds photo requests, evidence review, mixed labels, domain exports, saved document recovery and private handoffs. All 21 new permissions start disabled.

[Phase VI-B release 6](phase-vi-b-06.md) adds report members, research tracking, recommendation feedback and personal schedules. All 16 new permissions start disabled.

**[Phase VI-B release 5](phase-vi-b-05.md)** adds 46 default-denied permissions for botanical lifecycle, propagation, lineage and Workflows.

**[Phase VI-B release 4](phase-vi-b-04.md)** adds 103 default-denied permissions for care, inspections, health and treatments.

**[Phase VI-B release 3](phase-vi-b-03.md)** adds reviewed merges, limited transfers and collection administration. Its 65 additional permissions start disabled.

**[Phase VI-B release 2](phase-vi-b-02.md)** adds collection identity, confirmed purchases, provenance and product management. All 25 new permissions start disabled.

**[Phase VI-B release 1](phase-vi-b-01.md)** covers recipe preservation, measured approvals, linked treatment visibility, valid outcome counts, media review status and tool discovery. Earlier evidence describes the pre-fix version.

| I want to… | Start here |
|---|---|
| Connect, diagnose or restrict a client | [Setup](../README.md) · [Permissions](../permission-groups.md) |
| Check a complete task, intervention or grant | [26 journeys](scenarios.md) · [Permission planning](journey-permissions.md) |
| Look up a route or tool | [Operation crosswalk](operations.md) · [Generated metadata](inventory.json) |
| Check a field or missing action | [Capability files](capabilities/) · [Counts by domain and group](metrics.md) |
| Check how conclusions were tested | [Validation](validation.md) · [Acceptance ledger](checklist.md) |
| Plan further development | [VI-B functional gaps](phase-vi-b-backlog.md) · [VI-C consolidation](phase-vi-c-backlog.md) · [VI-D certification](phase-vi-d-certification.md) |

## What you can do

First-party OAuth identifies the connection. The client ceiling, individual grants, current role, resource access and source dependencies determine which operations can run. A signed-in review can authorize a change. Only the person reporting physical work can attest that it happened.

| Group | Examples available | Important limits |
|---|---|---|
| [Core Access](capabilities/core.json) | Preferences, history and approval lookup | Keep MFA setup, grant administration and backups in AxilDB. |
| [Collection Management](../collection-management.md) | Search, acquisition, movement, merges and location edits | Review the exact impact in AxilDB before consolidation. |
| [Care & Husbandry](../operations.md) | Queue, intervals, Quiet Days and care recording | Up to 50 routine targets or 500 active plants in a definition cadence review. |
| [Health & Treatments](../workflows.md) | Observations, treatments and corrections | Review the specific regimen steps. Distinguish batch totals from measured amounts per plant. |
| [Botanical Lifecycle](../botanical-lifecycle.md) | Propagation, parentage, blooms and sports | Recording evidence never establishes formal registration. |
| [Products & Recipes](phase-vi-b-08.md) | Review formulations, precautions and substrate versions | A successful validation does not verify the manufacturer’s directions. |
| [Intelligence & Research](../collection-intelligence.md) | Reports, evidence and watch scheduling | Check the report limits. Provider controls stay private. |
| [Media & Documentation](phase-vi-b-07.md) | Photos, reports and handoffs | Complete requested uploads in AxilDB. Hosted downloads remain unverified. |
| [Workflows & Automation](phase-vi-b-05.md) | Draft, simulate, enroll and review progression | Up to 50 in generic enrollment. Use the regimen path for treatment steps. |

## How to use a record

Each file in [capabilities](capabilities/) represents one primary permission group. Filter by `domain` or `name`. The `id` is permanent. `native` points to implementations, `detail` explains the meaningful fields, modes, limits or exclusion, `authority` records the relevant controls and `evidence` links supporting files. Paths are repository-relative and may end in a symbol after `#`. A test path identifies available evidence or a place to extend coverage. Check the validation log for what actually ran. The [baseline](baseline.json) applies to all rows.

Join `operations` to [inventory.json](inventory.json) by exact registry ID for both transport names and contract metadata. A related operation can implement only part of an action, supply data or represent an alternative. Check `coverage` before attempting it. An empty list means no direct operation, including the shared retry guarantee marked `appliesTo` = `registered-writes`. `backlog` links original findings. Check the [release ledger](phase-vi-b-01.md) for completed work. [Surface links](surface-links.json) associate additional navigation or protected pages with their reviewed task. [Domains](domains.json) describe the broad registry families. A family with operations can still have missing capabilities.

Use `full` for equivalent behavior, `limited` for usable with bounded differences, `partial` for missing meaningful parts, `missing` for no working equivalent, `excluded` for deliberate boundaries, `na` for actions with no separate external meaning and `unverified` when evidence cannot resolve the question. See the [assessment](phase-vi-a-assessment.md) for denominators.

## Maintenance

The collection home dashboard uses browser-only links to existing review, care, treatment and activity surfaces. Its location bars use the same Today tasks and parent locations as the Care Queue. The activity filters, compact forecast, verified exception summaries and resume links do not add an integration operation or grant. External callers continue to use the existing scoped domain reads.

1. Review changed pages, actions, services, models, background jobs and fields. Update the stable task, source references, classification, permission decision, limits, linked findings and affected journeys. Document the distinction if only one transport supports the task. Verify the applicable baseline.
2. Register accepted operations once, assign a group, default-deny and exercise shared authorization, denial, approval, recovery and factual-integrity paths. Follow [AGENTS.md](../../../AGENTS.md).
3. Regenerate and validate from the repository root.

```sh
npm run integrations:inventory
npm run check:integration-coverage
node --import tsx scripts/check-integration-coverage.ts --write
node --import tsx scripts/check-integration-coverage.ts
```

4. Review the generated diff and current guides. Structural checks cannot discover a new mode added to an existing form or judge whether a projection is sufficient. Run the applicable [fixture tests](validation.md). Keep dated evidence instead of rewriting previous results.

[Archived coverage notes](history-6224b9a.md) retain earlier milestones. Current behavior is governed by this guide, reviewed records and the implementation at the stated baseline. The old “read-only” description in the pinned repository introduction applies only to the initial subset.
