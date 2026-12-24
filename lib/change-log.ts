// Add newest first. Keep published IDs stable, including across rebuilds and rollbacks.
export const editions = [
  {
    id: 'manual-and-change-log',
    date: '2026-12-23',
    title: 'A growing guide to AxilDB',
    summary:
      'Find out what changed, revisit past updates and see fresh screenshots in the user manual as they’re published.',
    notes: [
      'The dashboard now highlights new features. Dismiss this message once and it stays out of the way on all your devices until the next update with release notes.',
      'Open the change log from Help to look up a feature by name or date. The archive goes back to the first plant records in May.',
      'Server administrators can refresh the manual with a sample collection, check each screenshot and publish the whole set together.',
    ],
    revisions: [] as string[],
  },
]
export const latest = editions[0]
export const dismissalSection = (id: string) => 'change-log:' + id
