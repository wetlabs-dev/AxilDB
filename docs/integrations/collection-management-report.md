> **Historical evidence** · This report describes its own revision and tests. Consult the [coverage guide](coverage/README.md) for current behavior and limitations.

# Collection-management implementation report

## 1. Executive summary

The two production-discovered workflow gaps are implemented: ordinary individual movement and human-reviewed, dependency-aware fertilizer consolidation. Twelve default-denied operations bring the registry to 39 REST/MCP operations. Security work reduced the reproduced npm audit from 19 findings to zero and resolved all ten collection-scope checker findings. This stage deliberately leaves secondary acquisition, general metadata and treatment-lifecycle expansion for subsequent work.

## 2. Repository baseline

Started on `main` at `357d7cf03e8db8fb84d35d8488bb74d9f1b55202`, with a clean working tree before the security update. Existing first-party OAuth, ten foundational reads and seventeen catalog/care/treatment operations were retained. GitHub authentication (`wetlabs-dev`) and npm connectivity were checked before edits.

## 3. Initial audit

Recipe dependencies lived in definition husbandry guides and instance overrides; no external dependency/consolidation operation existed. Movement was a web action. Approval wording asserted completed physical care for every preview. Receipts retained full responses indefinitely. The audit reproduced 19 dependency findings and ten scope-check findings. See the [security review](security-review-2026-12-11.md).

## 4. Architectural decisions

Keep the registry, transport adapters, authorization model, transaction wrapper and receipts. Add a relational workflow dispatcher, bounded dependency graph and operation-specific approval presentation. Require explicit mappings and existing valid destinations. Reject oversized or inaccessible graphs rather than partially migrating them. No parallel OAuth or approval framework.

## 5. Existing services reused

Canonical location compatibility/environment resolution, movement events, effective fertilizer resolution, care-cadence resolution, recipe catalog validation, role/MFA checks, scoped resource predicates, mutation receipts, audit attribution and signed-in Next server actions.

## 6. New shared services

`lib/plant-movement-service.ts` now serves both browser movement and external movement. `lib/recipe-lifecycle-service.ts` supplies graph enumeration, dependency locking, archival/restoration and consolidation; browser archival/restoration uses it too. `lib/recipe-comparison.ts` performs deterministic normalization. The extraction also fixes movement from an unassigned location, which the original nullable SQL predicate excluded.

## 7. Generalized approval

The existing preview table, review URL and browser server action now handle movement and relational changes. Those forms approve exact record changes rather than attest physical care. Review includes the client, expiry, mappings, affected accessions, dependency counts and warnings. Denial is persisted. Tools cannot approve. Commit rechecks live authority, versions and the graph before writing.

## 8. Recipe dependency model

Definition defaults and direct overrides are enumerated regardless of active/inactive state. All instances attached to a referenced definition are considered potentially affected, including those with unrelated explicit overrides and inactive plants. Canonical resolution identifies effective/inherited usage. Historical counts are separate. Pending care approvals are included; treatment plans have no fertilizer-recipe edge in the current schema. Cross-collection edges or inaccessible pending approvals block analysis without disclosing details.

## 9. Usage

`recipes.usage.read` returns direct, inherited, effective and potential plant IDs, definition IDs, historical counts, source guidance and pending derived-care/approval information. Complete collection authority is required for all related read permissions. Limits are 250 related guides/overrides/plants; oversized graphs fail. A recipe’s inactive flag is never used to conclude it is unused.

## 10. Comparison

Explicit product IDs and quantities per liter determine formulation identity. Metric mass and liquid volume remain distinct; explicit US fluid ounces and mass ounces have separate dimensions. US and imperial water gallons differ. Bare spoons/drops and prose quantities are ambiguous. Application methods and restrictions distinguish practical differences. Near comparisons require a supplied tolerance and never verify product labels or botanical suitability.

## 11. Assignment

Read direct/inherited/effective assignment with cadence state, then use a version-checked `SET` or `INHERIT` operation. Restoring inheritance clears only the recipe override. Pause, other husbandry fields, care cadence and history are preserved. The read model explicitly distinguishes no recipe, disabled, inherited and direct assignment. Arbitrary definition-default editing is not exposed independently; approved consolidation migrates defaults with their complete impact set.

## 12. Archival/restoration

Archival is now distinct from inactive status via `archivedAt`. Current default/override references and outstanding care approvals block archival. Historical references do not. Restore validates quantities, units and active products, and never restores former assignments. An integrity trigger prevents new references to retired recipes. Permanent deletion is not exposed; existing historical foreign-key deletion behavior is not represented as a safe external delete command.

## 13. Atomic consolidation

Up to twenty explicit mappings can target one or multiple existing destinations. Source IDs must be unique; sources cannot also be destinations, preventing cycles/chains within a plan. All pointer changes and source archival occur in one transaction. The complete graph hash includes relevant recipe/product rows, defaults, overrides, inheriting plants, cadence data, manual adjustments and permissions. A new dependency invalidates approval. Conservative table/advisory locks prevent concurrent graph changes during commit; contention aborts rather than partially committing. New-destination creation remains a separately validated staging step, explicitly documented.

## 14. Historical preservation

No care-event or treatment-application IDs, snapshots, quantities or dates are rewritten. Retired recipe rows and their products remain available. Missing legacy snapshot details are not fabricated. Existing individual-treatment legacy snapshot formats remain unchanged.

## 15. Care configuration preservation

Consolidation updates recipe pointers only. Canonical cadence intervals, units, status, pause fields, override rows and manual decisions remain unchanged. Source-specific recipe guidance remains on the archived source with its successor link; it is not copied into a potentially different destination formulation. This policy is reviewed explicitly. It does not claim that destination instructions automatically reproduce the old guidance.

## 16. Individual movement

`plants.instances.move` validates one active accession, its expected current location and an active same-collection destination. Source and destination scopes are independent; selected-plant scope alone cannot authorize a destination. Canonical environment warnings require acknowledgment. Idempotent retry returns the same result. Identity, acquisition and care history remain intact.

## 17. Bulk movement

Preview fixes 1–50 explicit targets. Human approval reviews movement and compatibility warnings. Commit locks targets and rechecks their state before canonical writes. Newly matching plants are not added. Unassigned plants are supported with `expectedCurrentLocationId: null`; cross-collection transfer and external movement to “no location” remain unsupported.

## 18. Acquisition

Deferred secondary scope. No external accession creation or private purchase/provenance mutation was added. Existing web workflows remain available.

## 19. Metadata and lifecycle

Deferred general notes/tags/status and correction tools. Movement is implemented; no unrestricted generic mutation or history deletion endpoint exists.

## 20. Locations

Existing scoped reads plus independent destination validation are reused. Creation, hierarchy changes, environment edits and quarantine-start commands remain web-only. Browser movement continues to support its existing quarantine behavior through the extracted service.

## 21. Care configuration

Effective recipe assignment and instance set/restore-inheritance are implemented. Full cadence editing and definition impact-preview commands remain secondary work. Existing Not Applicable and Not Scheduled semantics are retained.

## 22. Forecast/deconfliction

No new forecast, quiet-day, manual-rescheduling or conflict-resolution endpoint. Existing queue and calendar behavior remains canonical and was regression-tested. Movement changes the location consulted by future queue reads without rewriting recorded care.

## 23. Treatment lifecycle

Existing approved application recording remains supported and regression-tested. Plans, follow-ups, outcomes, corrections, ingredient-level actual deviations and treatment-recipe consolidation are deferred. No treatment is recorded merely because a plan or movement was approved.

## 24. Schema

Added fertilizer recipe `archivedAt`, `supersededById` and a self-relation, plus preview `deniedAt`. Added assignment integrity triggers for retired recipes. No production record migration or speculative historical backfill.

## 25. Migration

`20261211000000_relational_integration_workflows` applied successfully to the disposable PostgreSQL fixture database using the ordinary migration deploy path. Production deployment applies it automatically through existing infrastructure.

## 26–29. REST, MCP, permissions and scopes

The [enablement guide](collection-management.md) lists every new endpoint, tool, permission, scope, dependency and approval requirement, plus minimum workflow grants and exact examples. Every MCP tool invokes the same service as REST. Existing tokens and client maxima gain no implicit rights. Dependency analysis/consolidation requires collection-wide authority; individual assignment and movement support narrowed scopes subject to destination checks.

## 30. Control panel

New operations appear from registry metadata. The minimal preset is now explicitly limited to its original two connection permissions, preventing a new self-scoped status permission from joining it automatically. Preview status itself remains separately default-denied.

## 31. Audit

Canonical movement records/events retain user attribution. External receipts add authorization/client/operation/request identity and an idempotency hash. New audit entries store a result hash instead of duplicating full response payloads. Browser approval/denial is attributed to the signed-in user.

## 32. Dependency security

Final npm audit: zero vulnerabilities. Next 15 remained on its supported patch line; explicit Nodemailer/Sharp upgrades and a scoped PostCSS override addressed remaining findings. No forced blanket major upgrade. The [security review](security-review-2026-12-11.md) records significant advisory IDs, versions and reachability. Local image conversion and email construction passed; no external email was sent.

## 33. Scope findings

All ten reviewed and the checker passes. Actual missing collection predicates were added; existing composed predicates were made visible to the checker; photo collision reads were minimized and remain ownership-checked. Only two narrow intentional server-admin exceptions were added. No broad file/directory suppression.

## 34. Retention

The existing opportunistic and explicit maintenance paths compact at most 100 old receipt responses and delete at most 100 expired previews per pass. The existing audit retention setting defaults to ninety days. Key/hash tombstones remain indefinitely, so old retries cannot replay effects. Compacted results return 410; removed previews return 404. Failed commit transactions retain no partial effects or successful receipt.

## 35. Local measurements

Node 22.24.0, local PostgreSQL fixture database; not production guarantees:

| Operation | Size | Preview | Commit/read |
| --- | ---: | ---: | ---: |
| Movement | 10 | 59 ms | 139 ms |
| Movement | 50 | 158 ms | 454 ms |
| Recipe dependency read | 100 plants | — | 34 ms |
| Recipe dependency read | 250 plants | — | 42 ms |
| Existing care recording | 10 | 48 ms | 100 ms |
| Existing care recording | 50 | 57 ms | 382 ms |

The 251-plant graph is rejected. Larger mutations were not split or attempted. Concurrent large production workload was not benchmarked.

## 36. Automated verification

Passed registry/default-deny/schema/visibility checks; semantic comparison fixtures; relational database tests for scopes, retries, exact target movement, direct/inherited/override usage, inactive references, historical and pending dependencies, missing compound permissions, cyclic maps, multi-source/multi-destination consolidation, stale/new dependencies, denial/expiry, forced transaction rollback, archival/restoration, cadence/guidance/history preservation and retention. REST and official MCP SDK results were compared. Existing care/treatment tests passed, including snapshot preservation and concurrent receipt replay. Location compatibility, canonical location grouping, care cadence and scheduling checks passed.

## 37. Production-equivalent validation

TypeScript, integration lint, typography checks, coverage drift checks and the production build passed. Production build and database workflow tests used supported Node 22. Headless Chrome passed consent, permission preset/scope editing, revocation, CSRF rejection, physical-care recording, movement approval and consolidation approval/denial. Light/dark desktop/mobile layouts had no overflow or page errors; representative screenshots were also inspected. First-party OAuth passed on Node 22: discovery/JWKS, restricted database role, provisioning, session/password login, consent/CSRF/replay, PKCE, token issuance, refresh replay/rotation, role/client disabling, revocation, restart persistence, key rotation and official MCP SDK. Local HTTP browser fixtures used the normal development server; the separate production build correctly rejected plain HTTP. Production HTTPS protection was not relaxed. Tests use synthetic local data and do not certify hosted ChatGPT compatibility or production deployment.

## 38. Deployment

No new service, secret, port or routine environment setting. Existing migration/build/deployment flow and first-party OAuth provider remain in place. Users must deliberately enable new client maximum permissions and authorization grants in AxilDB; this is an application consent step, not infrastructure configuration.

## 39. Original workflows

The relocation request now uses `plants.instances.move`; the guide supplies exact inputs, permissions, validations and committed response. The consolidation request now uses search/read → comparison → usage → explicit mappings → preview → browser approval → atomic commit. It is supported when destinations are valid, complete dependencies are authorized and limits are met. The specification’s production plant/recipe examples were not mutated. Ambiguous formulations still require human clarification.

## 40. Coverage inventory

Updated domain classifications and generated registry/schema inventory: 175 application surfaces and 39 REST/MCP operations. OpenAPI derives from the same registry. The inventory remains a coverage map, not a claim of full application parity.

## 41. Remaining gaps

Secondary acquisition, general metadata/lifecycle, definition/cadence editing, forecasts/deconfliction, treatment plans/outcomes, repotting and correction workflows are deferred. Destination creation inside consolidation is staged separately. Only the explicit `RETAIN_SOURCE` guidance policy is supported. Bare spoon/drop conversions remain ambiguous. Dependency reads require whole-collection authority and are bounded; treatment recipe consolidation is unsupported. Browser/server-admin controls remain the only approval surface.

## 42. Native iOS readiness

The versioned REST contracts, structured errors, scoped authorization, receipts and operation metadata are reusable by a native client for these workflows. A complete native app still needs acquisition/media/synchronization/offline conflict contracts and broader lifecycle coverage. No iOS application or client certification is claimed.

## 43. Recommended next assignment

Implement acquisition and controlled accession metadata using canonical identity/provenance services, then focused care-configuration/forecast operations with persistent manual scheduling decisions. Keep botanical lifecycle and treatment-plan expansion as explicit bounded follow-ups, and revisit production contention before increasing graph or bulk limits.

Final reproducibility check: `npm ci --dry-run --ignore-scripts --no-audit` passed with the updated lockfile. Git diff whitespace validation passed. No production deployment or hosted ChatGPT session was exercised.
