# Phase VI-B · First release

Application source `c90370f`. This ledger supersedes the trust and compatibility findings in the [Phase VI-A assessment](phase-vi-a-assessment.md) for deployments containing this change. No grants, database migrations or controller changes are required. The registry still has 183 operations.

## Release checklist

- [x] **B-REC-01** · Omitted treatment category, sources, safety settings and retained ingredient annotations survive edits. Full ingredient lists determine order. An explicit empty note clears that note. To clear saved sources, a Manager supplies `sourceUrls: []` and `confirmClearSources: true`. Read back the recipe before relying on it. Earlier edits may already have lost evidence. Compare with reliable original sources and ask the owner before correcting a record. No historical values were inferred or rewritten.
- [x] **B-HLT-05** · Each measured volume belongs to one named application. Unknown quantities remain unknown. The browser separates the physical statement from record approval, shows both counts and binds the statement to the reviewed snapshot. An outstanding preparation preview made before this change needs a fresh review and key. For a completed request, retry the original body and key to recover its receipt.
- [x] **B-HLT-08** · Linked application, plan and preparation reads require current Workflow access. A preparation is withheld if any item is inaccessible. Linked tasks, reports and related media also honor that boundary.
- [x] **B-INT-03, validity fix** · Both treatment totals and groups count outcomes only for visible, nonvoid applications. Repeated observations count separately. Historical void records remain intact. Outcome filters, drill-down and extended report dimensions remain in the later reporting stage.
- [x] **B-CORE-06** · Photo metadata and temporary sharing use their own review validators. Open reviews can become invalidated. A caller who loses access can lose status access as well. Status does not grant approval or return a sharing credential.
- [x] **B-MED-01, B-REC-10 and C-PRODUCT** · Both transports return label format options. Recipe search declares its existing product read dependency. Both product kinds publish named tool inputs. The server rejects mixed fields and unknown properties.
- [ ] **Deployment follow-up** · Use Application Updates with a current verified recovery point. After deployment, refresh hosted tools, confirm the two product inputs and inspect a new review before approving any real care. If recovery is needed, use the updater’s retained previous images and suspend affected writes on older versions. No production activity was part of these tests.

## Evidence

Local validation used Node 22.24.0, disposable PostgreSQL 16, the official MCP client and Chrome. [Parity tests](../../../scripts/check-integrations-parity.ts) compared registered tool discovery, route matching and permissions against OpenAPI. They exercised both product kinds, replay, recipe omission, reorder, intentional change, clearing, denied writes, missing reads and label options. [Media tests](../../../scripts/check-integrations-media.ts) exercised review status, grant loss and commit replay. [Protocol tests](../../../scripts/check-protocols-api.ts) exercised authorization changes, stale and modified measurements, retries, voided outcomes and restricted reads. With `VIB_BROWSER=1` and the fixture app on port 3105, all three browser cases required a separate physical confirmation and completed with the expected counts.

Production build, type checking, integration lint, typography and shared domain tests passed locally. The disposable upgrade and restore rehearsal in `scripts/check-protocol-upgrade.sh` passed under restricted roles. A separate source-level rollback check ran the original ten-operation fixture on `645d4d1`, the candidate parity fixture, then the original fixture again against the same local database. Both baseline diffs passed the web updater’s routine path check. No dependency, schema or role files changed. These results cover discovery and selected journeys. They do not certify every write, previously stored record or hosted client. Preserve the [original test record](validation.md) for comparison.

## Reviewed coverage

| Area | Total | Applicable | Full | Limited | Partial | Missing | Unverified | Excluded | N/A | Strict | Practical | Partial % | Missing % | Unverified % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| All | 499 | 417 | 48 | 142 | 65 | 160 | 2 | 75 | 7 | 11.5% | 45.6% | 15.6% | 38.4% | 0.5% |

Continue with [VI-B step 2](phase-vi-b-backlog.md). The limited and partial capabilities in [the inventory](README.md) retain their remaining field and workflow limitations.
