# Managing integration permissions

Account → Integrations opens **Connected apps**. Choose **Manage access** to change an existing connection. Connection details contains activity, identifiers and Disconnect. Start an OAuth connection from the client. Use Connect an integration for a registered personal token client. Save a new personal token immediately. AxilDB displays it once.

Previously, authorizations, administrative forms, activity and operation-level settings competed for space on one page. The new overview separates these jobs. The editor starts with nine collapsed rows. Open a row for capabilities and exceptions, then Details for identifiers, risk, confirmation, dependencies and exact rules. Administration contains other accounts’ connections, site policy, registered clients and client registration. Activity has its own filters and technical details.

## Choosing access

- **Full access** grants the currently eligible operations in that row. **Read only** uses the registry’s read classification and removes writes. A read-only group needs only Full access and No access. **No access** removes the row’s permissions. **Custom** opens the exceptions behind a mixed selection. A mixed resource label can appear alongside any configured level.
- **Allow all**, **Read only** and **Deny all** apply across groups. Existing limits survive ordinary grants. New grants use the widest supported access. To replace narrower rules explicitly, open Resource access and choose Allow all at widest access. This can include future accessible collections and shared validated definitions. Account-only permissions remain fixed.
- Choose a group’s Resource access for selected collections, locations, descendant locations or plants where supported. Apply to granted preserves which permissions are selected. Grant with these limits can add permissions. Review skipped rows, remove incompatible grants or explicitly acknowledge retained limits. Multiple rules on one operation combine. Individual changes do not rewrite neighboring rules.
- Search by name, description, category, identifier or tool. Group and capability levels affect the whole row, even during search. Advanced selection separates matching and selected actions. Check hidden counts. Selecting alone changes nothing. Filter by Denied to review newly available permissions alongside older omissions. No grant includes future operations automatically.
- Review additions, removals, changed limits and warnings. Expand Exact permissions to compare every affected operation and resource. Exhibit sharing needs an extra acknowledgment when adding or changing sharing access. Saving integration permissions does not approve a proposed action or attest to physical care. Discard changes to start over.
- A conflict means the reviewed state changed. Reload and review the new state before saving. Changes take effect on subsequent requests. Refresh the client’s tool list after changes. Disconnect removes the entire connection. Expired or revoked credentials need a new connection.

## Registry and access model

Baseline `4f90858a9c1e3ce170bbf5442a1e0798418fc4a2` and candidate both have 183 operations with 183 explicit permission keys and 16 existing categories. All nine proposed groups are used because protocol operations already ship. No operation was renamed or reclassified as a read or write.

| Group | Operations | Reads | Purpose |
|---|---:|---:|---|
| Core Access | 5 | 5 | Account and connection context, discovery and approval status |
| Collection Management | 26 | 11 | Accessions, botanical records and locations |
| Care & Husbandry | 28 | 7 | Routine care, schedules, repotting and growing settings |
| Health & Treatments | 25 | 8 | Inspections, plant issues and treatments |
| Botanical Lifecycle | 17 | 5 | Propagation, flowering, sports and lineage |
| Products & Recipes | 19 | 10 | Products and growing formulations |
| Intelligence & Research | 17 | 11 | Analysis, research and recommendations |
| Media & Documentation | 23 | 14 | Photos, reports, saved documents and sharing |
| Workflows & Automation | 23 | 5 | Protocols, enrollment and progression |

The [generated inventory](coverage/inventory.json) pairs each operation with its group and capability. Original categories remain searchable and continue to support registry, documentation and API metadata consumers. Presentation never authorizes a request. Site policy is an enable switch and deny list. A registered client’s maximum is a separate allow list. Neither grants a user access. Raising a ceiling can make preserved grants effective again. Re-consent lists previously granted operations outside the offered set as removals. Actual access also requires current credentials, user status, membership, role, resources, dependent permissions and any required approval.

For a new operation add the registry contract and one explicit membership in [permission-groups.ts](../../lib/integrations/permission-groups.ts). Array order controls display. Classify by the user’s task and records affected, keep related previews and commits together, and give cross-domain operations one primary home. Keep permissions distinct. Preserve default denial and document additional dependencies. Run `npm run integrations:inventory`, `npm run check:integration-coverage` and `node --import tsx scripts/check-permission-groups.ts`. Missing, duplicate or unknown assignments fail validation. Tests check identifier formats, coverage and read/write semantics.

## Acceptance and evidence

- [x] A–C and usability A–D. Group tests cover every level, exact widest grants, eligible reads, exceptions and future denial. Chrome exercised collapsed configuration, the sharing prompt and individual editing. The media database fixture rejected a share preview after sharing permissions were removed.
- [x] D–G and usability E–H. Synthetic group tests cover compatible and incompatible targets, narrower exceptions, a read-only lifecycle ceiling and a blocked health group. Browser checks cover collection selection, mixed access, admin checkboxes, site changes and ceiling conflicts. Database checks cover preservation of blocked grants and denial of regrant.
- [x] H–K and usability L. Registry tests simulate a new operation. Browser checks cover hidden selection, filtered changes, preserved expiration, audit and stale saves. The database suite rejects changed membership, policy and grant versions. Exact before and after grants are recorded per change without credentials.
- [x] L–M. Disposable PostgreSQL and the official MCP client verified removal from discovery, denied calls and REST denial using an existing token. The OAuth suite exercised consent, refresh, replay, restart, disablement and revocation. Relational, care, media and protocol suites covered compound authorization, stale approvals and cross-collection boundaries. These were local tests with synthetic records.
- [x] N and usability I–K. Chrome exercised keyboard expansion, accessible labels, focusable controls, desktop, tablet, 390-pixel mobile, light, dark and system settings. Initial visual inspection led to a tighter toolbar, shorter overview, compact review bar and deferred resource loading. Tests check page errors and horizontal overflow. No physical phone or screen-reader certification was performed.
- [x] O–P. All 183 mappings were checked. A local 100-iteration test averaged about 0.27 ms at 250 and 0.47 ms at 500 synthetic operations for grouping, filtering, selection, summary and comparison. These are logic timings, excluding browser rendering and network. Collapsed groups mount no individual editors.
- [x] Integration lint, TypeScript, typography, coverage, production build and security policy tests. Production npm audit returned zero findings. No dependency, container, database schema, background job or deployment configuration changes.
- [x] Local database compatibility. A synthetic token grant created through the baseline service retained its exact resources when opened by the new service. After a permission edit the baseline read the resulting grant. All 15 local release-controller tests passed, including recovery simulations.
- [ ] Native image upgrade and recovery rehearsal, release publication and live verification remain separate. No live authorization, client or deployment was changed. Use the hardened web updater only after release validation. No manual migration or new server setting is required. Reload open editing tabs after an upgrade.

### Rendered examples

All screenshots use synthetic data. Run `node --import tsx scripts/check-permission-ui.ts` against the disposable integration fixture and local test server described in the [integration guide](README.md). Set `PERMISSION_SCREENSHOTS` to select an output directory.

[Overview](permission-examples/overview.png) · [Collapsed](permission-examples/collapsed.png) · [Expanded](permission-examples/expanded.png) · [Operation](permission-examples/operation.png) · [Mixed access](permission-examples/exception.png) · [Resources](permission-examples/resources.png) · [Review](permission-examples/review.png) · [Administration](permission-examples/admin.png) · [Advanced](permission-examples/advanced.png) · [Mobile](permission-examples/mobile.png) · [Mobile groups](permission-examples/mobile-groups.png) · [Tablet](permission-examples/tablet.png) · [Dark](permission-examples/dark.png)
