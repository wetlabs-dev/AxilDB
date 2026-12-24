// Fixed capture instructions. Request data never supplies paths, actions or selectors.
export type Scene = {
  focus: string
  caption: string
  alt: string
  height: number
  compact?: boolean
  route?: string
  above?: number
  expand?: boolean
}
export const scenes: Record<string, Scene> = {
  'getting-started': {
    focus: 'Care today',
    caption: 'Look ahead before starting your rounds.',
    alt: 'Care today shows outstanding tasks and a short forecast with links to the Care Queue.',
    height: 405,
  },
  'accounts-security': {
    focus: 'Wishlist Watch emails',
    caption: 'Choose when to receive availability alerts.',
    alt: 'Account settings for the Wishlist Watch digest and its delivery schedule.',
    height: 465,
    compact: true,
  },
  collections: {
    focus: 'Fernbank Conservatory',
    caption: 'Choose the collection you want to work in.',
    alt: 'Two separate workspaces for Fernbank Conservatory and North Window Nursery.',
    height: 286,
  },
  'plant-definitions': {
    focus: 'Alocasia',
    caption: 'Start with the botanical name to find a definition.',
    alt: 'Plant definitions arranged alphabetically with their identification details.',
    height: 332,
  },
  'acquisition-pipeline': {
    route: '/acquisitions?definition=fern-definition-8',
    focus: 'Acquire from this sighting',
    caption: 'Compare the asking price and shipping with the earlier sighting before recording a purchase.',
    alt: 'Orchard Glass offers a 10 cm fern for $18 plus $6 shipping. The earlier listing was sold out.',
    above: 314,
    height: 560,
    compact: true,
  },
  'plant-instances': {
    focus: 'FC-001',
    caption: 'Use the accession ID to distinguish individual plants.',
    alt: 'The first Fernbank accessions and their growing locations.',
    height: 430,
    above: 302,
  },
  locations: {
    focus: 'Drag/drop location tree',
    caption: 'Nest growing areas inside their parent room.',
    alt: 'A hierarchy of cabinets, benches and shelves in the conservatory.',
    height: 525,
  },
  'photos-gallery': {
    focus: '8 photos',
    caption: 'Browse the collection by specimen. These sample images are original illustrations.',
    alt: 'A gallery of illustrated foliage and an orchid, each linked to its accession.',
    height: 456,
    above: 12,
  },
  husbandry: {
    focus: 'Conservatory foliage blend',
    route: '/fertilizers',
    expand: true,
    caption: 'Check the recipe and strength before mixing. The products shown are fictional.',
    alt: 'Expanded foliage recipe with a strength label and description.',
    height: 500,
    compact: true,
  },
  substrates: {
    focus: 'Recipe Library',
    caption: 'Review the current mix before assigning it to a plant.',
    alt: 'Substrate library with mix proportions and version numbers.',
    height: 339,
  },
  'care-queue': {
    focus: 'Complete visible care',
    caption: 'Review the visible tasks before recording any work.',
    alt: 'Due tasks and the bulk completion control in the care queue.',
    height: 518,
  },
  'treatment-management': {
    focus: 'Treatment library',
    caption: 'Choose a saved treatment to review its defaults.',
    alt: 'The treatment library and a sample leaf inspection routine.',
    height: 234,
  },
  workflows: {
    focus: 'Editable examples',
    route: '/workflows?tab=library',
    caption: 'Use an example as the starting point for a workflow.',
    alt: 'Protocol library with editable starter workflows for managers.',
    height: 365,
  },
  'weekly-checklist': {
    focus: 'Quarantine room',
    caption: 'Work through one growing area at a time.',
    alt: 'Weekly tasks grouped by location with accession identifiers.',
    height: 485,
  },
  'care-sheets': {
    focus: 'East window · Weekend rounds',
    caption: 'Open a saved sheet to review its plant list.',
    alt: 'A draft care sheet for weekend rounds at the east window.',
    height: 185,
  },
  'collection-exhibits': {
    focus: 'Leaves in relief',
    caption: 'Review the exhibit draft before sharing it.',
    alt: 'A foliage exhibit draft with selected specimens.',
    height: 170,
  },
  'propagation-lineage': {
    focus: 'FC-018',
    caption: 'Trace a new plant back to its parent.',
    alt: 'Propagation entries showing child and parent accessions.',
    height: 470,
    above: 314,
  },
  blooms: {
    focus: 'FC-002',
    caption: 'Check the flower count and peak date.',
    alt: 'An orchid’s first bloom recorded with six flowers.',
    height: 448,
    above: 310,
  },
  sports: {
    focus: 'FC-006',
    caption: 'Keep a suspected sport under observation.',
    alt: 'A philodendron with a cream sector and a control for adding stability records.',
    height: 558,
    above: 310,
  },
  'search-follows-reminders': {
    focus: 'FC-001',
    caption: 'Check which individual plants you follow.',
    alt: 'A specimen follow for the wax plant FC-001.',
    height: 190,
  },
  labels: {
    focus: 'Plant Labels',
    caption: 'Choose what to label before selecting a print format.',
    alt: 'Options for printing plant labels, location labels or both.',
    height: 475,
  },
  transfers: {
    focus: 'Request transfer connection',
    caption: 'Connect collections before arranging a transfer.',
    alt: 'A connection request with a target collection and optional note.',
    height: 206,
    above: 40,
  },
  'collection-tools': {
    focus: 'Fernbank Plant Register',
    caption: 'Check the authority’s details before assigning it.',
    alt: 'An example entry for the fictional Fernbank Plant Register.',
    height: 210,
  },
  'collection-activity': {
    focus: 'Occurred',
    caption: 'Follow the sequence of events in a plant’s history.',
    alt: 'Collection activity table showing dated care and flowering events.',
    height: 375,
  },
  'server-management': {
    focus: 'Documentation Illustrations',
    caption: 'Open Documentation Illustrations to refresh Help illustrations.',
    alt: 'The screenshot tool among the server administration controls.',
    height: 350,
  },
}
