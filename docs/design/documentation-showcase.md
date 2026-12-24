# Documentation Showcase

**Fernbank release and design roadmap · 24 December 2026**

A reader learning to review an acquisition should see the seller, plant size, shipping and decision controls together, at a readable scale on a phone. Keep a wider view only when it helps the reader find those controls. Every illustration should answer a specific question in the adjacent instructions.

## Hybrid release workflow

The managed scheduler prepares an edition only after the release passes readiness. See [deployment drafts](../APPLICATION_UPDATES.md#deployment-drafts) for the compatibility path. The sample site and its browser use the same example day. The review service compares normalized PNG bytes and a fingerprint of the title, scene, alternative text and caption. Even small rendering changes require review. There is no fuzzy threshold or automatic publication.

## Implementation checkpoint · Fernbank

The first implementation covers 25 Help sections. See `lib/manual-scenes.ts` for the fixed routes, focus text, framing, captions and alternatives. The worker uses an empty local database and runs the real pages with fixture-only image responses. The desktop capture includes the content area only. Narrow scenes use a 440-pixel viewport. Both capture at 1.5× resolution. Review the focus text, surrounding controls and mobile readability whenever a layout changes. Run the browser check against a fresh production build so server image validation uses the same scene dimensions as the worker.

- [x] Seed two collections, 12 definitions, 18 accessions, eight linked purchases, ten propagations, four wishlist targets and seller history. Include care, recipes, quarantine, treatment, a bloom, a suspected sport and sample activity.
- [x] Use eight original local vector illustrations in place of third-party media. The worker checks distinct artwork hashes. No provider requests, live uploads or persisted sample database are needed. The drawings illustrate navigation only.
- [x] Require individual approval and a final sample-data confirmation. Block publication while any flag remains open. Preserve draft privacy, atomic publication, legacy fallback and restore. Allow selected replacement against the same complete managed build.
- [x] Exercise publication and rejection with a real disposable PostgreSQL instance and Chromium. Simulate the controller over a private socket to test selection and stale baselines.
- [ ] Review the botanical content, artwork and accessibility with the owner. Cleared photographs, richer historical and environmental scenarios, role-specific examples, multiple task views per section and additional task framing remain open.
- [ ] Review cross-build visual differences and test failure recovery on Linux. The existing controller returns one batch, so selected replacement still renders all topics. Streaming, selective execution and per-image retries would require a separate controller review.
- [ ] Run release security assessments, native upgrade, rollback and backup recovery before deployment.

The remaining sections record the design and proposed acceptance criteria. Estimates describe the larger target library.

## What exists

[The manual](../../lib/user-manual.ts) defines 25 sections. The [Help page](../../app/help/page.tsx) resolves a single screenshot per section from the published batch or bundled fallback. Four sections lack a capture. A generic title serves as alt text. [The fixture](../tools/manual-fixture.ts) seeds a small collection, launches Chromium, visits 21 routes at 1440 pixels wide and clips at 4000 pixels high, or 1000 for Account and Server. That can cut off controls and shrink text in thumbnails. Playwright covers every password input in bright pink, including empty ones.

[The built-in worker](../tools/manual-native.ts) initializes temporary PostgreSQL, applies migrations and starts the installed app offline. The [controller](../../scripts/deployment-agent/manual_capture.py) returns one JSON response after capture. The [batch store](../../lib/admin/manual-screenshots.ts) counts accepted uploads, which explains the long initial zero. It checks order, revision and completeness, supports discard and swaps published and previous pointers. Keep those protections and the standalone development path. The changes below are proposals.

## Recommended design and owner decisions

| Decision | Recommended default | Trade-off |
| --- | --- | --- |
| Capture method | Exercise real UI interactions and locate a semantic region, with stable anchors for ambiguous targets | Whole pages are cheaper to maintain but harder to read. Staged mock screens drift from the product. |
| Sample collection | Version typed fixture recipes, stable aliases and an asset manifest. Recreate from empty on each run. | A saved database dump starts faster but ages with the schema and can carry unintended data. |
| Images | Initially bundle a small, reviewed library of licensed or owner-supplied photographs | Generated illustrations can fill gaps after approval. A separate signed asset pack adds operational complexity. |
| Publication | Approve individual images and publish one complete edition atomically | Publishing each image immediately risks mixing incompatible instructions. |
| Layout | Start with one focused image per task. Add mobile variants when navigation or interaction differs. | Doubling all images increases runtime and review effort. |
| Access | Retain MFA-protected server administration and signed-in Help | Public demos and automated publishing require separate decisions. |

Approve the defaults or choose alternatives before implementation. In particular, decide whether synthetic illustrations are acceptable and who signs off on botanical accuracy and licensing.

## Fictional collection and media

Build **Fernbank Conservatory**, with a warm cabinet, a bright shelf, a propagation bench and a quarantine room. Give the curator a second collection for sharing and transfer examples. Create fictional owner, manager, reader and sitter accounts with example.test addresses, disabled sign-in and disposable sessions. Use a separate administrator scenario only where needed. External account IDs, genuine contacts and real credentials are prohibited.

Start with 12 reviewed definitions, 18 accessions, four wishlist entries and two incoming orders. Use a coverage matrix for every field shown in Help. Complete applicable fields with coherent values. Keep unknowns explicit. Model definitions, accepted names, synonyms, cultivar labels, authority scope, provenance, acquisition costs and units separately. Use the shared botanical renderer. A botanical reviewer should check identities, dates and care examples before acceptance.

- Follow a mother plant from a dated purchase through a repot, growth photographs and rooted cuttings. Reconcile quantities, locations, lineage and care history.
- Show a flowering orchid with a bud, open flower and later outcome. Keep an unverified sport under review. Include observations, inspections and a separate illustrative fruiting record.
- Give one incoming plant a condition report, quarantine and proposed treatment plan. Keep scheduled treatment separate from a recorded application. Demonstrate a workflow gate and completion evidence.
- Populate 90 days of environmental readings, a sensor outage, light trends, outstanding and completed care, fertilizer products and recipes, substrate mixes and changes. Use internally consistent units, amounts and chronology.
- Include an out-of-stock listing, restock, price opportunity and dismissal using fictional sellers. Seed inert Curator proposals, reminders, audit records, example integration grants and an incident. No live endpoints or operations.
- Maintain separate named states for empty shelves, blocked dependencies, validation errors and permission limits. Never mix mutually exclusive states in a single history.

Validate all references, required fields, totals and date relationships after seeding. Set one reference instant and timezone per scenario. Derive event dates from it, inject the same clock into fixture-only server and browser reads, and cover seasonal and midnight boundaries. Keep real authentication and timeout clocks intact. Set preferences explicitly, dismiss unrelated announcements through normal fixture state, disable motion, await decoded images, fonts and chart readiness, then require stable bounds across two frames.

### Image policy

Use locally optimized derivatives of approved photos. Store originals outside release images. For each asset record its ID, content hash, dimensions, creator, source, license and redistribution evidence, attribution, intended views, plant alias, stage, date offset, synthetic flag and review decision. Strip metadata, check for identifying details, and publish required credits. Pair overview, leaf detail and growth-stage photos for the same specimen. Reject mismatched leaf morphology, implausible growth or missing rights. Synthetic images must be labeled illustrative and excluded from identification evidence and reference libraries. No downloads or generation during capture.

## Illustration inventory

Place each image immediately after the instruction that introduces the action. The first view in each row is the initial priority. A plus marks a topic without a current screenshot.

| Help topic | Primary region | Additional instructional view |
| --- | --- | --- |
| Getting Started | Dashboard care summary with today’s counts | Mobile menu open to Care Queue |
| Accounts, Email, and Security | Digest frequency and save control | Two-factor status without setup material |
| Collections and Membership | Member roles and pending invitation | Restricted reader view |
| Plant Definitions | Accepted name, cultivar and synonyms | Compare a pending Curator edit with its evidence |
| Acquisition Pipeline | Listing opportunity with price, delivery, size and seller | Observation history showing a restock |
| Plant Instances | Accession identifier, source and current location | Move preview and destination |
| Locations | Selected shelf in its parent room | Light and humidity history with units |
| Photos and Gallery | Gallery grid for one specimen | Lightbox with caption and capture date |
| Plant Husbandry | Assigned recipe and fertilizer cadence | Ingredient quantities and mixing volume |
| Substrates and Potting History + | Mix composition and proportions | Repot history with old and new containers |
| Care Queue and Green Thumb | Due task with completion controls | Completed task and next due date |
| Treatment Management + | Quarantine and proposed treatment steps | Recorded application versus scheduled follow-up |
| Workflows + | Active enrollment at an approval gate | Evidence required to advance |
| Weekly Greenhouse Checklist | Partially completed checklist | Previous week’s record |
| Care Sheets and Plant Sitter Mode | Care sheet preview | Sitter’s restricted task list |
| Collection Exhibits | Selected plants and ordering controls | Visitor preview |
| Propagations and Lineage Graphs | Parent and rooted offspring | Record a propagation stage |
| Bloom Tracker | Bud and open flower timeline | Event details with photograph |
| Sport Review | Candidate leaf beside parent foliage | Pending evaluation and evidence |
| Search, Follows, and Reminders | Filtered results and follow toggle | Reminder timing and channel |
| Plant Labels | Selected label format and preview | Print layout with inert sample code |
| Collection Transfers and Definition Sharing | Transfer scope and receiving collection | Definition sharing permissions |
| Taxonomic Authorities, Collection Tools, and Audit Log | Authority scope rules | Filtered audit entry and affected record |
| Collection Activity and Historical Events + | Activity filtered by plant | Expanded event with chronology |
| Server Management | Screenshot review and publication controls | Isolated example incident and recovery status |

## Specification and rendering contract

Keep a typed manifest beside the manual. A section can reference multiple ordered image IDs at stable instruction anchors. Resolve routes and records by alias. Allow only named actions, approved roles and registered local routes. Never interpret strings as scripts, SQL, arbitrary URLs or shell commands. These examples describe proposed locators. Verify each against the actual accessible UI during implementation.

```yaml
- id: acquisition-pipeline.restock
  after: acquisition-pipeline.review-opportunity
  purpose: Compare the delivered cost before opening a listing
  scenario: wishlist.restock
  role: manager
  route: wishlist
  steps: [openUnread, expandRestock]
  target: { anchor: opportunity-card, record: fern-restock }
  viewport: [390, 844]
  padding: 12
  caption: Review the seller and shipping before following the link.
  alt: A restocked fern costs $18 plus $6 delivery, within the $25 limit.
  assert: [oneCard, sellerVisible, sizeVisible, totalMatches, linkInert]
- id: husbandry.recipe
  after: husbandry.review-ingredients
  purpose: Check quantities for the selected batch volume
  scenario: feeding.assigned
  role: manager
  route: husbandry
  steps: [selectMother, openRecipe]
  target: { role: dialog, anchor: recipe-editor }
  viewport: [1280, 900]
  padding: 16
  caption: Check the batch volume before reading the amounts.
  alt: The recipe editor lists two ingredients for a two-litre batch.
  assert: [oneDialog, unitsVisible, amountsMatch, saveVisible]
- id: accounts-security.digest
  after: accounts-security.choose-digest
  purpose: Locate the digest setting
  scenario: account.daily
  role: owner
  route: account
  steps: [openEmailPreferences]
  target: { anchor: watch-digest }
  viewport: [390, 844]
  padding: 12
  caption: Choose how often to receive opportunities.
  alt: Daily is selected in the Wishlist Watch email preferences.
  assert: [dailySelected, noSensitiveControls, saveVisible]
```

Scroll targets into view, include the heading and action, and fail on ambiguity, occlusion or overflow. Preserve AxilDB’s default theme, type, measurements and contrast. Capture at high resolution within a pixel budget. Offer responsive previews with keyboard-accessible enlargement, zoom and focus return. Prefer clean images. Use numbered annotations only for multi-step interactions and repeat their meaning in text. Never cover a label or rely on color alone.

Prefer excluding sensitive areas. Where essential, use an empty, disabled fixture field with a neutral opaque mask that preserves the outline. Assert the value is empty and fail on unexpected secrets, QR enrollment material or unapproved text. Keep existing masking until these checks pass. Do not include real authentication screens, live service identifiers or admin secrets in drafts.

## Administration and storage

Proposed desktop layout with illustrative counts

```text
Manual Screenshots                         Built in • Offline
Published 24 Dec      3 stale                [Rebuild stale]
[All topics ▾] [Search illustrations…]       [Rebuild all]

☑ Acquisition Pipeline   Restock       Changed    [Compare]
☑ Plant Husbandry        Recipe        Failed     [Retry]
☐ Accounts               Digest        Approved   [Preview]
                                    [Rebuild 2 selected]

Preparing sample collection → Capturing 6 of 10 → Validating
Now capturing  Bloom timeline                   [Cancel run]
```

Proposed review layout

```text
Recipe editor                            2 of 3 • Desktop
┌─────────────────────┐   ┌─────────────────────┐
│ Published           │   │ Proposed            │
│ Old ingredient list │   │ List + batch volume │
└─────────────────────┘   └─────────────────────┘
[Full size] [Mobile]    Caption and alt text    [Edit]
[Reject with reason] [Retry]                [Approve]
Complete set  24 approved • 1 unresolved   [Publish disabled]
History    Previous edition                 [Restore…]
```

On mobile, stack cards, switch between Before and After at the same zoom, and keep review actions reachable without horizontal scrolling. Show a plain-language failure and the last successful stage. Never expose raw logs in Help.

- Save a run ID, initiating administrator, revision, manifest digest, exact selected IDs, stage, heartbeat, results and review actions. Lock to one run. Show setup separately from accepted image counts. A closed tab can reconnect. Expire abandoned work and ignore late or duplicate results.
- Compute staleness from the scenario, assets, route dependencies, theme and capture specification. Mark all affected views stale on shared changes or uncertain dependency coverage. Show the reason and allow an explicit full rebuild.
- Extend the signed host protocol with bounded, versioned progress events and result chunks. Validate strictly increasing sequence, size, image dimensions, type, digest, allowed ID and installed revision on both sides. The host selects the fixed command. Avoid arbitrary host paths, ports or commands. If protocol support is absent keep the current full-set workflow.
- Store sanitized images by content digest. A draft starts from compatible published entries and replaces selected items only after review. Approval binds image, caption, alt text and revision. Block publication on unresolved items, stale approvals or changed revisions. Switch the complete manifest atomically. Keep a previous edition and legacy filenames readable through rollback. Garbage collect only unreferenced assets after a grace period and verified backup.
- Retain admin MFA, session checks, maintenance holds, private drafts and signed-in reader access. Keep REST and MCP excluded. Revisit the integration inventory if any external surface changes. Record administration separately from care events.

## Resource and release plan

Preserve the read-only, non-root container with no external networking, production mounts, keys or Docker socket. Disable email, push, AI, purchases and external integrations. Require bounded execution, cleanup on failure and cancellation, and a fresh disposable database. The current renderer has a 180-second deadline and a 30 MB response ceiling. The PNG validator expects a fixed width. Introduce per-spec limits and measured batches before adding narrow crops or more images. Keep existing limits for the old protocol.

Planning assumptions, to be measured on amd64

| Resource | Estimate | Control |
| --- | --- | --- |
| Curated library | 48 derivatives × 250 KB ≈ 12 MB | Renderer-only layer, keep binaries out of regular app and backup images |
| Output | 50 views × 300 KB ≈ 15 MB per set, about 20 MB in base64 | Cap batch bytes before encoding. Retry smaller bounded groups. |
| Draft, live and previous | About 45 MB before deduplication | Include manifests and referenced files in recovery tests |
| Release traffic | About 12 MB for an initial asset layer plus build context and app changes | Reuse unchanged layers. Track Git history growth when replacing binaries. |
| Capture time | 50 views at 2–4 seconds each plus setup could exceed 180 seconds | Measure cold and warm runs. Split at task boundaries. |
| Ongoing work | Budget 1–2 hours per affected release and a quarterly rights review | Assign one reviewer. Revisit after three releases. |
| External costs | $0 incremental provider fees with existing hardware and cleared assets | Obtain separate quotes and approval for licensing or generation. |

Start with compact reviewed derivatives in source. Check the actual build context and ensure the normal app does not serve them. At 25 MB of assets, evaluate a versioned, checksum-verified pack fetched by the trusted build and cached for recovery. Measure cold build duration, peak memory, disk, transfer and backup growth against the baseline. Never download at capture time. Keep controller changes independently reviewed, preserve topology rejection and deliver routine upgrades through Application Updates.

## Phases and acceptance checklist

- [ ] **1 · Baseline.** Confirm owner decisions, enumerate every Help section in CI and freeze a representative desktop and mobile baseline. Require a documentation impact statement for each visible change.
- [ ] **2 · Collection.** Seed twice from empty. Compare normalized records, relations and asset hashes. Verify rights, dates, specimen continuity, empty states and prohibited outbound actions.
- [ ] **3 · Pilot.** Render the three sample tasks. Check at 390, 768 and 1440 CSS pixels, with keyboard and screen reader review. Verify useful crops, text legibility, stable layout and privacy masks. Compare two runs on the same pinned browser.
- [ ] **4 · Pipeline.** Exercise timeout, malformed frame, duplicate upload, interrupted capture, stale revision, missing asset, rejected draft, concurrent publication and restore. Verify no partial set reaches readers. Confirm progress reflects actual completed stages.
- [ ] **5 · Coverage.** Map every section to a tested image or reviewed exception. Fail CI on unknown anchors, missing images, broken links, unapproved assets, unexpected login/error pages and overflow. Review visual diffs by hand. Never auto-accept changed baselines.
- [ ] **6 · Release.** Update Help, release notes, contributor checklist and integration inventory. Scan dependencies and images, retain reports and rehearse upgrade and rollback from the installed baseline on axildb-dev. Verify old published sets, backup restore, least privilege and web-only operation. Require owner approval before deployment.

Later, reuse approved scenarios for tours, training and visual regression. Public demos, release imagery and marketing need their own licensing, accessibility and privacy review. They are outside this rollout.
