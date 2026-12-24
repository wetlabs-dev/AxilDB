# AxilDB external integrations

[Phase VIII-F](coverage/phase-viii-f.md) extends paired enrollment to existing plants. Check the accession and both step numbers before approval. Refresh tools for the updated instructions.

[Phase VIII-E](coverage/phase-viii-e.md) lets a purchased plant join a botanical protocol and a condition-linked treatment plan in one review. Refresh tools for updated guidance. Existing permissions still apply.

[Phase VIII-D](coverage/phase-viii-d.md) connects an exact purchase position to a new condition report, quarantine and a treatment plan in one review. Refresh tools for updated guidance. No new permissions are required.

[Phase VIII-C](coverage/phase-viii-c.md) adds condition references to coordinated plans. Refresh tools to see the new optional fields. Treatment applications require separate reporting.

[Phase VIII-B](coverage/phase-viii-b.md) connects purchase positions to private notes and botanical protocol enrollment. Refresh tools to see the updated plan contracts.

[Phase VIII-A](coverage/phase-viii-a.md) lets a client propose a sequence of related changes for one browser review and one atomic commit. All three new permissions start disabled.

[Phase VII-D](coverage/phase-vii-d.md) adds combined search, bloom and definition photo handoffs and personal digest filters. All ten permissions start disabled.

[Phase VII-C](coverage/phase-vii-c.md) adds reviewed definition research and recommendation evidence. All nine permissions start disabled.

[Phase VII-B](coverage/phase-vii-b.md) adds local identity profiles, reported registration evidence and linked accession review. All seven permissions start disabled.

[Phase VII-A](coverage/phase-vii-a.md) adds reviewed purchases, order corrections and provenance decisions. All eight permissions start disabled.

[Phase VI-C release 2](coverage/phase-vi-c-02.md) aligns approval evidence and explains how to review large selections. See [compatibility checks](coverage/compatibility.md) for release gates.

[Phase VI-C release 1](coverage/phase-vi-c-01.md) covers connection prerequisites, history pagination and safe retries. The new self permission starts disabled.

[Phase VI-B release 10](coverage/phase-vi-b-10.md) adds three optional permissions for pot size at acquisition, including correction and clearing across a shared purchase line.

[Phase VI-B release 9](coverage/phase-vi-b-09.md) adds ten default-denied permissions for personal preferences, activity, calibration and printed plant labels.

[Phase VI-B release 8](coverage/phase-vi-b-08.md) adds 47 default-denied permissions for fertilizer guidance, recorded evidence, treatment safety, substrate versions and ranked preferences.

[Phase VI-B release 7](coverage/phase-vi-b-07.md) adds photo requests, evidence review, mixed labels, domain exports, saved document recovery and private handoffs. All 21 new permissions start disabled.

[Phase VI-B release 6](coverage/phase-vi-b-06.md) adds report members, research tracking, recommendation feedback and personal schedules. All 16 new permissions start disabled.

[Phase VI-B release 5](coverage/phase-vi-b-05.md) covers botanical records, lineage, Workflow authoring, campaigns and progression. Existing protocol editors need the new draft and reference read permissions.

[Phase VI-B release 4](coverage/phase-vi-b-04.md) covers care scheduling, inspection evidence, plant health and treatments. Each new permission starts disabled.

[Phase VI-B release 3](coverage/phase-vi-b-03.md) covers collection administration, merges and identity-only transfers. Enable each required permission explicitly.

[Phase VI-B release 2](coverage/phase-vi-b-02.md) covers reviewed identity, purchases, provenance and product management. Existing connections keep their previous grants.

AxilDB is its own OAuth authorization server. External applications use existing AxilDB accounts and explicit permissions; no Auth0 tenant, external identity account, OpenAI API key, or account-linking client is required. OAuth grants do not replace ordinary AxilDB sessions or OpenAI credentials.

Start with the [current coverage guide](coverage/README.md) for supported reads and writes, gaps and known defects. Read the [first Phase VI-B release notes](coverage/phase-vi-b-01.md) before editing recipes or approving measured treatments.

## Connect a client

Use `https://YOUR-AXILDB-HOST/mcp` as the remote MCP endpoint and select OAuth in a compatible client. AxilDB publishes discovery automatically. A client supporting dynamic client registration obtains its client ID through `/oauth/register`; no administrator copies a provider client secret into deployment configuration.

The browser opens AxilDB, reuses an existing session or asks you to sign in, and shows the application's registered name, exact return address, account, operation permissions and resource selectors. Self-registered names are explicitly unverified. Select the permissions and resources, review the selection, and authorize. Access lasts at most 30 days; Account → Integrations can reduce permissions or revoke it immediately. A denied request returns no code.

For ChatGPT, use the custom MCP connection interface available to your account/workspace and enter this MCP URL with OAuth. Availability and labels depend on the client. If the client requires a manually supplied client ID/secret and cannot perform registration, this revision does not provide a separate administrative pre-registration workflow. Do not paste an OpenAI API key, AxilDB password, or database credential into those fields. The owner previously confirmed ChatGPT discovery after the genus correction. See the [evidence log](coverage/validation.md) for the limits of current testing.

## Architecture

`oidc-provider` 9.16.1 (MIT) owns OAuth protocol parsing, code and token issuance, PKCE, refresh rotation, discovery, client authentication, and revocation. Production uses Node 22 LTS. A supervised child process binds only to `127.0.0.1:3001` inside the existing app container. Next proxies `/oauth/*` and authorization-server discovery; the existing Caddy/Cloudflare route continues to address the same app service. The child receives a restricted database login, not the application's database credentials or session-signing authority.

This process boundary deliberately replaces a separate Compose sidecar: the existing deployment agent upgrades a fixed service set with `--no-deps`. Keeping OAuth within the app image lets that installed agent deliver and restart the feature without a separate host-agent upgrade, public port, tunnel route, or proxy edit. OAuth process crashes are retried while ordinary AxilDB stays available. It is process and database-privilege isolation, not a separate OS/container security boundary.

The existing operation registry, REST dispatcher, MCP SDK transport, shared query service, collection membership model, DTO redaction, and granular grants remain authoritative. OAuth's `axildb.read` scope only identifies the protocol resource; it never grants individual operation permissions.

## Original read operations

The additional writable workflows, permission table, approval steps and examples are documented in [the workflow guide](workflows.md). See [the maintained coverage inventory](coverage/README.md) for supported and deferred domains.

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

The original paginated reads above return `items`, `offset`, `limit`, and `hasMore`; no potentially revealing total count is returned. Limits are 1–100, offset 0–10,000, query text at most 200 characters. Sorting is ascending `id` or `name` with an ID tie-breaker (`plantId` for accessions; genus/species for definitions). Only declared filters are accepted. Unknown/duplicate parameters fail validation. IDs are opaque database resource IDs, not accession codes. Pagination is offset-based and may shift under concurrent changes.

Example (keep tokens out of shell history and logs):

```sh
curl -H "Authorization: Bearer $AXILDB_TOKEN" \
  'https://app.axildb.com/api/v1/plant-instances?limit=25&sort=id'
```

```json
{"items":[],"offset":0,"limit":25,"hasMore":false}
```

Errors use `application/problem+json` with `type`, `title`, `status`, and generated `requestId`; no SQL, stack or configuration is exposed. Authentication failures include protected-resource metadata discovery. Rate errors include `Retry-After: 60`. Unknown or inaccessible individual resources both return 404. Every response is non-cacheable. Version 1 is additive: breaking contract changes require a new API version; deprecated operations must retain their stable permission keys and explicitly document a retirement date before removal. Use the [operation index](coverage/operations.md) for additional contract-specific limits and writes. HTTP POST also carries some reads.

## Authentication and consent

The public issuer is the canonical `NEXT_PUBLIC_APP_URL` origin. Metadata is at `/.well-known/oauth-authorization-server` and `/.well-known/openid-configuration`; protected-resource metadata is at `/.well-known/oauth-protected-resource/mcp`. Token, authorization, registration, revocation and public JWKS endpoints are `/oauth/token`, `/oauth/authorize`, `/oauth/register`, `/oauth/revoke`, and `/oauth/jwks`.

Only authorization code with S256 PKCE and refresh grants are supported. Authorization codes expire after 60 seconds; opaque access tokens and ID tokens after five minutes; refresh families and application authorizations after at most 30 days. Every refresh rotates the refresh token. Reuse revokes the family. Code replay also revokes its grant. An ID token, legacy external JWT, or browser cookie is never accepted as an external API bearer token.

The authorization interaction uses a signed, HttpOnly, SameSite=Lax cookie (Secure on HTTPS) and a server-to-server bridge authenticated with a generated secret. The bridge is loopback-only and is not exposed through the Next proxy. AxilDB binds each interaction to the current session hash, user and client in a single-use consent record. POST consent requires a same-origin request, a current enabled AxilDB user, the existing administrator MFA gate when applicable, and a successful conditional consume transaction. The provider independently verifies the interaction cookie. Credentials and signed assertions are never placed in a browser handoff URL.

Client registration supports exact HTTPS callbacks and native HTTP loopback callbacks (`127.0.0.1`/`[::1]`, with the standard native ephemeral-port exception). Wildcards, URL credentials/fragments, remote JWKS, sector metadata and other outbound metadata retrieval are rejected. DCR has a shared limit of 20 requests/minute and 1,000 registered dynamic clients. General OAuth traffic has a shared limit of 1,000 requests/minute. Registration can be disabled. CIMD, arbitrary metadata URLs, implicit grants, password grants, device grants and client-credentials grants are not enabled. Registered protocol identifiers are immutable; administrators can disable clients and narrow their operation maxima.

Access-token and authorization-code/refresh-token lookup keys are hashed; raw bearer values are omitted from their stored payloads. Every API call checks the current grant, client, user, policy, audience and expiry in PostgreSQL. No remote introspection round trip or stale permission cache is used. Old refresh/code consumption is atomic and fails closed under concurrency. Reconnecting replaces the user's previous grant ID, invalidating its old tokens.

## Authorization and resource semantics

Effective access is the intersection of enabled deployment and database policy, active user, active client, explicit client maximum permissions, current authorization grants, operation scope types, and current collection visibility/membership. There are no wildcard grants. Grants are loaded every request; discovery is not enforcement. A removed permission is denied even if cached by a client.

- **Site:** all currently visible, non-archived collections. It never grants server administration or bypasses private collection membership. Includes future accessible collections/resources.
- **Collection:** selected collections and their eligible resources, including future additions.
- **Location:** selected locations; descendants only with explicit `includeDescendants`. Traversal is bounded to 32 levels and 5,000 locations. Accession collection and selected location collection must agree. Moving a plant immediately changes location-scoped access.
- **Resource:** selected accession IDs; current collection access is still required.
- **Self** includes account context, personal preferences, tool prerequisites and approval status for the connection.
- **Global:** validated, collection-independent botanical definitions only. It never implies access to referring accessions.

A permission can have multiple scope entries; scopes union within that permission, then intersect with current user access. Different permissions can have entirely different scope sets. Global and collection-owned definitions remain distinct. Parent location IDs are redacted if excluded by the location operation’s scope. Related collection/location/definition IDs on accessions require their respective read grants; otherwise they are null. Canonical collection-qualified links are returned only when collection context is authorized. These original accession summaries omit notes, photos, lineage, prices, credentials, email and private provenance. Dedicated operations expose additional fields subject to their own checks.

## Management and activity

See [Managing integration permissions](permission-groups.md) for the nine groups, resource limits, review, troubleshooting and validation.

Account → Integrations manages existing OAuth grants and personal tokens. Users see their own grants and activity; administrators retain the existing MFA requirement and site policy/client controls. Personal tokens remain optional, use the same live operation/resource checks, are displayed once, and are stored only as hashes. New OAuth grants must originate in the protocol consent flow. Revoked or expired OAuth authorizations must reconnect through the client; the management screen cannot revive them.

OAuth consent, authorization, issuance/error and grant-revocation events join the existing integration activity interface. Events record identifiers and outcomes where available, never raw codes, tokens, cookies, private keys, client secrets, request bodies, or result data. Protocol failures without a resolved actor remain administrator-visible only. Client metadata returned to the management UI explicitly excludes the stored OAuth metadata/secret payload. Activity retention defaults to 90 days; expired consent/rate rows and old activity are pruned opportunistically or with `npm run integrations:prune`. OAuth artifacts are pruned in bounded batches every minute. An already-running read may finish when a grant is revoked; the next request uses current state.

### MCP schema compatibility

Run `npm run check:integrations:db` with the disposable PostgreSQL fixture and Python 3 available. The check requests the complete authorized catalog from the MCP handler, compares names with the active registry, compiles input and output schemas with the SDK validator and checks regular expressions with JavaScript and Python. This is a portability check. Only a refresh in ChatGPT confirms that client’s acceptance.

The MCP description of `care_accessions_query` requires a genus of 1–80 characters. Its Unicode letter pattern is omitted from discovery because some client validators reject Unicode property escapes. AxilDB still enforces the same letters, spaces and hyphens rule when validating requests. The REST and OpenAPI contracts retain the original pattern. Product creation and editing expose both field alternatives in SDK discovery. See [compatibility checks](coverage/compatibility.md).

### Diagnosing an MCP refresh

Open Account → Integrations → Activity, select MCP and keep both successes and failures visible. Refresh tools once in the client. Expand the entries for that time in chronological order. Times in the details use UTC. Capture the request IDs for correlation.

- `initialize` shows the requested and negotiated versions when available. Later requests can supply a protocol header. An initialization notification can return HTTP 202.
- `tools/list` shows the authorized count returned in that response and the JSON size in bytes before compression. A successful list confirms what AxilDB returned. Only the client can confirm that it accepted and saved the catalog.
- Check the actual HTTP result separately from the operation outcome. HTTP 200 with a JSON-RPC error is still a failure. A later successful request does not identify the cause of an earlier failure. Check request order, versions and the sanitized error before changing permissions.
- Only recognized methods, date-form versions, protocol error codes and fixed diagnostic messages are shown. Unknown methods, batches and requests rejected before parsing receive generic labels. Tool arguments, results, raw errors and credentials are excluded. Existing actor visibility and activity retention apply. Unauthenticated activity is available only to administrators.
- Older MCP entries retain the recorded outcome. The actual HTTP result cannot be reconstructed. Requests rejected before reaching the handler, including by a proxy or concurrency limit, may have no entry.

The application stores a bounded versioned suffix on the existing MCP activity operation field. The management service decodes it and matches both formats for exact operation filtering. A rollback can show the raw suffix and older exact filters may miss newer records. No data conversion, host change or connector reauthorization is required.

## Automated deployment

Deploy through the existing AxilDB update mechanism. Migration `20261209010000_first_party_oauth` adds persistent protocol artifacts, secrets and consent records, plus first-party client/grant fields. `scripts/deploy-migrations.sh` provisions the restricted database role, RS256 key, cookie keys and bridge secret after schema migration. Provisioning takes a transaction advisory lock and preserves existing keys across repeated deployments. The migration seeds an enabled policy only when no policy exists; an existing explicit disabled policy remains disabled. Enabling it in Account → Integrations is an application-level administrative choice.

The app image includes the OAuth service and production dependencies; its supervisor starts both processes and reconnects the OAuth child after a crash. Public origins derive at runtime from the deployment's existing `NEXT_PUBLIC_APP_URL`; there are no OAuth-specific hostname, signing-key, provider, callback-client or infrastructure settings to fill in. Existing Caddy routing needs no changes. No checked-in production Cloudflare account configuration is available: existing rules must already permit application routes, preserve Authorization and cookies, and avoid interactive bot challenges or caching on OAuth/MCP/API endpoints.

`/api/health/live` remains independent. When integrations are enabled, `/api/health/ready` automatically exercises the public Next proxy routes for discovery, canonical issuer/endpoints, protected-resource metadata, public JWKS, MCP authentication challenges, and invalid-bearer rejection. Successful smoke checks cache for 15 seconds. Failure makes readiness unavailable without taking ordinary AxilDB routes down. No synthetic production accounts are created.

Optional overrides:

| Setting | Default | Purpose |
| --- | --- | --- |
| `AXILDB_EXTERNAL_API_ENABLED` | true | Disable all external integration routes with false |
| `AXILDB_MCP_ENABLED` | true | Disable MCP independently |
| `AXILDB_OAUTH_REGISTRATION_ENABLED` | true | Permit bounded self-registration |
| `AXILDB_INTEGRATION_RATE_LIMIT` | 120 | Requests/minute per authorization |
| `AXILDB_INTEGRATION_USER_RATE_LIMIT` | 300 | Requests/minute per user |
| `AXILDB_INTEGRATION_CLIENT_RATE_LIMIT` | 1000 | Requests/minute per client |
| `AXILDB_INTEGRATION_INCOMING_RATE_LIMIT` | 3000 | Shared incoming external API limit |
| `AXILDB_INTEGRATION_AUDIT_DAYS` | 90 | Activity retention |

`AXILDB_OAUTH_ISSUER`, `AXILDB_OAUTH_JWKS_URL`, `AXILDB_OIDC_CLIENT_ID`, `AXILDB_OIDC_CLIENT_SECRET`, and `AXILDB_INTEGRATION_URL` are no longer read. Historical external identity/link tables remain solely for upgrade/rollback history; their routes and code were removed. Legacy OAuth authorizations are explicitly marked as needing reauthorization and cannot use the first-party token validator. Personal-token grants are preserved by this upgrade.

## Keys, backups and recovery

The existing full PostgreSQL backup contains OAuth clients, durable grants/artifacts and the `OAuthSecret` record. Treat these backups as credentials: restrict access, encrypt storage/transport according to the existing backup policy, and never attach a database dump to a public issue. Secrets are stored in PostgreSQL under existing database/backup access controls, not encrypted with a separate application key. This deployment does not introduce a KMS.

Normal container recreation preserves credentials. Deliberate migration-tool restore release invalidates all external authorizations, personal-token hashes, OAuth sessions/codes/tokens and consent records before releasing the outbound hold. It also reapplies the restricted database role and password from the restored secret. Users reconnect afterward; this protection depends on running the supported restore steps. A whole-machine checkpoint restores local state as captured, including grants. Raw database restores performed outside the supported migration workflow must run the same invalidation/provisioning safeguards before exposing the app.

Routine deployment needs no key commands. For intentional maintenance, run `node scripts/oauth/rotate-keys.mjs` with the migration database environment. A new RS256 key is generated; previous keys have at least one day of overlap for five-minute ID tokens. The supervisor detects the new revision within 15 seconds and restarts only OAuth. Add `--emergency` to discard old keys/cookies, revoke OAuth grants and clear all OAuth artifacts immediately. Ordinary AxilDB login sessions and personal-token credentials are separate. Private signing keys never appear in JWKS.

Rollback to code that predates this first-party validator should disable external integrations first. Schema additions are additive; do not reverse migrations or restore an old database merely to roll back an app image. OAuth clients must reconnect if rolling back to the external-provider architecture. Existing ordinary AxilDB credentials and collection data are unchanged.

## Development and verification

Use Node 22 LTS, PostgreSQL, `npm ci`, Prisma generation and the existing migration script. Start Next normally and start the optional local OAuth process with `node scripts/oauth/dev.mjs` using the same development database and canonical local URL. Production uses the supervisor automatically.

`npm run check:integrations` validates contracts; `check:integrations:db` uses a disposable PostgreSQL database on local port 55445 named `axildb_integrations`. `node scripts/oauth/check.mjs --start-service` additionally expects Next at localhost:3105 and owns the loopback OAuth test process. It tests real browser consent/password login, the maintained provider, opaque credentials, refresh/replay/revocation, process restart, key rotation, and official SDK access. The historical OAuth recovery harness references a retired helper. See [isolated recovery validation](coverage/validation.md) before testing. Never run fixture tests against a live database.

See [the first-party implementation report](first-party-oauth-report.md) for executed checks and compatibility limitations. [The original phase-one report](implementation-report.md) is historical and describes the superseded external-provider architecture.

## Extending the framework

1. Add a stable operation/permission with input/output Zod schemas, scopes, risk, lifecycle, HTTP method and path and MCP metadata to `registry.ts`. Assign the exact ID to one capability in `permission-groups.ts`. Run `node --import tsx scripts/check-permission-groups.ts` and regenerate the integration inventory.
2. Add its handler to the typed handler catalog and shared service; use query-level authorization and intentional DTOs. Validate all related data independently.
3. Extend authorization resolution only for genuinely new resource types; fail closed when a relationship is unknown.
4. The REST dispatcher, MCP discovery, permission UI and OpenAPI derive the entry automatically. Existing client maxima and user grants still exclude it.
5. Add functional REST/MCP parity, denial, resource isolation, relationship and lifecycle tests; run integration tests, typography, TypeScript and production build.
6. For writes, require operation-specific idempotency, transaction/optimistic concurrency, bounded bulk selection, preview/confirmation and explicit elevated risk. Do not reuse a read permission for a write.

Follow the [coverage maintenance steps](coverage/README.md) for every capability decision.
