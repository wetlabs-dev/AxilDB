> **Historical evidence** · This report describes its own revision and tests. Consult the [coverage guide](coverage/README.md) for current behavior and limitations.

> Historical phase-one report. External-provider authentication described here was superseded by [first-party OAuth](first-party-oauth-report.md).

# Phase 1 implementation report — December 8, 2026

## Outcome

Completed the existing partial external-integration work: ten read-only REST/MCP operations, registry-generated permission controls and OpenAPI, per-operation resource scopes, revocable personal/OAuth authorizations, provider identity linking, management/consent UI, activity/retention, migration, deployment configuration and automated checks. Integration enablement remains off by default. No collection-modifying tools were added.

The [integration guide](README.md) contains the architectural audit, reused functionality, modules, schema/migration instructions, authentication/authorization contracts, scope semantics, endpoint/tool inventory, administration, security, performance controls, environment variables, proxy requirements, ChatGPT connection steps and developer extension workflow.

## Executed validation

| Check | Result |
| --- | --- |
| `gh api user --jq .login` | Passed, `wetlabs-dev` (pre-change connectivity check) |
| npm registry connectivity | Passed outside sandbox; sandbox DNS lookup failed |
| Prisma migration deployment | All 60 migrations applied to a fresh disposable PostgreSQL schema, including the final integration migration and activity indexes |
| `npm run check:integrations` | Passed: ten contracts, registry failures, default deny, scope validation, visibility semantics, body bounds and sanitized errors |
| `npm run check:integrations:db` | Passed with real PostgreSQL and official MCP SDK client/server transport |
| REST/MCP parity | Passed for all ten operations and output schemas |
| Isolation/lifecycle | Passed for private/public collections, inaccessible IDs, per-operation scopes, descendants, movement, malformed cross-collection relations, membership removal, related-field redaction, expiration, disablement and revocation |
| OAuth JWT verification | Passed with real RS256 signatures and mocked trusted-provider JWKS response; issuer/audience/client/scope/expiry/issued-at rejection exercised |
| Abuse/protocol controls | Passed: body limits, invalid JSON, invalid Origin, authentication challenge, rate limit, unknown/stale tool and revoked connection failures |
| Browser management checks | Passed against the production build: consent preset, selected collection scope, permission update, revocation, CSRF rejection, light/dark at 1440/390 pixels, no overflow or page exceptions |
| `npm run check:typography` | Passed, including source audit and canonical-data boundaries |
| `npx tsc --noEmit --pretty false` | Passed |
| `npm run lint:integrations` | Passed; targeted ESLint config added for changed integration code |
| `npm run check:request-origin` | Passed |
| `npm run check:plant-identity` | Passed |
| `npm run check:workflows` | Passed |
| `npm run check:collection-defaults` | Passed |
| `npm run build` | Passed, including final TypeScript/build validation |
| `git diff --check` | Passed |

SDK testing uses the real Web-standard Streamable HTTP transport with an in-process fetch bridge. Browser tests additionally exercise real Next.js HTTP routing, cookie sessions and management origin checks. This is not a claim that a production ChatGPT account or MCP Inspector session was tested. UI screenshots were written to `/tmp/axildb-integration-ui`; the dark mobile screenshot was visually inspected. Automated checks cover layout and normal browser interaction, not assistive-technology certification. The final activity date-filter additions are type/build validated; browser automation primarily exercises consent and lifecycle rather than every filter combination.

## Existing repository failures and security findings

`npm run check:collection-scope` reports ten existing query-guardrail findings in AI Curator, photo, cadence-research and plant list code. Running the check in an extracted untouched `HEAD` produced the same ten findings. New integration selector/validation queries have narrow reviewed entries because they use the shared collection relation predicate. No unrelated existing queries were changed or suppressed.

The repository-wide `npm run lint` launches an interactive first-time Next ESLint configuration prompt and does not finish noninteractively. `lint:integrations` provides a deterministic passing check for this feature; repository-wide lint initialization is not silently claimed complete.

The original partial implementation pinned Zod 4.4.3, which the npm audit identified as vulnerable to oversized-collection memory exhaustion. It was upgraded to 4.6.7. The subsequent install audit reports **19 remaining findings: 1 low, 8 moderate, 8 high, 2 critical**, in dependencies already present in the baseline (including Next, build tooling, Nodemailer and Sharp). This task did not attempt unrelated major dependency upgrades. These findings require a separate dependency remediation review before treating the entire host application as security-cleared. External integrations remain opt-in.

## Assumptions, deviations and pending acceptance

- Uses a maintained external OAuth/OIDC provider instead of implementing an authorization server. Operators must configure discovery, S256, redirects, audience/resource binding, client registration and refresh protections. No production provider was supplied.
- Granular consent is an explicit AxilDB step before provider OAuth connection; provider redirects do not automatically embed the AxilDB scope panel. Missing consent fails closed. OIDC account-link callback logic is implemented and type-checked but **not independently exercised end to end against a provider**.
- Access tokens require RS256/ES256 JWTs with a stable cross-client subject. Opaque tokens and mismatched pairwise subjects are unsupported. Provider-level token revocation is bounded by JWT expiry; AxilDB grant changes are live per request.
- Uses SDK 1.32.2’s negotiated protocol support through 2025-11-25. Newer 2026-07-28 protocol behavior is not implemented. No persistent SSE subscription, session resumption or unsolicited list-change notifications; refreshing discovery reflects current permissions.
- Actual ChatGPT, Dot, production HTTPS, Cloudflare, provider refresh rotation and client registration remain manual acceptance milestones. Connection instructions and negative-test checklist are in the guide.
- Care queue and recipe retrieval are deferred under the specification’s prioritization clause; these require extracting existing reconciliation/nested resource logic safely. All writes, photographs, treatment recording, bulk workflows and autonomous modification remain deferred.
- Client and authorization overview lists are bounded to 100 records. Activity paginates; selector searches are bounded. Additional overview pagination and broader preset/bulk-edit conveniences are future enhancements.
- No new OAuth account system, AI inference, remote taxonomy calls, data migration or botanical record mutations were introduced. Personal-token issuance and security activity are the only writes outside integration configuration.
- PostgreSQL query deadlines bound work, but client disconnect does not cancel already-running Prisma queries. Per-process concurrency and shared fixed-window rates should be supplemented with reverse-proxy per-source limits.

## Recommended next phase

Configure and accept-test the production OAuth provider and a real ChatGPT connection, address the baseline dependency findings, then extend shared care/recipe services and their permission contracts. Any future write operation requires its own permission, explicit consent, bounded selection, idempotency, transactional behavior and preview/confirmation policy.
