# Refresh Help screenshots

Use **Server Management → Manual Screenshots**. A server administrator pairs a browser worker once, queues a rebuild, reviews every image and publishes the complete set. Closing the tab does not stop a rebuild. Signed-in readers see the published set in Help. Bundled assets remain the fallback. This does not rewrite repository files or export the Markdown manual.

## Prepare the worker

Use a dedicated clean checkout of the exact deployed revision on a trusted test host such as axildb-dev. Use a dedicated account with Docker access on that isolated host only. Docker access is powerful. Keep production data, credentials, environment files and uploads off this machine. Use the Node version in `.nvmrc`, Docker, Git and Chromium’s Linux system dependencies. The worker needs outbound HTTPS to the application and loopback ports for its sample site and disposable PostgreSQL instance. It needs no inbound tunnel or production shell.

Run these commands from that checkout.

```sh
bash docs/tools/prepare-manual-worker.sh
node --import tsx docs/tools/manual-worker.ts https://app.axildb.com "$HOME/.axildb-manual-key"
```

Preparation installs locked dependencies and Chromium, pulls the pinned database image and builds the sample site. If Chromium needs system packages, have the host administrator install them with `node_modules/.bin/playwright install-deps chromium`. Stop the worker before switching revisions and repeat preparation after each application update. Restart the command with the same key. For unattended use, supervise the second command under the dedicated account with the checkout as its working directory and Node on PATH.

Copy only the printed SHA-256 fingerprint into **Pair worker**. Keep the private key outside the checkout. To rotate it, discard any pending job, disconnect the worker, stop it and restart with a fresh key path. Pair the new fingerprint.

## Rebuild and recover

Wait for the matching revision, then select **Rebuild screenshots**. The worker polls every 20 seconds. Each job creates a temporary database and a synthetic collection. Chromium accesses only the local sample site. No production account is required. The legacy Compose docs service and its login-based screenshot command are separate development tools.

Review the full-size previews for confidential information, broken layouts and missing content before publishing. Cancel or discard a failed or unwanted set. After 15 minutes without progress, discard the stalled job and check the worker before starting another. Capture stops on rejected uploads. After an abrupt host failure, check for a leftover fixture database or listener on port 3197 before restarting.

The app uses an atomic state file and private image directories under `.manual-screens` on the writable backup mount. This regenerable cache is excluded from backup folder selection. The previous published set remains available for rollback after replacement. On first publication, use **Use bundled screenshots** to return to the shipped images. A missing state file requires pairing again. During a migration hold, wait for the hold to clear.

## Integration assessment

Based on `5400ac5`. The private worker endpoint accepts a paired bearer key for claims and bounded image uploads only. Browser sessions cannot act as workers. The worker cannot publish. Drafts require server administrator access. The reader route checks sign-in and the published batch. No REST or MCP permission grants these administrative actions.

| Area | Total | Applicable | Full | Limited | Partial | Missing | Unverified | Excluded | N/A | Strict | Practical | Partial % | Missing % | Unverified % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| All | 506 | 418 | 46 | 371 | 0 | 0 | 1 | 81 | 7 | 11.0% | 99.8% | 0.0% | 0.0% | 0.2% |

## Change log

Open **Help → Change log** or follow the dashboard link. Search by topic, date or the first 7–12 characters of a revision. A selection has its own shareable address. Dismissal is a private account preference for a single edition. Reading a note does not dismiss it. REST and MCP cannot read or change that preference.

For each new announcement, prepend a plain-English entry in `lib/change-log.ts` with a unique, stable URL-safe ID, editorial date, short summary and practical notes. Retain older IDs. Never change an ID just to fix a typo. Deploying an unchanged list leaves dismissals intact. The date describes the note, not when any server installed it.

The initial archive summarizes highlights by author date for all 655 first-parent revisions on main through `5400ac5`. The deployment agent’s administrative history does not establish installation dates for the entire project. Verify the archive with `git log --first-parent --format='%as %H' 5400ac5`. Only shortened identifiers and reviewed summaries go to the browser.
