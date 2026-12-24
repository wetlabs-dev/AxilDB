# Publishing release notes

Every release with a visible change for readers, collection managers, administrators or integration users needs an entry in [the change log](../lib/change-log.ts). Include bug fixes, security changes, performance work and changes to instructions. For work with no observable change, explain the omission in the review.

1. Compare the proposed release with the last shipped revision. Review merged branches as well as the main history. Include changes from other contributors. Verify claims against the actual changes.
2. Prepend one edition with a stable lowercase ID, editorial date, friendly title and a list of changes. Keep earlier editions and their IDs. Fix wording in place without resetting everyone’s dismissal.
3. Give each distinct change a separate short heading, category and one or two sentences. Describe what changed, where to find it and any action a reader should take. Group only commits that implement the same change. Avoid private data, internal incident details and unexplained technical terms.
4. Choose the closest category from the list in the source. Use full public AxilDB commit IDs in each item’s commits array. Use an empty array only for work that has no commit yet. Before adding another edition, fill in the previous edition’s missing links from the merged history. Never predict an ID or link to a moving branch.
5. Run `node --import tsx docs/tools/check-change-log.ts` with full Git history. Pass the prior release’s commit as the final argument to check that a new edition was added. Check the dashboard and Help on desktop and mobile. Confirm that old dismissals do not hide new notes and that dismissing does not remove the archive. Include these results in the pull request.

The dashboard displays every item in the latest edition. Help also includes a historical archive grouped by author date through 5400ac5. Dates describe the work, not when a particular installation upgraded. GitHub links open only when selected. No request to GitHub is needed to read the change log.
