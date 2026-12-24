export const categories = [
  'New feature',
  'Feature upgrade',
  'Bug fix',
  'Administration',
  'Security hardening',
  'Performance',
  'Documentation',
] as const
export type Category = (typeof categories)[number]
export type Change = { category: Category; title: string; description: string; commits: string[] }
export type Edition = { id: string; date: string; title: string; notes: Change[] }

const plans = '71c3f7ea6d92747c1bf045e1595f282143331048'
const manual = 'a7448a7ecff2cff778b8b55e5bd4b3ed0211de10'
const merge = '2196e028ea04e779b3250374a3abd4d0d4f7134d'

// Prepend new entries here. See docs/CHANGE_LOG.md. Keep published IDs stable.
export const editions: Edition[] = [
  {
    id: 'paired-collection-protocols',
    date: '2026-12-24',
    title: 'Coordinate protocols for plants in your collection',
    notes: [
      {
        category: 'Feature upgrade',
        title: 'Review a botanical protocol and treatment plan together',
        description: 'Refresh your integration tools to include an existing plant in a botanical campaign and plan treatment for a newly reported condition in one review. Check the accession code on both steps and record applications separately after treatment.',
        commits: ['88b65c0ba374ac3b0a78141c513de2635c5effec'],
      },
    ],
  },
  {
    id: 'collection-at-a-glance',
    date: '2026-12-24',
    title: 'Your collection at a glance',
    notes: [
      { category: 'Feature upgrade', title: 'Compare collection counts', description: 'Six dashboard tiles show open reviews, active plants, propagations, recorded blooms, sport candidates and wishlist entries.', commits: ['4a6bc336b0f8a998c47a8f5f1fea2dadc168d2b8'] },
      { category: 'Feature upgrade', title: 'Plan your rounds by location', description: 'Care today groups tasks into bars by location. Select a location to open its tasks in the Care Queue.', commits: ['4a6bc336b0f8a998c47a8f5f1fea2dadc168d2b8'] },
      { category: 'Feature upgrade', title: 'Browse recent activity in photos', description: 'Photo cards, activity filters and the option to load more entries are back on the dashboard.', commits: ['4a6bc336b0f8a998c47a8f5f1fea2dadc168d2b8'] },
    ],
  },
  {
    id: 'paired-arrival-protocols',
    date: '2026-12-24',
    title: 'Coordinate care for new arrivals',
    notes: [
      {
        category: 'Feature upgrade',
        title: 'Start two compatible protocols in one review',
        description: 'An integration can now include a new plant in a botanical campaign and a treatment plan for a reported condition. Refresh your tools and check the matching plant and step numbers in both enrollment summaries.',
        commits: ['1fcd574dac4a8ad3163c86d636f9430c9b861789'],
      },
    ],
  },
  {id:'dashboard-priorities',date:'2026-12-24',title:'Today in your collection',notes:[
    {category:'Feature upgrade',title:'Plan today’s care',description:'See overdue work and tomorrow’s forecast together. Open the Care Queue for the full week and Quiet Days.',commits:['9d913bacaf7e397cf097c3bed8bf3ac93958e0e3']},
    {category:'Feature upgrade',title:'Find decisions and exceptions',description:'Open reviews leads directly to pending decisions. Needs attention replaces the daily briefing with specific issues. Compare definition edits in Validated Plant Definitions.',commits:['9d913bacaf7e397cf097c3bed8bf3ac93958e0e3']},
    {category:'Feature upgrade',title:'Resume work and browse activity',description:'Return to active work from In progress. The dashboard shows six recent activities, with filters and older records in Collection Activity.',commits:['9d913bacaf7e397cf097c3bed8bf3ac93958e0e3']}
  ]},
  {id:'documentation-showcase',date:'2026-12-24',title:'A closer look at each Help topic',notes:[
    {category:'Administration',title:'Prepare Help images after an upgrade',description:'A successful upgrade prepares a private draft. Existing illustrations stay available until an administrator publishes a complete edition.',commits:['9a0660198d344e801ebc803dfa0a65c932a48ef4']},
    {category:'Feature upgrade',title:'Focus on what changed',description:'Unchanged illustrations keep their approval. Compare new drafts with the published edition side by side.',commits:['9a0660198d344e801ebc803dfa0a65c932a48ef4']},
    {category:'Administration',title:'Return to review tomorrow',description:'Administrators can postpone their dashboard reminder for a day without hiding it from other reviewers.',commits:['9a0660198d344e801ebc803dfa0a65c932a48ef4']},
    {category:'Documentation',title:'Follow a fictional collection',description:'Explore Fernbank Conservatory through illustrated specimens, care tasks and linked plant histories across 25 Help topics.',commits:['9a0660198d344e801ebc803dfa0a65c932a48ef4']},
    {category:'Feature upgrade',title:'Enlarge the details',description:'Open a Help illustration to inspect the controls at full size. Each new illustration includes a short caption and a text description.',commits:['9a0660198d344e801ebc803dfa0a65c932a48ef4']},
    {category:'Administration',title:'Review individual illustrations',description:'Compare drafts with live images and flag problems before publishing. On the same build, the built-in worker can replace selected illustrations while keeping the rest.',commits:['9a0660198d344e801ebc803dfa0a65c932a48ef4']}
  ]},
  {
    id: 'help-screenshot-instructions',
    date: '2026-12-24',
    title: 'Clearer instructions for Help screenshots',
    notes: [
      {
        category: 'Documentation',
        title: 'See how to refresh Help screenshots',
        description:
          'Manual Screenshots now explains where the built-in worker runs and when readers will see the images you review.',
        commits: ['4fbb7fe9ff204f80c6145c6dda3f3504005585ac'],
      },
    ],
  },
  {
    id: 'security-image-refresh',
    date: '2026-12-24',
    title: 'Smaller tools and clearer security checks',
    notes: [
      {
        category: 'Security hardening',
        title: 'Test a separate recovery tunnel',
        description: 'Release checks now verify a second connector built with a patched toolchain. Administrators can review recovery results separately from historical image findings.',
        commits: ['016337b0dfc1c54fdf92d8ee189768811b86c9cb'],
      },
      {
        category: 'Bug fix',
        title: 'Review storage after replacing the tunnel connector',
        description: 'Server administrators can review retired containers and images after the approved connector update. Unexpected configuration changes still stop cleanup.',
        commits: ['cb9270acc3a8db977db69aaeaa50f946ef7878b2'],
      },
      {
        category: 'Security hardening',
        title: 'Use a smaller browser image for documentation tests',
        description: 'The standalone documentation tool now runs Chromium with the same Linux package family as the built-in screenshot worker.',
        commits: ['37fa1e7b94fb019ea828b9edd3c7d9b97cef9ca6'],
      },
      {
        category: 'Security hardening',
        title: 'Refresh the local database image',
        description: 'New Compose builds use the hardened PostgreSQL recipe. The recovery test checks existing data, a fresh restore and rollback.',
        commits: ['37fa1e7b94fb019ea828b9edd3c7d9b97cef9ca6'],
      },
      {
        category: 'Administration',
        title: 'Test a smaller tunnel connector before installation',
        description: 'Security checks verify the connector and its certificate bundle in isolation. Installing a replacement on a live server still needs separate administrator approval.',
        commits: ['37fa1e7b94fb019ea828b9edd3c7d9b97cef9ca6'],
      },
    ],
  },
  {
    id: 'new-arrival-health-plans',
    date: '2026-12-24',
    title: 'Plan care for a new arrival',
    notes: [
      {
        category: 'Feature upgrade',
        title: 'Review a purchase and a treatment plan together',
        description: 'An integration can now link a condition report, quarantine and treatment plan to one plant in a new order. Refresh your integration’s tools, confirm each reported event in the review and record actual treatment applications separately.',
        commits: ['b77dfa5224eda3b621171a7346990a9ca795b1e8'],
      },
    ],
  },
  {
    id: 'coordinated-plant-health',
    date: '2026-12-24',
    title: 'Review a condition and its treatment plan together',
    notes: [
      {
        category: 'Feature upgrade',
        title: 'Follow up on a reported condition',
        description: 'For a plant already in your collection, an integration can link a new condition to a treatment plan and include a reported quarantine in the same review. Refresh your integration’s tools to use these options.',
        commits: ['b777d47d78629156b4702d1af558a1d2cbe618bc'],
      },
      {
        category: 'Bug fix',
        title: 'Start treatment plans with one approval',
        description: 'Treatment enrollment now recognizes the approval for the whole plan. Record each application separately after it happens.',
        commits: ['b777d47d78629156b4702d1af558a1d2cbe618bc'],
      },
    ],
  },
  {
    id: 'coordinated-onboarding',
    date: '2026-12-24',
    title: 'Start a botanical protocol when plants arrive',
    notes: [
      {
        category: 'Feature upgrade',
        title: 'Enroll new plants together',
        description: 'An integration can now start a botanical protocol for selected plants in the same review as their purchase. Check the accession codes before approving.',
        commits: ['50e75cb0ed6f75017b18df990a70e8a8f118236b'],
      },
      {
        category: 'Feature upgrade',
        title: 'Attach a private note to a new plant',
        description: 'Select a plant by its position in the order to save a note with its new accession. Refresh your integration’s tools to use these options.',
        commits: ['50e75cb0ed6f75017b18df990a70e8a8f118236b'],
      },
    ],
  },
  {
    id: 'server-garbage-collection',
    date: '2026-12-24',
    title: 'Review storage and reclaim deployment space',
    notes: [
      {
        category: 'Administration',
        title: 'Collect deployment garbage in one reviewed job',
        description: 'In Application Updates, review retired images, scanner files and build archives together. The updated host controller keeps at least three complete deployment sets and protects rollback images regardless of age.',
        commits: ['af5c3553940bdabecfedcdb8cbd1f21832401fce', '19622d0b52f733d25f5aafbca65be98fe208728f'],
      },
      {
        category: 'Performance',
        title: 'Leave fewer files after a build',
        description: 'New builds discard temporary source copies and release scanner files after successful checks. Release manifests, security reports and backups stay available.',
        commits: ['af5c3553940bdabecfedcdb8cbd1f21832401fce'],
      },
      {
        category: 'Bug fix',
        title: 'Review retired images after a Watch upgrade',
        description: 'The host now verifies the installed Watch database before reviewing older Phase I resources.',
        commits: ['695beb60c1db94c36d8f00aae6dd06cc84c35b34'],
      },
    ],
  },
  {
    id: 'detailed-updates',
    date: '2026-12-24',
    title: 'See what changed at a glance',
    notes: [
      {
        category: 'Administration',
        title: 'Refresh Help screenshots on this server',
        description:
          'Choose Rebuild screenshots in Server Management. AxilDB updates its browser worker with each release. Preview the complete set before publishing it, or keep your current illustrations.',
        commits: ['e49856c20e87e29d7ca995380890f7a90ad85932'],
      },
      {
        category: 'Security hardening',
        title: 'Keep your collection out of Help illustrations',
        description:
          'Each rebuild runs offline with a temporary sample collection. The browser has no connection to your live database or uploaded photos.',
        commits: ['e49856c20e87e29d7ca995380890f7a90ad85932'],
      },
      {
        category: 'Feature upgrade',
        title: 'Release notes on your dashboard',
        description:
          'Read the latest changes right here. Dismiss the box once to hide it across your devices until the next announcement.',
        commits: ['e49856c20e87e29d7ca995380890f7a90ad85932'],
      },
      {
        category: 'New feature',
        title: 'Browse updates by category',
        description:
          'Choose a badge category in Help to find just the fixes, features or other changes you’re interested in.',
        commits: ['e49856c20e87e29d7ca995380890f7a90ad85932'],
      },
      {
        category: 'Documentation',
        title: 'Explore the history behind a change',
        description:
          'Each change has its own explanation. Follow a revision link in the archive to see the original work on GitHub.',
        commits: ['e49856c20e87e29d7ca995380890f7a90ad85932'],
      },
    ],
  },
  {
    id: 'coordinated-changes',
    date: '2026-12-24',
    title: 'Review related changes together',
    notes: [
      {
        category: 'New feature',
        title: 'One plan for related tasks',
        description:
          'A connected tool can propose a purchase, a quarantine record and a label together. Review the individual steps in AxilDB before accepting or declining the whole plan.',
        commits: [plans],
      },
      {
        category: 'Security hardening',
        title: 'Control which connections can propose plans',
        description:
          'Enable Coordinated changes under Core Access. Each step still needs its own permissions and only a signed-in reviewer can approve the plan.',
        commits: [plans],
      },
      {
        category: 'Feature upgrade',
        title: 'Save related records together',
        description:
          'If a record changes during review, the plan needs a fresh review before it can be saved. Confirm physical care only when it actually happened.',
        commits: [plans],
      },
      {
        category: 'Documentation',
        title: 'Track label delivery',
        description:
          'The coordinated review guide explains how to check the separate PDF job after the records are saved, so you can avoid requesting the same label twice.',
        commits: ['8bb1bde88ace520275d5b03056b4215632e508c8', '0580adbe777b81bb800b4d2a1b7893a79f3ad2a1'],
      },
    ],
  },
  {
    id: 'manual-and-change-log',
    date: '2026-12-23',
    title: 'A growing guide to AxilDB',
    notes: [
      {
        category: 'New feature',
        title: 'Dashboard announcements',
        description:
          'A dismissible message introduces each new edition. AxilDB remembers your choice when you switch devices.',
        commits: [manual],
      },
      {
        category: 'New feature',
        title: 'A searchable change log',
        description:
          'Open Help to find earlier changes by date, feature or revision. Each entry has its own address you can bookmark.',
        commits: [manual, merge],
      },
      {
        category: 'Administration',
        title: 'Rebuild manual screenshots',
        description:
          'Start a capture from Server Management. A paired worker photographs a sample collection so the manual can illustrate a feature without showing your records.',
        commits: [manual],
      },
      {
        category: 'Administration',
        title: 'Review before publishing',
        description:
          'Inspect the complete set of screenshots before replacing the images in Help. Restore the previous set if needed.',
        commits: [manual],
      },
    ],
  },
]
export const latest = editions[0]
export const dismissalSection = (id: string) => 'change-log:' + id
