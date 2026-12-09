# External API and MCP, phase 1

AxilDB now provides a registry-driven, read-only external API and MCP adapter, with explicit per-operation resource grants. Integrations are **disabled by default**. This is a provider-integrated OAuth resource server, not a new OAuth authorization server.

## Architecture and repository audit

The existing Next.js App Router and Prisma/PostgreSQL deployment host both interfaces. `lib/integrations/registry.ts` defines permissions, contracts, REST routes, MCP metadata, scopes, risk and lifecycle. `service.ts` executes both interfaces through the same validated, bounded queries and intentional DTOs. The sole functional REST dispatcher is `/api/v1/[...operation]`; SDK tool registration and OpenAPI are derived from the registry. Unit checks reject duplicate IDs/routes/tool names, nonexistent handlers, invalid scopes and missing contracts. A route-inventory check prevents additional unregistered functional v1 route files.

Existing infrastructure reused:

- `lib/auth.ts`: normal account sessions, disabled-user handling, SHA-256 token hashing, administrator MFA gate.
- `lib/roles.ts` and collection visibility semantics: public/private visibility, active membership, legacy role normalization and archived collection denial. `lib/collection-visibility.ts` exposes the query predicate; parity and database tests cover these rules.
- `lib/prisma.ts`: shared pool and PostgreSQL transactions. No parallel database or collection ownership model.
- Existing UI controls, theme tokens, explicit typography formatting, and date formatting.
- Existing deployment migration mechanism, Compose environment files, Caddy proxy and health checks.

Internal routes and server actions are not suitable to expose wholesale: they use cookie sessions, collection context and sometimes perform reconciliation or mutations. The new service has deliberately small projections and no internal HTTP calls. Existing plant lists have page-specific filters rather than a reusable external search service. Initial accession search therefore searches `plantId`; definition search supports genus, species and cultivar. Care queue and recipe APIs are deferred: exposing them properly requires separating scheduling reconciliation and nested product/recipe authorization. No alternative care calculations were introduced.

The audit reviewed authentication, collections, roles, schema, application list queries, audit infrastructure, origin protection, workers, package checks, Compose, Caddy, and middleware. No checked-in Cloudflare tunnel configuration was found; production tunnel and OAuth settings require operator validation. Integration activity uses a separate minimal table because general application audit entries retain email and arbitrary metadata, which external request logs should avoid.

## Implemented operations

Every entry below is a GET operation under `/api/v1/`. Every permission defaults to denied.

| Path | Permission | MCP tool |
| --- | --- | --- |
| `info` | `site.info.read` | `get_server_info` |
| `me` | `account.profile.read` | `get_current_user` |
| `collections` | `collections.list` | `list_collections` |
| `collections/{id}` | `collections.read` | `get_collection` |
| `locations` | `locations.list` | `list_locations` |
| `locations/{id}` | `locations.read` | `get_location` |
| `plant-instances` | `plants.instances.search` | `search_plant_instances` |
| `plant-instances/{id}` | `plants.instances.read` | `get_plant_instance` |
| `plant-definitions` | `plants.definitions.search` | `search_plant_definitions` |
| `plant-definitions/{id}` | `plants.definitions.read` | `get_plant_definition` |

Authenticated `GET /api/v1/openapi.json` generates OpenAPI 3.1. Discovery and documentation are infrastructure exceptions to functional operation registration. Cookie authentication alone does not access this API.

List results contain `items`, `offset`, `limit`, and `hasMore`; no potentially revealing total count is returned. Limits are 1–100, offset 0–10,000, query text at most 200 characters. Sorting is ascending `id` or `name` with an ID tie-breaker (`plantId` for accessions; genus/species for definitions). Only declared filters are accepted. Unknown/duplicate parameters fail validation. IDs are opaque database resource IDs, not accession codes. Pagination is offset-based and may shift under concurrent changes.

Example (keep tokens out of shell history and logs):

```sh
curl -H "Authorization: Bearer $AXILDB_TOKEN" \
  'https://app.axildb.com/api/v1/plant-instances?limit=25&sort=id'
```

```json
{"items":[],"offset":0,"limit":25,"hasMore":false}
```

Errors use `application/problem+json` with `type`, `title`, `status`, and generated `requestId`; no SQL, stack or configuration is exposed. Authentication failures include protected-resource metadata discovery. Rate errors include `Retry-After: 60`. Unknown or inaccessible individual resources both return 404. Every response is non-cacheable. Version 1 is additive: breaking contract changes require a new API version; deprecated operations must retain their stable permission keys and explicitly document a retirement date before removal. The phase-1 registry exposes only active read operations; future write/destructive lifecycle types must deliberately extend its types and enforcement.

## Authentication and consent

A maintained external OAuth/OIDC provider owns authorization code flow, S256 PKCE, exact redirect allowlists, token issuance, refresh rotation/reuse detection, client authentication and authorization-server discovery. AxilDB verifies RS256/ES256 JWTs with `jose`: exact issuer, audience `https://YOUR-HOST/mcp`, subject, expiration, issued-at, maximum token age of 15 minutes, client ID (`client_id` or `azp`), and protocol scope `axildb.read`.

Required provider profile:

1. Publish HTTPS OAuth/OIDC discovery and JWKS. Enable S256 and resource/audience binding. Never use an ID token as an API access token.
2. Create a confidential OIDC **account-linking client**, with exact callback `https://YOUR-HOST/api/integrations/callback`, `client_secret_post`, `openid`, and S256 PKCE.
3. Register each external MCP client separately. Configure its exact redirects and confidential/public authentication as appropriate. Register that same external client ID in AxilDB’s management UI; allowlist its maximum operation permissions.
4. Access-token `sub` must match the subject used by the linking client for the same person. Configure public subjects or an equivalent stable subject mapping; pairwise subjects that differ across clients are not supported.
5. Limit access tokens to 15 minutes and request `offline_access` only where refresh is required. Provider token revocation does not proactively introspect JWTs: it takes effect by JWT expiration; **AxilDB grant revocation is checked immediately on every request**.

Account linking uses `oauth4webapi`, fresh provider login, state, nonce, S256, a five-minute single-use database request and binding to the exact AxilDB session. It never links by email or accepts a typed subject. The provider subject cannot silently replace an existing identity. Short-lived link verifiers are stored server-side, not logged; protect database storage/backups and secrets using deployment controls.

Consent is intentionally two-stage: sign into the normal AxilDB account, link the provider identity, then select the administrator-registered client under **Account → Integrations**, configure explicit permissions and per-permission scopes, and confirm the final review. Only then connect the external client through provider OAuth. There is no automatic OAuth redirect into granular AxilDB consent; a missing grant returns `authorization_required`. This is an explicit deviation from an all-in-one hosted consent flow and avoids implementing a bespoke authorization server. Denial, creation, modifications, and revocation are audited. Reauthorization never imports new permissions automatically.

Optional personal tokens use the same live grants and limits. Administrators register a PERSONAL client; users explicitly consent and receive one random token, shown once. Only its hash is stored. These are useful for conventional REST clients and SDK testing, not the production ChatGPT OAuth path. Revoked personal tokens must be replaced. Multiple personal authorizations are independent; one active OAuth authorization per user/client is enforced using a serializable transaction. OAuth reauthorization invalidates older issued-at timestamps; newly issued tokens may require waiting until the next second.

## Authorization and resource semantics

Effective access is the intersection of enabled deployment and database policy, active user, active client, explicit client maximum permissions, current authorization grants, operation scope types, and current collection visibility/membership. There are no wildcard grants. Grants are loaded every request; discovery is not enforcement. A removed permission is denied even if cached by a client.

- **Site:** all currently visible, non-archived collections. It never grants server administration or bypasses private collection membership. Includes future accessible collections/resources.
- **Collection:** selected collections and their eligible resources, including future additions.
- **Location:** selected locations; descendants only with explicit `includeDescendants`. Traversal is bounded to 32 levels and 5,000 locations. Accession collection and selected location collection must agree. Moving a plant immediately changes location-scoped access.
- **Resource:** selected accession IDs; current collection access is still required.
- **Self:** minimal account context and integration info.
- **Global:** validated, collection-independent botanical definitions only. It never implies access to referring accessions.

A permission can have multiple scope entries; scopes union within that permission, then intersect with current user access. Different permissions can have entirely different scope sets. Global and collection-owned definitions remain distinct. Parent location IDs are redacted if excluded by the location operation’s scope. Related collection/location/definition IDs on accessions require their respective read grants; otherwise they are null. Canonical collection-qualified links are returned only when collection context is authorized. Notes, photos, lineage, prices, credentials, email, and private provenance are not projected.

## Management and activity

`/account/integrations` is available through the Account page. It offers registry-generated categories, descriptions, risk/read labels, permission search, explicit presets, per-permission multiple scopes, searchable eligible resource selectors, optional location descendants, final consent, expiration (1–365 days), updates, revocation and activity. New registry permissions appear automatically ungranted. “Minimal connection” resolves the currently available self permissions into an explicit snapshot; presets never mutate existing grants.

Site administrators must pass the existing MFA gate to view/manage site clients, maximum permissions, site enablement, global operation disablement and all authorization/activity records. Ordinary accounts see only their authorizations/activity and eligible resources. Scope editing is always constrained to the owning user. Administrators can revoke other users’ authorizations but do not edit their grants. Client protocol identity is immutable; use a new client record to change it.

Activity stores timestamp, actor/client/authorization IDs, correlation ID, operation, interface, status and duration. It does not store request bodies, response bodies, tokens, codes or secrets. Filters cover authorization, operation, interface, outcome, UTC dates, and administrator actor ID; results paginate in batches of 50. Client/authorization overview lists are bounded to 100 newest records; additional overview pagination is deferred. Resource selectors return at most 100 matches and retain selected IDs outside the current search.

Retention defaults to 90 days; expired windows and link requests and old activity are cleaned at most every five minutes when external requests occur. Schedule `npm run integrations:prune` daily if cleanup must continue during inactivity. Cleanup failure fails closed on the triggering request. Invalid bearer requests without a resolved identity have no actor and are visible only to administrators. Existing in-flight reads can complete when a grant changes; subsequent requests use the changed grants.

## Database and deployment

Migration `20261208010000_external_integrations` adds `IntegrationClient`, `IntegrationAuthorization`, `IntegrationIdentity`, `IntegrationLinkRequest`, `IntegrationPolicy`, `IntegrationActivity`, and `IntegrationRateWindow`, with user/client relations and lookup/retention/activity indexes. Existing botanical and collection data are untouched. No enabled policy is seeded. Apply through the existing deployment migration service:

```sh
npm ci
npm run prisma:generate
npm run db:migrate:deploy
npm run build
```

Use the existing Compose app and `/etc/axildb/axildb.env`/`.env` integration. No dedicated MCP container, public DB port, additional privileged service, or shared unrestricted internal API credential is needed. Caddy already forwards all routes to Next; stateless JSON Streamable HTTP needs no SSE buffering changes. Existing `/api/health/live` and `/api/health/ready` remain the application probes. A provider discovery/JWKS check and authenticated MCP initialization should be added to deployment acceptance monitoring.

| Variable | Default / meaning |
| --- | --- |
| `AXILDB_EXTERNAL_API_ENABLED` | `false`; deployment kill switch |
| `AXILDB_MCP_ENABLED` | `false`; independent MCP switch |
| `AXILDB_INTEGRATION_URL` | Canonical HTTPS origin, no path/query/credentials |
| `AXILDB_OAUTH_ISSUER` | Exact trusted HTTPS issuer |
| `AXILDB_OAUTH_JWKS_URL` | Trusted provider HTTPS JWKS URL |
| `AXILDB_OIDC_CLIENT_ID` | Confidential account-linking client ID |
| `AXILDB_OIDC_CLIENT_SECRET` | Account-linking secret; server-side only |
| `AXILDB_INTEGRATION_RATE_LIMIT` | 120 requests/minute per authorization |
| `AXILDB_INTEGRATION_USER_RATE_LIMIT` | 300/minute per user |
| `AXILDB_INTEGRATION_CLIENT_RATE_LIMIT` | 1,000/minute per client |
| `AXILDB_INTEGRATION_INCOMING_RATE_LIMIT` | 3,000/minute shared incoming API budget |
| `AXILDB_INTEGRATION_MAX_BODY_BYTES` | 65,536 |
| `AXILDB_INTEGRATION_CONCURRENCY` | 20 per app process |
| `AXILDB_INTEGRATION_AUDIT_DAYS` | 90 |

Also configure existing `NEXT_PUBLIC_APP_URL` to the public app URL for browser origin validation. Rate counters are atomic PostgreSQL windows across processes; concurrency is per process. Incoming budget is deliberately global rather than trusting arbitrary forwarded IP headers. Configure Caddy/Cloudflare per-source abuse protection in production. Requests have a ten-second body-read deadline, functional SQL statements a ten-second timeout and operations a fifteen-second transaction limit. Connection pool waits are bounded. Client disconnects do not cancel an already-running Prisma query; database deadlines bound its lifetime.

Cloudflare must allow `/mcp`, `/api/v1/*`, `/.well-known/oauth-protected-resource*` and the provider’s discovery/OAuth routes without interactive bot challenges, preserve Authorization/Accept/protocol headers, and bypass cache. Do not log Authorization, cookies, callback query strings, or token endpoint bodies. MCP rejects a supplied Origin other than the configured app origin; no wildcard browser CORS is enabled. Server-to-server ChatGPT requests generally omit Origin. Additional browser-hosted MCP clients need an explicit reviewed allowlist before support.

## MCP and ChatGPT connection

Official SDK `@modelcontextprotocol/sdk` 1.32.2 supplies stateless Streamable HTTP. It negotiates its supported protocol versions through **2025-11-25**. It does not implement the newer 2026-07-28 protocol draft/current revision; this is a compatibility limit, not a claim to implement every latest protocol feature. POST supports initialization, tool discovery and calls with structured results. Authenticated GET/DELETE return 405 because persistent subscriptions/resumable sessions are not offered. Every functional tool is annotated read-only and idempotent; descriptions and returned text are untrusted data.

Official sources reviewed on December 8, 2026:

- [MCP Streamable HTTP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
- [OpenAI authentication requirements](https://developers.openai.com/plugins/build/auth)
- [Connecting custom MCP servers in ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
- [Custom MCP server guide](https://developers.openai.com/api/docs/guides/custom-mcp-server)

For a supported ChatGPT account/workspace, open **Plugins → plus → Add custom MCP server**, enter `https://YOUR-HOST/mcp`, select OAuth and acknowledge the server warning. Current documentation describes Business and Enterprise/Edu workspace support and role restrictions; account/workspace policy determines availability. Legacy developer-mode screens may differ. Configure the provider’s exact ChatGPT callback from the current official authentication instructions (currently `https://chatgpt.com/connector_platform_oauth_redirect` for compatible servers). Prefer pre-registered client credentials where the connection UI supports them. If using CIMD/DCR, the provider must implement and secure that mechanism; **AxilDB still requires an administrator allowlist entry for the resulting client ID**. It does not implement open dynamic client registration or trust arbitrary metadata URLs.

Complete the two-stage AxilDB grant before connecting. Ask “Show my AxilDB account context” and then “List the plants in my authorized collection.” Confirm an excluded collection cannot be read. Revise a scope, refresh discovery and retry an old tool; then revoke and verify further calls fail. Configure provider refresh/offline access where required. A 401 generally indicates token signature/issuer/audience/expiry or inactive authorization; 403 may indicate missing identity link, missing grant, client maximum, or operation policy. A 503 indicates deployment/policy/provider configuration or capacity. A 429 requires backing off. Missing account capabilities must be resolved through the workspace administrator; use the official SDK/Inspector or a conventional scoped REST client as an alternative without weakening authorization.

**Actual ChatGPT, production provider, Cloudflare, and Dot connections have not been verified.** No specific Dot protocol contract was established; treat it as a separate acceptance milestone. Provider configuration, OIDC browser linking against that provider, refresh rotation, and client registration are required manual acceptance tests. No client credentials were supplied or invented.

## Validation and limitations

See [the implementation report](implementation-report.md) for exact executed checks and baseline failures. `npm run check:integrations` is database-free; `check:integrations:db` requires an isolated PostgreSQL database named `axildb_integrations` on local port 55445 and refuses other destinations. It uses the official SDK client with the real Web-standard server transport, real PostgreSQL and real signed JWTs; only the provider JWKS network response is mocked. UI checks use the built app at localhost:3105 and a disposable session. This is SDK-equivalent compatibility testing, not a claim that MCP Inspector or ChatGPT was actually opened.

## Extending the framework

1. Add a stable operation/permission with input/output Zod schemas, scopes, risk, lifecycle, GET path and MCP metadata to `registry.ts`.
2. Add its handler to the typed handler catalog and shared service; use query-level authorization and intentional DTOs. Validate all related data independently.
3. Extend authorization resolution only for genuinely new resource types; fail closed when a relationship is unknown.
4. The REST dispatcher, MCP discovery, permission UI and OpenAPI derive the entry automatically. Existing client maxima and user grants still exclude it.
5. Add functional REST/MCP parity, denial, resource isolation, relationship and lifecycle tests; run integration tests, typography, TypeScript and production build.
6. For future writes, first add operation-specific idempotency, transaction/optimistic concurrency, bounded bulk selection, preview/confirmation and explicit elevated risk. Do not reuse a read permission for a write.

Recommended next phase: validate a deployed OAuth provider and actual ChatGPT connection, improve client/authorization overview pagination, then extract existing care/recipe services with their nested resource contracts before exposing any write operations.
