> **Historical evidence** · This report describes its own revision and tests. Consult the [coverage guide](coverage/README.md) for current behavior and limitations.

# First-party OAuth implementation report

Date: December 9, 2026. This report supersedes the external-provider authentication portions of the phase-one report.

## Outcome and architecture

AxilDB now hosts OAuth authorization using existing AxilDB users, login sessions, administrator MFA and granular integration consent. Auth0 and external identity linking are no longer part of the connection flow. The existing ten read-only REST operations, corresponding MCP tools, permission registry, collection visibility, operation-specific resource scopes, DTOs and query service are preserved.

The authorization server is `oidc-provider` 9.16.1, a maintained MIT-licensed OAuth/OIDC implementation. Production runs its supported Node 22 LTS runtime. The library owns protocol validation, PKCE, code issuance, token exchange, refresh rotation, revocation, discovery and client authentication; AxilDB supplies persistence, account lookup and consent. This avoids implementing an authorization-code protocol from scratch.

OAuth runs as a supervised loopback child of the existing app container. Next exposes its public endpoints through a bounded proxy. This is a deliberate departure from the preferred separate-sidecar architecture: the installed deployment agent upgrades a fixed set of services with `--no-deps`, so adding a service would otherwise require updating host-side deployment configuration before the ordinary application update could deliver it. The selected arrangement preserves the existing app/Caddy/Cloudflare entry point and startup workflow. The child has a separate restricted PostgreSQL login and a sanitized environment; it is not an independent container/OS security boundary.

Assumptions: the standard deployment owns its PostgreSQL instance and migration role, uses its existing canonical HTTPS `NEXT_PUBLIC_APP_URL`, and already forwards ordinary application paths through the public proxy. Multiple independent AxilDB instances sharing one PostgreSQL cluster would need distinct runtime-role names; that topology is outside the existing deployment model.

## Implementation coverage

| Area | Final behavior |
| --- | --- |
| Existing components preserved | Registry, REST/MCP adapters, SDK transport, query authorization, per-operation resource scopes, personal tokens, collection membership and ordinary account authentication |
| Removed provider components | External JWT/JWKS trust, OIDC linking implementation, linking/callback routes, provider configuration fields and direct `oauth4webapi` dependency |
| Legacy migration | Old grants/history retained and marked for reconnection; legacy external tokens rejected; no email-based identity migration; personal-token grants preserved |
| Login interaction | Existing password/session login and administrator MFA; signed HttpOnly interaction cookie; loopback authenticated bridge; session/user/client-bound single-use database consent |
| Consent | Registered client name and exact return address, unverified-client notice, account, explicit registry permissions, eligible resource selectors, review, approve/deny, maximum 30-day grant |
| Registration | Bounded DCR with public or confidential client authentication; exact HTTPS/native loopback redirects; explicit rejection of wildcard and remote metadata references; current read-permission snapshot as client maximum |
| Tokens | S256 required, 60-second authorization code, five-minute opaque access token and ID token; opaque local issuance plus exact resource audience; ID tokens and external JWTs rejected by API |
| Refresh/revocation | Rotating refresh tokens, family revocation on replay, code replay rejection, authenticated revocation endpoint, immediate live authorization/client/user checks |
| Permission management | Existing registry-driven management retained; OAuth grants originate only in the protocol flow; revoked/expired grants cannot be revived through management; editing cannot extend the original OAuth expiry |
| Database | `OAuthArtifact`, `OAuthSecret`, `OAuthConsent`; first-party registration metadata/source fields; unique OAuth grant mapping and reauthorization flag; indexed hashed lookups and expiry cleanup |
| Persistence | PostgreSQL adapter with atomic consume, UTC handling matching Prisma timestamp columns, restricted role and bounded connection pool; no in-memory-only security state |
| Key management | Persistent generated RS256 key, signed-cookie keys, bridge key and runtime-role password; transactional/idempotent provisioning; explicit ordinary/emergency rotation with supervisor reload |
| Secrets | Stored under existing database and backup access controls; private keys and client-secret metadata excluded from public/API management responses; no new secrets committed |
| Audit | Consent and provider lifecycle events, REST/MCP/management activity, identifiers and outcomes where resolved, no bearer material or request/result bodies |
| Docker/startup | Production dependencies included, existing migration service provisions keys/role, supervisor retries OAuth failures while Next remains running |
| Routing | Same public hostname and app service; Next proxies OAuth and discovery; existing Caddy and Cloudflare routing reused; no new public port or tunnel service |
| Deployment health | Existing readiness endpoint checks public proxy discovery, issuer/endpoints, resource metadata, JWKS, MCP challenge and invalid-bearer rejection; 15-second success cache; no privileged synthetic production user |
| Backup/restore | Existing full database dump contains OAuth state/secrets; supported restore release invalidates external credentials and reapplies role credentials/grants before service release |
| Security headers | Non-cacheable protocol responses, no-referrer policy, consent framing prohibition, Secure cookies on HTTPS, canonical authority overwritten at the private service boundary |
| Resource bounds | Five OAuth DB connections, SQL deadlines, body/time limits, shared request/registration budgets, client quota, bounded artifact cleanup and existing integration rate/concurrency limits |

The existing operation-permission and resource-scope intersection remains the effective authority. The coarse protocol scope `axildb.read` does not grant plant, collection, location or account operations. New operations do not appear in existing user grants or client maxima automatically. Ordinary collection and botanical data are not migrated or reformatted.

## Executed validation

All checks used disposable local state; no production user or provider configuration was changed.

| Check | Result |
| --- | --- |
| `gh api user --jq .login` | Passed; authenticated as `wetlabs-dev` |
| npm registry connectivity | Passed; queried the provider and Inspector package versions |
| `npm run check:integrations` | Passed; ten registry contracts, default deny, scope validation, visibility parity, body limits and sanitized errors |
| `npm run check:integrations:db` | Passed; all ten REST/MCP operations and DTO parity, scopes, descendants, movement, malformed relationships, pagination, redaction, visibility/membership changes, lifecycle, legacy-token rejection and audit secrecy |
| `node scripts/oauth/check.mjs --start-service --inspector` | Passed; real browser existing-session/password login, consent approval/denial, CSRF and consumed-handoff rejection, code/S256, opaque access, wrong audience, ID-token rejection, refresh rotation/replay, code replay, permission reduction, user/client disable, token revocation, native redirect preservation, restricted DB privileges, concurrent provisioning, process restart, normal/emergency key rotation and audit secrecy |
| MCP Inspector 2.18.0 | Passed authenticated HTTP initialization and `tools/list` using a real issued OAuth token; the official SDK also called `get_current_user` with that token |
| `npm run check:integrations:ui` | Passed; personal-token consent/preset/resource selection/update/revoke, CSRF rejection, light/dark layouts at 1440 and 390 pixels, no overflow or browser errors |
| `node scripts/oauth/check-recovery.mjs` | Passed; real PostgreSQL dump/restore into a separate temporary database, identical persisted secrets, external credential invalidation, restored restricted-role permissions |
| Python migration regression suite | Passed, 29 tests |
| `npm run check:typography` | Passed all typography/editorial/audit stages |
| `npm run lint:integrations` | Passed |
| `npx tsc --noEmit` | Passed |
| Production Docker build | Passed on Node 22; final validation image includes the completed source |
| `node scripts/oauth/check-deployment.mjs` | Passed; real Node 22 container startup, canonical metadata/JWKS, public readiness checks, unauthenticated rejection, OAuth child failure with ordinary login still available, automatic recovery, container recreation and unchanged keys |
| `npm run check:collection-scope` | Still reports ten pre-existing findings in untouched application/AI files; no new integration finding |

The required network and IPC commands were retried outside the sandbox when necessary. MCP Inspector's initial npm download failed with sandbox DNS restrictions, then succeeded after escalation. Local Node 26 emits the provider's non-LTS warning; the production image uses Node 22. The build reports the repository's existing 19 dependency-audit findings (1 low, 8 moderate, 8 high, 2 critical); this change does not claim to remediate unrelated dependency risks. The repository-wide interactive Next lint configuration was not substituted for the targeted integration lint check.

## Compatibility, limitations and departures

Actual hosted ChatGPT and Dot connections, the production Cloudflare account, and live production deployment were not available for verification. Inspector was run in CLI mode with a real OAuth bearer token; its interactive OAuth browser UI was not independently exercised. The browser protocol tests cover registration through token issuance separately. These results are not a claim that a ChatGPT account was connected.

DCR is supported; CIMD and a separate administrator pre-registration UI are not. Clients that mandate CIMD, browser cross-origin token fetches, or manually supplied pre-registered credentials require additional reviewed support. Registration names are unverified, and no arbitrary remote client metadata is fetched. Client compatibility targets the existing SDK transport; it does not claim every newer MCP authorization extension. Introspection, device/password/client-credentials grants and write tools are intentionally disabled.

Cross-account changes during an already-bound consent interaction fail closed. Seamless account switching within an active provider browser session, every administrator MFA transition, forced expiry of every artifact type, and high-volume concurrent protocol load were not independently tested. Current-account checks and the existing MFA implementation are retained; the documented browser tests cover ordinary password login and session reuse.

The runtime role and signed state are persisted in the application database. There is no new KMS or application-level database-secret encryption. Existing protected full-backup handling applies. Raw database restores outside the supported migration tooling must apply the same invalidation/role-provisioning procedure before reopening external access. Emergency key rotation revokes OAuth grants and artifacts; personal tokens are independently revocable and are invalidated by supported full restore release.

Overview lists retain their existing 100-record bound. Shared OAuth rate limits are deliberately independent of spoofable forwarded IP headers; per-source edge limits can supplement them. Audit events without an identified actor are visible only to administrators. No external-provider fallback remains in token validation.

## Deployment and connection steps

The normal AxilDB deployment runs schema migration and secret/role provisioning, builds and starts OAuth with the app, and exercises readiness automatically. No Auth0 tenant, OAuth-specific environment file, signing-key generation command, proxy edit, new tunnel route, or manual service startup is required for this change. An existing disabled integration policy remains disabled until an administrator enables it in Account → Integrations.

In a compatible client, add the canonical `/mcp` URL with OAuth. The client registers, opens AxilDB sign-in/consent, and receives its code and tokens after approval. Select only the required operations and resources. Manage or revoke the connection in Account → Integrations. OpenAI credentials remain on the OpenAI side; AxilDB credentials establish the user authorizing this separate, revocable external grant.

For rollback, disable external integrations before running an app version that uses the superseded provider trust model. The database additions are additive and should not be destructively reversed. Routine container recreation preserves grants; deliberate restore release requires reconnecting external clients.

Recommended next phase: verify the hosted ChatGPT connection after normal deployment, add narrowly scoped client-metadata support only if required by that client, then continue API-first registry expansion with explicit resource contracts before exposing write operations.
