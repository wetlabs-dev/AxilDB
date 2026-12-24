# AxilDB contributor guidance

Follow [the typographic and editorial standard](docs/design/typography.md) for human-readable copy.

- Use intended Unicode in static UI text and explicit display formatters for dynamic prose/measurements.
- Use the shared botanical renderer for scientific names; keep cultivars, ranks, hybrid signs and authorities upright.
- Keep canonical data, inputs, machine exports, commands, logs and identifiers exact. Do not rewrite stored data or scan/mutate the DOM for typography.
- Reuse existing fonts, themes, unit preferences, precision and calendar/timezone logic.
- Run `npm run check:typography`, applicable regression checks, TypeScript and production build for relevant changes. Document test limitations honestly.

## External API and MCP coverage

For application features, API contracts, permissions or shared-service changes, review and update [the integration coverage inventory](docs/integrations/coverage/README.md). Register external functionality once in `lib/integrations/registry.ts`, use shared application services, and keep every new permission default-denied. Document intentional exclusions and incomplete domain coverage honestly. Regenerate with `npm run integrations:inventory` and run `npm run check:integration-coverage`; generated metadata does not replace a semantic coverage review.

For each new or changed native capability, add or revise a stable record under `docs/integrations/coverage/capabilities/`. Record both transports, any justified single-transport distinction, intentional restriction, non-applicability or a deferral with reason and follow-up. Review reads, writes, omitted fields, scopes and dependencies, browser approval versus physical attestation, historical integrity, retries, audit and operational limits. Link native and external evidence, update guides and journeys and test success, denial and relevant boundaries. After the inventory commands above, regenerate with `node --import tsx scripts/check-integration-coverage.ts --write` and check without `--write`. Inspect the diff and reassess affected classifications even if no route changed. Use [isolated validation](docs/integrations/coverage/validation.md) for contract changes. Never grant access merely to increase coverage.

## Relational mutation safety

Use the shared movement and recipe lifecycle services for web and external writes. Consolidation must enumerate the complete bounded dependency graph, retain historical records and cadence settings, and commit atomically after browser approval. Distinguish physical-care attestation from approval of record changes. Enforce every compound permission independently, including destination scope. Never expand an approved target set or delete idempotency tombstones. Run `npm run check:integrations:relational` against the disposable fixture database for relevant changes.

## Dependency and container security

Follow [the vulnerability management guide](docs/security/README.md). Justify new dependencies, preserve lockfile integrity, use the supported Node runtime in `.nvmrc`, and install with `npm ci`. After dependency or image changes, run `npm run security:scan` with the affected built images and relevant regression tests. Review transitive and bundled tooling/native dependencies as well as root npm results. Refresh advisory databases, record image digests, and preserve SBOM/scan artifacts. Scanner failures are blockers, not clean results. Never suppress findings or accept residual risk without documented evidence and owner approval. Preserve TLS, authorization, MFA, secret handling and production data. Do not deploy or rotate production credentials during assessment without explicit authorization.

## Phase II runtime changes

Exercise the isolated rehearsal in scripts/deployment-agent/phase2.py after building runner, worker, backup and builder. Check the effective UID, capabilities, mount permissions, network boundaries, secret scope, migration hold and restored OAuth state. Preserve the native amd64 assessment and bundle input inventory alongside image digests. Keep routine topology rejection in place. Require a fresh verified recovery point and explicit owner approval before any production ownership, role or credential change. Review docs/security/exceptions.json without suppressing raw findings.

## Help illustrations

For visible changes, describe the impact on Help in the pull request. Review the affected scene in lib/manual-scenes.ts against the real page and check the caption, alternative text and focus at phone, tablet and desktop widths. Use only fictional fixture records and approved offline artwork. See docs/design/documentation-showcase.md for outstanding acceptance checks.

## Feature deployment

All future feature releases must be deployable end to end from the web application’s Updates interface on the hardened Phase II installation. Include required schema migrations, least-privilege grants, background services, backup verification, recovery and visible progress in the supported update workflow. Verify the upgrade from the currently deployed baseline and rehearse rollback before marking a feature release ready. A feature that requires manual VM commands is blocked for release until the updater supports it. Security mitigations may use separate owner-operated procedures. Preserve the current guard until a reviewed Phase II updater replaces the legacy path.

## Release notes

For every user-facing or administrator-facing change, follow [the change-log procedure](docs/CHANGE_LOG.md) in the same pull request. Update `lib/change-log.ts` with one categorized heading and plain-English explanation per distinct change. Preserve published edition IDs and backfill missing links to merged commits. Run `node --import tsx docs/tools/check-change-log.ts` and verify the dashboard and Help views. Explain any omission in the review.
