# Application Updates dashboard

- [x] Compare the supplied PDF, local browser baseline and both updater stage contracts.
- [x] A–F • Installation, discovery, revision-bound preflight and approval.
- [x] G–K • Progress, recovery, requester identity and history.
- [x] L–N • Maintenance, log inspection, reconnect and refresh.
- [x] O–Q • Responsive inspection, visual refinement, accessibility and authorization.
- [x] Administrator guide, in-app help, production build and local release checks.

## Scope and evidence

The original page placed two cleanup tools ahead of discovery. It mixed long audit IDs, a full history and an eight-stage progress model with current status. The updated [administrator guide](APPLICATION_UPDATES.md#using-the-dashboard) describes the workflow and how to open the technical details. No host code, dependency, schema, grant or deployment command changes are required.

The monitoring grid measures the space left by the sidebar. Progress gets about twice the space of the details and recent events. The log viewer spans both columns. Narrow layouts put the timeline first, turn table rows into labeled records and stack the two cleanup options. The design review moved the verified result above the timeline, tightened completed rows, aligned active-job text, and placed the two maintenance options side by side when space allows.

The same verified administrator checks protect status and individual jobs. A single account query per response resolves current emails by ID. No account name or authoritative system-actor flag exists here. Missing or unresolvable IDs retain their original value in technical details and display as “Unknown account”. No deployment identity is inferred from the current viewer.

## Reproducing the checks

Use the disposable database specified by `scripts/check-application-updates-ui.mjs`. Run `npm run check:application-updates:ui` both normally and with `AXILDB_TEST_MIGRATION_REVIEW=1`. Keep the test server separate from a production build.

- The browser fixture uses Chromium, authenticated administrator and non-administrator sessions, PostgreSQL, a private Unix socket, real request signing and a test agent. The agent simulates Docker. Tests include cancellation, duplicate request IDs, SQL review, restart interruptions, retained events and actor attribution after renaming.
- The supplemental browser scenarios substitute controlled status, release, event and storage responses. They exercise target drift during confirmation, blocked preflight, history selection while polling, log exports, recovery restrictions and retention review. Screenshots use synthetic records in `/tmp/ax-dashboard-evidence`. The clipboard is isolated from the operator. Storage deletion, application replacement and disaster recovery are never performed by these browser scenarios.
- The Phase II order is derived from `web_bridge.py` and `web_release.py`. The progress tests cover both stage contracts. Repeated build messages remain in the logs. Timing and identifiers are omitted or labeled unavailable when the controller supplies no evidence.
- Offline channel discovery checks the committed candidate against the previous main revision. This verifies eligibility only. Actual host preflight, runtime scan, backup verification and deployment remain with the existing controller.

## Acceptance review

| Scenarios | Verified in the isolated environment |
| --- | --- |
| A–C | Installation appears first. The current result hides preflight. An eligible target shows a revision comparison and the release controls. |
| D–F | Preflight failures block approval. A changed target disables the open confirmation. Typed SQL approval, rejection, cancellation, exact revision submission, duplicate submission and the queued state were exercised. |
| G–I | The monitor measured 1.90∶1 at a 1,440 px viewport. The seven-stage fixture leaves backup pending during building. The legacy fixture covers explicit skips and an unknown stage. Verified success, failure, recovery required and disabled rollback were rendered. |
| J–K | An email rename changed the label and preserved the original actor ID. The unresolved fallback, identifier copy, denied clipboard access, paged history, touch selection and return to active monitoring were exercised. |
| L–N | Changing the retention window invalidated confirmation. The empty selection withheld removal. Log copy and download matched the fixture entries. Manual scroll survived export. Restart failure, reload and polling preserved job context. |
| O–Q | Browser checks included 320, 360, 375, 390, 430, 768, 1,024, 1,280, 1,440 and 1,920 px widths, light and dark rendering, reduced motion, keyboard expansion, touch interaction, unauthorized requests, origin checks and unexpected command fields. |

The production build, TypeScript, typography, integration inventory, origin and security checks passed. The deployment-agent suite passed on the development host with one Linux-only test skipped. The skipped controller exchange and recovery test passed separately in a network-isolated Linux container. The repository’s general lint command opens a setup prompt. ESLint ran directly over the changed TypeScript and JavaScript files using the existing integration rules.

The controller pins the static downloadable manual at `public/manual/USER_MANUAL.md`. Changing it would block this web update. The revised instructions are in Help and [the repository manual](USER_MANUAL.md). The download retains the earlier deployment description. Refresh the pinned copy at the next reviewed controller transition.

This is local validation. Browser testing covers Chromium with synthetic accounts and emulated viewports. It does not certify physical mobile devices, every assistive technology or a live production cutover. No security exception, host update, production deployment or cleanup is part of this change.
